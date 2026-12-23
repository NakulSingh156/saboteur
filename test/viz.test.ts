import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import os from 'node:os';
import { join } from 'node:path';
import type { EventType, RunEvent } from '../src/runlog.js';
import { CUT_OFF, isAlive, listRuns, loadRun, parseLines, publicEvent, stepsFromEvents, stepsFromTrace, summarize } from '../src/viz/history.js';
import { createVizServer, RunWatcher } from '../src/viz/server.js';

const RUN = '2026-12-22T13-32-20.309Z';
const T0 = Date.UTC(2026, 11, 22, 13, 32, 20);
const ev = (s: number, cycle: number, type: EventType, data: Record<string, unknown> = {}): RunEvent => ({ ts: new Date(T0 + s * 1000).toISOString(), runId: RUN, cycle, type, data });

const night: RunEvent[] = [
  ev(0, 0, 'run_started'),
  ev(1, 1, 'cycle_started'),
  ev(2, 1, 'target_chosen', { file: 'src/url.ts' }),
  ev(10, 1, 'model_attempt', { label: 'saboteur-src/url.ts', model: 'nvidia:qwen/qwen4', ok: false, exitCode: 143, durationMs: 5000 }),
  ev(20, 1, 'model_attempt', { label: 'saboteur-src/url.ts', model: 'google:gemini-x', ok: true, exitCode: 0, durationMs: 9000 }),
  ev(21, 1, 'mutant_planted', { mutantId: 'a', file: 'src/url.ts', description: 'port is "0"', diff: '-a\n+b' }),
  ev(23, 1, 'mutant_survived', { mutantId: 'a', durationMs: 1500 }),
  ev(40, 1, 'model_attempt', { label: 'hunter-a-1', model: 'google:gemini-x', ok: true, exitCode: 0, durationMs: 9000 }),
  ev(41, 1, 'hunter_attempt', { attempt: 1, testPath: 'test/saboteur/a.test.ts' }),
  ev(44, 1, 'test_failed_proof', { passesOnMain: true, failsOnMutant: false, mainOutput: '/home/me/x' }),
  ev(60, 1, 'hunter_attempt', { attempt: 2, testPath: 'test/saboteur/a.test.ts' }),
  ev(63, 1, 'test_proved', { mutantId: 'a', savedTo: { test: '/home/me/x' } }),
  ev(69, 1, 'pr_opened', { url: 'https://github.com/o/r/pull/1' }),
  ev(70, 2, 'cycle_started'), ev(71, 2, 'target_chosen', { file: 'src/a.ts' }), ev(80, 2, 'mutant_planted', { description: 'x' }), ev(81, 2, 'mutant_killed', { durationMs: 900 }),
  ev(82, 3, 'cycle_started'), ev(83, 3, 'target_chosen', { file: 'src/a.ts' }), ev(90, 3, 'mutant_rejected', { reason: 'tirion failed: x' }),
  ev(91, 4, 'cycle_started'), ev(92, 4, 'mutant_planted', { description: 'x' }), ev(93, 4, 'mutant_survived', {}), ev(95, 4, 'test_failed_proof', { passesOnMain: false }),
  ev(96, 4, 'test_failed_proof', { passesOnMain: true, failsOnMutant: true }),
  ev(97, 5, 'cycle_started'), ev(98, 5, 'mutant_survived', {}), ev(99, 5, 'mutant_parked', {}),
];
const trace = [
  { open: true, ts: new Date(T0).toISOString(), pid: 4242 },
  { id: 'x-1', ts: new Date(T0 + 1000).toISOString(), cycle: 1, from: 'loop', to: 'scout', what: 'pick a file', state: 'start' },
  { id: 'x-2', ts: new Date(T0 + 1100).toISOString(), cycle: 1, from: 'scout', to: 'sonar', what: 'read open issues', state: 'start' },
  { id: 'x-2', ts: new Date(T0 + 1400).toISOString(), cycle: 1, from: 'scout', to: 'sonar', what: 'read open issues', state: 'ok', ms: 300 },
];
const lines = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(join(os.tmpdir(), 'saboteur-viz-')); });
afterEach(() => fs.rm(dir, { recursive: true, force: true }));
const writeRun = async (runId: string, events: unknown[], steps?: unknown[]) => {
  await fs.mkdir(join(dir, runId), { recursive: true });
  await fs.writeFile(join(dir, runId, 'events.jsonl'), lines(events));
  if (steps) await fs.writeFile(join(dir, runId, 'steps.jsonl'), lines(steps));
};

