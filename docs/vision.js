// Finds what the picture is about. Everything runs on the phone; no picture is sent anywhere.
// Runs in the background (see-worker.js), so that the camera picture never has to wait for it.
import { Human } from './lib/human.esm.js';

const makeCanvas = (w, h) => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
};
const ANIMALS = new Set(['bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']);
const SKIP = new Set(['dining table', 'bed', 'couch']);
const mid = r => ({ x: r[0] + r[2] / 2, y: r[1] + r[3] / 2, w: r[2], h: r[3] });
const area = b => b.w * b.h;
const biggest = list => list.reduce((a, b) => !a || area(b) > area(a) ? b : a, null);

export class Vision {
  async load() {
    const off = { enabled: false };
    const config = {
      backend: 'wasm', wasmPath: new URL('lib/', import.meta.url).href,   // on the processor: the graphics chip stays free for the camera
      modelBasePath: new URL('models/', import.meta.url).href, debug: false, warmup: 'none', cacheSensitivity: 0,
      filter: off, gesture: off, body: off, hand: off, segmentation: off,
      face: { enabled: true, detector: { rotation: false, maxDetected: 6, minConfidence: 0.65, skipFrames: 0, skipTime: 0 },
        mesh: off, attention: off, iris: off, description: off, emotion: off, antispoof: off, liveness: off },
      object: { enabled: true, minConfidence: 0.24, maxDetected: 8, skipFrames: 0, skipTime: 0 },
    };
    this.human = new Human(config);
    await this.human.load();
    const blank = makeCanvas(240, 320);
    blank.getContext('2d').fillRect(0, 0, 240, 320);
    await this.human.detect(blank);      // the first run is slow, so do it behind the loading screen
  }

  /** One picture: {bitmap, measure}. Returns {subject, light}. */
  async look({ bitmap, measure }) {
    const W = bitmap.width, H = bitmap.height;
    if (this.canvas?.width !== W || this.canvas?.height !== H) { this.canvas = makeCanvas(W, H); this.ctx = this.canvas.getContext('2d', { willReadFrequently: true }); }
    this.ctx.drawImage(bitmap, 0, 0); bitmap.close?.();
    const subject = await this.find(this.canvas);
    return { subject, light: measure ? wantedLight(this.ctx, W, H, subject) : null };
  }

  /** canvas: the upright picture. Returns {kind,x,y,w,h} or null. Faces come first; the slower search runs only without one. */
  async find(canvas) {
    let r = await this.human.detect(canvas, { object: { enabled: false } });
    if (r.error) throw new Error(r.error);
    const face0 = r.face;
    if (!face0.some(f => f.boxRaw[3] >= 0.07)) {
      r = await this.human.detect(canvas, { face: { enabled: false }, object: { enabled: true } });
      if (r.error) throw new Error(r.error);
      r = { face: face0, object: r.object };
    } else r = { face: face0, object: [] };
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
let small = null, sctx = null;
export function standout(canvas) {
  const land = canvas.width > canvas.height, W = land ? 48 : 36, H = land ? 36 : 48;
  if (small?.width !== W) { small = makeCanvas(W, H); sctx = small.getContext('2d', { willReadFrequently: true }); }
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


/** How much brighter or darker the subject should be, in stops. */
function wantedLight(ctx, W, H, s) {
  const b = s ?? { x: 0.5, y: 0.5, w: 0.8, h: 0.8 }, fit = (v, a, z) => Math.min(Math.max(Math.round(v), a), z);
  const x = fit((b.x - b.w / 2) * W, 0, W - 2), y = fit((b.y - b.h / 2) * H, 0, H - 2);
  const d = ctx.getImageData(x, y, fit(b.w * W, 1, W - x), fit(b.h * H, 1, H - y)).data;
  let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
  const mean = Math.max(sum / (d.length / 4) / 255, 0.05), ev = Math.min(Math.max(2.2 * Math.log2(0.48 / mean) * 0.5, -0.5), 0.9);
  return Math.abs(ev) < 0.12 ? 0 : Math.round(ev * 20) / 20;
}
