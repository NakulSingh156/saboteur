import { Config } from './config.js';
import { Exec } from './exec.js';
import { Git } from './git.js';
import { Sonar } from './sonar.js';
import { TirionRunner } from './tirion.js';
import { Checkpoint, CheckpointStore, Phase, freshCheckpoint } from './checkpoint.js';
import { Ledger } from './ledger.js';
import { Memory, MemoryStore, recordOutcome } from './memory.js';
import { RunLog, newRunId } from './runlog.js';
import { morningReport, writeReports } from './report.js';
import { Target } from './agents/scout.js';
import { Mutant } from './agents/saboteur.js';
import { Proof } from './agents/prover.js';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';

export interface AgentDeps {
  scout: (deps: {
    git: Git;
    sonar: Sonar;
    cfg: Config;
    memory: Memory;
    listSrcFiles: () => Promise<{ file: string; lines: number }[]>;
    rng: () => number;
    cycle: number;
    usedCommits: Set<string>;
  }) => Promise<Target>;
  plantMutant: (deps: {
    tirion: TirionRunner;
    git: Git;
    cfg: Config;
    worktree: string;
  }, target: Target, memory: Memory) => Promise<Mutant | { rejected: string; costUsd: number | null }>;
  referee: (deps: { exec: Exec; cfg: Config }, worktree: string) => Promise<{ verdict: 'killed' | 'survived' | 'broken'; durationMs: number; output: string }>;
  hunt: (deps: {
    tirion: TirionRunner;
    git: Git;
    exec: Exec;
    cfg: Config;
    worktree: string;
    readFile?: (path: string) => Promise<string>;
  }, m: Mutant, attempt: number, previousFailure?: string) => Promise<{ testPath: string; code: string; costUsd: number | null } | { error: string; costUsd: number | null }>;
  prove: (deps: { exec: Exec; git: Git; cfg: Config }, mainWt: string, m: Mutant, testPath: string) => Promise<Proof>;
  publish: (deps: { exec: Exec; git: Git; cfg: Config }, mainWt: string, m: Mutant, testPath: string, proof: Proof, runId: string) => Promise<{ url?: string; skipped?: string }>;
}

export interface LoopDeps {
  cfg: Config;
  exec: Exec;
  git: Git;
  sonar: Sonar;
  tirion: TirionRunner;
  clock: () => Date;
  rng: () => number;
  checkpoints: CheckpointStore;
  memoryStore: MemoryStore;
  log: (runId: string) => RunLog;
  listSrcFiles: () => Promise<{ file: string; lines: number }[]>;
  stopSignal: { stopped: boolean };
  agents?: Partial<AgentDeps>;
}

async function resetWorktrees(git: Git, mutantWt: string, mainWt: string, baseBranch: string): Promise<void> {
  await git.removeWorktree(mutantWt);
  await git.removeWorktree(mainWt);
  await git.addWorktree(mainWt, baseBranch);
  await git.addWorktree(mutantWt, baseBranch);
}

async function applyMutantDiff(git: Git, worktree: string, diff: string): Promise<void> {
  const applied = await git.applyPatch(worktree, diff);
  if (!applied) {
    throw new Error('Failed to apply mutant diff');
  }
}

