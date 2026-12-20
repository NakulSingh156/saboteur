import { describe, it, expect, vi } from 'vitest';
import { judge, summarizeMutationReport, JudgeResult } from '../src/judge.js';
import { Config } from '../src/config.js';
import { Exec, ExecResult, ExecOptions } from '../src/exec.js';
import { Git } from '../src/git.js';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

/**
 * A Stryker mutation-testing-report-schema fixture: one file with three
 * Killed mutants, one Survived and one NoCoverage, plus a CompileError that
 * must be excluded from the score.
 */
function reportFixture(): unknown {
  return {
    schemaVersion: '1.10',
    files: {
      'src/a.ts': {
        mutants: [
          { status: 'Killed' },
          { status: 'Killed' },
          { status: 'Killed' },
          { status: 'Survived' },
          { status: 'NoCoverage' },
          { status: 'CompileError' },
        ],
      },
    },
  };
}

function makeCfg(overrides: Partial<Config> = {}): Config {
  const base: Config = {
    targetRepo: '/target',
    targetSrcGlob: 'src',
    targetTestCmd: ['npx', 'vitest', 'run'],
    targetBaseBranch: 'main',
    sonarUrl: 'https://sonarcloud.io',
    models: { saboteur: ['m'], hunter: ['m'] },
    maxRunUsd: 10,
    maxCycles: 10,
    maxHours: 1,
    hunterAttempts: 2,
    tirionBin: 'tirion',
    tirionTimeoutS: 60,
    publish: false,
    runsDir: '/runs',
    stateDir: '/state',
    strykerCmd: ['/fake/stryker', 'run'],
  };
  return { ...base, ...overrides };
}

function okResult(stdout: string = ''): ExecResult {
  return { code: 0, stdout, stderr: '', timedOut: false, durationMs: 5 };
}

function execResult(code: number, stdout: string = '', stderr: string = ''): ExecResult {
  return { code, stdout, stderr, timedOut: false, durationMs: 5 };
}

