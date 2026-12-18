import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runNight } from '../src/loop.js';
import { Config } from '../src/config.js';
import { Exec, ExecResult } from '../src/exec.js';
import { Git } from '../src/git.js';
import { Sonar } from '../src/sonar.js';
import { TirionRunner, TirionResult } from '../src/tirion.js';
import { CheckpointStore } from '../src/checkpoint.js';
import { MemoryStore } from '../src/memory.js';
import { RunLog } from '../src/runlog.js';
import { Ledger } from '../src/ledger.js';
import { Target } from '../src/agents/scout.js';
import { Mutant } from '../src/agents/saboteur.js';
import { Proof } from '../src/agents/prover.js';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

function createFakeDeps(overrides: Partial<{
  cfg: Partial<Config>;
  exec: Partial<Exec>;
  git: Partial<Git>;
  sonar: Partial<Sonar>;
  tirion: Partial<TirionRunner>;
  clock: () => Date;
  rng: () => number;
  checkpoints: CheckpointStore;
  memoryStore: MemoryStore;
  log: (runId: string) => RunLog;
  listSrcFiles: () => Promise<{ file: string; lines: number }[]>;
  stopSignal: { stopped: boolean };
  agents: any;
}> = {}) {
  const tempDir = join(tmpdir(), `saboteur-test-${randomUUID()}`);
  const runsDir = join(tempDir, 'runs');
  const stateDir = join(tempDir, 'state');

  const baseCfg: Config = {
    targetRepo: tempDir,
    targetSrcGlob: 'src',
    targetTestCmd: ['npx', 'vitest', 'run', '--reporter=dot'],
    targetBaseBranch: 'main',
    sonarUrl: 'https://sonarcloud.io',
    models: { saboteur: ['test-model'], hunter: ['test-model'] },
    maxRunUsd: 10,
    maxCycles: 10,
    maxHours: 1,
    hunterAttempts: 2,
    tirionBin: 'tirion',
    tirionTimeoutS: 60,
    publish: false,
    runsDir,
    stateDir,
    ...overrides.cfg,
  };

  const execResults: Map<string, ExecResult> = new Map();
  const baseExec: Exec = vi.fn().mockImplementation(async (cmd, args, opts) => {
    const key = `${cmd} ${args.join(' ')}`;
    if (execResults.has(key)) {
      return execResults.get(key)!;
    }
    return { code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 0 };
  }) as unknown as Exec;

  const worktrees = new Set<string>();
  const baseGit: Partial<Git> = {
    addWorktree: vi.fn().mockImplementation(async (path: string, ref: string) => {
      worktrees.add(path);
      await fs.mkdir(path, { recursive: true });
    }),
    removeWorktree: vi.fn().mockImplementation(async (path: string) => {
      worktrees.delete(path);
    }),
    diff: vi.fn().mockResolvedValue(''),
    resetHard: vi.fn().mockResolvedValue(undefined),
    applyPatch: vi.fn().mockResolvedValue(true),
    fixCommits: vi.fn().mockResolvedValue([]),
    showPatch: vi.fn().mockResolvedValue(''),
    headSha: vi.fn().mockResolvedValue('abc123'),
    dirtyPaths: vi.fn().mockResolvedValue([]),
    ...overrides.git,
  };

  const baseSonar: Partial<Sonar> = {
    issuesByFile: vi.fn().mockResolvedValue({}),
    ...overrides.sonar,
  };

  const baseTirion: Partial<TirionRunner> = vi.fn().mockResolvedValue({
    ok: true,
    text: '',
    costUsd: 0.01,
    exitCode: 0,
    attempts: [],
  }) as unknown as TirionRunner;

  let currentTime = new Date('2024-01-15T10:30:00Z');
  const baseClock = () => currentTime;

  const baseRng = () => 0.5;

  const checkpointFile = join(stateDir, 'checkpoint.json');
  const baseCheckpoints = new CheckpointStore(checkpointFile);

  const memoryFile = join(stateDir, 'memory.json');
  const baseMemoryStore = new MemoryStore(memoryFile);

  const runLogs = new Map<string, RunLog>();
  const baseLog = (runId: string) => {
    if (!runLogs.has(runId)) {
      runLogs.set(runId, new RunLog(runsDir, runId, baseClock));
    }
    return runLogs.get(runId)!;
  };

  const baseListSrcFiles = vi.fn().mockResolvedValue([
    { file: 'src/a.ts', lines: 10 },
    { file: 'src/b.ts', lines: 20 },
  ]);

  const baseStopSignal = { stopped: false };

  return {
    cfg: baseCfg,
    exec: baseExec as Exec,
    git: baseGit as Git,
    sonar: baseSonar as Sonar,
    tirion: baseTirion as TirionRunner,
    clock: baseClock,
    rng: baseRng,
    checkpoints: overrides.checkpoints ?? baseCheckpoints,
    memoryStore: baseMemoryStore,
    log: baseLog,
    listSrcFiles: baseListSrcFiles,
    stopSignal: baseStopSignal,
    agents: overrides.agents,
    tempDir,
    advanceTime: (ms: number) => { currentTime = new Date(currentTime.getTime() + ms); },
    setExecResult: (cmd: string, args: string[], result: ExecResult) => {
      execResults.set(`${cmd} ${args.join(' ')}`, result);
    },
  };
}

