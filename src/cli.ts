import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import { promises as fs } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import process from 'node:process';
import { Config, loadConfig } from './config.js';
import { realExec } from './exec.js';
import { Git } from './git.js';
import { Sonar } from './sonar.js';
import { CheckpointStore, freshCheckpoint } from './checkpoint.js';
import { MemoryStore } from './memory.js';
import { RunLog, newRunId } from './runlog.js';
import { LoopDeps } from './loop.js';
import { createOmegaTirionRunner } from './tirion.js';
import { SubagentSupervisor, FileSubagentSessionStore, LocalSandbox } from '@future-agi/omega-core';

export interface ParsedCommand {
  cmd: 'night' | 'report' | 'status';
  runId?: string;
}

export function parseCommand(argv: string[]): ParsedCommand {
  if (argv.length === 0) {
    throw new Error('No command provided. Usage: night | report [runId] | status');
  }

  const cmd = argv[0];
  switch (cmd) {
    case 'night':
      if (argv.length > 1) {
        throw new Error('night command does not accept arguments');
      }
      return { cmd: 'night' };
    case 'report':
      if (argv.length > 2) {
        throw new Error('report command accepts at most one argument (runId)');
      }
      return { cmd: 'report', runId: argv[1] };
    case 'status':
      if (argv.length > 1) {
        throw new Error('status command does not accept arguments');
      }
      return { cmd: 'status' };
    default:
      throw new Error(`Unknown command: ${cmd}. Usage: night | report [runId] | status`);
  }
}

export async function listSrcFiles(root: string, srcDir: string): Promise<Map<string, number>> {
  const srcPath = resolve(root, srcDir);
  const result = new Map<string, number>();

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        const content = await fs.readFile(fullPath, 'utf-8');
        const lineCount = content.split('\n').length;
        const relPath = relative(root, fullPath);
        result.set(relPath, lineCount);
      }
    }
  }

  await walk(srcPath);
  return result;
}

export async function buildDeps(cfg: Config, stopSignal: { stopped: boolean }): Promise<LoopDeps> {
  const supervisor = new SubagentSupervisor({
    store: new FileSubagentSessionStore(join(cfg.stateDir, 'omega-sessions.json')),
    maxConcurrent: 1,
  });
  await supervisor.sweepStaleSessions('previous process died');

  const sandbox = new LocalSandbox(dirname(cfg.targetRepo));

  const tirion = createOmegaTirionRunner({
    bin: cfg.tirionBin,
    supervisor,
    sandbox,
    runId: 'night',
    log: undefined,
  });

  const clock = () => new Date();
  const rng = Math.random;
  const checkpoints = new CheckpointStore(join(cfg.stateDir, 'checkpoint.json'));
  const memoryStore = new MemoryStore(join(cfg.stateDir, 'memory.json'));
  const log = (runId: string) => new RunLog(cfg.runsDir, runId);
  const listSrcFilesFn = async () => {
    const map = await listSrcFiles(cfg.targetRepo, cfg.targetSrcGlob);
    return Array.from(map.entries()).map(([file, lines]) => ({ file, lines }));
  };

  return {
    cfg,
    exec: realExec,
    git: new Git(realExec, cfg.targetRepo),
    sonar: new Sonar({ url: cfg.sonarUrl, token: cfg.sonarToken }),
    tirion,
    clock,
    rng,
    checkpoints,
    memoryStore,
    log,
    listSrcFiles: listSrcFilesFn,
    stopSignal,
  };
}

export async function main(): Promise<void> {
  try {
    process.loadEnvFile?.();
  } catch {
    // .env file may not exist, that's fine
  }

  const parsed = parseCommand(process.argv.slice(2));
  const stopSignal = { stopped: false };

  process.on('SIGINT', () => {
    stopSignal.stopped = true;
    console.log('stopping after this phase');
  });
  process.on('SIGTERM', () => {
    stopSignal.stopped = true;
    console.log('stopping after this phase');
  });

  switch (parsed.cmd) {
    case 'night': {
      const cfg = loadConfig(process.env, process.cwd());
      const deps = await buildDeps(cfg, stopSignal);
      const cp = await (await import('./loop.js')).runNight(deps);
      console.log(JSON.stringify({ runId: cp.runId, cycle: cp.cycle, phase: cp.phase, spentUsd: cp.spentUsd, stats: cp.stats }));
      process.exit(0);
    }
    case 'report': {
      const cfg = loadConfig(process.env, process.cwd());
      const checkpointStore = new CheckpointStore(join(cfg.stateDir, 'checkpoint.json'));
      const checkpoint = await checkpointStore.load();
      const runId = parsed.runId ?? checkpoint?.runId;
      if (!runId) {
        console.error('No runId provided and no checkpoint found');
        process.exit(1);
      }
      const runLog = new RunLog(cfg.runsDir, runId);
      const events = await runLog.readAll();
      const memoryStore = new MemoryStore(join(cfg.stateDir, 'memory.json'));
      const memory = await memoryStore.load();
      const { morningReport, writeReports } = await import('./report.js');
      const reportMd = morningReport(events, memory);
      await writeReports(join(cfg.runsDir, runId), cfg.runsDir, reportMd);
      console.log(join(cfg.runsDir, runId, 'morning-report.md'));
      break;
    }
    case 'status': {
      const cfg = loadConfig(process.env, process.cwd());
      const checkpointStore = new CheckpointStore(join(cfg.stateDir, 'checkpoint.json'));
      const checkpoint = await checkpointStore.load();
      if (!checkpoint) {
        console.log('no run yet');
      } else {
        console.log(JSON.stringify({
          runId: checkpoint.runId,
          cycle: checkpoint.cycle,
          phase: checkpoint.phase,
          spentUsd: checkpoint.spentUsd,
          stats: checkpoint.stats,
        }));
      }
      break;
    }
  }
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entry) {
  await main();
}