describe('history', () => {
  it('reads steps out of an old run log without inventing any', () => {
    const steps = stepsFromEvents(night);
    expect(steps.filter((s) => s.cycle === 1).map((s) => `${s.from}>${s.to}:${s.ok}`)).toEqual([
      'loop>scout:true', 'loop>saboteur:true', 'saboteur>runner:false', 'runner>nvidia:false', 'saboteur>runner:true', 'runner>gemini:true', 'loop>referee:true',
      'loop>hunter:true', 'hunter>runner:true', 'runner>gemini:true', 'loop>prover:false', 'loop>hunter:true', 'loop>prover:true', 'loop>publisher:true', 'publisher>github:true',
    ]);
    expect(steps.some((s) => s.to === 'sonar' || s.to === 'storage')).toBe(false);
    expect(steps.find((s) => s.to === 'nvidia')).toMatchObject({ t0: T0 + 5000, t1: T0 + 10000, note: 'too slow, stopped at the time limit' });
    expect(steps.filter((s) => s.to === 'prover').map((s) => s.note)).toEqual(['the test does not catch the bug', 'proved', 'the test fails on the correct code', 'the full suite fails with the new test']);
  });

  it('sums up a run and how far each bug got', () => {
    const s = summarize(RUN, night, false);
    expect(s.totals).toEqual({ cycles: 5, planted: 3, caught: 1, survived: 3, proved: 1, prs: 1 });
    expect(s.cycles.map((c) => c.outcome)).toEqual(['published', 'caught', 'rejected', 'gave-up', 'gave-up']);
    expect(s.finished).toBe(false);
    const stopped = summarize(RUN, [ev(0, 1, 'cycle_started'), ev(1, 1, 'run_stopped')], false);
    expect(stopped).toMatchObject({ finished: true, cycles: [{ outcome: 'gave-up' }] });
    expect(summarize(RUN, [], false)).toMatchObject({ startedAt: 0, cycles: [] });
  });

  it('pairs start and end lines and keeps a running step open', () => {
    expect(stepsFromTrace(trace as never)).toMatchObject([{ id: 'x-1', t1: null, ok: null }, { id: 'x-2', t0: T0 + 1100, t1: T0 + 1400, ok: true }]);
  });

  it('ends a step that a crash cut off with the last line of that process', () => {
    const cut = { id: 'x-1', t1: T0 + 1401, ok: false, note: CUT_OFF };
    expect(stepsFromTrace(trace as never, false)[0]).toMatchObject(cut);
    const restarted = [...trace, { open: true, ts: new Date(T0 + 9000).toISOString(), pid: 7 }, { ...trace[1], id: 'y-1', ts: new Date(T0 + 9100).toISOString() }];
    expect(stepsFromTrace(restarted as never)).toMatchObject([cut, { id: 'x-2' }, { id: 'y-1', t1: null }]);
  });

  it('keeps test output and local paths out of what the page gets', () => {
    expect(publicEvent(night[9]).data).toEqual({ passesOnMain: true, failsOnMutant: false });
    expect(publicEvent(night[11]).data).toEqual({ mutantId: 'a' });
    expect(publicEvent(night[5]).data.diff).toBe('-a\n+b');
  });

  it('skips a half-written line, runs without cycles and folders that are not runs', async () => {
    expect(parseLines('{"a":1}\n{"b":')).toEqual([{ a: 1 }]);
    await writeRun(RUN, night);
    await writeRun('2026-12-21T00-00-00.000Z', [ev(0, 0, 'run_started')]);
    await fs.mkdir(join(dir, 'notes'));
    expect((await listRuns(dir)).map((r) => r.runId)).toEqual([RUN]);
    expect(await listRuns(join(dir, 'missing'))).toEqual([]);
  });

  it('uses recorded steps when the run has them', async () => {
    await writeRun(RUN, night, trace);
    const run = await loadRun(dir, RUN, () => true);
    expect(run).toMatchObject({ pid: 4242, summary: { traced: true }, steps: [{ t1: null }, { ok: true }] });
    expect((await loadRun(dir, RUN, () => false)).steps[0].note).toBe(CUT_OFF);
    expect(run.steps.map((s) => s.to)).toEqual(['scout', 'sonar']);
  });
});

