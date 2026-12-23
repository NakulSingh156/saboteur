import { describe, expect, it } from 'vitest';
// @ts-expect-error the page is plain JavaScript without types
import { Night, brief, clip, duration, prName, tell } from '../viz/night.js';

const at = (s: number) => new Date(s * 1000).toISOString();
const ev = (s: number, cycle: number, type: string, data = {}) => ({ ts: at(s), runId: 'r', cycle, type, data });
const step = (id: string, from: string, to: string, t0: number, t1: number | null, more = {}) => ({ id, cycle: 1, from, to, what: 'x', t0: t0 * 1000, t1: t1 && t1 * 1000, ok: t1 === null ? null : true, ...more });

const make = () => new Night({
  summary: { finished: true, runId: 'r' },
  steps: [step('1', 'loop', 'scout', 1, 2), step('2', 'loop', 'saboteur', 2, 10), step('3', 'saboteur', 'runner', 3, 9), step('4', 'loop', 'referee', 10, 12), step('5', 'loop', 'hunter', 12, null)],
  events: [
    ev(0, 0, 'run_started'), ev(1, 1, 'cycle_started'), ev(2, 1, 'target_chosen', { file: 'src/url.ts' }), ev(10, 1, 'mutant_planted', { description: 'The `port` getter' }), ev(12, 1, 'mutant_survived'),
    ev(20, 1, 'test_proved'), ev(22, 1, 'pr_opened', { url: 'https://github.com/o/ufo/pull/22' }), ev(23, 2, 'cycle_started'), ev(24, 2, 'mutant_planted', { description: 'The `port` setter' }), ev(25, 2, 'mutant_killed'), ev(26, 3, 'cycle_started'),
  ],
});

describe('Night', () => {
  it('shows only what had happened by a given moment', () => {
    const n = make();
    expect(n.activeAt(5000).map((s: { to: string }) => s.to)).toEqual(['saboteur', 'runner']);
    expect(n.totalsAt(11_000)).toMatchObject({ cycles: 1, planted: 1, survived: 0, prs: 0 });
    expect(n.totalsAt(Infinity)).toEqual({ cycles: 3, planted: 2, caught: 1, survived: 1, proved: 1, prs: 1 });
    expect(n.logAt(3000).map((r: { text: string }) => r.text)).toEqual(['the night starts', 'picked url.ts']);
    expect([n.bugAt(5000), n.bugAt(11_000), n.bugAt(22_500)]).toEqual([false, true, false]);
    expect([n.floorAt(0), n.floorAt(5000), n.floorAt(11_000)]).toEqual([7, 5, 4]);
  });

  it('gives every bug an outcome and picks one for the tour', () => {
    const n = make();
    expect(n.cyclesAt().map((c: { outcome: string }) => c.outcome)).toEqual(['published', 'caught', 'gave-up']);
    expect(n.bestCycle()).toMatchObject({ n: 1, file: 'url.ts' });
  });

  it('counts, averages and lists the steps of one part', () => {
    const n = make();
    expect(n.statsAt('saboteur', Infinity)).toEqual({ calls: 1, failed: 0, average: 8000 });
    expect(n.recentAt('runner', Infinity)).toHaveLength(1);
    expect(n.recordAt('github', Infinity).type).toBe('pr_opened');
    expect(n.recordAt('gemini', Infinity)).toBeNull();
  });

  it('cuts off running steps when the process dies and says so in the log', () => {
    const n = make();
    n.cutOff(30_000);
    expect(n.byId.get('5')).toMatchObject({ t1: 30_000, ok: false });
    expect(n.logAt(Infinity).at(-1)).toMatchObject({ text: 'the process stopped', t: 30_000 });
  });

  it('takes live steps and events', () => {
    const n = make();
    n.addStep({ ...step('5', 'loop', 'hunter', 12, 19) });
    n.addStep(step('6', 'loop', 'prover', 19, null));
    n.addEvent(ev(40, 3, 'mutant_rejected', { reason: 'tirion failed: x' }));
    n.addEvent(ev(26, 3, 'cycle_started')); // already loaded
    expect(n.totalsAt(Infinity).cycles).toBe(3);
    expect(n.activeAt(19_500).map((s: { id: string }) => s.id)).toEqual(['6']);
    expect(n.end).toBe(40_000);
  });
});

describe('plain English', () => {
  it('turns run log events into sentences', () => {
    const say = (type: string, data = {}) => tell(ev(0, 1, type, data))?.text;
    expect(say('model_attempt', { ok: true, model: 'google:gemini-x', durationMs: 30_400 })).toBe('gemini-x answered in 30 s');
    expect(say('model_attempt', { ok: false, model: 'nvidia:qwen/q4', error: 'interrupted by termination signal' })).toBe('q4 was too slow and got stopped');
    expect(say('model_attempt', { ok: false, model: 'google:g', error: "Couldn't reach the provider: dns error" })).toBe('g lost the connection');
    expect(say('mutant_rejected', { reason: 'duplicate of proved mutant 1' })).toBe('threw the bug away: already proved before');
    expect(say('gate_status', { skipped: 'PUBLISH not set' })).toBe('publishing is off, so the test is only saved');
    expect(say('pr_opened', { url: 'https://github.com/o/ufo/pull/7' })).toBe('opened ufo#7');
    expect(tell(ev(0, 1, 'cycle_started'))).toBeNull();
  });

  it('writes times and shortened text the way people do', () => {
    expect([duration(0), duration(850), duration(1670), duration(64_700), duration(119_700), duration(59_800), duration(7_560_000)]).toEqual(['1 ms', '850 ms', '1.7 s', '1 min 5 s', '2 min 0 s', '1 min 0 s', '2 h 6 min']);
    expect([brief(1670), brief(64_700), brief(1_500_000)]).toEqual(['1.7s', '1m 5s', '25m']);
    expect(clip('one two, three four', 12)).toBe('one two…');
    expect(prName('nope')).toBe('a pull request');
  });
});
