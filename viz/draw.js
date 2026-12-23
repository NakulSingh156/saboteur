// A small axonometric renderer on a 2D canvas: solid faces, thin lines,
// painter's order. No library.
import { BLOCKS, FLOORS, PARTS, WIRES } from './parts.js';

export const COLOR = { bg: '#080613', yellow: '#ffeb4e', cyan: '#1be5ee', pink: '#ff4fa3', text: '#fafafa', muted: '#b1aec3' };
const LINE = '205,199,235';
const FACE = { top: [33, 28, 54], left: [22, 18, 39], right: [15, 11, 28] };
const LIT = { top: [92, 80, 38], left: [58, 50, 32], right: [40, 34, 28] };
const GAP = 3.1;
export const SHAFT = { x: -4.1, y: 5.1, w: 2.7, d: 2.7 };

const mix = (a, b, t) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;
const rad = (deg) => (deg * Math.PI) / 180;

export class Scene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.view = { x: 0, y: 0, zoom: 20, yaw: 45, tilt: 24 };
    this.explode = 0;
    this.time = null;
    this.cabin = { at: 7, bug: false, dark: false };
    this.packets = [];
    this.parts = new Map([...PARTS.keys()].map((id) => [id, { lit: 0, alpha: 1, open: 0, fail: 0, hover: 0 }]));
    this.wireHeat = new Map();
    this.power = 1;
  }

  resize(width, height, dpr) {
    Object.assign(this, { width, height, dpr });
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.sky = undefined;
  }

  setCenter(ox, oy) { this.ox = ox; this.oy = oy; }

  // ---- projection ----
  flat(x, y, z) {
    const { yaw, tilt } = this.view;
    const c = Math.cos(rad(yaw)), s = Math.sin(rad(yaw));
    return [x * c - y * s, (x * s + y * c) * Math.sin(rad(tilt)) - z * Math.cos(rad(tilt))];
  }

  project(x, y, z) {
    const [fx, fy] = this.flat(x, y, z);
    return [(fx - this.view.x) * this.view.zoom + this.ox, (fy - this.view.y) * this.view.zoom + this.oy];
  }

  depth(x, y) { return x * Math.sin(rad(this.view.yaw)) + y * Math.cos(rad(this.view.yaw)); }

  // ---- where parts are ----
  floorZ(index) {
    let z = 0;
    for (let i = 0; i < index; i++) z += FLOORS[i].h + this.explode * GAP + this.parts.get(FLOORS[i].id).open * 5 * (1 - this.explode * 0.6);
    return z;
  }

  floorZAt(position) {
    const i = Math.floor(position), f = position - i;
    return this.floorZ(i) + (f > 0 ? (this.floorZ(i + 1) - this.floorZ(i)) * f : 0);
  }

  /** Blocks move out along the line to the part that calls them. */
  blockOffset(block) {
    const [x, y] = block.at, d = Math.hypot(x, y);
    const push = this.explode * (block.outside ? 3 : 1.8);
    return [(x / d) * push, (y / d) * push];
  }

  storeyGap(block) { return Math.max(this.parts.get(block.id).open, this.explode * 0.55) * 1.7; }

  blockHeight(block) { return block.storeys.reduce((h, s) => h + s.h, 0) + this.storeyGap(block) * (block.storeys.length - 0.4); }

  /** World box of a part: [x0, y0, z0, x1, y1, z1]. */
  bounds(id) {
    const i = FLOORS.findIndex((f) => f.id === id);
    if (i >= 0) {
      const z = this.floorZ(i), r = id === 'storage' ? 5.7 : 5;
      return [-r, -r, z, r, r, z + FLOORS[i].h];
    }
    const b = PARTS.get(id), [dx, dy] = this.blockOffset(b), [w, d] = b.size;
    return [b.at[0] + dx - w / 2, b.at[1] + dy - d / 2, 0, b.at[0] + dx + w / 2, b.at[1] + dy + d / 2, this.blockHeight(b)];
  }

  /** Like bounds, with the walls or drawers that slide out of an open floor. */
  reach(id) {
    const b = this.bounds(id), i = FLOORS.findIndex((f) => f.id === id);
    if (i < 0) return b;
    const open = Math.max(this.parts.get(id).open, this.explode);
    if (id === 'storage') return [b[0], b[1], b[2], b[3] + open * 3.4, b[4], b[5]];
    if (FLOORS[i].roof) return b;
    return [b[0] - open * 0.9, b[1] - open * 0.9, b[2], b[3], b[4], b[5]];
  }

  /** The outline of a part on screen, for pointing at it. */
  outline(id) {
    const [x0, y0, z0, x1, y1, z1] = this.bounds(id);
    return [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y1, z1]].map((p) => this.project(...p));
  }

  hit(px, py) {
    const order = [...this.blockOrder().filter((b) => this.depth(...b.at) > 0).map((b) => b.id).reverse(), ...FLOORS.map((f) => f.id).reverse(), ...this.blockOrder().filter((b) => this.depth(...b.at) <= 0).map((b) => b.id).reverse()];
    return order.find((id) => inside(px, py, this.outline(id)));
  }

  blockOrder() { return [...BLOCKS].sort((a, b) => this.depth(...a.at) - this.depth(...b.at)); }

  // ---- wires ----
  anchor(id, other) {
    const [x0, y0, z0, x1, y1, z1] = this.bounds(id);
    const i = FLOORS.findIndex((f) => f.id === id);
    if (i < 0) return [(x0 + x1) / 2, (y0 + y1) / 2, z1 + 0.5];
    if (other === 'github') return [2.4, y1, z0 + 2.2];
    if (other === 'ufo-bug') return [x1, 1.6, z0 + 2.2];
    if (other === 'ufo-clean') return [x1, -1.4, z0 + 2.2];
    return [x1, y0 + 0.5, z0 + 2.4];
  }

  path(from, to) {
    const isShaft = (id) => FLOORS.some((f) => f.id === id);
    if (isShaft(from) && isShaft(to)) {
      const x = SHAFT.x + SHAFT.w + 0.5, y = SHAFT.y + 0.6;
      const z = (id) => this.floorZ(FLOORS.findIndex((f) => f.id === id)) + 1.2;
      return [[x, y, z(from)], [x, y, z(to)]];
    }
    const a = this.anchor(from, to), b = this.anchor(to, from);
    const sag = 0.1 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    return Array.from({ length: 25 }, (_, i) => {
      const t = i / 24;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.max(0.2, a[2] + (b[2] - a[2]) * t - sag * 4 * t * (1 - t) * 0.6)];
    });
  }

  // ---- primitives ----
  poly(points, fill, stroke, width = 1) {
    const { ctx } = this;
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width * this.weight; ctx.stroke(); }
  }

  stroke(points, color, width = 1) {
    const { ctx } = this;
    ctx.beginPath();
    points.forEach((p, i) => { const [x, y] = this.project(...p); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.strokeStyle = color;
    ctx.lineWidth = width * this.weight;
    ctx.stroke();
  }

  quad(a, b, c, d, fill, stroke, width) { this.poly([a, b, c, d].map((p) => this.project(...p)), fill, stroke, width); }

  box(x, y, z, w, d, h, lit = 0, line = 0.5) {
    const s = `rgba(${LINE},${line})`, X = x + w, Y = y + d, Z = z + h;
    this.quad([x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z], mix(FACE.top, LIT.top, lit), s);
    this.quad([x, Y, z], [X, Y, z], [X, Y, Z], [x, Y, Z], mix(FACE.left, LIT.left, lit), s);
    this.quad([X, y, z], [X, Y, z], [X, Y, Z], [X, y, Z], mix(FACE.right, LIT.right, lit), s);
  }

  circle(axis, x, y, z, r, fill, stroke, width) {
    const pts = Array.from({ length: 28 }, (_, i) => {
      const a = (i / 28) * Math.PI * 2, u = Math.cos(a) * r, v = Math.sin(a) * r;
      if (axis === 'x') return this.project(x, y + u, z + v);
      return axis === 'y' ? this.project(x + u, y, z + v) : this.project(x + u, y + v, z);
    });
    this.poly(pts, fill, stroke, width);
  }

  /** Windows on a face: `axis` y is the face towards the lower left, x the lower right. */
  windows(axis, x, y, z, cols, rows, stepH, stepV, w, h, lit, seed) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const u = c * stepH, zz = z + r * stepV;
        const bright = lit * (noise(seed + r * 31 + c * 7) > 0.22 ? 1 : 0.35);
        const fill = bright > 0.02 ? mix([13, 10, 26], [255, 235, 78], bright) : 'rgb(13,10,26)';
        const line = `rgba(${LINE},${0.3 + 0.25 * lit})`;
        if (axis === 'y') this.quad([x + u, y, zz], [x + u + w, y, zz], [x + u + w, y, zz + h], [x + u, y, zz + h], fill, line, 0.7);
        else this.quad([x, y + u, zz], [x, y + u + w, zz], [x, y + u + w, zz + h], [x, y + u, zz + h], fill, line, 0.7);
      }
    }
  }

  bug(x, y, z, scale = 1) {
    const r = 0.55 * scale, legs = `rgba(${LINE},.9)`;
    for (const s of [-0.5, 0, 0.5]) {
      this.stroke([[x + s * scale, y - 0.85 * scale, z], [x + s * 0.6 * scale, y, z + 0.3 * scale], [x + s * scale, y + 0.85 * scale, z]], legs, 0.9);
    }
    this.circle('z', x, y, z + 0.32 * scale, r, COLOR.pink, COLOR.bg, 1);
    this.stroke([[x - r, y, z + 0.34 * scale], [x + r, y, z + 0.34 * scale]], COLOR.bg, 1);
    this.circle('z', x + r * 1.25, y, z + 0.32 * scale, r * 0.45, COLOR.pink, COLOR.bg, 1);
  }

  thing(shape, x, y, z, lit) {
    const at = ([a, b, c]) => [a + x, b + y, c + z];
    const ink = `rgba(${LINE},.85)`;
    if (shape.box) { const [a, b, c, w, d, h] = shape.box; this.box(a + x, b + y, c + z, w, d, h, lit * 0.6, 0.62); }
    else if (shape.line) this.stroke(shape.line.map(at), ink, 1.2);
    else if (shape.bug) this.bug(...at(shape.bug));
    else if (shape.dial) {
      const d = shape.dial;
      this.circle(d.axis, d.x + x, d.y + y, d.z + z, d.r, lit > 0.3 ? mix([25, 21, 41], [255, 235, 78], lit) : '#191529', ink, 1);
    } else if (shape.lamps) {
      const l = shape.lamps;
      this.windows(l.axis, l.x + x, l.y + y, l.z + z, l.cols, l.rows, l.gapH, l.gapV, l.size, l.size, lit, 5);
    } else if (shape.tube) {
      const [a, b, r] = shape.tube, p = this.project(...at(a)), q = this.project(...at(b));
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, w = r * this.view.zoom;
      const nx = (-(q[1] - p[1]) / len) * w, ny = ((q[0] - p[0]) / len) * w;
      this.poly([[p[0] + nx, p[1] + ny], [q[0] + nx * 1.25, q[1] + ny * 1.25], [q[0] - nx * 1.25, q[1] - ny * 1.25], [p[0] - nx, p[1] - ny]], mix(FACE.top, LIT.top, lit), ink, 1.1);
    } else if (shape.clock) this.clock(...at(shape.clock), shape.clock[3]);
  }

  clock(x, y, z, r) {
    this.circle('y', x, y, z, r, '#191529', COLOR.yellow, 1.6);
    if (this.time === null) return;
    const d = new Date(this.time), m = d.getMinutes() + d.getSeconds() / 60, h = (d.getHours() % 12) + m / 60;
    const hand = (turn, len, w) => this.stroke([[x, y, z], [x + Math.sin(turn * 2 * Math.PI) * len, y, z + Math.cos(turn * 2 * Math.PI) * len]], COLOR.yellow, w);
    hand(h / 12, r * 0.5, 2);
    hand(m / 60, r * 0.8, 1.3);
  }

  // ---- the drawing ----
  render() {
    const { ctx, dpr, width, height } = this;
    this.weight = Math.min(1.9, Math.max(0.75, this.view.zoom / 22));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.lineJoin = 'round';
    ctx.drawImage((this.sky ??= skyline(width, height, dpr)), 0, 0, width, height);
    this.ground();
    const blocks = this.blockOrder();
    for (const b of blocks) if (this.depth(...b.at) <= 0) this.block(b);
    FLOORS.forEach((f, i) => this.floor(f, i));
    this.shaft();
    for (const b of blocks) if (this.depth(...b.at) > 0) this.block(b);
    this.wires();
    this.drawPackets();
    ctx.globalAlpha = 1;
  }

  ground() {
    const { ctx } = this;
    const dim = Math.min(...[...this.parts.values()].map((p) => p.alpha));
    ctx.globalAlpha = 0.35 + 0.65 * dim;
    const g = this.explode * 1.8;
    const [x0, y0, x1, y1] = [-7.6 - g, -18.4 - g, 17.4 + g, 9.6 + g];
    this.lot = [x0, y0, x1, y1];
    this.quad([x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0], 'rgba(25,21,41,.72)', `rgba(${LINE},.4)`, 1);
    ctx.setLineDash([2, 5]);
    for (let x = Math.ceil(x0 / 4) * 4; x < x1; x += 4) this.stroke([[x, y0, 0], [x, y1, 0]], `rgba(${LINE},.1)`, 0.8);
    for (let y = Math.ceil(y0 / 4) * 4; y < y1; y += 4) this.stroke([[x0, y, 0], [x1, y, 0]], `rgba(${LINE},.1)`, 0.8);
    ctx.setLineDash([]);
  }

  floor(f, i) {
    const s = this.parts.get(f.id), { ctx } = this;
    ctx.globalAlpha = s.alpha;
    const z = this.floorZ(i), lit = s.lit * this.power, open = Math.max(s.open, this.explode);
    if (open > 0.02 && i > 0 && this.explode > 0.02) {
      ctx.setLineDash([3, 5]);
      const below = this.floorZ(i - 1) + FLOORS[i - 1].h;
      for (const [x, y] of [[-5, 5], [5, 5], [5, -5]]) this.stroke([[x, y, below], [x, y, z]], `rgba(${LINE},${0.35 * open})`, 0.8);
      ctx.setLineDash([]);
    }
    if (f.id === 'storage') this.archive(z, s, open);
    else if (f.roof) this.roof(f, z, s, open);
    else this.room(f, z, s, open, lit, i);
    if (s.hover > 0.02) this.rim(f.id, s.hover);
    if (s.fail > 0.02) this.failMark(f.id, s.fail);
  }

  things(f, z, lit, open) {
    const sorted = f.inner.map((t, i) => ({ t, i })).filter(({ t }) => t.draw).sort((a, b) => thingDepth(this, a.t) - thingDepth(this, b.t));
    for (const { t, i } of sorted) for (const shape of t.draw) this.thing(shape, 0, 0, z + open * (0.25 + i * 0.12), lit);
  }

  room(f, z, s, open, lit, seed) {
    const { ctx } = this;
    this.box(-5, -5, z, 10, 10, 0.35, lit * 0.8, 0.6);
    const top = z + f.h - 0.05, out = open * 0.9;
    // back walls
    const wall = (side) => mix(FACE[side], LIT[side], lit);
    this.quad([-5 - out, -5, z + 0.35], [-5 - out, 5, z + 0.35], [-5 - out, 5, top], [-5 - out, -5, top], wall('right'), `rgba(${LINE},.45)`);
    this.quad([-5, -5 - out, z + 0.35], [5, -5 - out, z + 0.35], [5, -5 - out, top], [-5, -5 - out, top], wall('left'), `rgba(${LINE},.45)`);
    this.things(f, z + 0.35, lit, open);
    // front walls: they slide off and turn to glass when the floor opens
    const solid = 1 - Math.min(1, open * 1.6), slide = open * 2.4, base = ctx.globalAlpha;
    if (solid > 0) {
      ctx.globalAlpha = base * solid;
      this.quad([-5, 5 + slide, z + 0.35], [5, 5 + slide, z + 0.35], [5, 5 + slide, top], [-5, 5 + slide, top], wall('left'), `rgba(${LINE},.55)`);
      this.windows('y', -0.7, 5 + slide, z + 1.15, 4, 1, 1.4, 1, 0.95, 1.75, lit, seed * 13);
      this.quad([5 + slide, -5, z + 0.35], [5 + slide, 5, z + 0.35], [5 + slide, 5, top], [5 + slide, -5, top], wall('right'), `rgba(${LINE},.55)`);
      this.windows('x', 5 + slide, -4.5, z + 1.15, 7, 1, 1.33, 1, 0.9, 1.75, lit, seed * 29);
      ctx.globalAlpha = base;
    }
  }

  roof(f, z, s, open) {
    this.box(-5.3, -5.3, z, 10.6, 10.6, 0.45, 0, 0.65);
    this.things(f, z + 0.45, s.lit * this.power * 0.6, open);
  }

  archive(z, s, open) {
    const lit = s.lit * this.power, r = 5.7;
    this.box(-r, -r, z, r * 2, r * 2, 2.9, lit * 0.5, 0.6);
    this.quad([-r + 0.5, -r + 0.5, z + 2.91], [r - 0.5, -r + 0.5, z + 2.91], [r - 0.5, r - 0.5, z + 2.91], [-r + 0.5, r - 0.5, z + 2.91], null, `rgba(${LINE},.2)`, 0.8);
    // five drawers, one per kind of file
    for (let i = 0; i < 5; i++) {
      const y = -r + 0.45 + i * 2.12, pull = open * (1.1 + 0.55 * (4 - i));
      if (pull > 0.03) this.box(r, y, z + 0.6, pull, 1.85, 1.7, lit * 0.7, 0.6);
      const x = r + pull;
      this.quad([x, y, z + 0.6], [x, y + 1.85, z + 0.6], [x, y + 1.85, z + 2.3], [x, y, z + 2.3], mix(FACE.top, [255, 235, 78], lit * 0.75), `rgba(${LINE},.6)`, 0.9);
      this.stroke([[x, y + 0.6, z + 1.45], [x, y + 1.25, z + 1.45]], lit > 0.4 ? COLOR.bg : `rgba(${LINE},.8)`, 1.6);
    }
  }

  drawerAt(i) {
    const s = this.parts.get('storage'), open = Math.max(s.open, this.explode);
    return [5.7 + open * (1.1 + 0.55 * (4 - i)), -5.25 + i * 2.12 + 0.92, this.floorZ(0) + 1.5];
  }

  block(b) {
    const s = this.parts.get(b.id), { ctx } = this, lit = s.lit * this.power, gap = this.storeyGap(b);
    ctx.globalAlpha = s.alpha;
    const [x, y] = this.bounds(b.id), [w, d] = b.size;
    let z = 0;
    b.storeys.forEach((storey, i) => {
      if (gap > 0.05 && i > 0) {
        ctx.setLineDash([3, 5]);
        for (const [px, py] of [[x, y + d], [x + w, y + d], [x + w, y]]) this.stroke([[px, py, z - gap], [px, py, z]], `rgba(${LINE},.4)`, 0.8);
        ctx.setLineDash([]);
      }
      this.box(x, y, z, w, d, storey.h - 0.08, lit * 0.8, 0.55);
      const rows = Math.max(1, Math.floor((storey.h - 0.5) / 1.1)), cols = Math.floor((w - 0.5) / 0.92), v = (storey.h - 0.3) / rows;
      const inset = (w - (cols - 1) * 0.92 - 0.56) / 2;
      this.windows('y', x + inset, y + d, z + 0.35, cols, rows, 0.92, v, 0.56, Math.min(0.62, v * 0.6), lit, i * 17 + b.id.length);
      this.windows('x', x + w, y + inset, z + 0.35, cols, rows, 0.92, v, 0.56, Math.min(0.62, v * 0.6), lit, i * 23 + b.id.length * 3);
      z += storey.h + gap;
    });
    const top = z - gap;
    this.box(x + w * 0.3, y + d * 0.3, top, w * 0.4, d * 0.4, 0.5, 0, 0.5);
    if (b.id === 'ufo-bug' && this.cabin.bug) this.bug(x + w / 2, y + d / 2, top + 0.5, 1.1);
    if (s.hover > 0.02) this.rim(b.id, s.hover);
    if (s.fail > 0.02) this.failMark(b.id, s.fail);
  }

  shaft() {
    const { ctx } = this, { x, y, w, d } = SHAFT;
    const top = this.floorZ(7) + 0.45, inside = Math.max(...FLOORS.map((f) => this.parts.get(f.id).open));
    ctx.globalAlpha = Math.min(1 - 0.78 * Math.min(1, inside), Math.max(...FLOORS.map((f) => this.parts.get(f.id).alpha)));
    const rail = `rgba(${LINE},.55)`;
    this.stroke([[x, y, 0], [x, y, top]], `rgba(${LINE},.25)`);
    // cabin
    const z = this.floorZAt(this.cabin.at) + 0.5, lit = this.cabin.dark ? 0 : this.power;
    this.box(x + 0.25, y + 0.25, z, w - 0.5, d - 0.5, 2.5, 0, 0.8);
    const glass = lit > 0.5 ? COLOR.yellow : '#191529';
    this.quad([x + 0.6, y + d - 0.25, z + 0.5], [x + w - 0.6, y + d - 0.25, z + 0.5], [x + w - 0.6, y + d - 0.25, z + 2.1], [x + 0.6, y + d - 0.25, z + 2.1], glass, `rgba(${LINE},.8)`);
    this.quad([x + w - 0.25, y + 0.6, z + 0.5], [x + w - 0.25, y + d - 0.6, z + 0.5], [x + w - 0.25, y + d - 0.6, z + 2.1], [x + w - 0.25, y + 0.6, z + 2.1], glass, `rgba(${LINE},.8)`);
    if (this.cabin.bug) this.bug(x + w / 2, y + d / 2, z + 2.5, 0.95);
    this.stroke([[x + w / 2, y + d / 2, z + 2.5], [x + w / 2, y + d / 2, top]], rail, 0.8);
    for (const [px, py] of [[x, y + d], [x + w, y + d], [x + w, y]]) this.stroke([[px, py, 0], [px, py, top]], rail, 1.1);
    for (let i = 0; i < 8; i++) {
      const fz = this.floorZ(i);
      this.stroke([[x, y + d, fz], [x + w, y + d, fz], [x + w, y, fz]], rail, 0.9);
    }
  }

  wires() {
    const { ctx } = this;
    for (const [a, b] of WIRES) {
      const heat = this.wireHeat.get(`${a}>${b}`) ?? 0, alpha = Math.min(this.parts.get(a).alpha, this.parts.get(b).alpha);
      ctx.globalAlpha = alpha;
      const pts = this.path(a, b);
      this.stroke(pts, heat > 0.05 ? COLOR.cyan : 'rgba(27,229,238,.5)', 1 + heat * 0.9);
      for (const end of [pts[0], pts[pts.length - 1]]) {
        const [x, y] = this.project(...end), r = 2.2 * this.weight;
        ctx.fillStyle = COLOR.bg;
        ctx.strokeStyle = COLOR.cyan;
        ctx.lineWidth = this.weight;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 7);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  drawPackets() {
    const { ctx } = this;
    for (const p of this.packets) {
      const pts = this.path(p.from, p.to), color = p.fail ? COLOR.pink : COLOR.cyan;
      ctx.globalAlpha = 1;
      for (let i = 4; i >= 0; i--) {
        const t = Math.max(0, p.t - i * 0.028), [x, y] = this.project(...along(pts, p.back ? 1 - t : t));
        const r = (i ? 3.4 - i * 0.55 : 5) * this.weight;
        ctx.globalAlpha = i ? 0.5 - i * 0.09 : 1;
        this.poly([[x, y - r], [x + r, y], [x, y + r], [x - r, y]], color, i ? null : COLOR.bg, 1);
      }
    }
  }

  rim(id, amount) {
    this.ctx.globalAlpha = amount * this.parts.get(id).alpha;
    this.poly(this.outline(id), null, COLOR.cyan, 1.6);
  }

  /** A failure is a pink outline and a cross, so it doesn't rely on colour alone. */
  failMark(id, amount) {
    const o = this.outline(id), { ctx } = this;
    ctx.globalAlpha = Math.min(1, amount * 1.4);
    this.poly(o, `rgba(255,79,163,${0.22 * amount})`, COLOR.pink, 2.4);
    const [x, y] = [o[1][0], o[1][1]], r = 7 * this.weight;
    ctx.beginPath();
    ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r);
    ctx.lineWidth = 3 * this.weight;
    ctx.stroke();
  }
}