export async function runNight(deps: LoopDeps): Promise<Checkpoint> {
  const { cfg, exec, git, sonar, tirion, clock, rng, checkpoints, memoryStore, listSrcFiles, stopSignal, agents = {} } = deps;

  const now = clock();
  let memory = await memoryStore.load();
  let checkpoint = await checkpoints.load();

  const mutantWt = join(cfg.stateDir, 'wt', 'mutant');
  const mainWt = join(cfg.stateDir, 'wt', 'main');

  let runId: string;
  let runLog: ReturnType<typeof deps.log>;

  if (checkpoint && checkpoint.phase !== 'done') {
    runId = checkpoint.runId;
    runLog = deps.log(runId);
    await runLog.append(checkpoint.cycle, 'run_resumed', { runId });
    await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
    if (checkpoint.current?.diff) {
      await applyMutantDiff(git, mutantWt, checkpoint.current.diff);
    }
  } else {
    runId = newRunId(clock);
    runLog = deps.log(runId);
    checkpoint = freshCheckpoint(runId, now);
    await runLog.append(0, 'run_started', { runId });
    await fs.mkdir(cfg.stateDir, { recursive: true });
    await fs.mkdir(join(cfg.stateDir, 'wt'), { recursive: true });
    await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
  }

  const ledger = new Ledger(cfg.maxRunUsd, checkpoint.spentUsd);
  const usedCommits = new Set<string>();
  let consecutiveErrors = 0;
  const startTime = Date.now();

  while (true) {
    if (stopSignal.stopped) {
      await runLog.append(checkpoint.cycle, 'budget_stop', { reason: 'stop_signal', spentUsd: ledger.spent });
      break;
    }

    const elapsedHours = (Date.now() - startTime) / (1000 * 60 * 60);
    if (checkpoint.cycle > cfg.maxCycles) {
      await runLog.append(checkpoint.cycle, 'budget_stop', { reason: 'max_cycles', spentUsd: ledger.spent });
      break;
    }
    if (elapsedHours >= cfg.maxHours) {
      await runLog.append(checkpoint.cycle, 'time_stop', { reason: 'max_hours', spentUsd: ledger.spent });
      break;
    }
    if (!ledger.canSpend(0.05)) {
      await runLog.append(checkpoint.cycle, 'budget_stop', { reason: 'budget_exhausted', spentUsd: ledger.spent });
      break;
    }

    const cycleNum = checkpoint.cycle;
    await runLog.append(cycleNum, 'cycle_started', { cycle: cycleNum });
    checkpoint.phase = 'scout';
    await checkpoints.save(checkpoint);

    try {
      const target = await (agents.scout ?? (await import('./agents/scout.js')).scout)({
        git, sonar, cfg, memory, listSrcFiles, rng, cycle: cycleNum, usedCommits
      });
      await runLog.append(cycleNum, 'target_chosen', { file: target.file, kind: target.kind, reason: target.reason });

      checkpoint.phase = 'sabotage';
      checkpoint.current = {
        mutantId: '',
        file: target.file,
        kind: target.kind,
        description: target.reason,
        attempts: 0,
        commit: target.commit?.sha
      };
      await checkpoints.save(checkpoint);

      const mutantResult = await (agents.plantMutant ?? (await import('./agents/saboteur.js')).plantMutant)({
        tirion, git, cfg, worktree: mutantWt
      }, target, memory);

      if ('rejected' in mutantResult) {
        ledger.add(mutantResult.costUsd);
        checkpoint.spentUsd = ledger.spent;
        await runLog.append(cycleNum, 'mutant_rejected', { reason: mutantResult.rejected, costUsd: mutantResult.costUsd, spentUsd: ledger.spent });
        await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
        checkpoint.current = undefined;
        await checkpoints.save(checkpoint);
        continue;
      }

      const mutant = mutantResult;
      ledger.add(mutant.costUsd);
      checkpoint.spentUsd = ledger.spent;
      checkpoint.current.mutantId = mutant.id;
      checkpoint.current.diff = mutant.diff;
      checkpoint.current.description = mutant.description;
      checkpoint.stats.planted++;
      await runLog.append(cycleNum, 'mutant_planted', { mutantId: mutant.id, file: mutant.file, description: mutant.description, costUsd: mutant.costUsd, spentUsd: ledger.spent });
      await checkpoints.save(checkpoint);

      checkpoint.phase = 'referee';
      await checkpoints.save(checkpoint);

      const refereeResult = await (agents.referee ?? (await import('./agents/referee.js')).referee)({ exec, cfg }, mutantWt);

      if (refereeResult.verdict === 'killed') {
        checkpoint.stats.killed++;
        memory = recordOutcome(memory, mutant.file, mutant.description, 'killed', clock().toISOString());
        await memoryStore.save(memory);
        ledger.add(0);
        checkpoint.spentUsd = ledger.spent;
        await runLog.append(cycleNum, 'mutant_killed', { mutantId: mutant.id, durationMs: refereeResult.durationMs, spentUsd: ledger.spent });
        await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
        checkpoint.current = undefined;
        checkpoint.cycle++;
        await checkpoints.save(checkpoint);
        continue;
      }

      if (refereeResult.verdict === 'broken') {
        ledger.add(0);
        checkpoint.spentUsd = ledger.spent;
        await runLog.append(cycleNum, 'mutant_rejected', { reason: 'broken', output: refereeResult.output, spentUsd: ledger.spent });
        await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
        checkpoint.current = undefined;
        checkpoint.cycle++;
        await checkpoints.save(checkpoint);
        continue;
      }

      checkpoint.stats.survived++;
      await runLog.append(cycleNum, 'mutant_survived', { mutantId: mutant.id, durationMs: refereeResult.durationMs });
      await checkpoints.save(checkpoint);

      let huntSuccess = false;
      let testPath = '';
      let testCode = '';
      let previousFailure: string | undefined;

      for (let attempt = 1; attempt <= cfg.hunterAttempts; attempt++) {
        checkpoint.phase = 'hunt';
        checkpoint.current.attempts = attempt;
        await checkpoints.save(checkpoint);

        const huntResult = await (agents.hunt ?? (await import('./agents/hunter.js')).hunt)({
          tirion, git, exec, cfg, worktree: mutantWt
        }, mutant, attempt, previousFailure);

        if ('error' in huntResult) {
          ledger.add(huntResult.costUsd);
          checkpoint.spentUsd = ledger.spent;
          await runLog.append(cycleNum, 'hunter_attempt', { mutantId: mutant.id, attempt, error: huntResult.error, costUsd: huntResult.costUsd, spentUsd: ledger.spent });
          previousFailure = huntResult.error;
          continue;
        }

        testPath = huntResult.testPath;
        testCode = huntResult.code;
        ledger.add(huntResult.costUsd);
        checkpoint.spentUsd = ledger.spent;
        await runLog.append(cycleNum, 'hunter_attempt', { mutantId: mutant.id, attempt, testPath, costUsd: huntResult.costUsd, spentUsd: ledger.spent });
        huntSuccess = true;
        break;
      }

      if (!huntSuccess) {
        checkpoint.stats.parked++;
        memory = recordOutcome(memory, mutant.file, mutant.description, 'parked', clock().toISOString());
        await memoryStore.save(memory);
        await runLog.append(cycleNum, 'mutant_parked', { mutantId: mutant.id, file: mutant.file, description: mutant.description, spentUsd: ledger.spent });
        await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
        checkpoint.current = undefined;
        checkpoint.cycle++;
        await checkpoints.save(checkpoint);
        continue;
      }

      checkpoint.current.testPath = testPath;
      checkpoint.current.testCode = testCode;
      await checkpoints.save(checkpoint);

      checkpoint.phase = 'prove';
      await checkpoints.save(checkpoint);

      const proof = await (agents.prove ?? (await import('./agents/prover.js')).prove)({ exec, git, cfg }, mainWt, mutant, testPath);

      if (proof.passesOnMain && proof.failsOnMutant && proof.suiteGreenOnMain) {
        checkpoint.stats.proved++;
        memory = recordOutcome(memory, mutant.file, mutant.description, 'proved', clock().toISOString());
        await memoryStore.save(memory);
        await runLog.append(cycleNum, 'test_proved', { mutantId: mutant.id, file: mutant.file, description: mutant.description, testPath, spentUsd: ledger.spent });

        checkpoint.phase = 'publish';
        await checkpoints.save(checkpoint);

        const publishResult = await (agents.publish ?? (await import('./agents/publisher.js')).publish)({ exec, git, cfg }, mainWt, mutant, testPath, proof, runId);

        if (publishResult.url) {
          checkpoint.stats.prs++;
          await runLog.append(cycleNum, 'pr_opened', { mutantId: mutant.id, url: publishResult.url });
        } else if (publishResult.skipped) {
          await runLog.append(cycleNum, 'gate_status', { mutantId: mutant.id, skipped: publishResult.skipped });
        }
      } else {
        memory = recordOutcome(memory, mutant.file, mutant.description, 'parked', clock().toISOString());
        await memoryStore.save(memory);
        await runLog.append(cycleNum, 'test_failed_proof', { mutantId: mutant.id, passesOnMain: proof.passesOnMain, failsOnMutant: proof.failsOnMutant, suiteGreenOnMain: proof.suiteGreenOnMain, spentUsd: ledger.spent });
        checkpoint.stats.parked++;
      }

      await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
      checkpoint.current = undefined;
      checkpoint.cycle++;
      await checkpoints.save(checkpoint);
      consecutiveErrors = 0;

    } catch (error) {
      consecutiveErrors++;
      const errorMsg = error instanceof Error ? error.message : String(error);
      ledger.add(0);
      checkpoint.spentUsd = ledger.spent;
      await runLog.append(cycleNum, 'cycle_error', { error: errorMsg, spentUsd: ledger.spent, consecutiveErrors });
      await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
      checkpoint.current = undefined;
      await checkpoints.save(checkpoint);

      if (consecutiveErrors >= 5) {
        await runLog.append(cycleNum, 'budget_stop', { reason: 'consecutive_errors', spentUsd: ledger.spent });
        break;
      }
    }
  }

  checkpoint.phase = 'done';
  await checkpoints.save(checkpoint);

  const events = await runLog.readAll();
  const reportMd = morningReport(events, memory);
  await writeReports(join(cfg.runsDir, runId), cfg.runsDir, reportMd);
  await runLog.append(checkpoint.cycle, 'run_finished', { spentUsd: ledger.spent });

  return checkpoint;
}