describe('summarizeMutationReport', () => {
  it('computes score from killed and timeout over the counted total, rounding to 2 decimals', () => {
    const summary = summarizeMutationReport({
      files: {
        'src/a.ts': {
          mutants: [
            { status: 'Killed' },
            { status: 'Timeout' },
            { status: 'Survived' },
            { status: 'NoCoverage' },
          ],
        },
      },
    });
    // (1 + 1) / 4 = 0.5
    expect(summary.score).toBe(50);
    expect(summary.killed).toBe(1);
    expect(summary.timeout).toBe(1);
    expect(summary.survived).toBe(1);
    expect(summary.noCoverage).toBe(1);
    expect(summary.total).toBe(4);
  });

  it('rounds the score to 2 decimals', () => {
    // 1 / 3 = 33.333... -> 33.33
    const summary = summarizeMutationReport({
      files: {
        'src/a.ts': {
          mutants: [{ status: 'Killed' }, { status: 'Survived' }, { status: 'Survived' }],
        },
      },
    });
    expect(summary.score).toBe(33.33);
  });

  it('maps each file to its own score with 2 decimals', () => {
    const summary = summarizeMutationReport({
      files: {
        'src/a.ts': { mutants: [{ status: 'Killed' }, { status: 'Survived' }] },
        'src/b.ts': {
          mutants: [
            { status: 'Killed' },
            { status: 'Killed' },
            { status: 'Killed' },
            { status: 'Survived' },
          ],
        },
      },
    });
    expect(summary.files['src/a.ts']).toBe(50);
    expect(summary.files['src/b.ts']).toBe(75);
  });

  it('excludes CompileError, RuntimeError and Ignored from the score and counts', () => {
    const summary = summarizeMutationReport({
      files: {
        'src/a.ts': {
          mutants: [
            { status: 'Killed' },
            { status: 'Survived' },
            { status: 'CompileError' },
            { status: 'RuntimeError' },
            { status: 'Ignored' },
          ],
        },
      },
    });
    expect(summary.score).toBe(50);
    expect(summary.killed).toBe(1);
    expect(summary.survived).toBe(1);
    expect(summary.total).toBe(2);
  });

  it('treats unknown mutant statuses as excluded', () => {
    const summary = summarizeMutationReport({
      files: {
        'src/a.ts': {
          mutants: [{ status: 'Killed' }, { status: 'SomethingElse' }, { status: '' }],
        },
      },
    });
    expect(summary.total).toBe(1);
    expect(summary.score).toBe(100);
  });

  it('scores 100 when every counted mutant is killed', () => {
    const summary = summarizeMutationReport({
      files: { 'src/a.ts': { mutants: [{ status: 'Killed' }, { status: 'Timeout' }] } },
    });
    expect(summary.score).toBe(100);
  });

  it('returns score 0 and zero counts for null, empty, or invalid reports', () => {
    const zeros = { score: 0, killed: 0, timeout: 0, survived: 0, noCoverage: 0, total: 0, files: {} };
    expect(summarizeMutationReport(null)).toEqual(zeros);
    expect(summarizeMutationReport(undefined)).toEqual(zeros);
    expect(summarizeMutationReport('not a report')).toEqual(zeros);
    expect(summarizeMutationReport(42)).toEqual(zeros);
    expect(summarizeMutationReport({})).toEqual(zeros);
    expect(summarizeMutationReport({ files: {} })).toEqual(zeros);
    expect(summarizeMutationReport({ files: { 'src/a.ts': { mutants: [] } } })).toEqual(zeros);
  });

  it('does not count a file whose mutants are all excluded', () => {
    const summary = summarizeMutationReport({
      files: {
        'src/a.ts': { mutants: [{ status: 'CompileError' }, { status: 'Ignored' }] },
      },
    });
    expect(summary.total).toBe(0);
    expect(summary.score).toBe(0);
  });

  it('tolerates mutants with a missing status', () => {
    const summary = summarizeMutationReport({
      files: {
        'src/a.ts': { mutants: [{ status: 'Killed' }, {}, null] },
      },
    });
    expect(summary.killed).toBe(1);
    expect(summary.total).toBe(1);
    expect(summary.score).toBe(100);
  });
});

