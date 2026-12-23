import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { cleanNote, describeCommand, modelPart, traceAgents, traceExec, traceFetch, traceSaves, Tracer, type StepRecord } from '../src/trace.js';
import type { Exec, ExecResult } from '../src/exec.js';
import type { Config } from '../src/config.js';
import type { Git } from '../src/git.js';
import type { Mutant } from '../src/agents/saboteur.js';

const result = (over: Partial<ExecResult> = {}): ExecResult => ({ code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 5, ...over });
const testCmd = ['npx', 'vitest', 'run', '--reporter=dot'];

let dir: string;
let now: number;
let tracer: Tracer;
const steps = async (): Promise<StepRecord[]> =>
  (await fs.readFile(join(dir, 'run', 'steps.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l)).filter((r) => !r.open);

beforeEach(async () => {
  dir = await fs.mkdtemp(join(os.tmpdir(), 'saboteur-trace-'));
  now = 1_000;
  tracer = new Tracer(() => new Date(now));
  tracer.open(join(dir, 'run'), () => 7);
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('Tracer', () => {
  it('writes a start and an end line with the caller, time and outcome', async () => {
    await tracer.span('scout', 'pick a file', async () => { now += 250; return 'src/url.ts'; }, (f) => ({ ok: true, note: f }));
    const [start, end] = await steps();
    expect(start).toMatchObject({ cycle: 7, from: 'loop', to: 'scout', what: 'pick a file', state: 'start' });
    expect(end).toMatchObject({ id: start.id, state: 'ok', ms: 250, note: 'src/url.ts' });
  });

  it('knows which part called which when steps are nested', async () => {
    await tracer.span('hunter', 'write a test', () => tracer.span('runner', 'run a model', () => tracer.span('gemini', 'ask', async () => 1)));
    expect((await steps()).filter((s) => s.state === 'start').map((s) => `${s.from}>${s.to}`)).toEqual(['loop>hunter', 'hunter>runner', 'runner>gemini']);
    expect(tracer.current).toBe('loop');
  });

  it('records a thrown error and passes it on', async () => {
    await expect(tracer.span('github', 'push', async () => { throw new Error('no network'); })).rejects.toThrow('no network');
    expect((await steps())[1]).toMatchObject({ state: 'error', note: 'no network' });
    expect(tracer.current).toBe('loop');
  });

  it('records its pid when a run opens', async () => {
    const [first] = (await fs.readFile(join(dir, 'run', 'steps.jsonl'), 'utf8')).split('\n');
    expect(JSON.parse(first)).toMatchObject({ open: true, pid: process.pid });
  });

  it('never breaks the work when nothing can be written', async () => {
    await fs.writeFile(join(dir, 'file'), '');
    const broken = new Tracer();
    broken.open(join(dir, 'file', 'run'), () => 1);
    expect(await broken.span('scout', 'x', async () => 42)).toBe(42);
    expect(await new Tracer().span('scout', 'x', async () => 43)).toBe(43);
  });
});

describe('cleanNote', () => {
  it('drops colours, home folders and line breaks, and keeps it short', () => {
    expect(cleanNote('\u001b[31mfail\u001b[0m in\n /home/someone/ufo/a.ts')).toBe('fail in ~/ufo/a.ts');
    expect(cleanNote('x'.repeat(500))).toHaveLength(140);
  });
});

describe('describeCommand', () => {
  it('names the copy of ufo, the tests and the outcome', () => {
    const all = describeCommand('npx', testCmd.slice(1), '/state/wt/mutant', testCmd)!;
    expect(all).toMatchObject({ to: 'ufo-bug', what: 'run all tests' });
    expect(all.outcome(result({ code: 1 }))).toEqual({ ok: true, note: 'tests failed' });
    expect(all.outcome(result())).toEqual({ ok: true, note: 'tests passed' });
    expect(all.outcome(result({ timedOut: true }))).toEqual({ ok: false, note: 'timed out' });
    expect(describeCommand('npx', ['vitest', 'run', 'test/saboteur/a.test.ts'], '/state/wt/main', testCmd)).toMatchObject({ to: 'ufo-clean', what: 'run the new test' });
    expect(describeCommand('make', ['test'], '/state/wt/main', ['make', 'test'])).toMatchObject({ what: 'run all tests' });
  });

  it('covers patches, pushes and pull requests, and skips housekeeping', () => {
    const at = (cmd: string, ...args: string[]) => describeCommand(cmd, args, '/state/wt/main', testCmd);
    expect(at('git', 'apply')).toMatchObject({ to: 'ufo-clean', what: 'put the bug in' });
    expect(at('git', 'apply', '-R')).toMatchObject({ what: 'take the bug out' });
    expect(at('git', 'push', 'origin', 'b')).toMatchObject({ to: 'github' });
    expect(at('gh', 'pr', 'create')).toMatchObject({ what: 'open the pull request' });
    expect(at('gh', 'pr', 'list')).toMatchObject({ what: 'look for an existing pull request' });
    expect(at('git', 'push')!.outcome(result({ code: 1, stderr: 'denied' }))).toEqual({ ok: false, note: 'denied' });
    expect(at('git', 'status')).toBeUndefined();
    expect(at('git', 'apply', '--check')).toBeUndefined();
  });
});

describe('wrappers', () => {
  it('traceExec records commands an agent runs, not the loop\'s own', async () => {
    const exec = vi.fn(async () => result());
    const traced = traceExec(exec, tracer, testCmd);
    await traced('npx', testCmd.slice(1), { cwd: '/wt/mutant' });
    expect(await fs.readFile(join(dir, 'run', 'steps.jsonl'), 'utf8')).not.toContain('run all tests');
    await tracer.span('referee', 'check', async () => { await traced('npx', testCmd.slice(1), { cwd: '/wt/mutant' }); await traced('git', ['status'], { cwd: '/wt/mutant' }); });
    expect((await steps()).filter((s) => s.from === 'referee').map((s) => s.what)).toEqual(['run all tests', 'run all tests']);
    expect(exec).toHaveBeenCalledTimes(3);
  });

  it('traceFetch shows a failed SonarQube answer as an error', async () => {
    const fetchFn = traceFetch(async (u) => new Response('{}', { status: String(u).includes('gates') ? 200 : 503 }), tracer);
    await fetchFn('https://sonar.test/api/issues/search');
    await fetchFn('https://sonar.test/api/qualitygates/project_status');
    expect((await steps()).filter((s) => s.state !== 'start')).toMatchObject([{ to: 'sonar', state: 'error', note: 'HTTP 503' }, { what: 'check the quality gate', state: 'ok' }]);
  });

  it('traceSaves keeps the store working', async () => {
    const saved: number[] = [];
    const store = traceSaves({ save: async (n: number) => { saved.push(n); } }, 'save the checkpoint', tracer);
    await store.save(3);
    expect(saved).toEqual([3]);
    expect((await steps())[1]).toMatchObject({ to: 'storage', what: 'save the checkpoint', state: 'ok' });
  });

  it('modelPart sorts models by provider', () => {
    expect(['nvidia:qwen/x', 'google:gemini', 'gemini-flash', 'other:m'].map(modelPart)).toEqual(['nvidia', 'gemini', 'gemini', 'models']);
  });
});

describe('traceAgents', () => {
  const cfg = { targetTestCmd: testCmd, models: { saboteur: ['google:a'], hunter: ['google:a'] }, publish: false, runsDir: '/none', targetSrcGlob: 'src' } as unknown as Config;
  const mutant = { id: 'abc', file: 'src/url.ts', kind: 'synthetic', diff: 'd', description: 'a bug', costUsd: null } as Mutant;
  const git = { applyPatch: async () => true, resetHard: async () => {}, uncommit: async () => {} } as unknown as Git;
  const execWith = (...codes: number[]): Exec => async () => result({ code: codes.shift() ?? 0 });
  const last = async () => (await steps()).at(-1);

  it('says in plain words what each agent found', async () => {
    const agents = traceAgents(tracer);
    await agents.referee({ exec: execWith(0), cfg }, '/wt/mutant');
    expect(await last()).toMatchObject({ to: 'referee', state: 'ok', note: 'the tests missed it' });
    await agents.referee({ exec: execWith(1), cfg }, '/wt/mutant');
    expect(await last()).toMatchObject({ note: 'the tests caught it' });
    await agents.referee({ exec: async () => result({ code: 1, stdout: 'SyntaxError' }), cfg }, '/wt/mutant');
    expect(await last()).toMatchObject({ state: 'error', note: 'the bug broke the build' });

    await agents.prove({ exec: execWith(0, 1, 0), git, cfg }, '/wt/main', mutant, 't');
    expect(await last()).toMatchObject({ to: 'prover', state: 'ok', note: 'proved' });
    await agents.prove({ exec: execWith(1, 1, 0), git, cfg }, '/wt/main', mutant, 't');
    expect(await last()).toMatchObject({ state: 'error', note: 'the test fails on the correct code' });
    await agents.prove({ exec: execWith(0, 0, 0), git, cfg }, '/wt/main', mutant, 't');
    expect(await last()).toMatchObject({ note: 'the test does not catch the bug' });
    await agents.prove({ exec: execWith(0, 1, 1), git, cfg }, '/wt/main', mutant, 't');
    expect(await last()).toMatchObject({ note: 'the full suite fails with the new test' });

    const tirion = async () => ({ ok: false, text: '', exitCode: 1, error: 'no model', costUsd: null, attempts: [] });
    await agents.hunt({ tirion, git, exec: execWith(), cfg, worktree: '/wt/main' }, mutant, 1);
    expect(await last()).toMatchObject({ to: 'hunter', state: 'error', note: 'no model' });
    const memory = { version: 1 as const, files: {}, patterns: [] };
    await agents.plantMutant({ tirion, git, cfg, worktree: '/wt/mutant' }, { file: 'src/url.ts', kind: 'synthetic', reason: '', score: 1 }, memory);
    expect(await last()).toMatchObject({ to: 'saboteur', state: 'error', note: 'thrown away: tirion failed: no model' });

    await agents.scout({ git, sonar: {} as never, cfg, memory, listSrcFiles: async () => [{ file: 'src/url.ts', lines: 9 }], rng: () => 0, cycle: 1, usedCommits: new Set() });
    expect(await last()).toMatchObject({ to: 'scout', note: 'src/url.ts' });
    await agents.publish({ exec: execWith(), git, cfg }, '/wt/main', mutant, 't', {} as never, 'run');
    expect(await last()).toMatchObject({ to: 'publisher', state: 'ok', note: 'PUBLISH not set' });
  });
});
