// The rules of composition. No camera code here, only geometry and timing.
// Places and sizes are from 0 to 1 in the upright picture; x and y are the middle.
const T = 1 / 3;
const thirds = y => [[T, y], [0.5, y], [2 * T, y]];
const PLACES = {
  face: land => thirds(land ? 0.42 : 0.38),
  group: () => [[0.5, 0.42]],
  person: () => thirds(0.53),
  animal: () => thirds(0.55),
  object: () => [[0.5, 0.5], [T, T], [2 * T, T], [T, 2 * T], [2 * T, 2 * T]],
};
const sizeOf = b => b.kind === 'face' || b.kind === 'person' ? b.h : b.kind === 'group' ? b.w : Math.max(b.w, b.h);
const wanted = (kind, land) => ({ face: land ? 0.28 : 0.2, group: 0.55, person: 0.68 })[kind] ?? 0.5;
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

/** Chooses the photo once. Returns the frame {x, y, size, close} inside the picture as it is now. */
export function plan(b, { landscape, zoom, minZoom, maxZoom, autoZoom }) {
  const ratio = wanted(b.kind, landscape) / Math.max(sizeOf(b), 0.01);
  let z = 1;
  if (autoZoom && (ratio < 0.77 || ratio > 1.35)) {
    const low = minZoom / zoom; z = clamp(ratio, low, Math.max(Math.min(3, maxZoom / zoom), low));
    if (Math.abs(z - 1) < 0.08) z = 1;
  }
  // The nearest classic spot (thirds or centre) that keeps the whole subject in the finished picture.
  const w = b.w * z / 2, h = b.h * z / 2;
  let spots = PLACES[b.kind](landscape).filter(p => p[0] - w > 0.04 && p[0] + w < 0.96 && p[1] - h > 0.02 && p[1] + h < 0.98);
  if (!spots.length) spots = [[0.5, 0.5]];
  const aim = p => [0.5 + (p[0] - 0.5) / z, 0.5 + (p[1] - 0.5) / z];
  const away = p => { const a = aim(p); return Math.hypot(b.x - a[0], b.y - a[1]); };
  const a = aim(spots.reduce((m, p) => away(p) < away(m) ? p : m));
  return { x: 0.5 + b.x - a[0], y: 0.5 + b.y - a[1], size: 1 / z, close: ratio < 0.7 && z > 0.9 };
}

/** The subject, once several looks in a row agree on it. Otherwise null. */
export function agree(looks) {
  if (looks.length < 3 || looks.some(l => !l || l.kind !== looks[0].kind)) return null;
  const mid = k => { const v = looks.map(l => l[k]).sort((a, b) => a - b); return (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2; };
  const m = { kind: looks[0].kind, x: mid('x'), y: mid('y'), w: mid('w'), h: mid('h') };
  return looks.every(l => Math.hypot(l.x - m.x, l.y - m.y) < 0.09 && l.h / m.h > 0.6 && l.h / m.h < 1.6) ? m : null;
}

const FULL = { x: 0.5, y: 0.5, size: 0.92 };
const ZOOMING = () => ({ phase: 'zooming', target: FULL, hint: 'hold', icon: 'zoom' });

/** Turns "where the frame is now" into one calm instruction. */
export class Guide {
  constructor() { this.reset(); }
  reset() { Object.assign(this, { phase: 'searching', good: null, goal: null, deadline: 0, bent: false, axis: null }); }
  userZoomed() { this.goal = null; if (this.phase === 'zooming') this.phase = 'aiming'; }

  /** f: {x, y, size, close}. i: {tilt|null, zoom, minZoom, maxZoom, motion, time} */
  follow(f, i) {
    if (this.phase === 'zooming' && this.goal) {
      if (Math.abs(i.zoom / this.goal - 1) > 0.03 && i.time < this.deadline) return ZOOMING();
      Object.assign(this, { goal: null, good: null, phase: 'aiming' });
    }
    let z = clamp(1 / f.size, i.minZoom / i.zoom, i.maxZoom / i.zoom);
    if (Math.abs(z - 1) < 0.1) z = 1;
    const dx = f.x - 0.5, dy = f.y - 0.5, off = Math.hypot(dx, dy);
    const target = { x: clamp(f.x, 0.08, 0.92), y: clamp(f.y, 0.08, 0.92), size: Math.min(1 / z, 0.86) };
    const aiming = (hint, icon) => { this.phase = 'aiming'; return { phase: 'aiming', target, hint, icon }; };

    // Getting there takes care; staying there forgives a shaky hand.
    const limit = this.phase === 'ready' ? 0.15 : (this.good !== null ? 0.11 : 0.07) / Math.sqrt(Math.max(z, 1));
    if (off > limit) {
      this.good = null;
      const x = Math.abs(dx), y = Math.abs(dy);               // keep naming one direction until the other clearly matters more
      if (!this.axis || (this.axis === 'x' ? y > x * 1.6 : x > y * 1.6)) this.axis = x > y ? 'x' : 'y';
      return this.axis === 'x' ? (dx > 0 ? aiming('right', 'right') : aiming('left', 'left')) : (dy > 0 ? aiming('lower', 'down') : aiming('higher', 'up'));
    }
    this.axis = null;
    if (this.crooked(i)) { this.good = null; return aiming('straighten', i.tilt > 0 ? 'cw' : 'ccw'); }
    this.good ??= i.time;
    const held = i.time - this.good;
    if (z !== 1) {
      if (held < 0.2) return aiming('hold', 'zoom');
      Object.assign(this, { goal: i.zoom * z, deadline: i.time + 2.5, phase: 'zooming' });
      return { ...ZOOMING(), zoomTo: this.goal };
    }
    if (f.close && held < 2) return aiming('back', 'back');
    if (this.phase === 'ready' || (held > 0.25 && i.motion < 0.45)) { this.phase = 'ready'; return { phase: 'ready', target: FULL, hint: 'shoot', icon: 'check' }; }
    return aiming('still', 'still');
  }

  /** Nothing stands out: a wide view. Level and steady is what matters. */
  wide(i) {
    const looking = (hint, icon) => { this.phase = 'searching'; return { phase: 'searching', target: null, hint, icon }; };
    if (this.crooked(i)) { this.good = null; return looking('straighten', i.tilt > 0 ? 'cw' : 'ccw'); }
    if (i.motion > (this.phase === 'ready' ? 0.7 : 0.3)) { this.good = null; return looking('look', 'look'); }
    this.good ??= i.time;
    if (i.time - this.good < 1.2) return looking('wide', 'still');
    this.phase = 'ready';
    return { phase: 'ready', target: FULL, hint: 'shoot', icon: 'check' };
  }

  crooked(i) {
    if (i.tilt === null) return false;
    const a = Math.abs(i.tilt); this.bent = this.bent ? a > 1.8 : a > (this.phase === 'ready' ? 5 : 3.2);
    return this.bent;
  }
}