describe('judge', () => {
  async function setup(overrides: {
    provedTests?: string[];
    strykerExit?: number;
    strykerStdout?: string;
    strykerStderr?: string;
    writeReport?: boolean;
    report?: unknown;
    cfg?: Partial<Config>;
  } = {}) {
    const tempDir = await fs.mkdtemp(join(tmpdir(), `judge-test-${randomUUID()}`));
    const runsDir = join(tempDir, 'runs');
    const stateDir = join(tempDir, 'state');
    const runId = '2026-12-17T21-32-14.451Z';

    if (overrides.provedTests) {
      const provedDir = join(runsDir, runId, 'proved');
      await fs.mkdir(provedDir, { recursive: true });
      for (const name of overrides.provedTests) {
        await fs.writeFile(join(provedDir, name), `export const ${name.replace(/\W/g, '_')} = 1;\n`);
      }
    }

    const calls: { cmd: string; args: string[]; opts: ExecOptions }[] = [];
    const exec = vi.fn().mockImplementation(async (cmd: string, args: string[], opts: ExecOptions) => {
      calls.push({ cmd, args, opts });
      if (cmd.endsWith('stryker') && args[0] === 'run') {
        if (overrides.writeReport !== false) {
          const reportPath = join(opts.cwd, 'reports', 'mutation.json');
          await fs.mkdir(join(opts.cwd, 'reports'), { recursive: true });
          await fs.writeFile(reportPath, JSON.stringify(overrides.report ?? reportFixture()));
        }
        return execResult(
          overrides.strykerExit ?? 0,
          overrides.strykerStdout ?? 'done',
          overrides.strykerStderr ?? ''
        );
      }
      return okResult();
    }) as unknown as Exec;

    const worktreeOps: string[] = [];
    const git = {
      addWorktree: vi.fn().mockImplementation(async (path: string, ref: string) => {
        worktreeOps.push(`add:${path}:${ref}`);
        await fs.mkdir(path, { recursive: true });
      }),
      removeWorktree: vi.fn().mockImplementation(async (path: string) => {
        worktreeOps.push(`remove:${path}`);
      }),
    } as unknown as Git;

    const cfg = makeCfg({ runsDir, stateDir, ...overrides.cfg });
    const clock = () => new Date('2026-12-17T21-32-14.451Z');
    const cleanup = async () => {
      await fs.rm(tempDir, { recursive: true, force: true });
    };
    return { tempDir, runsDir, stateDir, runId, cfg, exec, git, worktreeOps, calls, clock, cleanup };
  }

  it('creates a fresh worktree at state/wt/judge from the base branch', async () => {
    const s = await setup();
    try {
      const result = await judge({ exec: s.exec, git: s.git, cfg: s.cfg }, { withProved: false });
      expect(s.git.addWorktree).toHaveBeenCalledWith(join(s.stateDir, 'wt', 'judge'), 'main');
      expect(s.git.removeWorktree).toHaveBeenCalledWith(join(s.stateDir, 'wt', 'judge'));
      // Stale worktree removal first, then add, then removal in finally.
      const addIdx = vi.mocked(s.git.addWorktree).mock.invocationCallOrder[0];
      const removeIdxs = vi.mocked(s.git.removeWorktree).mock.invocationCallOrder;
      expect(removeIdxs).toHaveLength(2);
      expect(removeIdxs[0]).toBeLessThan(addIdx);
      expect(addIdx).toBeLessThan(removeIdxs[1]);
      expect(result.total).toBeGreaterThan(0);
    } finally {
      await s.cleanup();
    }
  });

  it('writes stryker.config.json with the configured fields', async () => {
    const s = await setup({ cfg: { targetSrcGlob: 'lib' } });
    try {
      await judge({ exec: s.exec, git: s.git, cfg: s.cfg }, { withProved: false });
      const configPath = join(s.stateDir, 'wt', 'judge', 'stryker.config.json');
      const raw = await fs.readFile(configPath, 'utf8');
      expect(raw).toBeTruthy();
      const config = JSON.parse(raw);
      expect(config.testRunner).toBe('vitest');
      expect(config.plugins).toEqual(['@stryker-mutator/vitest-runner']);
      expect(config.mutate).toEqual(['lib/**/*.ts']);
      expect(config.reporters).toEqual(['json']);
      expect(config.jsonReporter.fileName).toBe('reports/mutation.json');
      expect(config.coverageAnalysis).toBe('perTest');
      expect(config.concurrency).toBe(4);
      expect(config.timeoutMS).toBe(10000);
      expect(config.tempDirName).toBe('.stryker-tmp');
    } finally {
      await s.cleanup();
    }
  });

  it('runs the configured stryker command in the worktree with a 30 minute timeout', async () => {
    const s = await setup();
    try {
      await judge({ exec: s.exec, git: s.git, cfg: s.cfg }, { withProved: false });
      const strykerCalls = s.calls.filter((c) => c.cmd.endsWith('stryker'));
      expect(strykerCalls).toHaveLength(1);
      expect(strykerCalls[0].cmd).toBe('/fake/stryker');
      expect(strykerCalls[0].args).toEqual(['run']);
      expect(strykerCalls[0].opts.cwd).toBe(join(s.stateDir, 'wt', 'judge'));
      expect(strykerCalls[0].opts.timeoutMs).toBe(30 * 60 * 1000);
    } finally {
      await s.cleanup();
    }
  });

  it('parses the report written by Stryker into the result', async () => {
    const s = await setup();
    try {
      const result = await judge({ exec: s.exec, git: s.git, cfg: s.cfg }, { withProved: false });
      expect(result.score).toBe(60); // 3 killed / (3 killed + 1 survived + 1 no coverage)
      expect(result.killed).toBe(3);
      expect(result.timeout).toBe(0);
      expect(result.survived).toBe(1);
      expect(result.noCoverage).toBe(1);
      expect(result.total).toBe(5);
      expect(result.files['src/a.ts']).toBe(60);
      expect(result.testsAdded).toBe(0);
      expect(typeof result.durationMs).toBe('number');
      expect(s.git.removeWorktree).toHaveBeenCalled();
    } finally {
      await s.cleanup();
    }
  });

  it('reports durationMs as elapsed time, not an epoch timestamp', async () => {
    const s = await setup();
    try {
      const readings = [1000, 4500];
      let i = 0;
      const clock = (): Date => new Date(readings[Math.min(i++, readings.length - 1)]);
      const result = await judge(
        { exec: s.exec, git: s.git, cfg: s.cfg, clock },
        { withProved: false }
      );
      expect(result.durationMs).toBe(3500);
    } finally {
      await s.cleanup();
    }
  });

  it('copies proved tests into the worktree and counts them when withProved and runId are set', async () => {
    const s = await setup({ provedTests: ['m1.test.ts', 'm2.test.ts'] });
    try {
      const result = await judge(
        { exec: s.exec, git: s.git, cfg: s.cfg, clock: s.clock },
        { runId: s.runId, withProved: true }
      );
      const dest = join(s.stateDir, 'wt', 'judge', 'test', 'saboteur', 'm1.test.ts');
      const dest2 = join(s.stateDir, 'wt', 'judge', 'test', 'saboteur', 'm2.test.ts');
      expect(await fs.readFile(dest, 'utf8')).toContain('export const m1_test_ts = 1;');
      expect(await fs.readFile(dest2, 'utf8')).toBeTruthy();
      expect(result.testsAdded).toBe(2);
    } finally {
      await s.cleanup();
    }
  });

  it('copies and counts only .test.ts files, skipping .diff artifacts in the proved dir', async () => {
    const s = await setup({ provedTests: ['a.test.ts', 'a.diff', 'b.test.ts'] });
    try {
      const result = await judge(
        { exec: s.exec, git: s.git, cfg: s.cfg },
        { runId: s.runId, withProved: true }
      );
      expect(result.testsAdded).toBe(2);
      const dest = join(s.stateDir, 'wt', 'judge', 'test', 'saboteur');
      const names = await fs.readdir(dest);
      expect(names.sort()).toEqual(['a.test.ts', 'b.test.ts']);
    } finally {
      await s.cleanup();
    }
  });

  it('does not copy proved tests when withProved is false', async () => {
    const s = await setup({ provedTests: ['m1.test.ts'] });
    try {
      const result = await judge({ exec: s.exec, git: s.git, cfg: s.cfg }, { withProved: false, runId: s.runId });
      expect(result.testsAdded).toBe(0);
      const dest = join(s.stateDir, 'wt', 'judge', 'test', 'saboteur');
      const exists = await fs
        .readdir(dest)
        .then(() => true)
        .catch(() => false);
      expect(exists).toBe(false);
    } finally {
      await s.cleanup();
    }
  });

  it('does not copy proved tests when runId is missing even with withProved', async () => {
    const s = await setup({ provedTests: ['m1.test.ts'] });
    try {
      const result = await judge({ exec: s.exec, git: s.git, cfg: s.cfg }, { withProved: true });
      expect(result.testsAdded).toBe(0);
    } finally {
      await s.cleanup();
    }
  });

  it('throws with the tail of the output when Stryker exits non-zero', async () => {
    const s = await setup({ strykerExit: 1, strykerStderr: 'boom: ' + 'x'.repeat(600) });
    try {
      const err = await judge({ exec: s.exec, git: s.git, cfg: s.cfg }, { withProved: false }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      const message = String((err as Error).message);
      expect(message).toContain('boom');
      expect(message.length).toBeLessThanOrEqual(700);
    } finally {
      await s.cleanup();
    }
  });

  it('throws when the mutation report is missing after a clean Stryker exit', async () => {
    const s = await setup({ writeReport: false, strykerStdout: 'succeeded silently' });
    try {
      const err = await judge({ exec: s.exec, git: s.git, cfg: s.cfg }, { withProved: false }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(String((err as Error).message)).toContain('succeeded silently');
    } finally {
      await s.cleanup();
    }
  });
});