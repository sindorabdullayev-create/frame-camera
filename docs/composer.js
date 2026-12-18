// The rules of composition. No camera code here, only geometry and timing.
// Boxes are {x, y, w, h} from 0 to 1 in the upright picture; x and y are the middle.
const T = 1 / 3;
const thirds = y => [[T, y], [0.5, y], [2 * T, y]];
const PLACES = {
  face: land => thirds(land ? 0.42 : 0.38),
  group: () => [[0.5, 0.42]],
  person: () => thirds(0.53),
  animal: () => thirds(0.55),
  object: () => [[0.5, 0.5], [T, T], [2 * T, T], [T, 2 * T], [2 * T, 2 * T]],
};
const size = (kind, b) => kind === 'face' || kind === 'person' ? b.h : kind === 'group' ? b.w : Math.max(b.w, b.h);
const wanted = (kind, land) => ({ face: land ? 0.28 : 0.2, group: 0.55, person: 0.68 })[kind] ?? 0.5;
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });

const FULL = { x: 0.5, y: 0.5, size: 0.92 };
const ZOOMING = () => ({ phase: 'zooming', target: FULL, hint: 'hold', icon: 'zoom' });

export class Composer {
  constructor() { this.reset(); }

  reset() {
    Object.assign(this, { phase: 'searching', box: null, kind: 'object', seen: -10, anchor: null, good: null,
      goal: null, deadline: 0, zoomEnd: -10, settled: false, before: null });
  }

  /** The person chose a zoom themselves, so leave it alone. */
  userZoomed() {
    this.settled = true; this.before = null; this.goal = null;
    if (this.phase === 'zooming') this.phase = 'aiming';
  }

  /** i: {subject:{kind,x,y,w,h}|null, landscape, tilt|null, zoom, minZoom, maxZoom, motion, autoZoom, time} */
  update(i) {
    this.track(i);
    return this.box ? this.compose(i) : this.scene(i);
  }

  track(i) {
    const s = i.subject;
    if (!s) {
      if (this.box && i.time - this.seen > 0.7) {
        Object.assign(this, { box: null, anchor: null, good: null, goal: null, settled: false, phase: 'searching' });
      }
      return;
    }
    this.seen = i.time;
    const zooming = this.phase === 'zooming', old = this.box;
    if (old && Math.hypot(old.x - s.x, old.y - s.y) < (zooming ? 0.5 : 0.25)) {
      this.box = mix(old, s, zooming ? 0.8 : 0.45);
    } else {
      this.box = { x: s.x, y: s.y, w: s.w, h: s.h };
      this.good = null;
      if (old) { this.anchor = null; if (i.time - this.zoomEnd > 2) this.settled = false; }
    }
    this.kind = s.kind;
  }

  compose(i) {
    const b = this.box;
    if (this.waiting(i)) return ZOOMING();

    // How much closer should the picture be?
    const ratio = wanted(this.kind, i.landscape) / Math.max(size(this.kind, b), 0.01);
    const fine = this.settled ? ratio >= 0.45 && ratio <= 2.2 : ratio >= 0.77 && ratio <= 1.35;
    let z = 1;
    if (i.autoZoom && !fine) {
      const low = i.minZoom / i.zoom, high = Math.max(Math.min(3, i.maxZoom / i.zoom), low);
      z = clamp(ratio, low, high);
      if (Math.abs(z - 1) < 0.08) z = 1;
    }
    const tooClose = ratio < 0.7 && z > 0.9;

    // Where should the subject sit, and how far off is it now?
    const aim = this.place(b, z, i.landscape);
    return this.land(b.x - aim[0], b.y - aim[1], z, i, tooClose);
  }

  /** Guide to a frame the person drew. f: {x, y, size} of that frame in the picture now. */
  toFrame(f, i) {
    if (this.waiting(i)) return ZOOMING();
    let z = clamp(1 / f.size, i.minZoom / i.zoom, Math.max(i.maxZoom / i.zoom, i.minZoom / i.zoom));
    if (Math.abs(z - 1) < 0.08) z = 1;
    return this.land(f.x - 0.5, f.y - 0.5, z, i, false);
  }

