// Finds what the picture is about. Everything runs on the phone; no picture is sent anywhere.
const ANIMALS = new Set(['bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']);
const SKIP = new Set(['dining table', 'bed', 'couch']);
const mid = r => ({ x: r[0] + r[2] / 2, y: r[1] + r[3] / 2, w: r[2], h: r[3] });
const area = b => b.w * b.h;
const biggest = list => list.reduce((a, b) => !a || area(b) > area(a) ? b : a, null);

export class Vision {
  async load() {
    const off = { enabled: false };
    const config = {
      backend: 'humangl', modelBasePath: new URL('models/', document.baseURI).href, debug: false, warmup: 'none', cacheSensitivity: 0,
      filter: off, gesture: off, body: off, hand: off, segmentation: off,
      face: { enabled: true, detector: { rotation: false, maxDetected: 6, minConfidence: 0.65, skipFrames: 0, skipTime: 0 },
        mesh: off, attention: off, iris: off, description: off, emotion: off, antispoof: off, liveness: off },
      object: { enabled: true, minConfidence: 0.3, maxDetected: 8, skipFrames: 0, skipTime: 0 },
    };
    const Human = window.Human.Human ?? window.Human.default;
    this.human = new Human(config);
    await this.human.load();
    const blank = document.createElement('canvas'); blank.width = 240; blank.height = 320;
    blank.getContext('2d').fillRect(0, 0, 240, 320);
    await this.human.detect(blank);      // the first run is slow, so do it behind the loading screen
  }

  /** canvas: the upright picture. Returns {kind,x,y,w,h} or null. */
  async find(canvas) {
    const r = await this.human.detect(canvas);
    if (r.error) throw new Error(r.error);
    const faces = r.face.map(f => mid(f.boxRaw)).filter(b => b.h > 0.03);
    const things = r.object.map(o => ({ label: o.label, score: o.score, ...mid(o.boxRaw) }));
    const people = things.filter(t => t.label === 'person' && t.h > 0.12);

    const face = biggest(faces);
    if (face) {
      const near = faces.filter(f => f.h > face.h * 0.45);
      if (near.length > 1) {
        const l = Math.min(...near.map(f => f.x - f.w / 2)), t = Math.min(...near.map(f => f.y - f.h / 2));
        const w = Math.max(...near.map(f => f.x + f.w / 2)) - l, h = Math.max(...near.map(f => f.y + f.h / 2)) - t;
        return { kind: 'group', x: l + w / 2, y: t + h / 2, w, h };
      }
      const body = face.h < 0.07 && people.find(p => Math.abs(p.x - face.x) < p.w / 2 && Math.abs(p.y - face.y) < p.h / 2);
      return body ? { ...body, kind: 'person' } : { ...face, kind: 'face' };
    }
    const person = biggest(people);
    if (person) return { ...person, kind: 'person' };
    const animal = biggest(things.filter(t => ANIMALS.has(t.label)));
    if (animal) return { ...animal, kind: 'animal' };
    const thing = biggest(things.filter(t => t.label !== 'person' && !SKIP.has(t.label) && area(t) > 0.008 && area(t) < 0.6));
    if (thing) return { ...thing, kind: 'object' };
    return standout(canvas);
  }
}

