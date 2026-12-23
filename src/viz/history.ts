import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { isValidRunId, type RunEvent } from '../runlog.js';
import { cleanNote, modelPart, type PartId, type StepRecord } from '../trace.js';
import { failureReason } from '../tirion.js';

/** One step as the page draws it. `t1` is null while the step is still running. */
export interface VizStep {
  id: string;
  cycle: number;
  from: PartId;
  to: PartId;
  what: string;
  t0: number;
  t1: number | null;
  ok: boolean | null;
  note?: string;
}

export type Outcome = 'rejected' | 'caught' | 'gave-up' | 'proved' | 'published' | 'running';

export interface VizCycle { n: number; t0: number; t1: number; file: string; outcome: Outcome; bug?: string; url?: string }

export interface Totals { cycles: number; planted: number; caught: number; survived: number; proved: number; prs: number }

export interface RunSummary {
  runId: string;
  startedAt: number;
  endedAt: number;
  finished: boolean;
  /** False for runs from before step recording: their steps are read from the run log and show less. */
  traced: boolean;
  totals: Totals;
  cycles: VizCycle[];
}

const time = (ts: string): number => new Date(ts).getTime();

export function parseLines<T>(text: string): T[] {
  const out: T[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
      // a line that is still being written
    }
  }
  return out;
}

export function toVizStep(r: StepRecord): VizStep {
  const at = time(r.ts);
  const done = r.state !== 'start';
  return {
    id: r.id, cycle: r.cycle, from: r.from, to: r.to, what: r.what,
    t0: done ? at - (r.ms ?? 0) : at, t1: done ? at : null, ok: done ? r.state === 'ok' : null,
    ...(r.note ? { note: r.note } : {}),
  };
}

export interface OpenRecord { open: true; ts: string; pid: number }

export const CUT_OFF = 'cut off when the process stopped';

/** True when a process is still running. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Pairs the start and end lines. A step still open when the process is gone
 * was cut off, so it ends with the last line that process wrote.
 */
export function stepsFromTrace(records: (StepRecord | OpenRecord)[], stillRunning = true): VizStep[] {
  const byId = new Map<string, VizStep>();
  let last = 0;
  const cutOff = () => {
    for (const s of byId.values()) if (s.t1 === null) Object.assign(s, { t1: Math.max(last, s.t0 + 1), ok: false, note: CUT_OFF });
  };
  for (const r of records) {
    if ('open' in r) cutOff();
    else byId.set(r.id, toVizStep(r));
    last = time(r.ts);
  }
  if (!stillRunning) cutOff();
  return [...byId.values()].sort((a, b) => a.t0 - b.t0);
}

function failedProof(d: Record<string, unknown>): string {
  if (!d.passesOnMain) return 'the test fails on the correct code';
  return d.failsOnMutant ? 'the full suite fails with the new test' : 'the test does not catch the bug';
}

/**
 * Steps for runs recorded before steps.jsonl existed. Only what the run log
 * proves: no memory, SonarQube or git steps, because the log never named them.
 */
export function stepsFromEvents(events: RunEvent[]): VizStep[] {
  const steps: VizStep[] = [];
  let cycleStart = 0;
  let agentStart = 0;
  const add = (e: RunEvent, from: PartId, to: PartId, what: string, t0: number, ok: boolean, note?: unknown) => {
    steps.push({ id: `e${steps.length}`, cycle: e.cycle, from, to, what, t0, t1: time(e.ts), ok, ...(note ? { note: cleanNote(String(note)) } : {}) });
  };
  for (const e of events) {
    const t = time(e.ts);
    const d = e.data;
    switch (e.type) {
      case 'cycle_started': cycleStart = agentStart = t; break;
      case 'target_chosen': add(e, 'loop', 'scout', 'pick a file to attack', cycleStart || t, true, d.file); agentStart = t; break;
      case 'model_attempt': {
        const model = String(d.model);
        const agent: PartId = String(d.label).startsWith('hunter') ? 'hunter' : 'saboteur';
        const t0 = t - Number(d.durationMs ?? 0);
        add(e, agent, 'runner', 'run a model under supervision', t0, Boolean(d.ok));
        add(e, 'runner', modelPart(model), `ask ${model.split(/[:/]/).pop()}`, t0, Boolean(d.ok), d.ok ? undefined : failureReason(Number(d.exitCode), d.error as string | undefined));
        break;
      }
      case 'mutant_planted': add(e, 'loop', 'saboteur', 'plant one small bug', agentStart || t, true, d.description); agentStart = t; break;
      case 'mutant_rejected': add(e, 'loop', 'saboteur', 'plant one small bug', agentStart || t, !/^(tirion failed|empty diff)/.test(String(d.reason)), `thrown away: ${d.reason}`); agentStart = t; break;
      case 'mutant_killed': add(e, 'loop', 'referee', 'see if the tests notice', t - Number(d.durationMs ?? 0), true, 'the tests caught it'); break;
      case 'mutant_survived': add(e, 'loop', 'referee', 'see if the tests notice', t - Number(d.durationMs ?? 0), true, 'the tests missed it'); agentStart = t; break;
      case 'hunter_attempt': add(e, 'loop', 'hunter', 'write a test that catches it', agentStart || t, !d.error, d.error ?? d.testPath); agentStart = t; break;
      case 'test_proved': add(e, 'loop', 'prover', 'check the proof', agentStart || t, true, 'proved'); agentStart = t; break;
      case 'test_failed_proof': add(e, 'loop', 'prover', 'check the proof', agentStart || t, false, failedProof(d)); agentStart = t; break;
      case 'pr_opened':
        add(e, 'loop', 'publisher', 'publish the test', agentStart || t, true, d.url);
        add(e, 'publisher', 'github', 'open the pull request', agentStart || t, true, d.url);
        break;
      default: break;
    }
  }
  return steps.sort((a, b) => a.t0 - b.t0);
}

