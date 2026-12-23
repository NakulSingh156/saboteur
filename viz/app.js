import { BLOCKS, FLOORS, PARTS } from './parts.js';
import { COLOR, Scene, SHAFT } from './draw.js';
import { FLOOR_INDEX, Night, brief, clip, duration, prName, rejected } from './night.js';

const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const css = (name) => parseFloat(getComputedStyle(document.body).getPropertyValue(name));
const floorOf = (id) => FLOORS.findIndex((f) => f.id === id);
const clockText = (t, seconds = false) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };

const scene = new Scene($('stage'));
let night = null;
let runs = [];

// ---------------------------------------------------------------- springs
// Every moving value is a spring, so a new target never makes it jump.
class Spring {
  constructor(value, stiffness = 90, damping = 0.92) { Object.assign(this, { value, target: value, velocity: 0, stiffness, drag: 2 * Math.sqrt(stiffness) * damping }); }
  step(dt) {
    if (calm.matches) { this.value = this.target; this.velocity = 0; return false; }
    this.velocity += ((this.target - this.value) * this.stiffness - this.velocity * this.drag) * dt;
    this.value += this.velocity * dt;
    if (Math.abs(this.velocity) < 0.0008 && Math.abs(this.target - this.value) < 0.0008) { this.value = this.target; this.velocity = 0; return false; }
    return true;
  }
}
const cam = { x: new Spring(0, 42, 1), y: new Spring(0, 42, 1), zoom: new Spring(Math.log(20), 42, 1), yaw: new Spring(45, 60, 1), tilt: new Spring(24, 60, 1) };
const middle = { x: new Spring(innerWidth / 2, 60, 1), y: new Spring(innerHeight / 2, 60, 1) };
const explode = new Spring(0, 34, 0.86);
const cabin = new Spring(7, 46, 0.95);
const partSprings = new Map([...PARTS.keys()].map((id) => [id, { lit: new Spring(0, 160, 1), alpha: new Spring(1, 90, 1), open: new Spring(0, 48, 0.9), hover: new Spring(0, 300, 1) }]));

// ---------------------------------------------------------------- what the viewer looks at
const look = { focus: null, level: 1, hover: null, free: false, beside: [] };

function stageRect() {
  const pad = 14;
  return { x: css('--left') + pad, y: css('--top') + pad, w: innerWidth - css('--left') - css('--right') - pad * 2, h: innerHeight - css('--top') - css('--bottom') - pad * 2 };
}

/** Runs `measure` as if every spring had already arrived. */
function settled(measure) {
  const keep = { explode: scene.explode, view: { ...scene.view }, open: [...scene.parts].map(([, p]) => p.open) };
  scene.explode = explode.target;
  scene.view.yaw = cam.yaw.target;
  scene.view.tilt = cam.tilt.target;
  for (const [id, p] of scene.parts) p.open = partSprings.get(id).open.target;
  const result = measure();
  scene.explode = keep.explode;
  scene.view = keep.view;
  [...scene.parts].forEach(([, p], i) => { p.open = keep.open[i]; });
  return result;
}

function flatBounds(ids) {
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const id of ids) {
    const [x0, y0, z0, x1, y1, z1] = scene.reach(id);
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
      const [fx, fy] = scene.flat(x, y, z);
      l = Math.min(l, fx); r = Math.max(r, fx); t = Math.min(t, fy); b = Math.max(b, fy);
    }
  }
  return { l, t, r, b };
}

/** Points the camera at parts, leaving room (in pixels) for their labels. */
function frame(ids, room = { l: 0, r: 0, t: 0, b: 0 }, maxZoom = 90) {
  const s = stageRect(), { l, t, r, b } = settled(() => flatBounds(ids));
  const zoom = Math.min(maxZoom, (s.w - room.l - room.r) / (r - l), (s.h - room.t - room.b) / (b - t));
  cam.zoom.target = Math.log(zoom);
  cam.x.target = (l + r) / 2 - (room.l - room.r) / 2 / zoom;
  cam.y.target = (t + b) / 2 - (room.t - room.b) / 2 / zoom;
  look.free = false;
}

function reframe() {
  const caption = tour.on ? 104 : 0;
  const s = stageRect();
  middle.x.target = s.x + s.w / 2;
  middle.y.target = s.y + s.h / 2;
  const small = innerWidth < 1600;
  if (!look.focus) {
    const apart = explode.target === 1;
    frame([...PARTS.keys()], { l: small ? 146 : apart ? 300 : 150, r: small ? 6 : 24, t: apart ? 16 : small ? 34 : 40, b: (small ? 26 : 34) + caption });
    return;
  }
  if (look.beside.length) { frame([look.focus, ...look.beside], { l: 60, r: 60, t: 70, b: 40 + caption }); return; }
  // both label columns must fit beside the part
  const wide = Math.max(...labels.get(look.focus).inner.map((n) => n.offsetWidth)) + 44, one = columns(PARTS.get(look.focus)) === 1;
  frame([look.focus], { l: one ? 20 : wide, r: wide, t: 40, b: 40 + caption }, small ? 62 : 84);

}

function focus(id, level = id ? 2 : 1, beside = []) {
  if (tour.on && !tour.moving) endTour();
  look.focus = id;
  look.beside = beside;
  look.level = id ? level : 1;
  document.body.classList.toggle('records', look.level === 3);
  document.body.classList.toggle('inside', Boolean(id));
  for (const [key, s] of partSprings) {
    const linked = !id || key === id || neighbours(id).has(key);
    s.alpha.target = !id || key === id || beside.includes(key) ? 1 : linked ? 0.3 : 0.06;
    s.open.target = key === id && !beside.length ? 1 : 0;
  }
  reframe();
  drawPanel();
  hideHover();
  wake();
}