  /** True while the camera is still zooming. */
  waiting(i) {
    if (this.phase !== 'zooming' || !this.goal) return false;
    if (Math.abs(i.zoom / this.goal - 1) > 0.04 && i.time < this.deadline) return true;
    Object.assign(this, { goal: null, settled: true, zoomEnd: i.time, good: null, phase: 'aiming' });
    return false;
  }

  /** dx, dy: how far the camera must still turn. z: how much to zoom once it points there. */
  land(dx, dy, z, i, tooClose) {
    const target = { x: clamp(0.5 + dx, 0.1, 0.9), y: clamp(0.5 + dy, 0.1, 0.9), size: Math.min(1 / z, 0.86) };
    const aiming = (hint, icon) => { this.phase = 'aiming'; return { phase: 'aiming', target, hint, icon }; };
    if (Math.hypot(dx, dy) > (this.phase === 'ready' ? 0.12 : 0.07 / Math.sqrt(Math.max(z, 1)))) {
      this.good = null;
      return Math.abs(dx) > Math.abs(dy)
        ? (dx > 0 ? aiming('right', 'right') : aiming('left', 'left'))
        : (dy > 0 ? aiming('lower', 'down') : aiming('higher', 'up'));
    }
    if (this.crooked(i)) { this.good = null; return aiming('straighten', i.tilt > 0 ? 'cw' : 'ccw'); }

    this.good ??= i.time;
    const held = i.time - this.good;
    if (z !== 1) {
      if (held <= 0.25) return aiming('hold', 'zoom');
      this.before ??= i.zoom;
      Object.assign(this, { goal: i.zoom * z, deadline: i.time + 2.5, phase: 'zooming' });
      return { ...ZOOMING(), zoomTo: this.goal };
    }
    if (tooClose && held < 2) return aiming('back', 'back');
    if (this.phase === 'ready' || (held > 0.3 && i.motion < 0.35)) {
      this.phase = 'ready';
      return { phase: 'ready', target: FULL, hint: 'shoot', icon: 'check' };
    }
    return aiming('still', 'still');
  }

  /** Nothing stands out: a wide view. Level and steady is what matters. */
  scene(i) {
    const looking = (hint, icon) => { this.phase = 'searching'; return { phase: 'searching', target: null, hint, icon }; };
    if (this.before && i.time - this.seen > 2) {
      const back = this.before; this.before = null;
      if (i.autoZoom && Math.abs(back / i.zoom - 1) > 0.1) return { ...looking('look', 'look'), zoomTo: back };
    }
    if (this.crooked(i)) { this.good = null; return looking('straighten', i.tilt > 0 ? 'cw' : 'ccw'); }
    if (i.motion > (this.phase === 'ready' ? 0.6 : 0.25)) { this.good = null; return looking('look', 'look'); }
    this.good ??= i.time;
    if (i.time - this.good < 1.2) return looking('wide', 'still');
    this.phase = 'ready';
    return { phase: 'ready', target: FULL, hint: 'shoot', icon: 'check' };
  }

  crooked(i) { return i.tilt !== null && Math.abs(i.tilt) > (this.phase === 'ready' ? 4 : 2.5); }

  /** Nearest classic spot (thirds or centre) that keeps the subject in the finished picture. */
  place(b, z, land) {
    const w = b.w * z / 2, h = b.h * z / 2;
    let spots = PLACES[this.kind](land).filter(p => p[0] - w > 0.04 && p[0] + w < 0.96 && p[1] - h > 0.02 && p[1] + h < 0.98);
    if (!spots.length) spots = [[0.5, 0.5]];
    const aim = p => [0.5 + (p[0] - 0.5) / z, 0.5 + (p[1] - 0.5) / z];
    const away = p => { const a = aim(p); return Math.hypot(b.x - a[0], b.y - a[1]); };
    let best = spots.reduce((a, p) => away(p) < away(a) ? p : a);
    const kept = this.anchor && spots.find(p => p[0] === this.anchor[0] && p[1] === this.anchor[1]);
    if (kept && away(kept) < away(best) + 0.07) best = kept;   // don't jump about
    this.anchor = best;
    return aim(best);
  }
}
