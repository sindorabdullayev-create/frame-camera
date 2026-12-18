// Follows how the whole scene moves across the picture, so that a chosen frame can stay stuck to its place.
// Matches each new picture with a remembered one, coarse to fine, to a fraction of a pixel.
const SIZES = 3;                                             // 120x160, 60x80, 30x40

function half(g) {
  const W = g.W >> 1, H = g.H >> 1, d = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = 2 * y * g.W + 2 * x; d[y * W + x] = (g.d[i] + g.d[i + 1] + g.d[i + g.W] + g.d[i + g.W + 1]) / 4;
  }
  return { W, H, d };
}
/** Keeps the detail and drops slow changes of light, which say nothing about movement. */
function detail(g, small) {
  const out = new Float32Array(g.d.length), { W, H } = small;
  for (let y = 0; y < g.H; y++) {
    const fy = Math.min(Math.max(y / 2 - 0.25, 0), H - 1.001), y0 = fy | 0, ty = fy - y0;
    for (let x = 0; x < g.W; x++) {
      const fx = Math.min(Math.max(x / 2 - 0.25, 0), W - 1.001), x0 = fx | 0, tx = fx - x0, i = y0 * W + x0;
      out[y * g.W + x] = g.d[y * g.W + x] - ((small.d[i] * (1 - tx) + small.d[i + 1] * tx) * (1 - ty) + (small.d[i + W] * (1 - tx) + small.d[i + W + 1] * tx) * ty);
    }
  }
  return { W: g.W, H: g.H, d: out };
}
function layers(grey) {
  const g = [grey]; for (let i = 0; i < SIZES + 1; i++) g.push(half(g[i]));
  return Array.from({ length: SIZES }, (_, i) => {
    const a = detail(g[i], g[i + 1]), b = detail(g[i + 1], g[i + 2]);   // two bands: fine edges and larger shapes
    for (let y = 0; y < a.H; y++) for (let x = 0; x < a.W; x++) a.d[y * a.W + x] += b.d[Math.min(y >> 1, b.H - 1) * b.W + Math.min(x >> 1, b.W - 1)];
    return a;
  });
}
/** How alike two pictures are when the second one is moved by (dx, dy). 1 is the same. */
function alike(a, b, dx, dy, skip) {
  const x0 = Math.max(0, dx), x1 = Math.min(a.W, a.W + dx), y0 = Math.max(0, dy), y1 = Math.min(a.H, a.H + dy);
  if ((x1 - x0) * (y1 - y0) < a.W * a.H * 0.35) return -1;
  let aa = 0, bb = 0, ab = 0;
  for (let y = y0; y < y1; y += skip) {
    const p = y * a.W, q = (y - dy) * a.W - dx;
    for (let x = x0 + (y / skip & 1); x < x1; x += skip) { const u = b.d[p + x], v = a.d[q + x]; aa += u * u; bb += v * v; ab += u * v; }
  }
  return ab / (Math.sqrt(aa * bb) + 1e-3);
}
const peak = (l, m, r) => { const k = l - 2 * m + r; return k < -1e-6 ? Math.min(Math.max((l - r) / (2 * k), -0.5), 0.5) : 0; };

function match(key, now, gx, gy, reach) {
  let bx = Math.round(gx / 4), by = Math.round(gy / 4), best = -1;
  const cx = bx, cy = by;
  for (let y = cy - reach; y <= cy + reach; y++) for (let x = cx - reach; x <= cx + reach; x++) {
    const s = alike(key[2], now[2], x, y, 1); if (s > best) { best = s; bx = x; by = y; }
  }
  for (const l of [1, 0]) {
    const x0 = bx * 2, y0 = by * 2, r = l ? 2 : 1, skip = l ? 1 : 2; best = -1;
    for (let y = y0 - r; y <= y0 + r; y++) for (let x = x0 - r; x <= x0 + r; x++) {
      const s = alike(key[l], now[l], x, y, skip); if (s > best) { best = s; bx = x; by = y; }
    }
  }
  const at = (x, y) => alike(key[0], now[0], x, y, 2);
  return { score: best, x: bx + peak(at(bx - 1, by), best, at(bx + 1, by)), y: by + peak(at(bx, by - 1), best, at(bx, by + 1)) };
}
function energy(l) { let s = 0; for (const v of l.d) s += v * v; return s / l.d.length; }

export class SceneTracker {
  constructor() { this.key = null; this.base = { x: 0, y: 0 }; this.now = { x: 0, y: 0 }; this.speed = { x: 0, y: 0 }; this.misses = 0; this.round = 0; }

  /** grey: {W, H, d}. Returns how far the scene has moved since the start, as a share of the picture. */
  step(grey) {
    const now = layers(grey), W = grey.W, H = grey.H;
    const done = ok => ({ x: (this.base.x + this.now.x) / W, y: (this.base.y + this.now.y) / H, ok, round: this.round });
    if (!this.key || this.key[0].W !== W) { this.key = now; this.base = { x: 0, y: 0 }; this.now = { x: 0, y: 0 }; this.round++; return done(true); }
    if (energy(now[1]) < 0.35) return done(true);            // a blank wall: nothing to follow, so assume nothing moved
    let m = match(this.key, now, this.now.x + this.speed.x, this.now.y + this.speed.y, 4);
    if (m.score < 0.6) { const far = match(this.key, now, this.now.x, this.now.y, 12); if (far.score > m.score) m = far; }
    if (m.score < 0.42) {                                    // blurred or covered: hold on for a moment
      this.speed = { x: 0, y: 0 };
      if (++this.misses > 14) { this.key = now; this.base = { x: 0, y: 0 }; this.now = { x: 0, y: 0 }; this.misses = 0; this.round++; }
      return done(false);
    }
    this.misses = 0;
    this.speed = { x: m.x - this.now.x, y: m.y - this.now.y }; this.now = { x: m.x, y: m.y };
    const out = done(true);
    if (m.score < 0.75 || Math.abs(m.x) > W * 0.28 || Math.abs(m.y) > H * 0.28) {   // remember a newer picture
      this.base.x += m.x; this.base.y += m.y; this.now = { x: 0, y: 0 }; this.key = now;
    }
    return out;
  }
}
export function toGrey(data, W, H) {
  const d = new Float32Array(W * H);
  for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = data[j] * 0.3 + data[j + 1] * 0.59 + data[j + 2] * 0.11;
  return { W, H, d };
}
