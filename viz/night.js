// What happened, and when. Pure functions of the recorded steps and events, so
// live, replay and scrubbing all show the same thing for the same moment.

const CUT_OFF = 'cut off when the process stopped';
export const FLOOR_INDEX = { storage: 0, publisher: 1, prover: 2, hunter: 3, referee: 4, saboteur: 5, scout: 6, loop: 7 };

const ms = (ts) => new Date(ts).getTime();
const short = (model) => String(model).split(/[:/]/).pop();
const file = (f) => String(f ?? '').replace(/^src\//, '');

export function duration(value) {
  if (value < 1000) return `${Math.max(1, Math.round(value))} ms`;
  const s = value / 1000;
  if (s < 9.95) return `${s.toFixed(1)} s`;
  const whole = Math.round(s), m = Math.floor(whole / 60);
  if (whole < 60) return `${whole} s`;
  return m < 60 ? `${m} min ${whole % 60} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** The same, short enough for a table column. */
export const brief = (value) => duration(value).replace(/ min ?/, 'm ').replace(/ h /, 'h ').replace(/ s$/, 's').replace(/ 0s$/, '');

export function clip(text, max) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, s.lastIndexOf(' ', max - 1)).replace(/[,.:;]$/, '')}…`;
}

export function prName(url) {
  const m = /github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)/.exec(url ?? '');
  return m ? `${m[1]}#${m[2]}` : 'a pull request';
}

