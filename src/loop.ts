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
import { join, dirname, relative } from 'node:path';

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
  sleep?: (ms: number) => Promise<void>;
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
  let consecutiveTirionFailures = 0;
  const startTime = Date.now();

  // Record initial dirty paths in target repo for sandbox escape detection
  let initialDirtyPaths = await git.dirtyPaths(cfg.targetRepo);

  // Inner function: park a mutant after a failed proof, with identical
  // event order and fields for every failed-proof parking path.
  async function parkAfterFailedProof(
    cp: Checkpoint,
    cycleNum: number,
    mutant: Mutant,
    proof: Proof
  ): Promise<{ completed: boolean; shouldContinue: boolean }> {
    memory = recordOutcome(memory, mutant.file, mutant.description, 'parked', clock().toISOString());
    await memoryStore.save(memory);
    await runLog.append(cycleNum, 'test_failed_proof', { mutantId: mutant.id, passesOnMain: proof.passesOnMain, failsOnMutant: proof.failsOnMutant, suiteGreenOnMain: proof.suiteGreenOnMain, spentUsd: ledger.spent, mainOutput: proof.mainOutput.slice(-1500), mutantOutput: proof.mutantOutput.slice(-1500) });
    cp.stats.parked++;

    await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
    cp.current = undefined;
    cp.cycle++;
    await checkpoints.save(cp);
    return { completed: true, shouldContinue: true };
  }

  // Inner function: hunt -> prove -> publish -> memory/stats
  async function runHuntProvePublish(
    cp: Checkpoint,
    cycleNum: number,
    mutant: Mutant,
    startPhase: 'hunt' | 'prove' | 'publish',
    attempt: number
  ): Promise<{ completed: boolean; shouldContinue: boolean }> {
    let huntSuccess = false;
    let testPath = cp.current?.testPath || '';
    let testCode = cp.current?.testCode || '';
    let previousFailure: string | undefined;

    // If resuming from 'prove' or 'publish', we already have testPath/testCode.
    // resetWorktrees deleted the worktrees, so the hunter's untracked test file
    // under <mainWt> is gone; restore it before prove() runs (GitHub issue #3).
    if (startPhase === 'prove' || startPhase === 'publish') {
      huntSuccess = true;
      if (testPath && testCode) {
        await fs.mkdir(join(mainWt, dirname(testPath)), { recursive: true });
        await fs.writeFile(join(mainWt, testPath), testCode);
      }
    }

    // Hunt phase
    if (startPhase === 'hunt') {
      for (let a = attempt; a <= cfg.hunterAttempts; a++) {
        cp.phase = 'hunt';
        cp.current!.attempts = a;
        await checkpoints.save(cp);

        const huntResult = await (agents.hunt ?? (await import('./agents/hunter.js')).hunt)({
          tirion, git, exec, cfg, worktree: mainWt
        }, mutant, a, previousFailure);

        if ('error' in huntResult) {
          ledger.add(huntResult.costUsd);
          cp.spentUsd = ledger.spent;
          await runLog.append(cycleNum, 'hunter_attempt', { mutantId: mutant.id, attempt: a, error: huntResult.error, costUsd: huntResult.costUsd, spentUsd: ledger.spent });
          previousFailure = huntResult.error;
          continue;
        }

        testPath = huntResult.testPath;
        testCode = huntResult.code;
        ledger.add(huntResult.costUsd);
        cp.spentUsd = ledger.spent;
        await runLog.append(cycleNum, 'hunter_attempt', { mutantId: mutant.id, attempt: a, testPath, costUsd: huntResult.costUsd, spentUsd: ledger.spent });

        // Check for sandbox escape after hunter
        const hunterDirtyPaths = await git.dirtyPaths(cfg.targetRepo);
        const newHunterPaths = hunterDirtyPaths.filter((p) => !initialDirtyPaths.includes(p));
        if (newHunterPaths.length > 0) {
          const outsideTestSaboteur = newHunterPaths.filter((p) => !p.startsWith('test/saboteur/'));
          if (outsideTestSaboteur.length > 0) {
            await runLog.append(cycleNum, 'sandbox_escape', { paths: outsideTestSaboteur, phase: 'hunter' });
            await runLog.append(cycleNum, 'run_finished', { reason: 'sandbox_escape', spentUsd: ledger.spent });
            cp.phase = 'done';
            await checkpoints.save(cp);
            const events = await runLog.readAll();
            const reportMd = morningReport(events, memory);
            await writeReports(join(cfg.runsDir, runId), cfg.runsDir, reportMd);
            return { completed: true, shouldContinue: false };
          }
          // Delete only new untracked files under test/saboteur/
          for (const p of newHunterPaths) {
            if (p.startsWith('test/saboteur/')) {
              try {
                await fs.unlink(join(cfg.targetRepo, p));
              } catch {
                // ignore
              }
            }
          }
          await runLog.append(cycleNum, 'sandbox_escape', { paths: newHunterPaths, phase: 'hunter', cleaned: true });
        }

        huntSuccess = true;
        break;
      }

      if (!huntSuccess) {
        cp.stats.parked++;
        memory = recordOutcome(memory, mutant.file, mutant.description, 'parked', clock().toISOString());
        await memoryStore.save(memory);
        await runLog.append(cycleNum, 'mutant_parked', { mutantId: mutant.id, file: mutant.file, description: mutant.description, spentUsd: ledger.spent });
        await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
        cp.current = undefined;
        cp.cycle++;
        await checkpoints.save(cp);
        return { completed: true, shouldContinue: true };
      }

      cp.current!.testPath = testPath;
      cp.current!.testCode = testCode;
      await checkpoints.save(cp);
    }

    // Prove phase
    if (startPhase === 'hunt' || startPhase === 'prove') {
      cp.phase = 'prove';
      await checkpoints.save(cp);

      const proof = await (agents.prove ?? (await import('./agents/prover.js')).prove)({ exec, git, cfg }, mainWt, mutant, testPath);

      if (proof.passesOnMain && proof.failsOnMutant && proof.suiteGreenOnMain) {
        cp.stats.proved++;
        memory = recordOutcome(memory, mutant.file, mutant.description, 'proved', clock().toISOString());
        await memoryStore.save(memory);
        // Save proved test and mutant diff to runsDir
        const provedDir = join(cfg.runsDir, runId, 'proved');
        await fs.mkdir(provedDir, { recursive: true });
        const testFilePath = join(provedDir, `${mutant.id}.test.ts`);
        const diffFilePath = join(provedDir, `${mutant.id}.diff`);
        await fs.writeFile(testFilePath, testCode);
        await fs.writeFile(diffFilePath, mutant.diff);
        await runLog.append(cycleNum, 'test_proved', { mutantId: mutant.id, file: mutant.file, description: mutant.description, testPath, spentUsd: ledger.spent, savedTo: { test: testFilePath, diff: diffFilePath } });

        cp.phase = 'publish';
        await checkpoints.save(cp);

        const publishResult = await (agents.publish ?? (await import('./agents/publisher.js')).publish)({ exec, git, cfg }, mainWt, mutant, testPath, proof, runId);

        if (publishResult.url) {
          cp.stats.prs++;
          await runLog.append(cycleNum, 'pr_opened', { mutantId: mutant.id, url: publishResult.url });
        } else if (publishResult.skipped) {
          await runLog.append(cycleNum, 'gate_status', { mutantId: mutant.id, skipped: publishResult.skipped });
        }

        await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
        cp.current = undefined;
        cp.cycle++;
        await checkpoints.save(cp);
        return { completed: true, shouldContinue: true };
      } else {
        // Proof failed - check if we have more attempts
        const currentAttempt = cp.current!.attempts || 1;
        if (currentAttempt < cfg.hunterAttempts) {
          // Build failure summary
          let failureSummary = '';
          if (!proof.passesOnMain) {
            failureSummary = `Your test fails on the correct code: ${proof.mainOutput.slice(-800)}`;
          } else {
            failureSummary = `Your test passed on the buggy code too, so it does not catch the bug. Test output with the bug applied: ${proof.mutantOutput.slice(-800)}`;
          }
          
          await runLog.append(cycleNum, 'test_failed_proof', { mutantId: mutant.id, passesOnMain: proof.passesOnMain, failsOnMutant: proof.failsOnMutant, suiteGreenOnMain: proof.suiteGreenOnMain, spentUsd: ledger.spent, mainOutput: proof.mainOutput.slice(-1500), mutantOutput: proof.mutantOutput.slice(-1500) });
          
          // Reset worktree and retry hunt
          await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
          if (cp.current?.diff) {
            await applyMutantDiff(git, mutantWt, cp.current.diff);
          }
          
          // Recursively call runHuntProvePublish with next attempt
          return await runHuntProvePublish(cp, cycleNum, mutant, 'hunt', currentAttempt + 1);
        } else {
          // No more attempts - park
          return await parkAfterFailedProof(cp, cycleNum, mutant, proof);
        }
      }
    }

    // Publish phase (resuming from publish)
    if (startPhase === 'publish') {
      cp.phase = 'publish';
      await checkpoints.save(cp);

      const proof = await (agents.prove ?? (await import('./agents/prover.js')).prove)({ exec, git, cfg }, mainWt, mutant, testPath);

      if (proof.passesOnMain && proof.failsOnMutant && proof.suiteGreenOnMain) {
        const publishResult = await (agents.publish ?? (await import('./agents/publisher.js')).publish)({ exec, git, cfg }, mainWt, mutant, testPath, proof, runId);

        if (publishResult.url) {
          cp.stats.prs++;
          await runLog.append(cycleNum, 'pr_opened', { mutantId: mutant.id, url: publishResult.url });
        } else if (publishResult.skipped) {
          await runLog.append(cycleNum, 'gate_status', { mutantId: mutant.id, skipped: publishResult.skipped });
        }
      } else {
        // Re-proof on resume failed - do not publish; park the mutant exactly
        // like the "no more attempts" branch (GitHub issue #3).
        return await parkAfterFailedProof(cp, cycleNum, mutant, proof);
      }

      await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
      cp.current = undefined;
      cp.cycle++;
      await checkpoints.save(cp);
      return { completed: true, shouldContinue: true };
    }

    return { completed: false, shouldContinue: true };
  }

  let stoppedBySignal = false;
  while (true) {
    if (stopSignal.stopped) {
      // Graceful stop (SIGINT/SIGTERM): log a dedicated event and keep the
      // checkpoint resumable instead of finalizing the run (GitHub issue #2).
      await runLog.append(checkpoint.cycle, 'run_stopped', { reason: 'stop_signal', spentUsd: ledger.spent });
      stoppedBySignal = true;
      break;
    }

    // Measure elapsed hours from checkpoint.startedAt (persists across restarts)
    const startedAt = new Date(checkpoint.startedAt).getTime();
    const nowMs = clock().getTime();
    const elapsedHours = (nowMs - startedAt) / (1000 * 60 * 60);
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

    // Check if we're resuming from a checkpoint with a saved mutant
    if (checkpoint.current?.diff && (checkpoint.phase === 'hunt' || checkpoint.phase === 'prove' || checkpoint.phase === 'publish')) {
      // Rebuild mutant from checkpoint
      const mutant: Mutant = {
        id: checkpoint.current.mutantId,
        file: checkpoint.current.file,
        kind: checkpoint.current.kind,
        diff: checkpoint.current.diff,
        description: checkpoint.current.description || '',
        costUsd: 0 // cost already accounted for
      };
      
      await runLog.append(cycleNum, 'run_resumed', { phase: checkpoint.phase, mutantId: mutant.id });
      
      const attempt = checkpoint.current.attempts || 1;
      const result = await runHuntProvePublish(checkpoint, cycleNum, mutant, checkpoint.phase, attempt);
      if (result.completed) {
        consecutiveErrors = 0;
        continue;
      }
    }
    
    // If phase is 'sabotage' or 'referee' with a diff, re-run the referee on the re-applied diff
    if (checkpoint.current?.diff && (checkpoint.phase === 'sabotage' || checkpoint.phase === 'referee')) {
      // Rebuild mutant from checkpoint
      const mutant: Mutant = {
        id: checkpoint.current.mutantId,
        file: checkpoint.current.file,
        kind: checkpoint.current.kind,
        diff: checkpoint.current.diff,
        description: checkpoint.current.description || '',
        costUsd: 0
      };
      
      await runLog.append(cycleNum, 'run_resumed', { phase: checkpoint.phase, mutantId: mutant.id });
      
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
        consecutiveErrors = 0;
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
        consecutiveErrors = 0;
        continue;
      }

      checkpoint.stats.survived++;
      checkpoint.phase = 'hunt';
      memory = recordOutcome(memory, mutant.file, mutant.description, 'survived', clock().toISOString());
      await memoryStore.save(memory);
      await checkpoints.save(checkpoint);
      await runLog.append(cycleNum, 'mutant_survived', { mutantId: mutant.id, durationMs: refereeResult.durationMs });

      const result = await runHuntProvePublish(checkpoint, cycleNum, mutant, 'hunt', 1);
      if (result.completed) {
        consecutiveErrors = 0;
        continue;
      }
    }

    checkpoint.phase = 'scout';
    await checkpoints.save(checkpoint);

    try {
      const target = await (agents.scout ?? (await import('./agents/scout.js')).scout)({
        git, sonar, cfg, memory, listSrcFiles, rng, cycle: cycleNum, usedCommits
      });
      if (target.commit?.sha && !memory.usedCommits?.includes(target.commit.sha)) {
        memory = {
          ...memory,
          usedCommits: [...(memory.usedCommits ?? []), target.commit.sha]
        };
        await memoryStore.save(memory);
      }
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
        
        // Track consecutive Tirion failures for backoff
        if (mutantResult.rejected.startsWith('tirion failed')) {
          consecutiveTirionFailures++;
          if (consecutiveTirionFailures >= 3) {
            await runLog.append(cycleNum, 'backoff', { reason: '3 consecutive tirion failures', sleptMs: 300000 });
            const sleepFn = deps.sleep ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
            await sleepFn(300000);
          }
        } else {
          consecutiveTirionFailures = 0;
        }
        
        // Save memory if resurrection added to deadCommits
        if (target.kind === 'resurrection' && mutantResult.rejected.includes('resurrection') && target.commit) {
          // The loop must add the sha to deadCommits since saboteur doesn't modify memory in tests
          memory = { ...memory, deadCommits: [...(memory.deadCommits ?? []), target.commit.sha] };
          await memoryStore.save(memory);
        }
        
        await resetWorktrees(git, mutantWt, mainWt, cfg.targetBaseBranch);
        checkpoint.current = undefined;
        checkpoint.cycle++;
        await checkpoints.save(checkpoint);
        continue;
      }
      
      // Reset consecutive Tirion failures on successful mutant planting
      consecutiveTirionFailures = 0;

      // Check for sandbox escape after saboteur
      const saboteurDirtyPaths = await git.dirtyPaths(cfg.targetRepo);
      const newSaboteurPaths = saboteurDirtyPaths.filter((p) => !initialDirtyPaths.includes(p));
      if (newSaboteurPaths.length > 0) {
        const outsideTestSaboteur = newSaboteurPaths.filter((p) => !p.startsWith('test/saboteur/'));
        if (outsideTestSaboteur.length > 0) {
          await runLog.append(cycleNum, 'sandbox_escape', { paths: outsideTestSaboteur, phase: 'saboteur' });
          await runLog.append(cycleNum, 'run_finished', { reason: 'sandbox_escape', spentUsd: ledger.spent });
          checkpoint.phase = 'done';
          await checkpoints.save(checkpoint);
          const events = await runLog.readAll();
          const reportMd = morningReport(events, memory);
          await writeReports(join(cfg.runsDir, runId), cfg.runsDir, reportMd);
          return checkpoint;
        }
        // Delete only new untracked files under test/saboteur/
        for (const p of newSaboteurPaths) {
          if (p.startsWith('test/saboteur/')) {
            try {
              await fs.unlink(join(cfg.targetRepo, p));
            } catch {
              // ignore
            }
          }
        }
        await runLog.append(cycleNum, 'sandbox_escape', { paths: newSaboteurPaths, phase: 'saboteur', cleaned: true });
      }

      const mutant = mutantResult;
      ledger.add(mutant.costUsd);
      checkpoint.spentUsd = ledger.spent;
      checkpoint.current.mutantId = mutant.id;
      checkpoint.current.diff = mutant.diff;
      checkpoint.current.description = mutant.description;
      checkpoint.stats.planted++;
      await runLog.append(cycleNum, 'mutant_planted', { mutantId: mutant.id, file: mutant.file, description: mutant.description, costUsd: mutant.costUsd, spentUsd: ledger.spent, diff: mutant.diff });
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
      checkpoint.phase = 'hunt';
      memory = recordOutcome(memory, mutant.file, mutant.description, 'survived', clock().toISOString());
      await memoryStore.save(memory);
      await checkpoints.save(checkpoint);
      await runLog.append(cycleNum, 'mutant_survived', { mutantId: mutant.id, durationMs: refereeResult.durationMs });

      const result = await runHuntProvePublish(checkpoint, cycleNum, mutant, 'hunt', 1);
      if (result.completed) {
        consecutiveErrors = 0;
        continue;
      }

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

  if (stoppedBySignal) {
    // Save the checkpoint WITHOUT phase 'done' and without writing the morning
    // report or run_finished, so the next run resumes this same run.
    await checkpoints.save(checkpoint);
    return checkpoint;
  }

  checkpoint.phase = 'done';
  await checkpoints.save(checkpoint);

  const events = await runLog.readAll();
  const reportMd = morningReport(events, memory);
  await writeReports(join(cfg.runsDir, runId), cfg.runsDir, reportMd);
  await runLog.append(checkpoint.cycle, 'run_finished', { spentUsd: ledger.spent });

  return checkpoint;
}