function neighbours(id) {
  const set = new Set();
  for (const s of night?.steps ?? []) { if (s.from === id) set.add(s.to); if (s.to === id) set.add(s.from); }
  return set;
}

function setExplode(on) {
  explode.target = on ? 1 : 0;
  document.querySelector('[data-key=e]').lastChild.textContent = on ? 'Put together' : 'Take apart';
  reframe();
  wake();
}

// ---------------------------------------------------------------- playback
const player = { mode: 'still', t: 0, speed: 10, playing: false, until: null, offset: 0, status: 'none' };
const litUntil = new Map();
const packets = [];
const fails = new Map();
const TRIP = 720;

function send(step, back) {
  if (calm.matches) return;
  if (packets.length > 14) packets.shift();
  packets.push({ from: step.from, to: step.to, back, fail: back && step.ok === false, born: performance.now(), t: 0 });
}

function onStart(step) {
  if (!PARTS.has(step.to)) return;
  if (step.from === 'loop' && step.to !== 'storage') cabin.target = FLOOR_INDEX[step.to] ?? 7;
  else send(step, false);
  litUntil.set(step.to, performance.now() + 700);
}

function onEnd(step) {
  if (!PARTS.has(step.to)) return;
  if (!(step.from === 'loop' && step.to !== 'storage')) send(step, true);
  litUntil.set(step.to, performance.now() + (step.from === 'loop' ? 250 : 600));
  if (step.ok === false) fails.set(step.to, { at: performance.now(), note: step.note ? noteText(step.note) : 'failed' });
}

/** Moves time forward and fires every step that starts or ends on the way. */
function advance(to) {
  const from = player.t;
  player.t = to;
  for (const s of night.steps) {
    if (s.t0 > to) break;
    if (s.t0 > from) onStart(s);
    if (s.t1 !== null && s.t1 > from && s.t1 <= to) onEnd(s);
  }
}

function seek(t) {
  player.t = Math.min(night.end, Math.max(night.start, t));
  packets.length = 0;
  fails.clear();
  litUntil.clear();
  cabin.target = night.floorAt(player.t);
  drawText();
  wake();
}

function play(from, until = night.end) {
  player.mode = 'replay';
  if (from !== undefined) seek(from);
  player.until = until;
  player.playing = true;
  drawText();
  wake();
}

/** The last few bugs of the night, from the start of the first one. */
function replayLast(count = 5) {
  endTour();
  const cycles = night.cyclesAt();
  if (cycles.length) play(cycles[Math.max(0, cycles.length - count)].t0 - 1);
}

async function backToLive() {
  if (player.liveRun && night.summary.runId !== player.liveRun) { await openRun(player.liveRun); drawPanel(); }
  goLive();
}

/** The mode at the end of the line: live only if the night on screen is the one being recorded. */
const restingMode = () => (night.summary.runId === player.liveRun && (player.status === 'working' || player.status === 'crashed') ? 'live' : 'still');

function goLive() {
  endTour();
  player.mode = restingMode();
  player.playing = false;
  seek(night.end);
}

// ---------------------------------------------------------------- frame loop: runs only while something moves
let running = false, last = 0, textAt = 0;
function wake() { if (!running) { running = true; last = performance.now(); requestAnimationFrame(tick); } }

function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  let busy = false;
  if (night && player.playing) {
    const to = player.t + dt * 1000 * player.speed;
    advance(Math.min(to, player.until));
    if (to >= player.until) { player.playing = false; if (!tour.on && player.until >= night.end) player.mode = restingMode(); drawText(); }
    busy = true;
  } else if (night && player.mode === 'live' && player.status === 'working') {
    player.t = Date.now() + player.offset;
  }
  const active = night && player.mode !== 'still' ? new Set(night.activeAt(player.t).flatMap((s) => [s.to, s.from])) : new Set();
  if (player.status === 'crashed' && player.mode === 'live') active.clear();
  for (const [id, s] of partSprings) {
    const held = (litUntil.get(id) ?? 0) > now;
    s.lit.target = active.has(id) || held ? 1 : 0;
    s.hover.target = look.hover === id && look.focus !== id ? 1 : 0;
    busy = held || busy;
  }
  const steps = Math.max(1, Math.ceil(dt / 0.012));
  for (let i = 0; i < steps; i++) for (const s of springs) busy = s.step(dt / steps) || busy;

  scene.setCenter(middle.x.value, middle.y.value);
  Object.assign(scene.view, { x: cam.x.value, y: cam.y.value, zoom: Math.exp(cam.zoom.value), yaw: cam.yaw.value, tilt: cam.tilt.value });
  scene.explode = Math.max(0, explode.value);
  for (const [id, s] of partSprings) {
    const failed = fails.has(id) ? 1 - (now - fails.get(id).at) / 2600 : 0;
    if (failed <= 0) fails.delete(id);
    Object.assign(scene.parts.get(id), { lit: clamp(s.lit.value), alpha: clamp(s.alpha.value), open: Math.max(0, s.open.value), hover: clamp(s.hover.value), fail: Math.max(0, failed) });
    busy = failed > 0 || busy;
  }
  scene.cabin = { at: Math.min(7, Math.max(0, cabin.value)), bug: night ? night.bugAt(player.t) : false, dark: active.size === 0 };
  for (let i = packets.length - 1; i >= 0; i--) {
    packets[i].t = ease((now - packets[i].born) / TRIP);
    if (now - packets[i].born > TRIP) packets.splice(i, 1);
  }
  scene.packets = packets;
  scene.wireHeat.clear();
  for (const s of night && player.mode !== 'still' && active.size ? night.activeAt(player.t) : []) scene.wireHeat.set(`${s.from}>${s.to}`, 1);
  for (const p of packets) scene.wireHeat.set(`${p.from}>${p.to}`, 1);
  scene.time = night ? player.t : null;
  busy = packets.length > 0 || busy;

  if (tour.on) busy = tourTick(now) || busy;
  scene.render();
  placeLabels(active);
  if (now - textAt > 120) { textAt = now; drawText(); }
  // A working live crew keeps the clock going, so look again soon even when nothing moves.
  if (busy || (player.mode === 'live' && player.status === 'working')) requestAnimationFrame(tick);
  else { running = false; drawText(); }
}
const springs = [...Object.values(cam), ...Object.values(middle), explode, cabin, ...[...partSprings.values()].flatMap((s) => Object.values(s))];
const clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (t) => { const x = clamp(t); return x * x * (3 - 2 * x); };