function why(d) {
  const e = String(d.error ?? '');
  if (/couldn't reach the provider|dns error|failed to lookup|connection (refused|reset)/i.test(e)) return 'lost the connection';
  if (/quota|resource_exhausted|429/i.test(e)) return 'is out of quota';
  if (/time limit|timed out|terminat/i.test(e)) return 'was too slow and got stopped';
  return 'failed';
}

export function rejected(reason) {
  if (/^tirion failed/.test(reason)) return 'got no bug: no model finished in time';
  if (/^empty diff/.test(reason)) return 'got no bug: the models changed nothing';
  if (/duplicate/.test(reason)) return 'threw the bug away: already proved before';
  return `threw the bug away: ${reason}`;
}

/** One run-log event as a plain English line, or null when it adds nothing. */
export function tell(e) {
  const d = e.data;
  switch (e.type) {
    case 'run_started': return { who: 'loop', text: 'the night starts' };
    case 'run_resumed': return { who: 'loop', text: 'picked up again from the checkpoint', tone: 'good' };
    case 'target_chosen': return { who: 'scout', text: `picked ${file(d.file)}` };
    case 'model_attempt': return d.ok
      ? { who: 'model', text: `${short(d.model)} answered in ${duration(d.durationMs ?? 0)}` }
      : { who: 'model', text: `${short(d.model)} ${why(d)}`, tone: 'bad' };
    case 'model_waiting': case 'models_cooling': return { who: 'runner', text: 'every model is resting, so the crew waits' };
    case 'mutant_planted': return { who: 'saboteur', text: `planted a bug: ${clip(d.description, 96)}` };
    case 'mutant_rejected': return { who: 'saboteur', text: rejected(String(d.reason)) };
    case 'mutant_killed': return { who: 'referee', text: 'ufo’s tests caught the bug' };
    case 'mutant_survived': return { who: 'referee', text: 'every test still passes: a blind spot', tone: 'warn' };
    case 'hunter_attempt': return d.error
      ? { who: 'hunter', text: `try ${d.attempt} failed: ${clip(d.error, 80)}`, tone: 'bad' }
      : { who: 'hunter', text: d.attempt > 1 ? `wrote test number ${d.attempt}` : 'wrote a test' };
    case 'test_failed_proof': return { who: 'prover', text: d.passesOnMain ? 'the test does not catch the bug' : 'the test fails on correct code', tone: 'bad' };
    case 'test_proved': return { who: 'prover', text: 'proved: the test catches the bug', tone: 'good' };
    case 'pr_opened': return { who: 'publisher', text: `opened ${prName(d.url)}`, tone: 'good', url: d.url };
    case 'gate_status': return d.skipped ? { who: 'publisher', text: d.skipped === 'PUBLISH not set' ? 'publishing is off, so the test is only saved' : `did not publish: ${d.skipped}` } : null;
    case 'mutant_parked': return { who: 'hunter', text: 'gave up on this bug', tone: 'bad' };
    case 'cycle_error': return { who: 'loop', text: `this bug hit an error: ${d.error}`, tone: 'bad' };
    case 'sandbox_escape': return { who: 'loop', text: 'a model touched files it should not; cleaned up', tone: 'bad' };
    case 'run_stopped': return { who: 'loop', text: 'stopped cleanly, progress saved' };
    case 'run_finished': return { who: 'loop', text: 'the night is over, report written', tone: 'good' };
    default: return null;
  }
}

const COUNTED = { mutant_planted: 'planted', mutant_killed: 'caught', mutant_survived: 'survived', test_proved: 'proved', pr_opened: 'prs' };
const BUG_GONE = new Set(['mutant_killed', 'mutant_parked', 'mutant_rejected', 'pr_opened', 'cycle_started', 'run_finished']);

export class Night {
  constructor({ summary, steps, events }) {
    this.summary = summary;
    this.steps = [...steps];
    this.byId = new Map(this.steps.map((s) => [s.id, s]));
    this.events = events.map((e) => ({ ...e, t: ms(e.ts) }));
  }

  addStep(step) {
    const known = this.byId.get(step.id);
    if (known) return Object.assign(known, step);
    this.steps.push(step);
    this.byId.set(step.id, step);
    return step;
  }

  /** The process is gone: whatever was running got cut off. */
  cutOff(at) {
    const t1 = Math.max(this.end + 1, at ?? 0);
    for (const s of this.steps) if (s.t1 === null) Object.assign(s, { t1, ok: false, note: CUT_OFF });
  }

  /** When the process died: the moments where steps were cut off. */
  get stops() { return [...new Set(this.steps.filter((s) => s.note === CUT_OFF).map((s) => s.t1))]; }

  addEvent(event) {
    const e = { ...event, t: ms(event.ts) };
    const known = this.events.findLast((x) => x.t === e.t && x.type === e.type && x.cycle === e.cycle);
    if (known) return known;
    this.events.push(e);
    return e;
  }

  get start() { return this.events[0]?.t ?? this.steps[0]?.t0 ?? 0; }
  get end() { return Math.max(this.events.at(-1)?.t ?? 0, ...this.steps.slice(-6).map((s) => s.t1 ?? s.t0)); }

  /** Steps running at a moment. A step without an end was cut off, so it ends with the run's last record. */
  activeAt(t) { return this.steps.filter((s) => s.t0 <= t && (s.t1 ?? Infinity) > t); }

  totalsAt(t) {
    const totals = { cycles: 0, planted: 0, caught: 0, survived: 0, proved: 0, prs: 0 };
    let cycle = 0;
    for (const e of this.events) {
      if (e.t > t) break;
      if (e.type === 'cycle_started' && e.cycle !== cycle) { cycle = e.cycle; totals.cycles++; }
      if (COUNTED[e.type]) totals[COUNTED[e.type]]++;
    }
    return totals;
  }

  logAt(t, limit = 60) {
    const rows = [];
    for (let i = this.events.length - 1; i >= 0 && rows.length < limit; i--) {
      const e = this.events[i];
      if (e.t > t) continue;
      const line = tell(e);
      if (line) rows.push({ ...line, t: e.t, cycle: e.cycle });
    }
    for (const at of this.stops) if (at <= t && at >= (rows.at(-1)?.t ?? 0)) rows.push({ who: 'loop', text: 'the process stopped', tone: 'bad', t: at });
    return rows.sort((a, b) => a.t - b.t);
  }

  /** The floor the lift stands at: where the loop last sent the bug. */
  floorAt(t) {
    for (let i = this.steps.length - 1; i >= 0; i--) {
      const s = this.steps[i];
      if (s.t0 <= t && s.from === 'loop' && s.to !== 'storage') return FLOOR_INDEX[s.to] ?? 7;
    }
    return 7;
  }

  bugAt(t) {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i];
      if (e.t > t) continue;
      if (e.type === 'mutant_planted') return true;
      if (BUG_GONE.has(e.type)) return false;
    }
    return false;
  }

  cyclesAt(t = Infinity) {
    const cycles = [];
    for (const e of this.events) {
      if (e.t > t) break;
      let c = cycles.at(-1);
      if (e.type === 'cycle_started' && c?.n !== e.cycle) {
        if (c?.outcome === 'running') c.outcome = 'gave-up';
        cycles.push((c = { n: e.cycle, t0: e.t, t1: e.t, file: '', outcome: 'running' }));
      }
      if (!c || c.n !== e.cycle) continue;
      c.t1 = e.t;
      if (e.type === 'target_chosen') c.file = file(e.data.file);
      if (e.type === 'mutant_planted') c.bug = e.data.description;
      if (e.type === 'mutant_rejected') c.outcome = 'rejected';
      if (e.type === 'mutant_killed') c.outcome = 'caught';
      if (e.type === 'mutant_parked') c.outcome = 'gave-up';
      if (e.type === 'test_proved') c.outcome = 'proved';
      if (e.type === 'pr_opened') { c.outcome = 'published'; c.url = e.data.url; }
    }
    if (t === Infinity && this.summary.finished && cycles.at(-1)?.outcome === 'running') cycles.at(-1).outcome = 'gave-up';
    return cycles;
  }

  /** Real numbers for one part up to a moment. */
  statsAt(id, t) {
    let calls = 0, failed = 0, total = 0, timed = 0;
    for (const s of this.steps) {
      if (s.to !== id || s.t0 > t) continue;
      calls++;
      if (s.t1 !== null && s.t1 <= t) {
        if (s.ok === false) failed++;
        total += s.t1 - s.t0;
        timed++;
      }
    }
    return { calls, failed, average: timed ? total / timed : null };
  }

  recentAt(id, t, limit = 6) {
    const rows = [];
    for (let i = this.steps.length - 1; i >= 0 && rows.length < limit; i--) if (this.steps[i].to === id && this.steps[i].t0 <= t) rows.push(this.steps[i]);
    return rows;
  }

  /** The newest full record a part produced, for the closest zoom level. */
  recordAt(id, t) {
    const types = {
      scout: ['target_chosen'], saboteur: ['mutant_planted'], referee: ['mutant_survived', 'mutant_killed'], hunter: ['hunter_attempt'],
      prover: ['test_proved', 'test_failed_proof'], publisher: ['pr_opened', 'gate_status'], github: ['pr_opened'], runner: ['model_attempt'],
      gemini: ['model_attempt'], nvidia: ['model_attempt'], 'ufo-bug': ['mutant_planted'], 'ufo-clean': ['test_proved', 'test_failed_proof'],
    }[id];
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i];
      if (e.t > t || (types && !types.includes(e.type))) continue;
      if (id === 'gemini' && !/gemini/.test(e.data.model)) continue;
      if (id === 'nvidia' && !/^nvidia/.test(e.data.model)) continue;
      return e;
    }
    return null;
  }

  /** The quickest bug that went all the way at the first try, for the tour. Bugs in a function that was already done are skipped. */
  bestCycle() {
    const done = this.cyclesAt().filter((c) => c.outcome === 'published' || c.outcome === 'proved'), seen = new Set();
    const quick = done.filter((c) => {
      const name = /`(\w+)/.exec(c.bug ?? '')?.[1] ?? c.n, repeat = seen.has(name);
      seen.add(name);
      return !repeat && !this.events.some((e) => e.cycle === c.n && e.type === 'test_failed_proof');
    });
    return (quick.length ? quick : done).sort((a, b) => (a.t1 - a.t0) - (b.t1 - b.t0))[0] ?? this.cyclesAt().at(-1);
  }
}