function thingDepth(scene, t) {
  const s = t.draw[0], [x, y] = s.box ? [s.box[0] + s.box[3] / 2, s.box[1] + s.box[4] / 2] : s.line ? s.line[0] : [0, 0];
  return scene.depth(x, y);
}

export function along(points, t) {
  const at = Math.min(1, Math.max(0, t)) * (points.length - 1), i = Math.min(points.length - 2, Math.floor(at)), f = at - i;
  return points[i].map((v, k) => v + (points[i + 1][k] - v) * f);
}

function inside(px, py, poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Repeatable "random" number, so windows never flicker between frames. */
export function noise(n) {
  const x = Math.sin(n * 12.9898 + 4.1) * 43758.5453;
  return x - Math.floor(x);
}

/** The sleeping city behind the drawing. Still, because nothing there is real. */
function skyline(width, height, dpr) {
  const c = document.createElement('canvas');
  c.width = Math.round(width * dpr);
  c.height = Math.round(height * dpr);
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = COLOR.bg;
  g.fillRect(0, 0, width, height);
  const haze = g.createLinearGradient(0, height * 0.45, 0, height);
  haze.addColorStop(0, 'rgba(38,16,64,0)');
  haze.addColorStop(1, 'rgba(58,22,88,.55)');
  g.fillStyle = haze;
  g.fillRect(0, 0, width, height);
  for (const [seed, tall, tone] of [[3, 0.36, '#150f2a'], [11, 0.22, '#0e0a1d']]) {
    let x = -10, i = 0;
    while (x < width) {
      const w = 44 + Math.round(noise(seed + i) * 9) * 8, h = Math.round((height * tall * (0.35 + 0.65 * noise(seed * 5 + i))) / 8) * 8;
      g.fillStyle = tone;
      g.fillRect(x, height - h, w, h);
      if (noise(seed * 9 + i) > 0.7) g.fillRect(x + w / 2 - 6, height - h - 24, 12, 24);
      for (let wy = height - h + 10; wy < height; wy += 14) {
        for (let wx = x + 8; wx < x + w - 8; wx += 12) {
          const n = noise(wx * 0.7 + wy * 1.3 + seed);
          if (n < 0.86) continue;
          g.fillStyle = n > 0.985 ? 'rgba(27,229,238,.2)' : 'rgba(255,235,78,.13)';
          g.fillRect(wx, wy, 5, 6);
        }
      }
      x += w + 6;
      i++;
    }
  }
  return c;
}