describe('runNight', () => {
  it('killed cycle - mutant killed by referee', async () => {
    const mutantId = 'abc123def4';
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: mutantId,
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new',
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'killed' as const, durationMs: 100, output: 'FAIL' }),
    };
    const deps = createFakeDeps({ agents, cfg: { maxCycles: 1 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.stats.killed).toBe(1);
    expect(checkpoint.stats.planted).toBe(1);
    expect(checkpoint.phase).toBe('done');
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('survived -> proved - mutant survives, hunt succeeds, prove passes', async () => {
    const mutantId = 'abc123def4';
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: mutantId,
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new',
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'survived' as const, durationMs: 100, output: 'PASS' }),
      hunt: vi.fn().mockResolvedValue({
        testPath: 'test/saboteur/abc123def4.test.ts',
        code: `import { describe, it, expect } from 'vitest';\nimport { foo } from '../../src/a';\n\ndescribe('test', () => {\n  it('works', () => { expect(foo()).toBe(1); });\n});`,
        costUsd: 0.01,
      }),
      prove: vi.fn().mockResolvedValue({
        passesOnMain: true,
        failsOnMutant: true,
        suiteGreenOnMain: true,
        mainOutput: '',
        mutantOutput: '',
      } as Proof),
      publish: vi.fn().mockResolvedValue({ skipped: 'PUBLISH not set' }),
    };
    const deps = createFakeDeps({ agents, cfg: { maxCycles: 1 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.stats.planted).toBe(1);
    expect(checkpoint.stats.survived).toBe(1);
    expect(checkpoint.stats.proved).toBe(1);
    expect(checkpoint.phase).toBe('done');
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('survived -> parked after hunterAttempts - all hunt attempts fail', async () => {
    const mutantId = 'abc123def4';
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: mutantId,
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new',
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'survived' as const, durationMs: 100, output: 'PASS' }),
      hunt: vi.fn().mockResolvedValue({ error: 'Hunter failed', costUsd: 0.01 }),
    };
    const deps = createFakeDeps({ agents, cfg: { hunterAttempts: 2, maxCycles: 1 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.stats.planted).toBe(1);
    expect(checkpoint.stats.survived).toBe(1);
    expect(checkpoint.stats.parked).toBe(1);
    expect(checkpoint.phase).toBe('done');
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('resume from a saved "hunt" checkpoint logs run_resumed', async () => {
    const mutantId = 'abc123def4';
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: mutantId,
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new',
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'survived' as const, durationMs: 100, output: 'PASS' }),
      hunt: vi.fn().mockResolvedValue({
        testPath: 'test/saboteur/abc123def4.test.ts',
        code: `import { describe, it, expect } from 'vitest';\nimport { foo } from '../../src/a';\n\ndescribe('test', () => {\n  it('works', () => { expect(foo()).toBe(1); });\n});`,
        costUsd: 0.01,
      }),
      prove: vi.fn().mockResolvedValue({
        passesOnMain: true,
        failsOnMutant: true,
        suiteGreenOnMain: true,
        mainOutput: '',
        mutantOutput: '',
      } as Proof),
      publish: vi.fn().mockResolvedValue({ skipped: 'PUBLISH not set' }),
    };

    // First run: create a checkpoint at hunt phase
    const deps1 = createFakeDeps({ agents });
    const checkpointFile = join(deps1.cfg.stateDir, 'checkpoint.json');
    await fs.mkdir(deps1.cfg.stateDir, { recursive: true });
    await fs.writeFile(checkpointFile, JSON.stringify({
      runId: '20240115-103000',
      startedAt: '2024-01-15T10:30:00.000Z',
      cycle: 1,
      phase: 'hunt',
      spentUsd: 0.02,
      current: {
        mutantId,
        file: 'src/a.ts',
        kind: 'synthetic',
        diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new',
        description: 'off-by-one error',
        attempts: 1,
      },
      stats: { planted: 1, killed: 0, survived: 0, proved: 0, parked: 0, prs: 0 },
    }, null, 2));

    // Second run: resume
    const deps2 = createFakeDeps({ agents, checkpoints: new CheckpointStore(checkpointFile) });
    const events: any[] = [];
    const originalLog = deps2.log;
    deps2.log = (runId: string) => {
      const log = originalLog(runId);
      const origAppend = log.append.bind(log);
      log.append = vi.fn().mockImplementation(async (cycle, type, data) => {
        events.push({ cycle, type, data });
        return origAppend(cycle, type, data);
      });
      return log;
    };

    const checkpoint = await runNight(deps2);

    expect(events.some(e => e.type === 'run_resumed')).toBe(true);
    expect(checkpoint.phase).toBe('done');
    
    await fs.rm(deps1.tempDir, { recursive: true, force: true });
    await fs.rm(deps2.tempDir, { recursive: true, force: true });
  });

  it('budget stop - stops when ledger cannot spend 0.05', async () => {
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: 'abc123def4',
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new',
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'survived' as const, durationMs: 100, output: 'PASS' }),
      hunt: vi.fn().mockResolvedValue({ error: 'Hunter failed', costUsd: 0.01 }),
    };
    const deps = createFakeDeps({ agents, cfg: { maxRunUsd: 0.04, hunterAttempts: 1 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    const events = await deps.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'budget_stop' && e.data.reason === 'budget_exhausted')).toBe(true);
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('stopSignal - stops when stopSignal.stopped is true', async () => {
    let cycles = 0;
    const agents = {
      scout: vi.fn().mockImplementation(async () => {
        cycles++;
        if (cycles === 2) {
          deps.stopSignal.stopped = true;
        }
        return { file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 };
      }),
      plantMutant: vi.fn().mockResolvedValue({
        id: 'abc123def4',
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new',
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'killed' as const, durationMs: 100, output: 'FAIL' }),
    };
    const deps = createFakeDeps({ agents, cfg: { maxCycles: 10 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    expect(cycles).toBe(2);
    const events = await deps.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'budget_stop' && e.data.reason === 'stop_signal')).toBe(true);
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('5 consecutive errors stop - stops after 5 consecutive cycle errors', async () => {
    const agents = {
      scout: vi.fn().mockRejectedValue(new Error('Scout failed')),
    };
    const deps = createFakeDeps({ agents, cfg: { maxCycles: 10 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    const events = await deps.log(checkpoint.runId).readAll();
    const errorEvents = events.filter(e => e.type === 'cycle_error');
    expect(errorEvents.length).toBe(5);
    expect(events.some(e => e.type === 'budget_stop' && e.data.reason === 'consecutive_errors')).toBe(true);
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('sandbox escape - new test/saboteur file cleaned, run continues', async () => {
    const mutantId = 'abc123def4';
    let callCount = 0;
    const diffTemplate = `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`;
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockImplementation(async () => {
        callCount++;
        return {
          id: mutantId + callCount,
          file: 'src/a.ts',
          kind: 'synthetic' as const,
          diff: diffTemplate,
          description: 'off-by-one error',
          costUsd: 0.01,
        } as Mutant;
      }),
      referee: vi.fn().mockResolvedValue({ verdict: 'killed' as const, durationMs: 100, output: 'FAIL' }),
    };
    const deps = createFakeDeps({ agents, cfg: { maxCycles: 2 } });
    
    // Override dirtyPaths to simulate sandbox escape on first cycle only
    // First call (initial capture) returns [], second call (after plantMutant in cycle 0) returns escaped file
    let callNum = 0;
    deps.git.dirtyPaths = vi.fn().mockImplementation(async () => {
      callNum++;
      if (callNum === 2) { // Second call = after plantMutant in cycle 0
        return ['test/saboteur/escaped.ts'];
      }
      return [];
    });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    // maxCycles: 2 runs cycles 0,1,2 (3 cycles), so final cycle = 3
    expect(checkpoint.cycle).toBe(3);
    const events = await deps.log(checkpoint.runId).readAll();
    const escapeEvents = events.filter(e => e.type === 'sandbox_escape');
    expect(escapeEvents.length).toBe(1);
    expect(escapeEvents[0].data.cleaned).toBe(true);
    expect(escapeEvents[0].data.paths).toContain('test/saboteur/escaped.ts');
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('sandbox escape - new file outside test/saboteur stops the run', async () => {
    const mutantId = 'abc123def4';
    const diffTemplate = `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`;
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: mutantId,
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: diffTemplate,
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'killed' as const, durationMs: 100, output: 'FAIL' }),
    };
    const deps = createFakeDeps({ agents, cfg: { maxCycles: 2 } });
    
    // Override dirtyPaths to simulate sandbox escape with file outside test/saboteur
    // First call (initial capture) returns [], second call (after plantMutant in cycle 0) returns evil file
    let callNum = 0;
    deps.git.dirtyPaths = vi.fn().mockImplementation(async () => {
      callNum++;
      if (callNum === 2) { // Second call = after plantMutant in cycle 0
        return ['src/evil.ts'];
      }
      return [];
    });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    // After early return from sandbox escape, checkpoint.cycle is 1 (the cycle that was running)
    expect(checkpoint.cycle).toBe(1);
    const events = await deps.log(checkpoint.runId).readAll();
    const escapeEvents = events.filter(e => e.type === 'sandbox_escape');
    expect(escapeEvents.length).toBe(1);
    expect(escapeEvents[0].data.paths).toContain('src/evil.ts');
    const finishEvents = events.filter(e => e.type === 'run_finished' && e.data.reason === 'sandbox_escape');
    expect(finishEvents.length).toBe(1);
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });
});