describe('RunWatcher', () => {
  it('sends only news, notices a crash, a finish and a new run', async () => {
    const sent: [string, unknown][] = [];
    let alive = true;
    const watcher = new RunWatcher(dir, (type, data) => sent.push([type, data]), () => alive);
    await watcher.poll();
    expect(watcher.status).toBe('none');
    await writeRun(RUN, night.slice(0, 2), trace.slice(0, 2));
    await watcher.poll();
    expect(watcher).toMatchObject({ runId: RUN, status: 'working' });
    expect(sent.map(([t]) => t)).toEqual(['run', 'step', 'event', 'event', 'status']);

    // Opened while this run exists already: the page loads it, so nothing is sent.
    const late: string[] = [];
    const second = new RunWatcher(dir, (type) => late.push(type), () => true);
    await second.poll();
    expect([second.status, late]).toEqual(['working', []]);
    sent.length = 0;

    await fs.appendFile(join(dir, RUN, 'steps.jsonl'), lines([trace[2]]) + JSON.stringify(trace[3]).slice(0, 20));
    await fs.appendFile(join(dir, RUN, 'events.jsonl'), lines([night[2]]));
    await watcher.poll();
    expect(sent.map(([t]) => t)).toEqual(['step', 'event']);
    await fs.appendFile(join(dir, RUN, 'steps.jsonl'), JSON.stringify(trace[3]).slice(20) + '\n');
    await watcher.poll();
    expect(sent.at(-1)).toMatchObject(['step', { id: 'x-2', ok: true }]);

    alive = false;
    await watcher.poll();
    expect(sent.at(-1)).toEqual(['status', { status: 'crashed' }]);
    alive = true;
    await fs.appendFile(join(dir, RUN, 'events.jsonl'), lines([ev(100, 5, 'run_resumed')]));
    await watcher.poll();
    expect(watcher.status).toBe('working');
    await fs.appendFile(join(dir, RUN, 'events.jsonl'), lines([ev(101, 5, 'run_finished')]));
    await watcher.poll();
    expect(watcher.status).toBe('finished');

    await writeRun('2026-12-23T01-00-00.000Z', [ev(0, 0, 'run_started')], [trace[0]]);
    await watcher.poll();
    expect(sent.slice(-3).map(([t]) => t)).toEqual(['run', 'event', 'status']);
  });

  it('isAlive knows a running process from a missing one', () => {
    expect(isAlive(process.pid)).toBe(true);
    expect(isAlive(2 ** 22 + 1)).toBe(false);
  });
});

describe('createVizServer', () => {
  let server: Server;
  let base: string;
  beforeEach(async () => {
    await fs.mkdir(join(dir, 'assets'));
    await fs.writeFile(join(dir, 'assets', 'index.html'), '<h1>hi</h1>');
    await fs.writeFile(join(dir, 'secret.txt'), 'no');
    await writeRun(RUN, night, trace);
    server = createVizServer({ runsDir: dir, assetsDir: join(dir, 'assets'), pollMs: 20 });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => { server.closeAllConnections(); server.close(); });

  it('serves the page, the runs and nothing outside its folder', async () => {
    const page = await fetch(base);
    expect(page.url).toBe(`${base}/viz`);
    expect(await page.text()).toBe('<h1>hi</h1>');
    expect(await (await fetch(`${base}/viz/api/runs`)).json()).toMatchObject([{ runId: RUN, totals: { prs: 1 } }]);
    expect(await (await fetch(`${base}/viz/api/runs/${RUN}`)).json()).toMatchObject({ summary: { runId: RUN }, steps: [{ to: 'scout' }, { to: 'sonar' }] });
    for (const path of ['/viz/api/runs/nope', '/viz/api/runs/2020-01-01T00-00-00.000Z', '/viz/..%2Fsecret.txt', '/viz/missing.js', '/other']) expect((await fetch(base + path)).status, path).toBe(404);
    expect((await fetch(`${base}/viz/%E0%A4%A`)).status).toBe(500);
  });

  it('streams a new step to an open page', async () => {
    const res = await fetch(`${base}/viz/api/stream`);
    const reader = res.body!.getReader();
    const text = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await text()).toContain('event: hello');
    await fs.appendFile(join(dir, RUN, 'steps.jsonl'), lines([{ ...trace[2], id: 'x-3' }]));
    let seen = '';
    while (!seen.includes('x-3')) seen += await text();
    expect(seen).toContain('event: step');
    await reader.cancel();
  });
});
