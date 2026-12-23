import { describe, it, expect, vi, afterEach } from 'vitest';
import { runNight, AgentDeps } from '../src/loop.js';
import { Config } from '../src/config.js';
import { Exec, ExecResult } from '../src/exec.js';
import { Git } from '../src/git.js';
import { Sonar } from '../src/sonar.js';
import { TirionRunner, TirionResult } from '../src/tirion.js';
import { Checkpoint, CheckpointStore, freshCheckpoint } from '../src/checkpoint.js';
import { MemoryStore } from '../src/memory.js';
import { RunLog } from '../src/runlog.js';
import { Mutant } from '../src/agents/saboteur.js';
import { Proof } from '../src/agents/prover.js';
import { promises as fs } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

const createTirionMock = (result: TirionResult): TirionRunner => {
  return vi.fn().mockResolvedValue(result) as unknown as TirionRunner;
};

const createGitMock = (overrides: Partial<Git> = {}): Git => {
  return {
    addWorktree: vi.fn().mockImplementation(async (path: string, ref: string) => {
      await fs.mkdir(path, { recursive: true });
    }),
    removeWorktree: vi.fn().mockImplementation(async (path: string) => {}),
    diff: vi.fn().mockResolvedValue(''),
    resetHard: vi.fn().mockResolvedValue(undefined),
    uncommit: vi.fn().mockResolvedValue(undefined),
    applyPatch: vi.fn().mockResolvedValue(true),
    fixCommits: vi.fn().mockResolvedValue([]),
    showPatch: vi.fn().mockResolvedValue(''),
    headSha: vi.fn().mockResolvedValue('abc123'),
    dirtyPaths: vi.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as Git;
};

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
    uncommit: vi.fn().mockResolvedValue(undefined),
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
  const clock = overrides.clock ?? baseClock;

  const baseRng = () => 0.5;
  const rng = overrides.rng ?? baseRng;

  const checkpointFile = join(stateDir, 'checkpoint.json');
  const baseCheckpoints = new CheckpointStore(checkpointFile);
  const checkpoints = overrides.checkpoints ?? baseCheckpoints;

  const memoryFile = join(stateDir, 'memory.json');
  const baseMemoryStore = new MemoryStore(memoryFile);
  const memoryStore = overrides.memoryStore ?? baseMemoryStore;

  const runLogs = new Map<string, RunLog>();
  const baseLog = (runId: string) => {
    if (!runLogs.has(runId)) {
      runLogs.set(runId, new RunLog(runsDir, runId, clock));
    }
    return runLogs.get(runId)!;
  };
  const log = overrides.log ?? baseLog;

  const baseListSrcFiles = vi.fn().mockResolvedValue([
    { file: 'src/a.ts', lines: 10 },
    { file: 'src/b.ts', lines: 20 },
  ]);
  const listSrcFiles = overrides.listSrcFiles ?? baseListSrcFiles;

  const baseStopSignal = { stopped: false };
  const stopSignal = overrides.stopSignal ?? baseStopSignal;

  return {
    cfg: baseCfg,
    exec: baseExec as Exec,
    git: baseGit as Git,
    sonar: baseSonar as Sonar,
    tirion: baseTirion as TirionRunner,
    clock,
    rng,
    checkpoints,
    memoryStore,
    log,
    listSrcFiles,
    stopSignal,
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
    const memory = await deps.memoryStore.load();
    expect(memory.files['src/a.ts']).toBeDefined();
    expect(memory.files['src/a.ts'].planted).toBe(1);
    expect(memory.files['src/a.ts'].survived).toBe(1);
    expect(memory.files['src/a.ts'].proved).toBe(1);
    expect(memory.files['src/a.ts'].killed).toBe(0);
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

  // ---- GitHub issue #3: resuming a 'prove'/'publish' checkpoint must restore
  // the hunter's untracked test file (resetWorktrees removes the worktrees,
  // deleting <mainWt>/<testPath>) and a failed re-proof on 'publish' resume
  // must not publish.

  const issue3Diff = '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new';
  const issue3TestPath = 'test/saboteur/abc123def4.test.ts';
  const issue3TestCode = "import { describe, it, expect } from 'vitest';\nimport { foo } from '../../src/a';\n\ndescribe('test', () => {\n  it('works', () => { expect(foo()).toBe(1); });\n});";

  // Build a checkpoint file that simulates a hunter having already written its
  // test file into the main worktree, then resume.
  async function createIssue3Resume(phase: 'prove' | 'publish', deps: ReturnType<typeof createFakeDeps>) {
    const stateDir = deps.cfg.stateDir;
    const mainWt = join(stateDir, 'wt', 'main');
    await fs.mkdir(join(mainWt, dirname(issue3TestPath)), { recursive: true });
    await fs.writeFile(join(mainWt, issue3TestPath), issue3TestCode);
    const checkpointFile = join(stateDir, 'checkpoint.json');
    await fs.writeFile(checkpointFile, JSON.stringify({
      runId: '20240115-103000',
      startedAt: '2024-01-15T10:30:00.000Z',
      cycle: 1,
      phase,
      spentUsd: 0.02,
      current: {
        mutantId: 'abc123def4',
        file: 'src/a.ts',
        kind: 'synthetic',
        diff: issue3Diff,
        description: 'off-by-one error',
        testPath: issue3TestPath,
        testCode: issue3TestCode,
        attempts: 1,
      },
      stats: { planted: 1, killed: 0, survived: 1, proved: 0, parked: 0, prs: 0 },
    }, null, 2));
    return checkpointFile;
  }

  it('issue #3: resume at prove phase restores the test file before prove() runs', async () => {
    let proveSawFile: { exists: boolean; content: string | null } | undefined;
    const prove = vi.fn().mockImplementation(async (_deps: any, mainWt: string, _m: Mutant, testPath: string) => {
      const p = join(mainWt, testPath);
      let exists = true;
      let content: string | null = null;
      try {
        content = await fs.readFile(p, 'utf8');
      } catch {
        exists = false;
      }
      proveSawFile = { exists, content };
      return { passesOnMain: true, failsOnMutant: true, suiteGreenOnMain: true, mainOutput: '', mutantOutput: '' } as Proof;
    });
    const publish = vi.fn().mockResolvedValue({ skipped: 'PUBLISH not set' });
    const agents = { prove, publish };

    const deps1 = createFakeDeps({ agents, cfg: { maxCycles: 1 } });
    const checkpointFile = await createIssue3Resume('prove', deps1);
    const deps2 = createFakeDeps({ agents, checkpoints: new CheckpointStore(checkpointFile), cfg: { maxCycles: 1 } });

    const checkpoint = await runNight(deps2);

    expect(checkpoint.phase).toBe('done');
    expect(prove).toHaveBeenCalledTimes(1);
    // The hunter's untracked test file must be restored after resetWorktrees
    // deleted the worktree, before prove() is called.
    expect(proveSawFile?.exists).toBe(true);
    expect(proveSawFile?.content).toBe(issue3TestCode);
    await fs.rm(deps1.tempDir, { recursive: true, force: true });
    await fs.rm(deps2.tempDir, { recursive: true, force: true });
  });

  it('issue #3: resume at publish phase restores the test file before prove()/publish() run', async () => {
    let proveSawFile: { exists: boolean; content: string | null } | undefined;
    const prove = vi.fn().mockImplementation(async (_deps: any, mainWt: string, _m: Mutant, testPath: string) => {
      const p = join(mainWt, testPath);
      let exists = true;
      let content: string | null = null;
      try {
        content = await fs.readFile(p, 'utf8');
      } catch {
        exists = false;
      }
      proveSawFile = { exists, content };
      return { passesOnMain: true, failsOnMutant: true, suiteGreenOnMain: true, mainOutput: '', mutantOutput: '' } as Proof;
    });
    const publish = vi.fn().mockResolvedValue({ skipped: 'PUBLISH not set' });
    const agents = { prove, publish };

    const deps1 = createFakeDeps({ agents, cfg: { maxCycles: 1 } });
    const checkpointFile = await createIssue3Resume('publish', deps1);
    const deps2 = createFakeDeps({ agents, checkpoints: new CheckpointStore(checkpointFile), cfg: { maxCycles: 1 } });

    const checkpoint = await runNight(deps2);

    expect(checkpoint.phase).toBe('done');
    expect(publish).toHaveBeenCalledTimes(1);
    expect(proveSawFile?.exists).toBe(true);
    expect(proveSawFile?.content).toBe(issue3TestCode);
    await fs.rm(deps1.tempDir, { recursive: true, force: true });
    await fs.rm(deps2.tempDir, { recursive: true, force: true });
  });

  it('issue #3: resume at publish with a failing re-proof does not publish and parks the mutant', async () => {
    const prove = vi.fn().mockResolvedValue({
      passesOnMain: false,
      failsOnMutant: false,
      suiteGreenOnMain: true,
      mainOutput: 'boom',
      mutantOutput: 'boom',
    } as Proof);
    const publish = vi.fn().mockResolvedValue({ skipped: 'PUBLISH not set' });
    const agents = { prove, publish };

    const deps1 = createFakeDeps({ agents, cfg: { maxCycles: 1 } });
    const checkpointFile = await createIssue3Resume('publish', deps1);
    const deps2 = createFakeDeps({ agents, checkpoints: new CheckpointStore(checkpointFile), cfg: { maxCycles: 1 } });

    const checkpoint = await runNight(deps2);

    expect(checkpoint.phase).toBe('done');
    // The re-run proof failed: publish() must NOT be called.
    expect(publish).not.toHaveBeenCalled();
    // The mutant is parked and the failure is logged.
    expect(checkpoint.stats.parked).toBe(1);
    const events = await deps2.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'mutant_parked' || e.type === 'test_failed_proof')).toBe(true);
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

    // Graceful stop (GitHub issue #2): the loop stops at the signal, logs a
    // dedicated run_stopped event, and saves a resumable checkpoint instead
    // of finalizing the run.
    expect(cycles).toBe(2);
    expect(checkpoint.phase).not.toBe('done');
    const savedCheckpoint = await deps.checkpoints.load();
    expect(savedCheckpoint).toBeDefined();
    expect(savedCheckpoint!.phase).not.toBe('done');
    const events = await deps.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'run_stopped' && e.data.reason === 'stop_signal')).toBe(true);
    expect(events.some(e => e.type === 'budget_stop' && e.data.reason === 'stop_signal')).toBe(false);
    expect(events.some(e => e.type === 'run_finished')).toBe(false);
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

  it('backoff after 3 consecutive tirion failures', async () => {
    let tirionCallCount = 0;
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockImplementation(async () => {
        tirionCallCount++;
        return { rejected: 'tirion failed: provider lost', costUsd: 0.01 };
      }),
    };
    // Provide 3 models to exhaust
    const deps = createFakeDeps({ 
      agents, 
      cfg: { 
        maxCycles: 10, 
        models: { saboteur: ['model1', 'model2', 'model3'], hunter: ['hunter'] }
      }
    });
    // Add fake sleep function that resolves immediately
    (deps as any).sleep = vi.fn().mockResolvedValue(undefined);

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    // sleep should have been called with 300000ms
    expect((deps as any).sleep).toHaveBeenCalledWith(300000);
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('resurrection rejection adds sha to memory.deadCommits', async () => {
    const { dirname } = await import('node:path');
    const memoryFile = join(tmpdir(), `saboteur-mem-${randomUUID()}`, 'memory.json');
    await fs.mkdir(dirname(memoryFile), { recursive: true });
    const memoryStore = new MemoryStore(memoryFile);
    
    const mockGit = createGitMock({
      showPatch: vi.fn().mockResolvedValue("patch"),
      applyPatch: vi.fn().mockResolvedValue(false),
      resetHard: vi.fn().mockResolvedValue(undefined),
    });
    const mockTirion = createTirionMock({ ok: true, text: "", costUsd: 0, exitCode: 0, attempts: [] });
    
    const agents = {
      scout: vi.fn().mockResolvedValue({ 
        file: 'src/a.ts', 
        kind: 'resurrection' as const, 
        reason: 'test', 
        score: 1,
        commit: { sha: 'deadbeef123', subject: 'fix off-by-one' }
      }),
    };
    const deps = createFakeDeps({ agents, cfg: { maxCycles: 1 }, memoryStore, git: mockGit, tirion: mockTirion });

    await runNight(deps);

    const memory = await memoryStore.load();
    expect(memory.deadCommits).toContain('deadbeef123');
    await fs.rm(dirname(memoryFile), { recursive: true, force: true });
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('after a cycle with a resurrection target, a freshly loaded memory contains the sha in usedCommits once', async () => {
    const { dirname } = await import('node:path');
    const memoryFile = join(tmpdir(), `saboteur-mem-${randomUUID()}`, 'memory.json');
    await fs.mkdir(dirname(memoryFile), { recursive: true });
    const memoryStore = new MemoryStore(memoryFile);

    const mockGit = createGitMock({
      showPatch: vi.fn().mockResolvedValue("patch"),
      applyPatch: vi.fn().mockResolvedValue(true),
      resetHard: vi.fn().mockResolvedValue(undefined),
    });
    const mockTirion = createTirionMock({ ok: true, text: "", costUsd: 0, exitCode: 0, attempts: [] });

    const agents = {
      scout: vi.fn().mockResolvedValue({ 
        file: 'src/a.ts', 
        kind: 'resurrection' as const, 
        reason: 'test', 
        score: 1,
        commit: { sha: 'resurrectsha999', subject: 'fix bug' }
      }),
      plantMutant: vi.fn().mockResolvedValue({
        id: 'abc123def4',
        file: 'src/a.ts',
        kind: 'resurrection' as const,
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'bug fix',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'killed' as const, durationMs: 100, output: 'FAIL' }),
    };
    const deps = createFakeDeps({ agents, cfg: { maxCycles: 1 }, memoryStore, git: mockGit, tirion: mockTirion });

    await runNight(deps);

    const memory = await memoryStore.load();
    expect(memory.usedCommits).toContain('resurrectsha999');
    expect(memory.usedCommits?.filter(s => s === 'resurrectsha999').length).toBe(1);
    await fs.rm(dirname(memoryFile), { recursive: true, force: true });
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('time_stop from old checkpoint.startedAt', async () => {
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: 'abc123def4',
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'killed' as const, durationMs: 100, output: 'FAIL' }),
    };
    // Create checkpoint with old startedAt (10 hours ago)
    const { dirname } = await import('node:path');
    const checkpointFile = join(tmpdir(), `saboteur-cp-${randomUUID()}`, 'checkpoint.json');
    await fs.mkdir(dirname(checkpointFile), { recursive: true });
    const oldTime = new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString();
    await fs.writeFile(checkpointFile, JSON.stringify({
      runId: 'old-run',
      startedAt: oldTime,
      cycle: 0,
      phase: 'scout',
      spentUsd: 0,
      stats: { planted: 0, killed: 0, survived: 0, proved: 0, parked: 0, prs: 0 },
    }, null, 2));

    const checkpoints = new CheckpointStore(checkpointFile);
    let clockTime = new Date();
    const runLogs = new Map<string, RunLog>();
    const testLog = (runId: string) => {
      if (!runLogs.has(runId)) {
        runLogs.set(runId, new RunLog(join(tmpdir(), 'runs'), runId, () => clockTime));
      }
      return runLogs.get(runId)!;
    };
    const deps = createFakeDeps({ 
      agents, 
      checkpoints, 
      cfg: { maxCycles: 10, maxHours: 8 }, 
      clock: () => clockTime,
      log: testLog
    });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    const events = await deps.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'time_stop' && e.data.reason === 'max_hours')).toBe(true);
    await fs.rm(dirname(checkpointFile), { recursive: true, force: true });
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('resume from prove phase then test_proved', async () => {
    const mutantId = 'abc123def4';
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: mutantId,
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'survived' as const, durationMs: 100, output: 'PASS' }),
      hunt: vi.fn().mockResolvedValue({
        testPath: 'test/saboteur/abc123def4.test.ts',
        code: `import { describe, it, expect } from 'vitest';
import { foo } from '../../src/a';

describe('test', () => {
  it('works', () => { expect(foo()).toBe(1); });
});`,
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

    // Create checkpoint at prove phase
    const { dirname } = await import('node:path');
    const checkpointFile = join(tmpdir(), `saboteur-cp-${randomUUID()}`, 'checkpoint.json');
    await fs.mkdir(dirname(checkpointFile), { recursive: true });
    await fs.writeFile(checkpointFile, JSON.stringify({
      runId: 'resume-prove',
      startedAt: new Date().toISOString(),
      cycle: 1,
      phase: 'prove',
      spentUsd: 0.02,
      current: {
        mutantId,
        file: 'src/a.ts',
        kind: 'synthetic',
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'off-by-one error',
        attempts: 1,
        testPath: 'test/saboteur/abc123def4.test.ts',
        testCode: `import { describe, it, expect } from 'vitest';
import { foo } from '../../src/a';

describe('test', () => {
  it('works', () => { expect(foo()).toBe(1); });
});`,
      },
      stats: { planted: 1, killed: 0, survived: 1, proved: 0, parked: 0, prs: 0 },
    }, null, 2));

    const checkpoints = new CheckpointStore(checkpointFile);
    const deps = createFakeDeps({ agents, checkpoints, cfg: { maxCycles: 1 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    expect(checkpoint.stats.proved).toBe(1);
    expect(checkpoint.cycle).toBeGreaterThan(1);
    const events = await deps.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'run_resumed' && e.data.phase === 'prove')).toBe(true);
    expect(events.some(e => e.type === 'test_proved')).toBe(true);
    await fs.rm(dirname(checkpointFile), { recursive: true, force: true });
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('resume from publish phase', async () => {
    const mutantId = 'abc123def4';
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: mutantId,
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'survived' as const, durationMs: 100, output: 'PASS' }),
      hunt: vi.fn().mockResolvedValue({
        testPath: 'test/saboteur/abc123def4.test.ts',
        code: `import { describe, it, expect } from 'vitest';
import { foo } from '../../src/a';

describe('test', () => {
  it('works', () => { expect(foo()).toBe(1); });
});`,
        costUsd: 0.01,
      }),
      prove: vi.fn().mockResolvedValue({
        passesOnMain: true,
        failsOnMutant: true,
        suiteGreenOnMain: true,
        mainOutput: '',
        mutantOutput: '',
      } as Proof),
      publish: vi.fn().mockResolvedValue({ url: 'https://github.com/test/pr/1' }),
    };

    // Create checkpoint at publish phase
    const { dirname } = await import('node:path');
    const checkpointFile = join(tmpdir(), `saboteur-cp-${randomUUID()}`, 'checkpoint.json');
    await fs.mkdir(dirname(checkpointFile), { recursive: true });
    await fs.writeFile(checkpointFile, JSON.stringify({
      runId: 'resume-publish',
      startedAt: new Date().toISOString(),
      cycle: 1,
      phase: 'publish',
      spentUsd: 0.02,
      current: {
        mutantId,
        file: 'src/a.ts',
        kind: 'synthetic',
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'off-by-one error',
        attempts: 1,
        testPath: 'test/saboteur/abc123def4.test.ts',
        testCode: `import { describe, it, expect } from 'vitest';
import { foo } from '../../src/a';

describe('test', () => {
  it('works', () => { expect(foo()).toBe(1); });
});`,
      },
      stats: { planted: 1, killed: 0, survived: 1, proved: 1, parked: 0, prs: 0 },
    }, null, 2));

    const checkpoints = new CheckpointStore(checkpointFile);
    const deps = createFakeDeps({ agents, checkpoints, cfg: { maxCycles: 1 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    expect(checkpoint.stats.prs).toBe(1);
    expect(checkpoint.cycle).toBe(2);
    const events = await deps.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'run_resumed' && e.data.phase === 'publish')).toBe(true);
    expect(events.some(e => e.type === 'pr_opened')).toBe(true);
    await fs.rm(dirname(checkpointFile), { recursive: true, force: true });
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('failed proof then re-hunt then test_proved', async () => {
    let huntCallCount = 0;
    let proveCallCount = 0;
    const mutantId = 'abc123def4';
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: mutantId,
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'survived' as const, durationMs: 100, output: 'PASS' }),
      hunt: vi.fn().mockImplementation(async () => {
        huntCallCount++;
        if (huntCallCount === 1) {
          return { error: 'Hunter failed first attempt', costUsd: 0.01 };
        }
        return {
          testPath: 'test/saboteur/abc123def4.test.ts',
          code: `import { describe, it, expect } from 'vitest';
import { foo } from '../../src/a';

describe('test', () => {
  it('works', () => { expect(foo()).toBe(1); });
});`,
          costUsd: 0.01,
        };
      }),
      prove: vi.fn().mockImplementation(async () => {
        proveCallCount++;
        if (proveCallCount === 1) {
          // First proof fails - test doesn't fail on mutant
          return {
            passesOnMain: true,
            failsOnMutant: false,
            suiteGreenOnMain: true,
            mainOutput: 'PASS',
            mutantOutput: 'PASS',
          } as Proof;
        }
        // Second proof succeeds
        return {
          passesOnMain: true,
          failsOnMutant: true,
          suiteGreenOnMain: true,
          mainOutput: 'PASS',
          mutantOutput: 'FAIL',
        } as Proof;
      }),
      publish: vi.fn().mockResolvedValue({ skipped: 'PUBLISH not set' }),
    };
    const deps = createFakeDeps({ agents, cfg: { hunterAttempts: 3, maxCycles: 1 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    expect(checkpoint.stats.proved).toBe(1);
    expect(checkpoint.cycle).toBe(2);
    expect(huntCallCount).toBe(3);
    expect(proveCallCount).toBe(2);
    const events = await deps.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'test_failed_proof')).toBe(true);
    expect(events.some(e => e.type === 'test_proved')).toBe(true);
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('referee broken verdict resets worktrees and continues', async () => {
    let cycleCount = 0;
    const agents = {
      scout: vi.fn().mockImplementation(async () => {
        cycleCount++;
        return { file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 };
      }),
      plantMutant: vi.fn().mockImplementation(async () => {
        if (cycleCount === 1) {
          return { rejected: 'broken', costUsd: 0.01 };
        }
        return {
          id: 'abc123def4',
          file: 'src/a.ts',
          kind: 'synthetic' as const,
          diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
          description: 'off-by-one error',
          costUsd: 0.01,
        } as Mutant;
      }),
      referee: vi.fn().mockImplementation(async () => {
        if (cycleCount === 1) {
          return { verdict: 'broken' as const, durationMs: 100, output: 'SyntaxError' };
        }
        return { verdict: 'killed' as const, durationMs: 100, output: 'FAIL' };
      }),
    };
    const deps = createFakeDeps({ agents, cfg: { maxCycles: 2 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    expect(checkpoint.stats.killed).toBe(1);
    expect(cycleCount).toBe(2);
    const events = await deps.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'mutant_rejected' && e.data.reason === 'broken')).toBe(true);
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('resume from sabotage phase re-runs referee', async () => {
    const mutantId = 'abc123def4';
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: mutantId,
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'killed' as const, durationMs: 100, output: 'FAIL' }),
    };

    // Create checkpoint at sabotage phase
    const { dirname } = await import('node:path');
    const checkpointFile = join(tmpdir(), `saboteur-cp-${randomUUID()}`, 'checkpoint.json');
    await fs.mkdir(dirname(checkpointFile), { recursive: true });
    await fs.writeFile(checkpointFile, JSON.stringify({
      runId: 'resume-sabotage',
      startedAt: new Date().toISOString(),
      cycle: 1,
      phase: 'sabotage',
      spentUsd: 0.01,
      current: {
        mutantId,
        file: 'src/a.ts',
        kind: 'synthetic',
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'off-by-one error',
        attempts: 0,
      },
      stats: { planted: 0, killed: 0, survived: 0, proved: 0, parked: 0, prs: 0 },
    }, null, 2));

    const checkpoints = new CheckpointStore(checkpointFile);
    const deps = createFakeDeps({ agents, checkpoints, cfg: { maxCycles: 1 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    expect(checkpoint.stats.killed).toBe(1);
    expect(checkpoint.cycle).toBe(2);
    const events = await deps.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'run_resumed' && e.data.phase === 'sabotage')).toBe(true);
    expect(events.some(e => e.type === 'mutant_killed')).toBe(true);
    await fs.rm(dirname(checkpointFile), { recursive: true, force: true });
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  describe('restart while the Saboteur is still planting', () => {
    type SavedTarget = NonNullable<Checkpoint['current']>;

    // A night that was cut off after the Scout chose, before a bug was planted.
    async function interruptedNight(current: Pick<SavedTarget, 'file' | 'kind' | 'description' | 'commit'>, plantMutant: AgentDeps['plantMutant']) {
      const dir = await fs.mkdtemp(join(tmpdir(), 'saboteur-cp-'));
      const checkpoints = new CheckpointStore(join(dir, 'checkpoint.json'));
      await checkpoints.save({
        ...freshCheckpoint('resume-planting', new Date('2024-01-15T10:00:00Z')),
        phase: 'sabotage',
        current: { ...current, mutantId: '', attempts: 0 },
      });
      const agents = {
        scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
        plantMutant: vi.fn(plantMutant),
        referee: vi.fn().mockResolvedValue({ verdict: 'killed' as const, durationMs: 100, output: 'FAIL' }),
      };
      const deps = createFakeDeps({ agents, checkpoints, cfg: { maxCycles: 1 } });
      await fs.mkdir(deps.tempDir, { recursive: true });
      const cleanUp = async () => {
        await fs.rm(dir, { recursive: true, force: true });
        await fs.rm(deps.tempDir, { recursive: true, force: true });
      };
      return { agents, deps, cleanUp };
    }

    const plant: AgentDeps['plantMutant'] = async (_deps, target) => ({
      id: 'abc123def4', file: target.file, kind: target.kind, diff: '-old\n+new', description: 'off-by-one error', costUsd: 0.01,
    });

    it('keeps the target the Scout had chosen', async () => {
      const { agents, deps, cleanUp } = await interruptedNight({ file: 'src/b.ts', kind: 'synthetic', description: 'lines:10' }, plant);

      const checkpoint = await runNight(deps);

      expect(agents.scout).not.toHaveBeenCalled();
      expect(agents.plantMutant.mock.calls[0][1]).toMatchObject({ file: 'src/b.ts', kind: 'synthetic', reason: 'lines:10' });
      expect(checkpoint.stats).toMatchObject({ planted: 1, killed: 1 });
      const events = await deps.log('resume-planting').readAll();
      expect(events.some(e => e.type === 'run_resumed' && e.data.phase === 'sabotage' && e.data.file === 'src/b.ts')).toBe(true);
      expect(events.some(e => e.type === 'target_chosen')).toBe(false);
      await cleanUp();
    });

    it('keeps the past fix it was replaying', async () => {
      const { agents, deps, cleanUp } = await interruptedNight({ file: 'src/b.ts', kind: 'resurrection', description: 'resurrection: fix parse', commit: 'abc123' }, plant);

      await runNight(deps);

      expect(agents.scout).not.toHaveBeenCalled();
      expect(agents.plantMutant.mock.calls[0][1]).toMatchObject({ kind: 'resurrection', commit: { sha: 'abc123', subject: 'fix parse' } });
      await cleanUp();
    });

    it('keeps the target when the night is stopped while planting', async () => {
      const { agents, deps, cleanUp } = await interruptedNight({ file: 'src/b.ts', kind: 'synthetic', description: 'lines:10' }, async () => {
        deps.stopSignal.stopped = true;
        return { rejected: 'tirion failed: stopped', costUsd: 0 };
      });

      await runNight(deps);

      const saved = await deps.checkpoints.load();
      expect(saved).toMatchObject({ phase: 'sabotage', cycle: 1, current: { file: 'src/b.ts' } });
      const events = await deps.log('resume-planting').readAll();
      expect(events.some(e => e.type === 'run_stopped')).toBe(true);
      expect(events.some(e => e.type === 'mutant_rejected')).toBe(false);

      // The next start asks for the same file again.
      deps.stopSignal.stopped = false;
      agents.plantMutant.mockImplementation(plant);
      await runNight(deps);
      expect(agents.scout).not.toHaveBeenCalled();
      expect(agents.plantMutant.mock.calls[1][1]).toMatchObject({ file: 'src/b.ts' });
      await cleanUp();
    });
  });

  it('resume from referee phase re-runs referee', async () => {
    const mutantId = 'abc123def4';
    const agents = {
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue({
        id: mutantId,
        file: 'src/a.ts',
        kind: 'synthetic' as const,
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'off-by-one error',
        costUsd: 0.01,
      } as Mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'survived' as const, durationMs: 100, output: 'PASS' }),
      hunt: vi.fn().mockResolvedValue({
        testPath: 'test/saboteur/abc123def4.test.ts',
        code: `import { describe, it, expect } from 'vitest';
import { foo } from '../../src/a';

describe('test', () => {
  it('works', () => { expect(foo()).toBe(1); });
});`,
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

    // Create checkpoint at referee phase
    const { dirname } = await import('node:path');
    const checkpointFile = join(tmpdir(), `saboteur-cp-${randomUUID()}`, 'checkpoint.json');
    await fs.mkdir(dirname(checkpointFile), { recursive: true });
    await fs.writeFile(checkpointFile, JSON.stringify({
      runId: 'resume-referee',
      startedAt: new Date().toISOString(),
      cycle: 1,
      phase: 'referee',
      spentUsd: 0.01,
      current: {
        mutantId,
        file: 'src/a.ts',
        kind: 'synthetic',
        diff: `--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+new`,
        description: 'off-by-one error',
        attempts: 0,
      },
      stats: { planted: 1, killed: 0, survived: 0, proved: 0, parked: 0, prs: 0 },
    }, null, 2));

    const checkpoints = new CheckpointStore(checkpointFile);
    const deps = createFakeDeps({ agents, checkpoints, cfg: { maxCycles: 1 } });

    const checkpoint = await runNight(deps);

    expect(checkpoint.phase).toBe('done');
    expect(checkpoint.stats.survived).toBe(1);
    expect(checkpoint.cycle).toBe(2);
    const memory = await deps.memoryStore.load();
    expect(memory.files['src/a.ts']).toBeDefined();
    expect(memory.files['src/a.ts'].planted).toBe(1);
    expect(memory.files['src/a.ts'].survived).toBe(1);
    const events = await deps.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'run_resumed' && e.data.phase === 'referee')).toBe(true);
    expect(events.some(e => e.type === 'mutant_survived')).toBe(true);
    await fs.rm(dirname(checkpointFile), { recursive: true, force: true });
    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });
});

  describe('GitHub issue #2: graceful stop should preserve the run for resume', () => {
    it('stop signal does not finalize the checkpoint as done; a later runNight with the same CheckpointStore resumes the same run', async () => {
      // Agents: scout picks a target, saboteur plants a mutant, referee kills it
      // so each cycle completes normally. The stop signal is raised inside the
      // second scout call, so the loop breaks out of while(true) on the third
      // iteration and saves the checkpoint.
      const mutantId = 'abc123def4';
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
          id: mutantId,
          file: 'src/a.ts',
          kind: 'synthetic' as const,
          diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new',
          description: 'off-by-one error',
          costUsd: 0.01,
        } as Mutant),
        referee: vi.fn().mockResolvedValue({ verdict: 'killed' as const, durationMs: 100, output: 'FAIL' }),
      };
      const deps = createFakeDeps({ agents, cfg: { maxCycles: 10 } });

      // First run: interrupted by a stop signal after the first completed cycle.
      const stopped = await runNight(deps);
      const firstRunId = stopped.runId;

      // Bug under test: runNight unconditionally saves the checkpoint with
      // phase 'done' after breaking out of the loop, so the interrupted run
      // looks finished and the next night starts a brand new run instead of
      // resuming this one.
      const savedCheckpoint = await deps.checkpoints.load();
      expect(savedCheckpoint).toBeDefined();
      expect(savedCheckpoint!.phase).not.toBe('done');

      // Second run, same CheckpointStore: must resume the interrupted run.
      deps.stopSignal.stopped = false; // simulate a fresh night (no pending signal)
      const resumed = await runNight(deps);

      expect(resumed.runId).toBe(firstRunId);
      const events = await deps.log(firstRunId).readAll();
      expect(events.some(e => e.type === 'run_resumed')).toBe(true);
      // The resumed invocation must not log a second run_started; the one
      // run_started in the log belongs to the initial fresh run.
      expect(events.filter(e => e.type === 'run_started').length).toBe(1);

      await fs.rm(deps.tempDir, { recursive: true, force: true });
    });

    it('stop signal is logged as its own event type, not budget_stop with reason stop_signal', async () => {
      // Same setup as above: stop signal raised inside the second scout call.
      const mutantId = 'abc123def4';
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
          id: mutantId,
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

      // The fix will add a dedicated 'run_stopped' EventType; until then this
      // assertion fails, which is the point. The current code logs
      // budget_stop with reason 'stop_signal', conflating a signal-triggered
      // stop with a real budget stop.
      const stopEvents = (await deps.log(checkpoint.runId).readAll())
        .filter(e => e.type === 'budget_stop' && e.data.reason === 'stop_signal');
      expect(stopEvents.length).toBe(0);

      await fs.rm(deps.tempDir, { recursive: true, force: true });
    });
  });

describe('run_started logging (regression)', () => {
  it('fresh runNight (no checkpoint) writes run_started with the run id as the FIRST event', async () => {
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
    expect(checkpoint.phase).toBe('done');

    const events = await deps.log(checkpoint.runId).readAll();
    const started = events.find(e => e.type === 'run_started');
    expect(started).toBeDefined();
    expect(started!.data.runId).toBe(checkpoint.runId);
    expect(events[0].type).toBe('run_started');

    await fs.rm(deps.tempDir, { recursive: true, force: true });
  });

  it('resumed runNight does NOT write a second run_started; it writes run_resumed', async () => {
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

    // First run: create a checkpoint at hunt phase so the next runNight resumes.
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

    // Second run: resume the existing run.
    const deps2 = createFakeDeps({ agents, checkpoints: new CheckpointStore(checkpointFile) });
    const checkpoint = await runNight(deps2);

    expect(checkpoint.phase).toBe('done');
    expect(checkpoint.runId).toBe('20240115-103000');

    const events = await deps2.log(checkpoint.runId).readAll();
    expect(events.some(e => e.type === 'run_resumed')).toBe(true);
    expect(events.filter(e => e.type === 'run_started')).toHaveLength(0);

    await fs.rm(deps1.tempDir, { recursive: true, force: true });
    await fs.rm(deps2.tempDir, { recursive: true, force: true });
  });

  describe('recovery and limits', () => {
    const mutant: Mutant = {
      id: 'abc123def4', file: 'src/a.ts', kind: 'synthetic', costUsd: 0.01, description: 'off-by-one error',
      diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new',
    };
    const testPath = 'test/saboteur/abc123def4.test.ts';
    const goodProof: Proof = { passesOnMain: true, failsOnMutant: true, suiteGreenOnMain: true, mainOutput: '', mutantOutput: '' };
    const crew = (overrides: Record<string, unknown> = {}) => ({
      scout: vi.fn().mockResolvedValue({ file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 }),
      plantMutant: vi.fn().mockResolvedValue(mutant),
      referee: vi.fn().mockResolvedValue({ verdict: 'survived' as const, durationMs: 1, output: '' }),
      hunt: vi.fn().mockResolvedValue({ testPath, code: 'code', costUsd: 0.01 }),
      prove: vi.fn().mockResolvedValue(goodProof),
      publish: vi.fn().mockResolvedValue({ skipped: 'PUBLISH not set' }),
      ...overrides,
    });
    const eventsOf = async (deps: ReturnType<typeof createFakeDeps>, runId: string) => deps.log(runId).readAll();
    const tempDirs: string[] = [];
    const make = (overrides: Parameters<typeof createFakeDeps>[0]) => {
      const deps = createFakeDeps(overrides);
      tempDirs.push(deps.tempDir);
      return deps;
    };
    const saveHuntCheckpoint = async (deps: ReturnType<typeof createFakeDeps>, phase: 'hunt' | 'prove') => {
      await fs.mkdir(deps.cfg.stateDir, { recursive: true });
      await fs.writeFile(join(deps.cfg.stateDir, 'checkpoint.json'), JSON.stringify({
        runId: '20240115-103000', startedAt: '2024-01-15T10:30:00.000Z', cycle: 1, phase, spentUsd: 0,
        current: { mutantId: mutant.id, file: mutant.file, kind: mutant.kind, diff: mutant.diff, description: mutant.description, attempts: 1, testPath, testCode: 'code' },
        stats: { planted: 1, killed: 0, survived: 1, proved: 0, parked: 0, prs: 0 },
      }));
    };

    afterEach(async () => {
      await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
    });

    it.each([
      [{ passesOnMain: false, mainOutput: 'boom on main' }, 'fails on the correct code: boom on main'],
      [{ failsOnMutant: false, mutantOutput: 'all green' }, 'does not catch the bug. Test output with the bug applied: all green'],
      [{ suiteGreenOnMain: false }, 'the full test suite failed'],
    ])('tells the Hunter why the proof failed: %j', async (failure, expected) => {
      const agents = crew({ prove: vi.fn().mockResolvedValueOnce({ ...goodProof, ...failure }).mockResolvedValue(goodProof) });
      const checkpoint = await runNight(make({ agents, cfg: { maxCycles: 1 } }));
      expect(agents.hunt).toHaveBeenCalledTimes(2);
      expect(agents.hunt.mock.calls[0][3]).toBeUndefined();
      expect(agents.hunt.mock.calls[1][3]).toContain(expected);
      expect(checkpoint.stats.proved).toBe(1);
    });

    it.each([
      ['hunter', crew({ hunt: vi.fn().mockResolvedValue({ error: 'Tirion failed', costUsd: 0.01 }) }), 1],
      ['saboteur', crew({ plantMutant: vi.fn().mockResolvedValue({ rejected: 'tirion failed: x', costUsd: 0.01 }) }), 0],
    ])('a write outside the sandbox stops the run even when the %s call failed', async (phase, agents, cleanChecks) => {
      const dirtyPaths = vi.fn().mockResolvedValue(['src/evil.ts']).mockResolvedValueOnce([]);
      for (let i = 0; i < cleanChecks; i++) dirtyPaths.mockResolvedValueOnce([]);
      const deps = make({ agents, git: { dirtyPaths }, cfg: { maxCycles: 5 } });
      const checkpoint = await runNight(deps);
      const events = await eventsOf(deps, checkpoint.runId);
      expect(events.find((e) => e.type === 'sandbox_escape')?.data).toMatchObject({ paths: ['src/evil.ts'], phase });
      expect(events.at(-1)?.type).toBe('run_finished');
      expect(events.filter((e) => e.type === 'cycle_started')).toHaveLength(1);
      expect(checkpoint.phase).toBe('done');
    });

    it('counts only errors in a row: a finished cycle resets the counter', async () => {
      const target = { file: 'src/a.ts', kind: 'synthetic' as const, reason: 'test', score: 1 };
      let calls = 0;
      const scout = vi.fn().mockImplementation(async () => {
        if (++calls % 5 !== 0) throw new Error('flaky');
        return target;
      });
      const agents = crew({ scout, referee: vi.fn().mockResolvedValue({ verdict: 'killed' as const, durationMs: 1, output: '' }) });
      const checkpoint = await runNight(make({ agents, cfg: { maxCycles: 2 } }));
      expect(checkpoint.stats.killed).toBe(2);
    });

    it('resume: drops a mutant that no longer applies and starts a new cycle', async () => {
      const agents = crew();
      const deps = make({ agents, git: { applyPatch: vi.fn().mockResolvedValue(false) }, cfg: { maxCycles: 1 } });
      await saveHuntCheckpoint(deps, 'hunt');
      const checkpoint = await runNight(deps);
      const events = await eventsOf(deps, checkpoint.runId);
      expect(events.some((e) => e.type === 'cycle_error' && String(e.data.error).includes('Failed to apply mutant diff'))).toBe(true);
      expect(agents.scout).toHaveBeenCalledTimes(1);
      expect(checkpoint.phase).toBe('done');
    });

    it('resume: an error in the resumed phase does not crash the night', async () => {
      const agents = crew({ prove: vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(goodProof) });
      const deps = make({ agents, cfg: { maxCycles: 1 } });
      await saveHuntCheckpoint(deps, 'prove');
      const checkpoint = await runNight(deps);
      const events = await eventsOf(deps, checkpoint.runId);
      expect(events.some((e) => e.type === 'cycle_error' && e.data.error === 'disk full')).toBe(true);
      expect(checkpoint.stats.proved).toBe(1);
    });

    it('a stop while hunting keeps the mutant for the next run', async () => {
      const stopSignal = { stopped: false };
      const hunt = vi.fn().mockImplementation(async () => {
        stopSignal.stopped = true;
        return { error: 'stopped while waiting for a model', costUsd: null };
      });
      const checkpoint = await runNight(make({ agents: crew({ hunt }), stopSignal }));
      expect(hunt).toHaveBeenCalledTimes(1);
      expect(checkpoint.phase).toBe('hunt');
      expect(checkpoint.current?.mutantId).toBe(mutant.id);
      expect(checkpoint.stats.parked).toBe(0);
    });
  });
});