// ---------------------------------------------------------------- labels
const labels = new Map();
for (const p of PARTS.values()) {
  const name = el('b', {}, ...(p.n ? [el('em', { textContent: String(p.n).padStart(2, '0') })] : []), p.name), note = el('span', { textContent: p.short });
  const node = el('div', { className: `label ${floorOf(p.id) >= 0 ? 'floor' : 'block'}` }, name, note);
  $('labels').append(node);
  const inner = (p.inner ?? p.storeys).map((t) => {
    const n = el('div', { className: 'label inner' }, el('b', { textContent: t.name }), el('span', { textContent: t.note }));
    $('labels').append(n);
    return n;
  });
  labels.set(p.id, { node, note, inner });
}
const place = (node, x, y, alpha, align = 0) => {
  node.style.opacity = alpha;
  node.style.visibility = alpha < 0.02 ? 'hidden' : 'visible';
  if (alpha >= 0.02) node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translateX(${align}%)`;
};

function leader(points, alpha) {
  const { ctx } = scene;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.strokeStyle = COLOR.muted;
  ctx.lineWidth = 1;
  ctx.stroke();
  const [x, y] = points[points.length - 1];
  ctx.fillStyle = COLOR.yellow;
  ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
  ctx.globalAlpha = 1;
}

function placeLabels(active) {
  const away = look.focus ? clamp(partSprings.get(look.focus).open.value) : clamp(Math.max(...[...partSprings.values()].map((s) => s.open.value)));
  const shaftLeft = Math.min(scene.project(SHAFT.x, SHAFT.y + SHAFT.d, 0)[0], scene.project(-5, 5, 0)[0]);
  const steps = night && player.mode !== 'still' && active.size ? night.activeAt(player.t) : [];
  for (const f of FLOORS) {
    const { node, note } = labels.get(f.id), z = scene.floorZ(floorOf(f.id)) + (f.roof ? 1 : f.h * 0.5);
    const alpha = look.beside.length ? 0 : look.focus ? (1 - away) * partSprings.get(f.id).alpha.value : 1 - away;
    const [ex, ey] = scene.project(f.id === 'storage' ? -5.7 : -5, f.id === 'storage' ? 5.7 : 5, z);
    const x = shaftLeft - 26;
    place(node, x, ey - 17, alpha, -100);
    if (alpha > 0.02) leader([[x + 6, ey], [ex, ey]], alpha * 0.8);
    const now = steps.filter((s) => s.to === f.id || s.from === f.id).at(-1);
    const apart = explode.value > 0.5 && innerWidth >= 1600;
    note.textContent = now ? (f.roof ? `bug ${now.cycle} of this night` : now.what) : apart ? f.inner.map((t) => t.name.toLowerCase()).join(', ').replaceAll('ufo’s 489', 'ufo’s') : f.short;
    node.classList.toggle('busy', Boolean(now));
    const stopped = f.roof && player.mode === 'live' && player.status === 'crashed';
    if (stopped) note.textContent = 'process stopped';
    if (fails.has(f.id) && !stopped) note.textContent = fails.get(f.id).note;
    node.classList.toggle('bad', stopped || fails.has(f.id));
  }
  for (const b of BLOCKS) {
    const { node, note } = labels.get(b.id), [x0, y0, , x1, y1, z1] = scene.bounds(b.id);
    const alpha = (look.focus && !look.beside.length ? 1 - away : 1) * partSprings.get(b.id).alpha.value;
    const [x, y] = b.label === 'above' ? scene.project((x0 + x1) / 2, (y0 + y1) / 2, z1 + 0.6) : scene.project(x1, y1, 0);
    place(node, x, b.label === 'above' ? y - node.offsetHeight - 6 : y + 8, alpha, -50);
    const now = steps.filter((s) => s.to === b.id).at(-1);
    note.textContent = now ? (/^ask /.test(now.what) ? `${now.what}, ${brief(Math.max(1000, player.t - now.t0))}` : now.what) : explode.value > 0.5 || innerWidth < 1600 ? '' : b.short;
    node.classList.toggle('busy', Boolean(now));
    if (fails.has(b.id)) note.textContent = fails.get(b.id).note;
    node.classList.toggle('bad', fails.has(b.id));
  }
  for (const p of PARTS.values()) placeInner(p, look.focus === p.id ? away : 0);
}

/** Blocks and drawers read best with every name on one side. */
const columns = (p) => (p.storeys || p.id === 'storage' ? 1 : 2);

/** Names of the things inside a part, in two columns beside it, joined by a line. */
function placeInner(p, alpha) {
  const nodes = labels.get(p.id).inner;
  if (alpha < 0.02) { for (const n of nodes) place(n, 0, 0, 0); return; }
  const [x0, y0, z0, x1, y1, z1] = scene.reach(p.id), corners = [];
  for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) corners.push(scene.project(x, y, z));
  const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
  const left = Math.min(...xs), right = Math.max(...xs), items = innerAnchors(p).map((a, i) => ({ a, n: nodes[i] }));
  const across = [...items].sort((m, n) => m.a[0] - n.a[0]);
  const cut = columns(p) === 1 ? 0 : Math.ceil(items.length / 2);
  for (const [side, group] of [['l', across.slice(0, cut)], ['r', across.slice(cut)]]) {
    group.sort((m, n) => m.a[1] - n.a[1]);
    const gap = 58, top = Math.max(Math.min(...ys), Math.min(...group.map((g) => g.a[1])) - 20);
    const rows = [];
    for (const g of group) rows.push(rows.length ? Math.max(rows.at(-1) + gap, g.a[1] - 18) : top);
    const lowest = innerHeight - css('--bottom') - (tour.on ? 112 : 12), over = group.length ? Math.max(0, rows.at(-1) + group.at(-1).n.offsetHeight - lowest) : 0;
    group.forEach((g, i) => {
      const y = rows[i] - over, x = side === 'l' ? left - 34 : right + 34;
      place(g.n, x, y, alpha, side === 'l' ? -100 : 0);
      g.n.style.textAlign = side === 'l' ? 'right' : 'left';
      const edge = side === 'l' ? x + 6 : x - 6;
      leader([[edge, y + 11], [edge + (side === 'l' ? 18 : -18), y + 11], g.a], alpha);
    });
  }
}

function innerAnchors(p) {
  if (p.id === 'storage') return p.inner.map((_, i) => scene.project(...scene.drawerAt(i)));
  if (p.storeys) {
    const [, y0, , x1, y1] = scene.bounds(p.id);
    let z = 0;
    return p.storeys.map((s) => { const at = scene.project(x1, y0 + (y1 - y0) * 0.35, z + s.h / 2); z += s.h + scene.storeyGap(p); return at; });
  }
  const z = scene.floorZ(floorOf(p.id)) + 0.4, open = Math.max(scene.parts.get(p.id).open, scene.explode);
  return p.inner.map((t, i) => {
    const s = t.draw[0], lift = z + open * (0.25 + i * 0.12);
    const [x, y, h] = s.box ? [s.box[0] + s.box[3] / 2, s.box[1] + s.box[4] / 2, s.box[2] + s.box[5] * 0.7] : [s.line[1][0], s.line[1][1], s.line[1][2]];
    return scene.project(x, y, lift + h);
  });
}

// ---------------------------------------------------------------- panels
const NAMES = { model: 'model', ...Object.fromEntries([...PARTS.values()].map((p) => [p.id, p.id])) };
let shown = '';

function drawText() {
  if (!night) return;
  const t = player.t, still = player.mode === 'still';
  $('clock').textContent = clockText(t, true);
  const rows = night.logAt(still ? Infinity : t, 60), key = `${rows.length}:${rows.at(-1)?.t}:${rows.at(-1)?.text}:${night.summary.runId}`;
  if (key !== shown) {
    shown = key;
    $('rows').replaceChildren(...rows.map((r) => el('li', {}, el('time', { textContent: clockText(r.t) }), el('b', { textContent: NAMES[r.who] ?? r.who }),
      el('span', { className: r.tone ?? '' }, r.url ? el('a', { href: r.url, target: '_blank', rel: 'noreferrer', textContent: r.text }) : r.text))));
    drawTotals(night.totalsAt(still ? Infinity : t));
    if (look.focus) drawPanel();
  }
  const cycle = night.cyclesAt(t).at(-1);
  const state = player.mode === 'live' ? player.status : player.mode === 'replay' ? 'replay' : 'finished';
  const texts = {
    working: 'Working now', crashed: 'Process stopped', finished: `Finished at ${clockText(night.end)}`,
    replay: player.playing ? `Replay at ${player.speed}×` : 'Replay paused',
  };
  if (tour.on) texts.replay = 'Tour of a real bug';
  $('status').className = state;
  $('status').textContent = texts[state] ?? '';
  $('log').classList.toggle('on', player.playing || state === 'working');
  $('prompt').textContent = state === 'crashed' ? 'npm run night  (stopped)' : state === 'finished' ? 'sleep 8h  (done)' : 'npm run night';
  $('play').textContent = player.playing ? 'Pause' : 'Replay';
  const whole = still || !cycle;
  $('now').textContent = whole ? `${count(night.summary.cycles.length || night.cyclesAt().length, 'bug')} tried, ${clockText(night.start)} to ${clockText(night.end)}` : `Bug ${cycle.n}: ${cycle.file || 'choosing a file'}, ${OUTCOMES[cycle.outcome]}`;
  drawTimeline();
}

const OUTCOMES = { rejected: 'thrown away', caught: 'caught by ufo’s tests', 'gave-up': 'given up', proved: 'proved', published: 'published', running: 'in progress' };
const facts = (rows) => el('table', {}, el('tbody', {}, ...rows.map(([k, v]) => el('tr', {}, el('td', { textContent: k }), el('td', {}, ...[v].flat())))));

function drawTotals(n) {
  const rows = [['Bugs tried', n.cycles], ['Planted', n.planted], ['Caught by ufo’s tests', n.caught], ['Missed: blind spots', n.survived], ['New tests proved', n.proved, 'key'], ['Pull requests', n.prs, 'key']];
  $('totals').replaceChildren(el('tbody', {}, ...rows.map(([name, value, cls = '']) => el('tr', { className: cls }, el('td', { textContent: name }), el('td', { textContent: value })))));
}

const count = (n, thing) => `${n} ${thing}${n === 1 ? '' : 's'}`;

/** Lets a long path wrap after a slash. */
const breakable = (path) => path.split(/(?<=\/)/).flatMap((part, i) => (i ? [el('wbr'), part] : [part]));

function drawPanel() {
  const p = PARTS.get(look.focus);
  $('intro').hidden = Boolean(p);
  $('part').hidden = !p;
  for (const b of $('levels').children) {
    b.toggleAttribute('aria-current', Number(b.dataset.level) === look.level);
    b.disabled = !p && Number(b.dataset.level) > 1;
  }
  if (!p) return;
  const about = [el('p', { className: 'tag', textContent: p.n ? `${String(p.n).padStart(2, '0')} / Agent` : p.outside ? 'Outside service' : 'On this computer' }), el('h2', { textContent: p.name }), el('p', { textContent: p.what })];
  if (!night) { $('part').replaceChildren(...about, facts([['Built with', p.tech], ['Code', breakable(p.src)]])); return; }
  const t = player.mode === 'still' ? Infinity : player.t, stats = night.statsAt(p.id, t);
  const known = [['Built with', p.tech], ['Code', breakable(p.src)], ['Used', p.id === 'loop' ? count(night.totalsAt(t).cycles, 'bug') : !stats.calls && !night.summary.traced ? 'not recorded' : count(stats.calls, 'time')]];
  if (stats.average !== null) known.push(['Usually takes', duration(stats.average)]);
  if (stats.calls) known.push(['Failed', String(stats.failed)]);
  const parts = [...about, facts(known)];
  if (look.level === 3) {
    const record = night.recordAt(p.id, t);
    parts.push(el('h3', { textContent: record ? `Newest record, ${clockText(record.t)}` : 'No records' }), record ? recordView(record) : el('p', { textContent: 'This night’s log has nothing about this part.' }));
  } else {
    const recent = night.recentAt(p.id, t, innerHeight < 800 ? 3 : 6);
    parts.push(el('h3', { textContent: recent.length ? 'Latest' : 'Nothing logged' }));
    if (recent.length) {
      parts.push(el('ol', {}, ...recent.map((s) => el('li', { className: s.ok === false ? 'bad' : '' }, el('time', { textContent: clockText(s.t0, true) }),
        el('span', {}, s.what, ...(s.note ? [el('small', { textContent: noteText(s.note) })] : [])), el('span', { className: 'took', textContent: s.t1 === null ? '' : brief(s.t1 - s.t0) })))));
    } else parts.push(el('p', { textContent: night.summary.traced ? 'The crew hasn’t used this part yet.' : 'This night was recorded before the crew logged this part.' }));
  }
  $('part').replaceChildren(...parts);
}

function noteText(note) {
  if (note.startsWith('https://github.com/')) return prName(note);
  const reason = /^thrown away: (.*)/.exec(note);
  return clip(reason ? rejected(reason[1]) : note.replace(/^src\//, ''), 90);
}

/** The record as it is in the log, with a bug's diff shown as a diff. */
function recordView(e) {
  const { diff, ...rest } = e.data, pre = el('pre', {});
  for (const [k, v] of Object.entries(rest)) if (v !== null && v !== '') pre.append(`${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}\n`);
  for (const l of (diff ?? '').split('\n')) {
    if (/^(diff|index|---|\+\+\+)/.test(l) || (!l && !diff)) continue;
    pre.append(el('span', { className: l[0] === '+' ? 'add' : l[0] === '-' ? 'cut' : '', textContent: `${l}\n` }));
  }
  return pre;
}

// ---------------------------------------------------------------- time line
const OUTCOME = { published: [COLOR.cyan, 1], proved: [COLOR.cyan, 1], caught: ['#6f688f', 0.62], rejected: ['#3a3452', 0.32], 'gave-up': [COLOR.pink, 0.62], running: [COLOR.yellow, 0.62] };
const line = { x0: 24, x1: 0 };
const lineEnd = () => (player.mode === 'live' && player.status === 'working' ? Math.max(night.end, player.t) : night.end);
const timeX = (t) => line.x0 + ((t - night.start) / Math.max(1, lineEnd() - night.start)) * (line.x1 - line.x0);

function drawTimeline() {
  const c = $('timeline'), w = c.clientWidth, h = c.clientHeight, dpr = devicePixelRatio || 1;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  line.x1 = w - 24;
  const base = 40, tall = 30, cycles = night.cyclesAt();
  g.font = '400 12px "Geist Mono"';
  g.textBaseline = 'top';
  const span = lineEnd() - night.start, every = [1, 2, 5, 10, 15, 30, 60, 120].find((m) => (span / 60000 / m) * 70 < w) ?? 240;
  const first = Math.ceil(night.start / 60000 / every) * every * 60000;
  for (let t = first; t <= lineEnd(); t += every * 60000) {
    const x = timeX(t);
    g.fillStyle = 'rgba(255,255,255,.14)';
    g.fillRect(Math.round(x), base, 1, 6);
    if (x < w - 50) { g.fillStyle = COLOR.muted; g.fillText(clockText(t), x + 4, base + 6); }
  }
  g.fillStyle = 'rgba(255,255,255,.14)';
  g.fillRect(line.x0, base, line.x1 - line.x0, 1);
  const at = player.mode === 'still' ? Infinity : player.t;
  cycles.forEach((k, i) => {
    const x = timeX(k.t0), end = timeX(cycles[i + 1]?.t0 ?? (k.outcome === 'running' ? lineEnd() : Math.max(k.t1, k.t0 + 1000))), [color, size] = OUTCOME[k.outcome];
    g.globalAlpha = k.t0 > at ? 0.35 : 1;
    g.fillStyle = color;
    g.fillRect(x, base - tall * size, Math.max(1.5, end - x - 1.5), tall * size);
  });
  g.globalAlpha = 1;
  const x = Math.min(line.x1, Math.max(line.x0, timeX(player.t)));
  g.fillStyle = COLOR.yellow;
  g.fillRect(x - 1, 4, 2, base + 4);
  g.fillRect(x - 5, 2, 10, 5);
}

// ---------------------------------------------------------------- tour
const tour = { on: false, stop: -1, at: 0, moving: false, stops: [] };

function tourStops() {
  const c = night.bestCycle(), totals = night.totalsAt(Infinity), of = (type) => night.events.filter((e) => e.cycle === c.n && e.type === type);
  const steps = (id) => night.steps.filter((s) => s.cycle === c.n && s.to === id && s.from === 'loop');
  const span = (id) => { const s = steps(id); return s.length ? [s[0].t0 - 1, s.at(-1).t1 + 1] : null; };
  const plant = span('saboteur'), handOver = plant && plant[0] + (plant[1] - plant[0]) * 0.4;
  const model = of('model_attempt').filter((e) => e.data.ok).map((e) => String(e.data.model).split(/[:/]/).pop());
  const survived = of('mutant_survived')[0], url = of('pr_opened')[0]?.data.url;
  const bug = of('mutant_planted')[0]?.data.description ?? c.bug ?? '';
  return [
    { ms: 6500, text: `Your agents take the night shift. This night the crew tried ${totals.cycles} bugs and proved ${totals.proved} new tests. Here is one of them.`, seek: c.t0 - 1 },
    { ms: 5000, focus: 'scout', play: span('scout'), text: `Scout picks the file most likely to hide a bug: ${c.file}.` },
    { ms: 7500, focus: 'saboteur', play: plant && [plant[0], handOver], text: `Saboteur has ${model[0] ?? 'a model'} plant one small bug: ${clip(bug, 130)}` },
    { ms: 6500, focus: 'runner', beside: ['gemini', 'nvidia'], play: plant && [handOver, plant[1]], text: 'Every model call runs under Omega. If a model hangs or runs out of quota, the next one takes over.' },
    { ms: 5500, focus: 'referee', play: span('referee'), text: `ufo’s own 489 tests run${survived?.data.durationMs ? ` for ${took(survived.data.durationMs)}` : ''}. They all still pass, so this is a blind spot.` },
    { ms: 6500, focus: 'hunter', play: span('hunter'), text: 'Hunter has a model write one test that catches the bug.' },
    { ms: 6500, focus: 'prover', play: span('prover'), text: 'Prover checks it: the test passes on correct code, fails with the bug, and ufo’s other tests still pass.' },
    ...(url ? [{ ms: 5500, focus: 'publisher', play: span('publisher'), text: `Publisher opens ${prName(url)} with the proof. A person decides whether to merge.` }] : []),
    { ms: 6500, focus: 'storage', text: 'Every step is saved to disk. Pull the plug, start again, and the crew carries on with the same bug.' },
    { ms: 12000, explode: true, play: [c.t0 - 1, c.t1 + 1], text: `The same bug again, start to finish: ${took(c.t1 - c.t0)} on the clock, with no person in between.` },
    { ms: 3500, text: 'Saboteur. Built with Tirion, run on Omega.' },
  ];
}

/** A duration that stays on one line. */
const took = (ms) => duration(ms).replaceAll(' ', '\u00a0');

function startTour() {
  if (!night) return;
  Object.assign(tour, { on: true, stop: -1, at: 0, stops: tourStops() });
  player.mode = 'replay';
  nextStop();
  wake();
}

function nextStop() {
  const s = tour.stops[++tour.stop];
  if (!s) return endTour(true);
  tour.at = performance.now();
  tour.moving = true;
  if (Boolean(s.explode) !== (explode.target === 1)) setExplode(Boolean(s.explode));
  focus(s.focus ?? null, s.focus ? 2 : 1, s.beside ?? []);
  tour.moving = false;
  if (s.seek) seek(s.seek);
  if (s.play) { seek(s.play[0]); tour.speed = (s.play[1] - s.play[0]) / Math.max(1500, s.ms - 2400); tour.from = tour.at + 1100; tour.until = s.play[1]; } else { player.playing = false; tour.from = Infinity; }
  $('caption').hidden = false;
  $('caption').textContent = s.text;
  drawText();
}

function tourTick(now) {
  if (now >= tour.from) { tour.from = Infinity; tour.keep = player.speed; player.speed = tour.speed; play(undefined, tour.until); }
  if (now - tour.at > tour.stops[tour.stop].ms) { if (tour.keep) player.speed = tour.keep; player.playing = false; nextStop(); }
  return true;
}

function endTour(finished = false) {
  if (!tour.on) return;
  tour.on = false;
  if (tour.keep) player.speed = tour.keep;
  player.playing = false;
  $('caption').hidden = true;
  if (finished) goLive();
}

// ---------------------------------------------------------------- pointer and keys
function hideHover() { look.hover = null; $('hover').hidden = true; }

function showHover(id, x, y) {
  const p = PARTS.get(id), card = $('hover');
  if (look.hover !== id) {
    const t = player.mode === 'still' ? Infinity : player.t, s = night ? night.statsAt(id, t) : { calls: 0 };
    const rows = [['Built with', p.tech], ...(s.calls ? [['Used', count(s.calls, 'time')], ...(s.average === null ? [] : [['Usually takes', duration(s.average)]]), ['Failed', s.failed]] : []), ['Code', breakable(p.src)]];
    card.replaceChildren(el('b', { textContent: p.name }), el('p', { textContent: p.what }), facts(rows));
  }
  look.hover = id;
  card.hidden = false;
  const w = card.offsetWidth, h = card.offsetHeight;
  card.style.left = `${Math.min(innerWidth - w - 12, x + 22 + w > innerWidth - css('--right') ? x - w - 22 : x + 22)}px`;
  card.style.top = `${Math.max(css('--top') + 8, Math.min(innerHeight - css('--bottom') - h - 8, y - 20))}px`;
}

const drag = { on: false, moved: 0, x: 0, y: 0 };
$('stage').addEventListener('pointerdown', (e) => { Object.assign(drag, { on: true, moved: 0, x: e.clientX, y: e.clientY }); $('stage').setPointerCapture(e.pointerId); });
$('stage').addEventListener('pointermove', (e) => {
  if (drag.on) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    Object.assign(drag, { x: e.clientX, y: e.clientY });
    if (drag.moved < 5) return;
    $('stage').classList.add('turning');
    hideHover();
    if (e.shiftKey) { cam.x.target -= dx / scene.view.zoom; cam.y.target -= dy / scene.view.zoom; look.free = true; }
    else {
      cam.yaw.target = Math.min(62, Math.max(28, cam.yaw.target - dx * 0.12));
      cam.tilt.target = Math.min(40, Math.max(14, cam.tilt.target + dy * 0.08));
      if (!look.free) reframe();
    }
    wake();
    return;
  }
  const id = scene.hit(e.clientX, e.clientY);
  $('stage').classList.toggle('pointing', Boolean(id));
  if (id && !tour.on) showHover(id, e.clientX, e.clientY); else hideHover();
  wake();
});
$('stage').addEventListener('pointerup', (e) => {
  $('stage').classList.remove('turning');
  const click = drag.on && drag.moved < 5;
  drag.on = false;
  if (!click) return;
  const id = scene.hit(e.clientX, e.clientY);
  if (!id) focus(null);
  else if (look.focus === id) focus(id, look.level === 2 ? 3 : 2);
  else focus(id);
});
$('stage').addEventListener('pointerleave', () => { hideHover(); wake(); });

$('stage').addEventListener('wheel', (e) => {
  e.preventDefault();
  endTour();
  const step = -e.deltaY * 0.0014, [px, py] = [e.clientX, e.clientY], before = Math.exp(cam.zoom.target);
  const next = Math.min(170, Math.max(9, before * Math.exp(step)));
  // keep the point under the mouse where it is
  cam.x.target += (px - scene.ox) * (1 / before - 1 / next);
  cam.y.target += (py - scene.oy) * (1 / before - 1 / next);
  cam.zoom.target = Math.log(next);
  look.free = true;
  zoomLevel(px, py, next);
  wake();
}, { passive: false });

/** Zooming in far enough opens the part under the mouse, then its records. */
function zoomLevel(px, py, zoom) {
  const base = settled(() => { const b = flatBounds([...PARTS.keys()]); return Math.min(stageRect().w / (b.r - b.l), stageRect().h / (b.b - b.t)); });
  const id = look.focus ?? scene.hit(px, py), level = zoom < base * 1.6 ? 1 : zoom < base * 3.6 ? 2 : 3;
  if (level === look.level || (level > 1 && !id)) return;
  const keep = [cam.x.target, cam.y.target, cam.zoom.target];
  focus(level === 1 ? null : id, level);
  if (level > 1 || look.free) [cam.x.target, cam.y.target, cam.zoom.target] = level === 2 ? [cam.x.target, cam.y.target, cam.zoom.target] : keep;
  look.free = true;
}

function togglePlay() {
  if (tour.on) return endTour();
  if (player.playing) player.playing = false;
  else if (player.mode === 'replay' && player.t < night.end) player.playing = true;
  else return replayLast();
  player.until = night.end;
  drawText();
  wake();
}

const withNight = (act) => () => { if (night) act(); };
const actions = {
  e: () => { if (look.focus) focus(null); setExplode(explode.target !== 1); }, t: withNight(() => (tour.on ? endTour(true) : startTour())), r: withNight(() => replayLast()), l: withNight(backToLive), ' ': withNight(togglePlay),
  '?': () => ($('help').open ? $('help').close() : $('help').showModal()), Escape: () => { endTour(); focus(null); },
};
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || /^(SELECT|INPUT)$/.test(e.target.tagName)) return;
  if ($('help').open && e.key !== '?') return;
  const agent = FLOORS.find((f) => String(f.n) === e.key), act = agent ? () => focus(agent.id) : actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!act) return;
  e.preventDefault();
  act();
});
for (const b of document.querySelectorAll('[data-key]')) b.addEventListener('click', () => { actions[b.dataset.key](); b.blur(); });
$('play').addEventListener('click', () => { actions[' '](); $('play').blur(); });
for (const b of $('levels').children) b.addEventListener('click', () => { const n = Number(b.dataset.level); focus(n === 1 ? null : look.focus, n); });
for (const x of [1, 10, 30, 120]) {
  const b = el('button', { textContent: `${x}×` });
  b.setAttribute('aria-pressed', x === player.speed);
  b.addEventListener('click', () => { player.speed = x; for (const o of $('speeds').children) o.setAttribute('aria-pressed', o === b); drawText(); b.blur(); });
  $('speeds').append(b);
}
const scrub = (e) => {
  endTour();
  const from = night.start + ((e.clientX - line.x0) / (line.x1 - line.x0)) * (lineEnd() - night.start);
  player.mode = 'replay';
  player.playing = false;
  player.until = night.end;
  seek(from);
};
$('timeline').addEventListener('pointerdown', (e) => { $('timeline').setPointerCapture(e.pointerId); scrub(e); });
$('timeline').addEventListener('pointermove', (e) => {
  if (e.buttons) { hideHover(); scrub(e); return; }
  if (!night) return;
  const cycles = night.cyclesAt(), i = cycles.findLastIndex((c) => timeX(c.t0) <= e.clientX), c = cycles[i], card = $('hover');
  if (!c) { card.hidden = true; return; }
  const rows = [['File', c.file || 'not chosen yet'], ['Result', OUTCOMES[c.outcome]], ['Took', duration((cycles[i + 1]?.t0 ?? c.t1) - c.t0)], ...(c.url ? [['Opened', prName(c.url)]] : [])];
  look.hover = null;
  card.replaceChildren(el('b', { textContent: `Bug ${c.n}, ${clockText(c.t0)}` }), ...(c.bug ? [el('p', { textContent: clip(c.bug, 150) })] : []), facts(rows));
  card.hidden = false;
  card.style.left = `${Math.max(12, Math.min(innerWidth - card.offsetWidth - 12, e.clientX - card.offsetWidth / 2))}px`;
  card.style.top = `${innerHeight - css('--bottom') - card.offsetHeight + 30}px`;
});
$('timeline').addEventListener('pointerleave', hideHover);

function layout() {
  scene.resize(innerWidth, innerHeight, devicePixelRatio || 1);
  reframe();
  arrive();
}
/** Puts the camera where it is going, without the glide. */
function arrive() { for (const s of [...Object.values(cam), ...Object.values(middle)]) { s.value = s.target; s.velocity = 0; } }
addEventListener('resize', () => { layout(); wake(); });

// ---------------------------------------------------------------- data
async function get(path) {
  const res = await fetch(`/viz/api/${path}`);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function openRun(runId) {
  night = new Night(await get(`runs/${runId}`));
  shown = '';
  $('runs').value = runId;
  $('log-name').textContent = `RUNS/${runId.slice(0, 16)}`;
  $('untraced').hidden = night.summary.traced;
}

async function loadRuns() {
  runs = await get('runs');
  $('runs').replaceChildren(...[...runs].reverse().map((r) => el('option', { value: r.runId, textContent: `${new Date(r.startedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${clockText(r.startedAt)} · ${r.totals.proved} proved` })));
  if (night) $('runs').value = night.summary.runId;
}

$('runs').addEventListener('change', async () => {
  endTour();
  await openRun($('runs').value);
  $('runs').blur();
  if (night.summary.runId === player.liveRun) goLive();
  else { player.mode = 'still'; player.playing = false; seek(night.end); }
  drawPanel();
});

function listen() {
  const stream = new EventSource('/viz/api/stream');
  // One at a time: news that arrives while a night is still loading waits for it.
  let queue = Promise.resolve();
  const on = (type, handle) => stream.addEventListener(type, (m) => { queue = queue.then(() => handle(JSON.parse(m.data))).catch((e) => console.warn(String(e))); });
  const watching = () => night && night.summary.runId === player.liveRun;
  on('hello', async ({ runId, status }) => {
    const again = player.liveRun !== undefined;
    Object.assign(player, { liveRun: runId, status });
    const busy = status === 'working' || status === 'crashed';
    if (runId && !night) await loadRuns();
    if (runId && (!night || (again ? watching() : busy || watching()))) { await openRun(runId); if (player.mode !== 'replay') goLive(); }
    wake();
  });
  on('status', ({ status }) => {
    player.status = status;
    if (watching() && player.status === 'crashed') night.cutOff(Date.now() + player.offset);
    if (watching() && player.mode !== 'replay') {
      goLive();
      if (player.status === 'crashed') for (const id of new Set(['loop', ...night.steps.filter((s) => s.t1 === night.end).map((s) => s.to)])) if (PARTS.has(id)) fails.set(id, { at: performance.now(), note: 'cut off' });
    }
    wake();
  });
  on('run', async ({ runId }) => {
    player.liveRun = runId;
    player.status = 'working';
    await loadRuns();
    await openRun(player.liveRun);
    goLive();
    drawPanel();
  });
  on('step', (step) => {
    if (!watching()) return;
    const at = step.t1 ?? step.t0;
    night.addStep(step);
    player.offset = Math.max(at - Date.now(), Math.min(player.offset, 0));
    if (player.mode === 'live' || player.mode === 'still') { player.mode = 'live'; player.t = Math.max(player.t, at); if (step.t1 === null) onStart(step); else onEnd(step); }
    wake();
  });
  on('event', (event) => {
    if (!watching()) return;
    const e = night.addEvent(event);
    if ((e.type === 'cycle_started' || e.type === 'test_proved') && document.activeElement !== $('runs')) loadRuns();
    if (player.mode === 'live') player.t = Math.max(player.t, e.t);
    if (e.type === 'run_resumed') { send({ from: 'storage', to: 'loop' }, false); litUntil.set('storage', performance.now() + 1800); }
    wake();
  });
}

async function main() {
  await Promise.all(['700 17px "Chakra Petch"', '500 17px "Chakra Petch"', '400 12px "Geist Mono"', '500 12px "Geist Mono"'].map((f) => document.fonts.load(f)));
  await loadRuns();
  if (!runs.length) {
    $('status').textContent = 'Waiting for the first night';
    $('now').textContent = 'No nights recorded yet. Start one with npm run night.';
    $('prompt').textContent = 'npm run night';
    layout();
    wake();
    return listen();
  }
  const best = [...runs].reverse().find((r) => r.totals.proved > 0) ?? runs.at(-1);
  await openRun(best.runId);
  layout();
  cabin.value = cabin.target = night.floorAt(night.end);
  player.t = night.end;
  drawPanel();
  drawTotals(night.totalsAt(Infinity));
  drawText();
  wake();
  listen();
}
main();
