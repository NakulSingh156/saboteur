import { appendFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { AgentDeps } from './loop.js';
import type { Exec, ExecResult } from './exec.js';

/** The parts of the system a step can touch, as drawn by `npm run viz`. */
export type PartId =
  | 'loop' | 'scout' | 'saboteur' | 'referee' | 'hunter' | 'prover' | 'publisher'
  | 'runner' | 'gemini' | 'nvidia' | 'models'
  | 'storage' | 'sonar' | 'github' | 'ufo-bug' | 'ufo-clean';

export interface StepRecord {
  id: string;
  ts: string;
  cycle: number;
  from: PartId;
  to: PartId;
  what: string;
  state: 'start' | 'ok' | 'error';
  ms?: number;
  note?: string;
}

interface Outcome { ok: boolean; note?: string }

const HOME_DIR = /\/(?:home|Users)\/[^/\s"']+/g;
const ANSI = /\u001b\[[0-9;]*m/g;

/** One short line without colour codes or the user's home folder. */
export function cleanNote(note: string, max = 140): string {
  const line = note.replace(ANSI, '').replace(HOME_DIR, '~').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * Writes what the crew touches, in order, to `runs/<runId>/steps.jsonl`: one
 * line when a step starts and one when it ends. Tracing must never break a
 * night, so write errors are ignored.
 */
export class Tracer {
  private file?: string;
  private prefix = '';
  private count = 0;
  private cycle: () => number = () => 0;
  private readonly active: PartId[] = ['loop'];

  constructor(private readonly clock: () => Date = () => new Date()) {}

  /** Starts writing to this run's folder. The pid lets a viewer see a hard crash. */
  open(runDir: string, cycle: () => number): void {
    this.cycle = cycle;
    this.prefix = this.clock().getTime().toString(36);
    this.file = join(runDir, 'steps.jsonl');
    try {
      mkdirSync(runDir, { recursive: true });
    } catch {
      // see class comment
    }
    this.write({ open: true, ts: this.clock().toISOString(), pid: process.pid });
  }

  /** The part that is working right now. */
  get current(): PartId {
    return this.active[this.active.length - 1];
  }

  async span<T>(to: PartId, what: string, work: () => Promise<T>, outcome: (result: T) => Outcome = () => ({ ok: true })): Promise<T> {
    const started = this.clock().getTime();
    const base = { id: `${this.prefix}-${++this.count}`, cycle: this.cycle(), from: this.current, to, what };
    const end = ({ ok, note }: Outcome) => {
      const now = this.clock();
      this.write({
        ...base, ts: now.toISOString(), state: ok ? 'ok' : 'error', ms: now.getTime() - started,
        ...(note ? { note: cleanNote(note) } : {}),
      });
    };
    this.write({ ...base, ts: new Date(started).toISOString(), state: 'start' });
    this.active.push(to);
    try {
      const result = await work();
      end(outcome(result));
      return result;
    } catch (e) {
      end({ ok: false, note: e instanceof Error ? e.message : String(e) });
      throw e;
    } finally {
      this.active.pop();
    }
  }

  private write(record: StepRecord | { open: true; ts: string; pid: number }): void {
    if (!this.file) return;
    try {
      appendFileSync(this.file, JSON.stringify(record) + '\n');
    } catch {
      // see class comment
    }
  }
}

interface CommandStep { to: PartId; what: string; outcome: (r: ExecResult) => Outcome }

const mustSucceed = (r: ExecResult): Outcome => ({ ok: r.code === 0 && !r.timedOut, note: r.code === 0 ? undefined : r.stderr });
// A failing test is a normal answer here, not a broken step.
const testResult = (r: ExecResult): Outcome => (r.timedOut ? { ok: false, note: 'timed out' } : { ok: true, note: r.code === 0 ? 'tests passed' : 'tests failed' });

/** Which part a command talks to; undefined for housekeeping that isn't worth showing. */
export function describeCommand(cmd: string, args: string[], cwd: string, testCmd: string[]): CommandStep | undefined {
  const copy: PartId = basename(cwd) === 'mutant' ? 'ufo-bug' : 'ufo-clean';
  const line = [cmd, ...args];
  if (args.includes('vitest') || line.join(' ') === testCmd.join(' ')) {
    const oneTest = args.some((a) => a.startsWith('test/saboteur/'));
    return { to: copy, what: oneTest ? 'run the new test' : 'run all tests', outcome: testResult };
  }
  if (cmd === 'git' && args[0] === 'apply' && !args.includes('--check')) {
    return { to: copy, what: args.includes('-R') ? 'take the bug out' : 'put the bug in', outcome: mustSucceed };
  }
  if (cmd === 'git' && args[0] === 'push') return { to: 'github', what: 'push the branch', outcome: mustSucceed };
  if (cmd === 'gh' && args[0] === 'pr') {
    return { to: 'github', what: args[1] === 'create' ? 'open the pull request' : 'look for an existing pull request', outcome: mustSucceed };
  }
  return undefined;
}

export function traceExec(exec: Exec, tracer: Tracer, testCmd: string[]): Exec {
  return (cmd, args, opts) => {
    const step = tracer.current === 'loop' ? undefined : describeCommand(cmd, args, opts.cwd, testCmd);
    if (!step) return exec(cmd, args, opts);
    return tracer.span(step.to, step.what, () => exec(cmd, args, opts), step.outcome);
  };
}

export function traceFetch(fetchFn: typeof fetch, tracer: Tracer): typeof fetch {
  return (input, init) => {
    const what = String(input).includes('/qualitygates/') ? 'check the quality gate' : 'read open issues';
    return tracer.span('sonar', what, () => fetchFn(input, init), (r) => ({ ok: r.ok, note: r.ok ? undefined : `HTTP ${r.status}` }));
  };
}

/** Shows every save of a store (memory, checkpoint) as a step to storage. */
export function traceSaves<T extends { save: (data: never) => Promise<void> }>(store: T, what: string, tracer: Tracer): T {
  const save = store.save.bind(store) as (data: never) => Promise<void>;
  store.save = (data) => tracer.span('storage', what, () => save(data));
  return store;
}

export function modelPart(spec: string): PartId {
  if (spec.startsWith('nvidia:')) return 'nvidia';
  return spec.startsWith('google:') || !spec.includes(':') ? 'gemini' : 'models';
}

/** The real agents, each wrapped in a step. */
export function traceAgents(t: Tracer): AgentDeps {
  return {
    scout: (...a) => t.span('scout', 'pick a file to attack', async () => (await import('./agents/scout.js')).scout(...a), (r) => ({ ok: true, note: r.file })),
    plantMutant: (...a) =>
      t.span('saboteur', 'plant one small bug', async () => (await import('./agents/saboteur.js')).plantMutant(...a), (r) =>
        'rejected' in r ? { ok: !/^(tirion failed|empty diff)/.test(r.rejected), note: `thrown away: ${r.rejected}` } : { ok: true, note: r.description }),
    referee: (...a) =>
      t.span('referee', 'see if the tests notice', async () => (await import('./agents/referee.js')).referee(...a), (r) => {
        if (r.verdict === 'broken') return { ok: false, note: 'the bug broke the build' };
        return { ok: true, note: r.verdict === 'killed' ? 'the tests caught it' : 'the tests missed it' };
      }),
    hunt: (...a) =>
      t.span('hunter', 'write a test that catches it', async () => (await import('./agents/hunter.js')).hunt(...a), (r) =>
        'error' in r ? { ok: false, note: r.error } : { ok: true, note: r.testPath }),
    prove: (...a) =>
      t.span('prover', 'check the proof', async () => (await import('./agents/prover.js')).prove(...a), (p) => {
        if (!p.passesOnMain) return { ok: false, note: 'the test fails on the correct code' };
        if (!p.failsOnMutant) return { ok: false, note: 'the test does not catch the bug' };
        return p.suiteGreenOnMain ? { ok: true, note: 'proved' } : { ok: false, note: 'the full suite fails with the new test' };
      }),
    publish: (...a) =>
      t.span('publisher', 'publish the test', async () => (await import('./agents/publisher.js')).publish(...a), (r) =>
        r.url ? { ok: true, note: r.url } : { ok: r.skipped === 'PUBLISH not set', note: r.skipped }),
  };
}
