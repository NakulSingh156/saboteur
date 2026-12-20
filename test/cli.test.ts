import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { parseCommand, listSrcFiles, main, buildDeps } from '../src/cli.js';
import { mkdtemp, rm, writeFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { Config } from '../src/config.js';
import { Exec } from '../src/exec.js';
import { Git } from '../src/git.js';
import { Sonar } from '../src/sonar.js';
import { TirionRunner } from '../src/tirion.js';
import { CheckpointStore } from '../src/checkpoint.js';
import { MemoryStore } from '../src/memory.js';
import { RunLog, newRunId } from '../src/runlog.js';
import { LoopDeps } from '../src/loop.js';

const originalArgv = process.argv;
const originalConsoleLog = console.log;

function resetArgv(argv: string[]) {
  Object.defineProperty(process, 'argv', {
    value: ['node', 'cli.ts', ...argv],
    writable: true,
    configurable: true,
  });
}

describe('parseCommand', () => {
  it('parses night command', () => {
    const result = parseCommand(['night']);
    expect(result).toEqual({ cmd: 'night' });
  });

  it('parses report command without runId', () => {
    const result = parseCommand(['report']);
    expect(result).toEqual({ cmd: 'report', runId: undefined });
  });

  it('parses report command with runId', () => {
    const result = parseCommand(['report', '2024-01-15T10-30-00Z']);
    expect(result).toEqual({ cmd: 'report', runId: '2024-01-15T10-30-00Z' });
  });

  it('parses status command', () => {
    const result = parseCommand(['status']);
    expect(result).toEqual({ cmd: 'status' });
  });

  it('throws on unknown command', () => {
    expect(() => parseCommand(['unknown'])).toThrow('Unknown command: unknown');
  });

  it('throws on night with extra args', () => {
    expect(() => parseCommand(['night', 'extra'])).toThrow('night command does not accept arguments');
  });

  it('throws on report with too many args', () => {
    expect(() => parseCommand(['report', 'a', 'b'])).toThrow('report command accepts at most one argument');
  });

  it('throws on status with extra args', () => {
    expect(() => parseCommand(['status', 'extra'])).toThrow('status command does not accept arguments');
  });

  it('throws on empty argv', () => {
    expect(() => parseCommand([])).toThrow('No command provided');
  });

  it('parses chart command with runIds', () => {
    const result = parseCommand(['chart', 'run1', 'run2']);
    expect(result).toEqual({ cmd: 'chart', runIds: ['run1', 'run2'], labelOverrides: new Map() });
  });

  it('parses chart command with label overrides', () => {
    const result = parseCommand(['chart', 'run1=Custom Label', 'run2']);
    expect(result.cmd).toBe('chart');
    expect(result.runIds).toEqual(['run1', 'run2']);
    expect(result.labelOverrides?.get('run1')).toBe('Custom Label');
    expect(result.labelOverrides?.has('run2')).toBe(false);
  });

  it('parses chart command with multiple label overrides', () => {
    const result = parseCommand(['chart', 'run1=Label One', 'run2=Label Two']);
    expect(result.cmd).toBe('chart');
    expect(result.runIds).toEqual(['run1', 'run2']);
    expect(result.labelOverrides?.get('run1')).toBe('Label One');
    expect(result.labelOverrides?.get('run2')).toBe('Label Two');
  });

  it('plain runId keeps default (no override)', () => {
    const result = parseCommand(['chart', 'run1', 'run2=Override']);
    expect(result.runIds).toEqual(['run1', 'run2']);
    expect(result.labelOverrides?.has('run1')).toBe(false);
    expect(result.labelOverrides?.get('run2')).toBe('Override');
  });

  it('parses judge command without runId', () => {
    const result = parseCommand(['judge']);
    expect(result).toEqual({ cmd: 'judge', runId: undefined });
  });

  it('parses judge command with runId', () => {
    const result = parseCommand(['judge', '2024-01-15T10-30-00Z']);
    expect(result).toEqual({ cmd: 'judge', runId: '2024-01-15T10-30-00Z' });
  });

  it('throws on judge with too many args', () => {
    expect(() => parseCommand(['judge', 'a', 'b'])).toThrow('judge command accepts at most one argument');
  });
});

describe('listSrcFiles', () => {
  let tempDir: string;
  let srcDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'cli-test-'));
    srcDir = join(tempDir, 'src');
    await mkdir(srcDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('returns empty map for non-existent src directory', async () => {
    const result = await listSrcFiles(tempDir, 'nonexistent');
    expect(result.size).toBe(0);
  });

  it('finds .ts files and counts lines', async () => {
    await writeFile(join(srcDir, 'a.ts'), 'line1\nline2\nline3\n');
    await writeFile(join(srcDir, 'b.ts'), 'only one line\n');

    const result = await listSrcFiles(tempDir, 'src');
    expect(result.size).toBe(2);
    expect(result.get('src/a.ts')).toBe(4); // 3 lines + empty last line
    expect(result.get('src/b.ts')).toBe(2); // 1 line + empty last line
  });

  it('excludes .d.ts files', async () => {
    await writeFile(join(srcDir, 'main.ts'), 'export const x = 1;\n');
    await writeFile(join(srcDir, 'types.d.ts'), 'export type T = string;\n');

    const result = await listSrcFiles(tempDir, 'src');
    expect(result.size).toBe(1);
    expect(result.has('src/main.ts')).toBe(true);
    expect(result.has('src/types.d.ts')).toBe(false);
  });

  it('recurses into subdirectories', async () => {
    await mkdir(join(srcDir, 'sub'), { recursive: true });
    await writeFile(join(srcDir, 'root.ts'), 'root\n');
    await writeFile(join(srcDir, 'sub', 'nested.ts'), 'nested\nline2\n');

    const result = await listSrcFiles(tempDir, 'src');
    expect(result.size).toBe(2);
    expect(result.has('src/root.ts')).toBe(true);
    expect(result.has('src/sub/nested.ts')).toBe(true);
  });

  it('returns relative paths from root', async () => {
    await writeFile(join(srcDir, 'file.ts'), 'content\n');

    const result = await listSrcFiles(tempDir, 'src');
    for (const key of result.keys()) {
      expect(key).not.toContain(tempDir);
      expect(key).toMatch(/^src\//);
    }
  });
});

describe('main function', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('process.exit'); });
    resetArgv([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(process, 'argv', { value: originalArgv, writable: true, configurable: true });
  });

  it('runs status command with empty state dir', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'cli-test-status-'));
    const originalEnv = { ...process.env };
    process.env.STATE_DIR = join(tempDir, 'state');
    process.env.RUNS_DIR = join(tempDir, 'runs');
    process.env.TARGET_REPO = tempDir;
    try {
      resetArgv(['status']);
      await main();
      expect(console.log).toHaveBeenCalledWith('no run yet');
    } finally {
      process.env = originalEnv;
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('runs report command without runId exits with error', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'cli-test-report-'));
    const originalEnv = { ...process.env };
    process.env.STATE_DIR = join(tempDir, 'state');
    process.env.RUNS_DIR = join(tempDir, 'runs');
    process.env.TARGET_REPO = tempDir;
    try {
      resetArgv(['report']);
      await expect(main()).rejects.toThrow('process.exit');
      expect(console.error).toHaveBeenCalledWith('No runId provided and no checkpoint found');
    } finally {
      process.env = originalEnv;
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('runs status command with existing checkpoint', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'cli-test-status-checkpoint-'));
    const originalEnv = { ...process.env };
    process.env.STATE_DIR = join(tempDir, 'state');
    process.env.RUNS_DIR = join(tempDir, 'runs');
    process.env.TARGET_REPO = tempDir;
    try {
      // Create a checkpoint file
      const stateDir = join(tempDir, 'state');
      await mkdir(stateDir, { recursive: true });
      await writeFile(join(stateDir, 'checkpoint.json'), JSON.stringify({
        runId: 'test-run-123',
        cycle: 5,
        phase: 'hunt',
        spentUsd: 0.5,
        stats: { planted: 10, killed: 5, survived: 3, proved: 2, parked: 1, prs: 0 },
      }));
      resetArgv(['status']);
      await main();
      expect(console.log).toHaveBeenCalledWith(JSON.stringify({
        runId: 'test-run-123',
        cycle: 5,
        phase: 'hunt',
        spentUsd: 0.5,
        stats: { planted: 10, killed: 5, survived: 3, proved: 2, parked: 1, prs: 0 },
      }));
    } finally {
      process.env = originalEnv;
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('runs report command with runId', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'cli-test-report-runid-'));
    const originalEnv = { ...process.env };
    process.env.STATE_DIR = join(tempDir, 'state');
    process.env.RUNS_DIR = join(tempDir, 'runs');
    process.env.TARGET_REPO = tempDir;
    try {
      const runsDir = join(tempDir, 'runs', '2026-12-17T21-32-14.451Z');
      await mkdir(runsDir, { recursive: true });
      await writeFile(join(runsDir, 'events.jsonl'), JSON.stringify({ type: 'run_started', cycle: 0, data: {}, ts: new Date().toISOString() }) + '\n');
      const stateDir = join(tempDir, 'state');
      await mkdir(stateDir, { recursive: true });
      await writeFile(join(stateDir, 'memory.json'), JSON.stringify({ files: {}, blindSpots: [] }));
      resetArgv(['report', '2026-12-17T21-32-14.451Z']);
      await main();
      expect(console.log).toHaveBeenCalledWith(join(tempDir, 'runs', '2026-12-17T21-32-14.451Z', 'morning-report.md'));
    } finally {
      process.env = originalEnv;
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  describe('buildDeps', () => {
    it('builds deps with all components', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'cli-test-builddeps-'));
      const originalEnv = { ...process.env };
      process.env.STATE_DIR = join(tempDir, 'state');
      process.env.RUNS_DIR = join(tempDir, 'runs');
      process.env.TARGET_REPO = tempDir;
      process.env.SONAR_URL = 'https://sonar.io';
      process.env.TIRION_BIN = 'tirion';
      process.env.TARGET_SRC_DIR = 'src';
      process.env.TARGET_TEST_CMD = 'npx,vitest,run';
      process.env.TARGET_BASE_BRANCH = 'main';
      process.env.MAX_RUN_USD = '2';
      process.env.MAX_CYCLES = '50';
      process.env.MAX_HOURS = '8';
      process.env.HUNTER_ATTEMPTS = '2';
      process.env.TIRION_TIMEOUT_S = '600';
      process.env.PUBLISH = '0';
      try {
        const cfg = {
          targetRepo: tempDir,
          targetSrcGlob: 'src',
          targetTestCmd: ['npx', 'vitest', 'run'],
          targetBaseBranch: 'main',
          sonarUrl: 'https://sonar.io',
          sonarToken: undefined,
          models: { saboteur: ['m1'], hunter: ['m2'] },
          maxRunUsd: 2,
          maxCycles: 50,
          maxHours: 8,
          hunterAttempts: 2,
          tirionBin: 'tirion',
          tirionTimeoutS: 600,
          publish: false,
          runsDir: join(tempDir, 'runs'),
          stateDir: join(tempDir, 'state'),
        };
        const stopSignal = { stopped: false };
        const deps = await buildDeps(cfg, stopSignal);
        expect(deps.cfg).toBeDefined();
        expect(deps.exec).toBeDefined();
        expect(deps.git).toBeDefined();
        expect(deps.sonar).toBeDefined();
        expect(deps.tirion).toBeDefined();
        expect(deps.clock).toBeDefined();
        expect(deps.rng).toBeDefined();
        expect(deps.checkpoints).toBeDefined();
        expect(deps.memoryStore).toBeDefined();
        expect(deps.log).toBeDefined();
        expect(deps.listSrcFiles).toBeDefined();
        expect(deps.stopSignal).toBe(stopSignal);
      } finally {
        process.env = originalEnv;
        await rm(tempDir, { recursive: true, force: true });
      }
    });
  });

  describe('report command runId validation', () => {
    function mockExit() {
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => { throw new Error('process.exit'); }) as never);
      return exitSpy as unknown as ReturnType<typeof vi.fn>;
    }

    let tempDir: string;
    let runsDir: string;
    let escapeDir: string;
    const originalEnv = { ...process.env };

    beforeEach(async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'cli-test-report-validate-'));
      // escapeDir sits outside runsDir so a traversal like ../../ escapes the runs root
      escapeDir = join(tempDir, 'escape');
      runsDir = join(escapeDir, 'runs');
      process.env.STATE_DIR = join(tempDir, 'state');
      process.env.RUNS_DIR = runsDir;
      process.env.TARGET_REPO = tempDir;
    });

    afterEach(async () => {
      process.env = originalEnv;
      await rm(tempDir, { recursive: true, force: true });
    });

    async function latestReportPath(): Promise<string | null> {
      try {
        await readFile(join(runsDir, 'latest-report.md'));
        return join(runsDir, 'latest-report.md');
      } catch {
        return null;
      }
    }

    it('rejects a runId containing a forward slash and writes nothing', async () => {
      const exitSpy = mockExit();
      try {
        resetArgv(['report', '../../etc']);
        await expect(main()).rejects.toThrow('process.exit');
        expect(exitSpy).toHaveBeenCalledWith(expect.any(Number));
        expect(Number(exitSpy.mock.calls[0][0])).not.toBe(0);
        expect(console.error).toHaveBeenCalled();
        // Nothing may be written anywhere: no morning-report.md, no latest-report.md,
        // no .tmp leftovers, and no report outside RUNS_DIR (e.g. the escape dir).
        const written: string[] = [];
        for (const dir of [runsDir, escapeDir]) {
          try {
            written.push(...await readdir(dir));
          } catch {
            // directory not created: nothing written there
          }
        }
        expect(written.some((f) => f.includes('report'))).toBe(false);
        expect(await latestReportPath()).toBeNull();
      } finally {
        exitSpy.mockRestore();
      }
    });

    it('rejects a runId containing a backslash and writes nothing', async () => {
      const exitSpy = mockExit();
      try {
        resetArgv(['report', '..\\..\\etc']);
        await expect(main()).rejects.toThrow('process.exit');
        expect(exitSpy).toHaveBeenCalledWith(expect.any(Number));
        expect(Number(exitSpy.mock.calls[0][0])).not.toBe(0);
        expect(console.error).toHaveBeenCalled();
        expect(await latestReportPath()).toBeNull();
      } finally {
        exitSpy.mockRestore();
      }
    });

    it('rejects a runId containing a dot-dot segment and writes nothing', async () => {
      const exitSpy = mockExit();
      try {
        resetArgv(['report', '..']);
        await expect(main()).rejects.toThrow('process.exit');
        expect(exitSpy).toHaveBeenCalledWith(expect.any(Number));
        expect(Number(exitSpy.mock.calls[0][0])).not.toBe(0);
        expect(console.error).toHaveBeenCalled();
        expect(await latestReportPath()).toBeNull();
      } finally {
        exitSpy.mockRestore();
      }
    });

    it('rejects a runId that does not match the newRunId timestamp format even without traversal characters', async () => {
      const exitSpy = mockExit();
      try {
        // 'latest' is a plausible typo: no slashes, no dots, but not a valid runId.
        // It must be rejected as a format error, not silently treated as an empty run.
        resetArgv(['report', 'latest']);
        await expect(main()).rejects.toThrow('process.exit');
        expect(exitSpy).toHaveBeenCalledWith(expect.any(Number));
        expect(Number(exitSpy.mock.calls[0][0])).not.toBe(0);
        expect(console.error).toHaveBeenCalled();
        expect(await latestReportPath()).toBeNull();
      } finally {
        exitSpy.mockRestore();
      }
    });

    it('rejects an invalid runId for judge and writes nothing', async () => {
      const exitSpy = mockExit();
      try {
        resetArgv(['judge', 'latest']);
        await expect(main()).rejects.toThrow('process.exit');
        expect(exitSpy).toHaveBeenCalledWith(expect.any(Number));
        expect(Number(exitSpy.mock.calls[0][0])).not.toBe(0);
        expect(console.error).toHaveBeenCalled();
        const written: string[] = [];
        try {
          written.push(...await readdir(runsDir));
        } catch {
          // directory not created: nothing written there
        }
        expect(written.some((f) => f.includes('judge'))).toBe(false);
      } finally {
        exitSpy.mockRestore();
      }
    });

    it('does not overwrite latest-report.md with an empty report for a run with no events', async () => {
      const exitSpy = mockExit();
      const runId = newRunId();
      try {
        // A previous night left a real latest report behind.
        await mkdir(runsDir, { recursive: true });
        const previousContent = '# previous report\n';
        await writeFile(join(runsDir, 'latest-report.md'), previousContent);
        // The requested runId is valid in shape but has no events at all (typo/unknown id).
        resetArgv(['report', runId]);
        await expect(main()).rejects.toThrow('process.exit');
        expect(exitSpy).toHaveBeenCalledWith(expect.any(Number));
        expect(Number(exitSpy.mock.calls[0][0])).not.toBe(0);
        expect(console.error).toHaveBeenCalled();
        expect(String((console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => c[0]).join('\n'))).toContain(runId);
        // The old report must survive untouched: no empty "0 silent ways" overwrite.
        expect(await readFile(join(runsDir, 'latest-report.md'), 'utf8')).toBe(previousContent);
        const morningWritten = await readFile(join(runsDir, runId, 'morning-report.md'), 'utf8').then((s) => s).catch(() => null);
        expect(morningWritten).toBe(null);
      } finally {
        exitSpy.mockRestore();
      }
    });
  });
});