// Fallback for things the detector has no name for: one compact patch whose colour differs from the rest.
const small = document.createElement('canvas');
const sctx = small.getContext('2d', { willReadFrequently: true });
export function standout(canvas) {
  const land = canvas.width > canvas.height, W = land ? 48 : 36, H = land ? 36 : 48;
  small.width = W; small.height = H;
  sctx.drawImage(canvas, 0, 0, W, H);
  const d = sctx.getImageData(0, 0, W, H).data, n = W * H;
  // The edge of the picture stands for the background.
  const edge = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < 3 || y < 3 || x >= W - 3 || y >= H - 3) edge.push((y * W + x) * 4);
  const mean = [0, 1, 2].map(c => edge.reduce((s, p) => s + d[p + c], 0) / edge.length);
  const gap = p => Math.hypot(d[p] - mean[0], d[p + 1] - mean[1], d[p + 2] - mean[2]);
  const spread = edge.reduce((s, p) => s + gap(p), 0) / edge.length;
  if (spread > 45) return null;                       // busy background: nothing clearly stands out
  const cut = Math.max(50, spread * 2.5), on = new Uint8Array(n);
  for (let k = 0; k < n; k++) on[k] = gap(k * 4) > cut ? 1 : 0;
  let best = null;
  const stack = [];
  for (let k = 0; k < n; k++) {
    if (on[k] !== 1) continue;
    let c = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
    on[k] = 2; stack.push(k);
    while (stack.length) {
      const q = stack.pop(), x = q % W, y = (q - x) / W;
      c++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const [m, ok] of [[q - 1, x > 0], [q + 1, x < W - 1], [q - W, y > 0], [q + W, y < H - 1]]) {
        if (ok && on[m] === 1) { on[m] = 2; stack.push(m); }
      }
    }
    if (!best || c > best.c) best = { c, x0, x1, y0, y1 };
  }
  if (!best) return null;
  const w = (best.x1 - best.x0 + 1) / W, h = (best.y1 - best.y0 + 1) / H;
  if (best.c / n < 0.012 || w * h > 0.55 || best.c / n / (w * h) < 0.35) return null;
  return { kind: 'object', x: best.x0 / W + w / 2, y: best.y0 / H + h / 2, w, h };
}

/** Follows whatever was tapped, by matching a small grey patch from frame to frame. */
export class Tracker {
  constructor() { this.patch = null; }
  stop() { this.patch = null; }

  start(grey, W, H, cx, cy, half) {
    this.half = Math.round(clampInt(half, 5, 16));
    this.x = clampInt(cx, this.half, W - 1 - this.half); this.y = clampInt(cy, this.half, H - 1 - this.half);
    this.patch = cut(grey, W, this.x, this.y, this.half);
    this.misses = 0;
  }

  /** Returns {x, y} in pixels, or null once it has been lost. */
  step(grey, W, H) {
    if (!this.patch) return null;
    const h = this.half, reach = 14;
    let best = -1, bx = this.x, by = this.y;
    const test = (x, y) => {
      if (x < h || y < h || x >= W - h || y >= H - h) return;
      const s = match(this.patch, grey, W, x, y, h);
      if (s > best) { best = s; bx = x; by = y; }
    };
    for (let y = this.y - reach; y <= this.y + reach; y += 2) for (let x = this.x - reach; x <= this.x + reach; x += 2) test(x, y);
    const mx = bx, my = by;
    for (let y = my - 1; y <= my + 1; y++) for (let x = mx - 1; x <= mx + 1; x++) test(x, y);
    if (best < 0.55) {
      if (++this.misses > 8) { this.patch = null; return null; }
      return { x: this.x, y: this.y };
    }
    this.misses = 0; this.x = bx; this.y = by;
    if (best > 0.8) {                                  // adapt slowly to light and angle
      const now = cut(grey, W, bx, by, h);
      for (let k = 0; k < now.length; k++) this.patch[k] += (now[k] - this.patch[k]) * 0.08;
    }
    return { x: bx, y: by };
  }
}
const clampInt = (v, a, b) => Math.round(Math.min(Math.max(v, a), b));
function cut(g, W, cx, cy, h) {
  const out = new Float32Array((2 * h + 1) ** 2); let k = 0;
  for (let y = -h; y <= h; y++) for (let x = -h; x <= h; x++) out[k++] = g[(cy + y) * W + cx + x];
  return out;
}
function match(p, g, W, cx, cy, h) {
  let k = 0, n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
  for (let y = -h; y <= h; y++) { const row = (cy + y) * W + cx; for (let x = -h; x <= h; x++) {
    const u = p[k++], v = g[row + x]; n++; a += u; b += v; aa += u * u; bb += v * v; ab += u * v;
  } }
  const va = aa - a * a / n, vb = bb - b * b / n;
  return va < n * 4 || vb < n * 4 ? -1 : (ab - a * b / n) / Math.sqrt(va * vb);
}