export function summarize(runId: string, events: RunEvent[], traced: boolean): RunSummary {
  const totals: Totals = { cycles: 0, planted: 0, caught: 0, survived: 0, proved: 0, prs: 0 };
  const cycles: VizCycle[] = [];
  let finished = false;
  for (const e of events) {
    const t = time(e.ts);
    let c = cycles.at(-1);
    if (e.type === 'cycle_started' && c?.n !== e.cycle) {
      if (c && c.outcome === 'running') c.outcome = 'gave-up';
      c = { n: e.cycle, t0: t, t1: t, file: '', outcome: 'running' };
      cycles.push(c);
      totals.cycles++;
    }
    if (e.type === 'run_finished' || e.type === 'run_stopped') finished = true;
    if (e.type === 'run_resumed') finished = false;
    if (!c || c.n !== e.cycle) continue;
    c.t1 = t;
    switch (e.type) {
      case 'target_chosen': c.file = String(e.data.file); break;
      case 'mutant_planted': totals.planted++; c.bug = cleanNote(String(e.data.description)); break;
      case 'mutant_rejected': c.outcome = 'rejected'; break;
      case 'mutant_killed': totals.caught++; c.outcome = 'caught'; break;
      case 'mutant_survived': totals.survived++; break;
      case 'mutant_parked': c.outcome = 'gave-up'; break;
      case 'test_proved': totals.proved++; c.outcome = 'proved'; break;
      case 'pr_opened': totals.prs++; c.outcome = 'published'; c.url = String(e.data.url); break;
      default: break;
    }
  }
  const lastCycle = cycles.at(-1);
  if (finished && lastCycle?.outcome === 'running') lastCycle.outcome = 'gave-up';
  return {
    runId, traced, finished, totals, cycles,
    startedAt: events.length > 0 ? time(events[0].ts) : 0,
    endedAt: events.length > 0 ? time(events[events.length - 1].ts) : 0,
  };
}

const PUBLIC_FIELDS = new Set([
  'file', 'kind', 'reason', 'mutantId', 'description', 'diff', 'attempt', 'error', 'testPath', 'url', 'skipped', 'label', 'model', 'ok',
  'durationMs', 'costUsd', 'spentUsd', 'passesOnMain', 'failsOnMutant', 'suiteGreenOnMain', 'phase', 'waitMs', 'models', 'sleptMs',
]);

/** Keeps only the fields the page shows; test output and local paths stay out. */
export function publicEvent(e: RunEvent): RunEvent {
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(e.data)) {
    if (!PUBLIC_FIELDS.has(k)) continue;
    data[k] = typeof v === 'string' && k !== 'diff' ? cleanNote(v, 600) : v;
  }
  return { ts: e.ts, runId: e.runId, cycle: e.cycle, type: e.type, data };
}

const read = (file: string): Promise<string> => fs.readFile(file, 'utf8').catch(() => '');

export async function loadRun(runsDir: string, runId: string, alive = isAlive): Promise<{ summary: RunSummary; steps: VizStep[]; events: RunEvent[]; pid?: number }> {
  const events = parseLines<RunEvent>(await read(join(runsDir, runId, 'events.jsonl')));
  const lines = parseLines<StepRecord | OpenRecord>(await read(join(runsDir, runId, 'steps.jsonl')));
  const traced = lines.length > 0;
  const pid = lines.filter((l): l is OpenRecord => 'open' in l).at(-1)?.pid;
  const summary = summarize(runId, events, traced);
  return {
    summary,
    steps: traced ? stepsFromTrace(lines, !summary.finished && pid !== undefined && alive(pid)) : stepsFromEvents(events),
    events: events.map(publicEvent),
    pid,
  };
}

/** Runs with at least one cycle, oldest first. */
export async function listRuns(runsDir: string): Promise<RunSummary[]> {
  const names = await fs.readdir(runsDir).catch(() => [] as string[]);
  const runs: RunSummary[] = [];
  for (const name of names.filter(isValidRunId).sort((a, b) => a.localeCompare(b))) {
    const { summary } = await loadRun(runsDir, name);
    if (summary.cycles.length > 0) runs.push(summary);
  }
  return runs;
}
