import { fileURLToPath, pathToFileURL } from 'node:url';
import { promises as fs } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import process from 'node:process';
import { Config, loadConfig } from './config.js';
import { realExec } from './exec.js';
import { Git } from './git.js';
import { Sonar } from './sonar.js';
import { CheckpointStore } from './checkpoint.js';
import { MemoryStore } from './memory.js';
import { RunLog, isValidRunId, RunEvent } from './runlog.js';
import { buildSeries, renderSvg } from './chart.js';
import { LoopDeps } from './loop.js';
import { createOmegaTirionRunner, type TirionRunner } from './tirion.js';
import { Tracer, traceAgents, traceExec, traceFetch, traceSaves } from './trace.js';
import { stopOrphans } from './orphans.js';
import { SubagentSupervisor, FileSubagentSessionStore, LocalSandbox } from '@future-agi/omega-core';

export interface ParsedCommand {
  cmd: 'night' | 'report' | 'status' | 'chart' | 'judge' | 'viz';
  runId?: string;
  runIds?: string[];
  labelOverrides?: Map<string, string>;
}

export function parseCommand(argv: string[]): ParsedCommand {
  if (argv.length === 0) {
    throw new Error('No command provided. Usage: night | viz | report [runId] | status | chart [runId...] [runId=label...] | judge [runId]');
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
    case 'judge':
      if (argv.length > 2) {
        throw new Error('judge command accepts at most one argument (runId)');
      }
      return { cmd: 'judge', runId: argv[1] };
    case 'status':
      if (argv.length > 1) {
        throw new Error('status command does not accept arguments');
      }
      return { cmd: 'status' };
    case 'viz':
      return { cmd: 'viz' };
    case 'chart': {
      const args = argv.slice(1);
      const runIds: string[] = [];
      const labelOverrides = new Map<string, string>();
      for (const arg of args) {
        const eqIndex = arg.indexOf('=');
        if (eqIndex > 0) {
          const runId = arg.slice(0, eqIndex);
          const label = arg.slice(eqIndex + 1);
          runIds.push(runId);
          labelOverrides.set(runId, label);
        } else {
          runIds.push(arg);
        }
      }
      return { cmd: 'chart', runIds, labelOverrides };
    }
    default:
      throw new Error(`Unknown command: ${cmd}. Usage: night | viz | report [runId] | status | chart [runId...] [runId=label...] | judge [runId]`);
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
  // The sweep only updates Omega's records; the processes themselves are still running.
  const stopped = await stopOrphans(realExec, join(cfg.stateDir, 'wt'));
  if (stopped > 0) console.log(`stopped ${stopped} Tirion call(s) left over from a crashed run`);

  const sandbox = new LocalSandbox(join(cfg.stateDir, 'wt'));

  const clock = () => new Date();

  // The runner is built before the run id is known, so it logs to whichever run log was opened last.
  let runLog: RunLog | undefined;
  const runnerLog: Pick<RunLog, 'append' | 'lastCycle'> = {
    append: async (cycle, type, data = {}) =>
      runLog?.append(cycle, type, data) ?? { ts: clock().toISOString(), runId: '', cycle, type, data },
    get lastCycle() { return runLog?.lastCycle ?? 0; },
  };

  const tracer = new Tracer(clock);
  const runModel = createOmegaTirionRunner({
    bin: cfg.tirionBin,
    supervisor,
    sandbox,
    runId: 'night',
    log: runnerLog,
    tracer,
    shouldStop: () => stopSignal.stopped,
  });

  const tirion: TirionRunner = (req) =>
    tracer.span('runner', 'run a model under supervision', () => runModel(req), (r) => ({ ok: r.ok, note: r.ok ? r.model?.split(/[:/]/).pop() : r.error }));

  const exec = traceExec(realExec, tracer, cfg.targetTestCmd);
  const rng = Math.random;
  const checkpoints = traceSaves(new CheckpointStore(join(cfg.stateDir, 'checkpoint.json')), 'save the checkpoint', tracer);
  const memoryStore = traceSaves(new MemoryStore(join(cfg.stateDir, 'memory.json')), 'save what was learned', tracer);
  const log = (runId: string) => {
    const opened = new RunLog(cfg.runsDir, runId);
    runLog = opened;
    tracer.open(opened.dir, () => opened.lastCycle);
    return opened;
  };
  const listSrcFilesFn = async () => {
    const map = await listSrcFiles(cfg.targetRepo, cfg.targetSrcGlob);
    return Array.from(map.entries()).map(([file, lines]) => ({ file, lines }));
  };

  return {
    cfg,
    exec,
    git: new Git(exec, cfg.targetRepo),
    sonar: new Sonar({ url: cfg.sonarUrl, token: cfg.sonarToken, fetchFn: traceFetch(globalThis.fetch, tracer) }),
    tirion,
    clock,
    rng,
    checkpoints,
    memoryStore,
    log,
    listSrcFiles: listSrcFilesFn,
    stopSignal,
    agents: traceAgents(tracer),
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
      // The explicit argument must use the newRunId timestamp format; an id
      // inherited from the checkpoint is already trusted.
      if (parsed.runId !== undefined && !isValidRunId(parsed.runId)) {
        console.error(`Invalid runId: ${parsed.runId}. Expected a timestamp like 2026-12-17T21-32-14.451Z.`);
        process.exit(1);
      }
      const runLog = new RunLog(cfg.runsDir, runId);
      const events = await runLog.readAll();
      if (events.length === 0) {
        console.error(`No events found for run ${runId} in ${cfg.runsDir}.`);
        process.exit(1);
      }
      const memoryStore = new MemoryStore(join(cfg.stateDir, 'memory.json'));
      const memory = await memoryStore.load();
      const { morningReport, writeReports } = await import('./report.js');
      const reportMd = morningReport(events, memory);
      await writeReports(join(cfg.runsDir, runId), cfg.runsDir, reportMd);
      console.log(join(cfg.runsDir, runId, 'morning-report.md'));
      break;
    }
    case 'judge': {
      const cfg = loadConfig(process.env, process.cwd());
      const { judge: runJudge } = await import('./judge.js');
      if (parsed.runId) {
        // The explicit argument must use the newRunId timestamp format, same as report.
        if (!isValidRunId(parsed.runId)) {
          console.error(`Invalid runId: ${parsed.runId}. Expected a timestamp like 2026-12-17T21-32-14.451Z.`);
          process.exit(1);
        }
        const before = await runJudge({ exec: realExec, cfg }, { withProved: false });
        const after = await runJudge({ exec: realExec, cfg }, { runId: parsed.runId, withProved: true });
        const delta = {
          score: Math.round((after.score - before.score) * 100) / 100,
          killed: after.killed - before.killed,
          timeout: after.timeout - before.timeout,
          survived: after.survived - before.survived,
          noCoverage: after.noCoverage - before.noCoverage,
          total: after.total - before.total,
          testsAdded: after.testsAdded,
        };
        const judgePath = join(cfg.runsDir, parsed.runId, 'judge.json');
        await fs.mkdir(join(cfg.runsDir, parsed.runId), { recursive: true });
        await fs.writeFile(judgePath, JSON.stringify({ before, after, delta }, null, 2), 'utf8');
        console.log(judgePath);
      } else {
        const result = await runJudge({ exec: realExec, cfg }, { withProved: false });
        console.log(JSON.stringify(result));
      }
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
    case 'viz': {
      // Needs no .env: it only reads the runs folder.
      const { createVizServer } = await import('./viz/server.js');
      const port = Number(process.env['VIZ_PORT'] ?? 4173);
      const server = createVizServer({
        runsDir: resolve(process.cwd(), process.env['RUNS_DIR'] ?? 'runs'),
        assetsDir: fileURLToPath(new URL('../viz', import.meta.url)),
      });
      server.once('error', (e) => {
        console.error((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${port} is already in use. Is the live view open already? Set VIZ_PORT to use another port.` : e.message);
        process.exitCode = 1;
      });
      server.listen(port, '127.0.0.1', () => console.log(`Live view: http://localhost:${port}/viz`));
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => process.exit(0));
      break;
    }
    case 'chart': {
      const cfg = loadConfig(process.env, process.cwd());
      let runIds = parsed.runIds;
      const labelOverrides = parsed.labelOverrides ?? new Map<string, string>();
      
      if (!runIds || runIds.length === 0) {
        // Find all run directories with events.jsonl containing at least 5 mutant_planted events
        const runsDir = cfg.runsDir;
        let entries;
        try {
          entries = await fs.readdir(runsDir, { withFileTypes: true });
        } catch {
          console.error('No runs directory found');
          process.exit(1);
        }
        
        const validRuns: { runId: string; firstEventTs: string }[] = [];
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const eventsPath = join(runsDir, entry.name, 'events.jsonl');
          try {
            const content = await fs.readFile(eventsPath, 'utf8');
            const lines = content.trim().split('\n').filter(l => l.trim());
            let plantedCount = 0;
            let firstEventTs: string | null = null;
            for (const line of lines) {
              try {
                const event = JSON.parse(line);
                if (!firstEventTs) firstEventTs = event.ts;
                if (event.type === 'mutant_planted') plantedCount++;
              } catch {
                // skip invalid lines
              }
            }
            if (plantedCount >= 5 && firstEventTs) {
              validRuns.push({ runId: entry.name, firstEventTs });
            }
          } catch {
            // skip unreadable directories
          }
        }
        
        validRuns.sort((a, b) => a.runId.localeCompare(b.runId));
        runIds = validRuns.map(r => r.runId);
      }
      
      if (!runIds || runIds.length === 0) {
        console.error('No valid runs found for chart');
        process.exit(1);
      }
      
      // Pre-load events to get first event times for default labels
      const runEvents = new Map<string, ReturnType<typeof RunLog.prototype.readAll>>();
      for (const runId of runIds) {
        const runLog = new RunLog(cfg.runsDir, runId);
        runEvents.set(runId, runLog.readAll());
      }
      const eventsMap = new Map<string, RunEvent[]>();
      for (const [runId, promise] of runEvents) {
        eventsMap.set(runId, await promise);
      }
      
      const nights = [];
      for (let i = 0; i < runIds.length; i++) {
        const runId = runIds[i];
        const events = eventsMap.get(runId) ?? [];
        
        // Default label: "Run N · D Mon HH:MM" using first event time in LOCAL time
        let label = runId;
        if (events.length > 0) {
          const firstEvent = events[0];
          const date = new Date(firstEvent.ts);
          const day = date.getDate();
          const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          const month = monthNames[date.getMonth()];
          const hours = String(date.getHours()).padStart(2, '0');
          const minutes = String(date.getMinutes()).padStart(2, '0');
          label = `Run ${i + 1} · ${day} ${month} ${hours}:${minutes}`;
        }
        
        // Override if provided
        if (labelOverrides.has(runId)) {
          label = labelOverrides.get(runId)!;
        }
        
        nights.push(buildSeries(label, events));
      }
      
      const svg = renderSvg(nights);
      const outputPath = join(cfg.runsDir, 'learning-curve.svg');
      await fs.writeFile(outputPath, svg, 'utf8');
      console.log(outputPath);
      break;
    }
  }
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entry) {
  await main();
}

