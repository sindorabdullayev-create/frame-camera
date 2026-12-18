import { Composer } from './composer.js';
import { Vision, Tracker } from './vision.js';

const $ = id => document.getElementById(id);
const video = $('video'), view = $('view'), draw = $('draw'), hint = $('hint');
const composer = new Composer(), vision = new Vision(), tracker = new Tracker();
const MIN = 1, MAX = 4;
const GO = '#ccff52';

let running = false, zoom = 1, zoomGoal = null, result = { phase: 'searching', target: null, hint: 'Looking for a shot', icon: 'look' };
let shown = null, lastShot = 0, pickAt = null, stream = null;

// ---------- settings ----------
const settings = { autoZoom: true, autoShoot: false, voice: false };
try { Object.assign(settings, JSON.parse(localStorage.getItem('frame') || '{}')); } catch {}
const keep = () => { try { localStorage.setItem('frame', JSON.stringify(settings)); } catch {} };
for (const id of ['autoZoom', 'autoShoot', 'voice']) {
  const b = $(id);
  b.setAttribute('aria-pressed', settings[id]);
  b.onclick = () => {
    settings[id] = !settings[id]; b.setAttribute('aria-pressed', settings[id]); keep();
    if (id === 'voice' && settings.voice) say('Voice on');
  };
}
function say(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; speechSynthesis.speak(u);
}

// ---------- which way up the phone is ----------
// turn: degrees anticlockwise from upright. side: -90, 0 or 90, how far the phone is turned beyond the page itself.
const apple = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const motion = { gx: 0, gy: 0, gz: 0, spin: 0, known: false };
let side = 0;
function onMotion(e) {
  const g = e.accelerationIncludingGravity;
  if (!g || g.x === null) return;
  const s = apple ? 1 : -1, t = motion.known ? 0.25 : 1;      // iPhones report gravity with the opposite sign
  motion.gx += (g.x * s - motion.gx) * t; motion.gy += (g.y * s - motion.gy) * t; motion.gz += (g.z * s - motion.gz) * t;
  motion.known = true;
  const r = e.rotationRate;
  if (r && r.alpha !== null) motion.spin += (Math.hypot(r.alpha, r.beta, r.gamma) * Math.PI / 180 - motion.spin) * 0.35;
}
addEventListener('devicemotion', onMotion);              // iPhones send nothing until the person allows it
async function askMotion() {
  try { await DeviceMotionEvent.requestPermission?.(); } catch {}   // needs a tap; the next tap asks again
}
const pageAngle = () => { const a = screen.orientation?.angle ?? window.orientation ?? 0; return a > 180 ? a - 360 : a; };
/** Returns the tilt in degrees, or null when there is nothing sensible to say. */
function readTilt() {
  if (!motion.known || Math.hypot(motion.gx, motion.gy) < 0.4 * Math.hypot(motion.gx, motion.gy, motion.gz)) return null;
  let turn = Math.atan2(-motion.gx, -motion.gy) * 180 / Math.PI - pageAngle();
  turn = ((turn + 540) % 360) - 180;
  const next = Math.abs(turn) < 38 ? 0 : turn > 52 && turn < 128 ? 90 : turn < -52 && turn > -128 ? -90 : side;
  if (next !== side) { side = next; composer.reset(); }
  return turn - side;
}
// Upright picture to page, and back. Points are 0 to 1.
const toPage = p => side === 90 ? { x: 1 - p.y, y: p.x } : side === -90 ? { x: p.y, y: 1 - p.x } : p;
const toUpright = p => side === 90 ? { x: p.y, y: 1 - p.x } : side === -90 ? { x: 1 - p.y, y: p.x } : p;

// ---------- camera ----------
async function openCamera() {
  stream?.getTracks().forEach(t => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
  });
  video.srcObject = stream;
  await video.play();
  for (let i = 0; i < 100 && !video.videoWidth; i++) await new Promise(r => setTimeout(r, 30));
  stream.getVideoTracks()[0].addEventListener('ended', () => { if (!document.hidden) restart(); });
}
async function restart() {
  try { await openCamera(); } catch { showStart('The camera stopped. Tap to open it again.', 'Open camera'); }
}
function showStart(text, button) {
  $('startText').textContent = text; $('go').textContent = button; $('go').disabled = false; $('start').hidden = false;
}

let loaded = null;
async function begin() {
  const go = $('go');
  go.disabled = true; go.textContent = 'Opening…';
  if (!navigator.mediaDevices?.getUserMedia) {
    return showStart('This page needs a secure address that starts with https. Put the Frame folder online first, then open that link in Safari.', 'Try again');
  }
  try { await openCamera(); }
  catch (e) {
    return showStart(e.name === 'NotAllowedError'
      ? 'Frame needs the camera. Tap the page menu beside the address, choose the website settings, and allow Camera.'
      : "The camera didn't open. Close other apps that use it, then try again.", 'Try again');
  }
  go.textContent = 'Loading…';
  try { await (loaded ??= vision.load()); }
  catch (e) {
    console.error(e); loaded = null;
    return showStart("Frame couldn't load. Check your connection and try again.", 'Try again');
  }
  settings.started = true; keep();
  $('start').hidden = true;
  try { navigator.wakeLock?.request('screen').catch(() => {}); } catch {}
  if (!running) { running = true; requestAnimationFrame(paint); look(); }
}
$('go').onclick = () => { askMotion(); begin(); };
let asked = 0;
addEventListener('pointerup', () => { if (!motion.known && asked++ < 2) askMotion(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !running) return;
  try { navigator.wakeLock?.request('screen').catch(() => {}); } catch {}
  const t = stream?.getVideoTracks()[0];
  if (!t || t.readyState === 'ended' || t.muted) restart(); else video.play().catch(() => {});
});

/** The part of the video that is on screen now, in video pixels. */
function crop(z = zoom) {
  const vw = video.videoWidth, vh = video.videoHeight, a = view.clientWidth / view.clientHeight;
  const w = Math.min(vw, vh * a) / z, h = w / a;
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
}
/** Draws a crop of the video upright. `long` is the longer side of the result. */
function upright(canvas, ctx, c, long) {
  const k = long / Math.max(c.w, c.h), w = Math.round(c.w * k), h = Math.round(c.h * k);
  canvas.width = side ? h : w; canvas.height = side ? w : h;
  ctx.setTransform(1, 0, 0, 1, canvas.width / 2, canvas.height / 2);
  ctx.rotate(-side * Math.PI / 180);
  ctx.drawImage(video, c.x, c.y, c.w, c.h, -w / 2, -h / 2, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// ---------- look at the picture, about ten times a second ----------
const eye = document.createElement('canvas'), ectx = eye.getContext('2d', { willReadFrequently: true });
const wide = document.createElement('canvas'), wctx = wide.getContext('2d', { willReadFrequently: true });
function greyFrame() {                                      // whole picture at 1x, so zooming never disturbs the tracker
  const c = crop(1), k = 224 / Math.max(c.w, c.h), W = Math.round(c.w * k), H = Math.round(c.h * k);
  wide.width = W; wide.height = H;
  wctx.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, W, H);
  const d = wctx.getImageData(0, 0, W, H).data, g = new Float32Array(W * H);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11;
  return { g, W, H };
}
let pickSize = 0.2;
function followPick() {
  if (!pickAt && !tracker.patch) return null;
  const { g, W, H } = greyFrame();
  if (pickAt) {
    const p = pickAt; pickAt = null; pickSize = 0.2 / zoom;
    tracker.start(g, W, H, (0.5 + (p.x - 0.5) / zoom) * W, (0.5 + (p.y - 0.5) / zoom) * H, pickSize * W / 2);
  }
  const at = tracker.step(g, W, H);
  if (!at) return null;
  const page = { x: 0.5 + (at.x / W - 0.5) * zoom, y: 0.5 + (at.y / H - 0.5) * zoom };
  if (page.x < -0.05 || page.x > 1.05 || page.y < -0.05 || page.y > 1.05) { tracker.stop(); return null; }
  return { kind: 'object', ...toUpright(page), w: pickSize * zoom, h: pickSize * zoom };
}
let slips = 0;
async function look() {
  const began = performance.now();
  if (!document.hidden && $('gallery').hidden && $('start').hidden && video.readyState >= 2 && video.videoWidth) {
    try {
      const tilt = readTilt(), seenAt = zoom;
      let subject = followPick();
      if (!subject) {
        upright(eye, ectx, crop(), 320);
        subject = await vision.find(eye);
        if (subject && zoom !== seenAt) {                    // the zoom moved while we were looking
          const k = zoom / seenAt;
          subject = { ...subject, x: 0.5 + (subject.x - 0.5) * k, y: 0.5 + (subject.y - 0.5) * k, w: subject.w * k, h: subject.h * k };
        }
      }
      const was = result.phase;
      result = composer.update({ subject, tilt, zoom, minZoom: MIN, maxZoom: MAX, motion: motion.spin, autoZoom: settings.autoZoom,
        landscape: (view.clientWidth > view.clientHeight) !== (side !== 0), time: performance.now() / 1000 });
      if (result.zoomTo) zoomGoal = Math.min(Math.max(result.zoomTo, MIN), MAX);
      showHint();
      if (result.phase === 'ready' && was !== 'ready') {
        if (settings.voice) say('Take the shot');
        try { navigator.vibrate?.(30); } catch {}
        if (settings.autoShoot && performance.now() - lastShot > 3000) shoot();
      }
      slips = 0;
    } catch (e) {
      console.error(e);
      if (++slips > 20) { running = false; return showStart('Frame lost sight of the picture. Tap to start again.', 'Open camera'); }
    }
  }
  setTimeout(look, Math.max(15, 90 - (performance.now() - began)));
}

// ---------- drawing ----------
const ICONS = {
  left: 'M19 12H5M11 6l-6 6 6 6', right: 'M5 12h14M13 6l6 6-6 6', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6',
  cw: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5', ccw: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
  check: 'M4 13l5 5L20 6', zoom: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l5 5M11 8v6M8 11h6',
  still: 'M12 4v4M12 16v4M4 12h4M16 12h4', look: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', back: 'M9 4v5H4M15 20v-5h5M4 4l5 5M20 20l-5-5', photo: 'M4 6h16v13H4zM4 16l5-5 4 4 3-3 4 4',
};
let notice = null, hintKey = '';
function tell(text) { notice = text; showHint(); setTimeout(() => { if (notice === text) { notice = null; showHint(); } }, 1800); }
function showHint() {
  const text = notice ?? result.hint, icon = notice ? 'photo' : result.icon, ready = result.phase === 'ready';
  $('shutter').classList.toggle('go', ready);
  hint.classList.toggle('go', ready);
  hint.style.setProperty('--r', side + 'deg');              // always at the top of the picture, the right way up
  hint.style.left = side === 90 ? 'calc(100% - 34px)' : side === -90 ? '34px' : '50%';
  hint.style.top = side ? '50%' : '34px';
  if (hintKey !== text + icon) {
    hintKey = text + icon;
    hint.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[icon]}"/></svg><span></span>`;
    hint.lastChild.textContent = text;
  }
}
const dctx = draw.getContext('2d');
function brackets(cx, cy, w, h, color, width) {
  const l = cx - w / 2, t = cy - h / 2, r = cx + w / 2, b = cy + h / 2, a = Math.min(w, h) * 0.16;
  dctx.beginPath();
  for (const [x, y, sx, sy] of [[l, t, 1, 1], [r, t, -1, 1], [r, b, -1, -1], [l, b, 1, -1]]) {
    dctx.moveTo(x, y + sy * a); dctx.lineTo(x, y); dctx.lineTo(x + sx * a, y);
  }
  dctx.strokeStyle = color; dctx.lineWidth = width; dctx.stroke();
}
let last = 0;
function paint(now) {
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  if (zoomGoal !== null) {                                   // glide: four times closer in a second
    const step = Math.log2(zoomGoal / zoom);
    if (Math.abs(step) < 0.01) { zoom = zoomGoal; zoomGoal = null; }
    else zoom *= 2 ** (Math.sign(step) * Math.min(Math.abs(step), 2 * dt));
    showZoom();
  }
  video.style.transform = `scale(${zoom})`;

  const W = view.clientWidth, H = view.clientHeight, d = Math.min(devicePixelRatio || 1, 3);
  if (draw.width !== Math.round(W * d) || draw.height !== Math.round(H * d)) { draw.width = Math.round(W * d); draw.height = Math.round(H * d); }
  dctx.setTransform(d, 0, 0, d, 0, 0);
  dctx.clearRect(0, 0, W, H);
  dctx.lineCap = dctx.lineJoin = 'round';
  dctx.shadowColor = '#0008'; dctx.shadowBlur = 5;
  const t = result.target;
  if (t) {
    const p = toPage(t), want = { x: p.x * W, y: p.y * H, s: t.size };
    const k = 1 - Math.exp(-dt * 14);
    shown = shown ? { x: shown.x + (want.x - shown.x) * k, y: shown.y + (want.y - shown.y) * k, s: shown.s + (want.s - shown.s) * k } : want;
    const locked = result.phase !== 'aiming';
    if (!locked) {
      brackets(W / 2, H / 2, W * shown.s, H * shown.s, '#ffffff70', 2);
      dctx.beginPath(); dctx.moveTo(W / 2, H / 2); dctx.lineTo(shown.x, shown.y); dctx.setLineDash([2, 8]); dctx.strokeStyle = '#fffc'; dctx.lineWidth = 2.5; dctx.stroke(); dctx.setLineDash([]);
      dctx.beginPath(); dctx.arc(W / 2, H / 2, 7, 0, 7); dctx.fillStyle = '#fff'; dctx.fill();
      dctx.beginPath(); dctx.arc(shown.x, shown.y, 17, 0, 7); dctx.strokeStyle = GO; dctx.lineWidth = 4; dctx.stroke();
    }
    brackets(shown.x, shown.y, W * shown.s, H * shown.s, locked ? GO : '#fff', locked ? 5 : 4);
  } else shown = null;
  if (result.icon === 'cw' || result.icon === 'ccw') {       // a line that shows true level
    const turn = Math.atan2(-motion.gx, -motion.gy) - pageAngle() * Math.PI / 180;
    dctx.save(); dctx.translate(W / 2, H / 2); dctx.rotate(turn);
    dctx.beginPath(); dctx.moveTo(-55, 0); dctx.lineTo(55, 0); dctx.strokeStyle = GO; dctx.lineWidth = 3; dctx.stroke(); dctx.restore();
  }
  if (running) requestAnimationFrame(paint);
}

// ---------- zoom, taps ----------
const STOPS = [1, 2, 3, 4];
$('zoom').innerHTML = STOPS.map(z => `<button data-z="${z}" aria-label="Zoom ${z} times"></button>`).join('');
function showZoom() {
  const on = STOPS.filter(z => z <= zoom + 0.02).pop();
  for (const b of $('zoom').children) {
    const z = +b.dataset.z, label = z === on ? (Math.round(zoom * 10) / 10) + 'x' : String(z);
    if (b.textContent !== label) b.textContent = label;
    b.setAttribute('aria-pressed', z === on);
  }
}
showZoom();
$('zoom').onclick = e => { const z = e.target.closest('button')?.dataset.z; if (z) { composer.userZoomed(); zoomGoal = +z; } };
const fingers = new Map();
let pinch = null, tap = null;
const gap = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
view.addEventListener('pointerdown', e => {
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 1) tap = { x: e.clientX, y: e.clientY };
  if (fingers.size === 2) { tap = null; pinch = { gap: gap(), zoom }; composer.userZoomed(); zoomGoal = null; }
});
view.addEventListener('pointermove', e => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 12) tap = null;
  if (pinch && fingers.size === 2) { zoom = Math.min(Math.max(pinch.zoom * gap() / pinch.gap, MIN), MAX); showZoom(); }
});
for (const type of ['pointerup', 'pointercancel']) view.addEventListener(type, e => {
  if (type === 'pointerup' && tap && fingers.size === 1) {
    const r = view.getBoundingClientRect();
    pickAt = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    composer.reset();
  }
  fingers.delete(e.pointerId); if (fingers.size < 2) pinch = null; if (!fingers.size) tap = null;
});
document.addEventListener('gesturestart', e => e.preventDefault());
$('again').onclick = () => { tracker.stop(); pickAt = null; composer.reset(); if (zoom !== 1) zoomGoal = 1; };

// ---------- photos: kept on this phone until saved or deleted ----------
const store = (() => {
  let db;
  const open = () => db ??= new Promise((ok, no) => {
    const q = indexedDB.open('frame', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('shots', { keyPath: 'id' });
    q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
  });
  const run = async (mode, work) => {
    const t = (await open()).transaction('shots', mode), q = work(t.objectStore('shots'));
    return new Promise((ok, no) => { t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); });
  };
  return {
    all: () => run('readonly', s => s.getAll()),
    add: async shot => { const bytes = await shot.blob.arrayBuffer(); return run('readwrite', s => s.put({ id: shot.id, bytes })); },
    remove: id => run('readwrite', s => s.delete(id)),
  };
})();
let shots = [];
const wrap = (id, blob) => ({ id, blob, url: URL.createObjectURL(blob), on: false });
store.all().then(list => { shots = [...list.map(s => wrap(s.id, new Blob([s.bytes], { type: 'image/jpeg' }))), ...shots]; showShots(); }).catch(() => {});

function showShots() {
  const n = shots.length, b = $('shots');
  b.style.backgroundImage = n ? `url(${shots[n - 1].url})` : '';
  $('count').hidden = !n; $('count').textContent = n;
}
const film = document.createElement('canvas'), fctx = film.getContext('2d');
let busy = false;
async function shoot() {
  if (busy || !running || !video.videoWidth) return;
  busy = true; lastShot = performance.now();
  try {
    $('blink').classList.add('on'); setTimeout(() => $('blink').classList.remove('on'), 90);
    const c = crop(); fctx.imageSmoothingQuality = 'high';
    upright(film, fctx, c, Math.max(c.w, c.h));              // every pixel the camera gives, no stretching
    const blob = await new Promise(r => film.toBlob(r, 'image/jpeg', 0.95));
    if (!blob) throw new Error('no picture');
    const shot = wrap(Date.now(), blob);
    shots.push(shot); showShots();
    tell('Got it');
    await store.add(shot).catch(() => tell('Phone storage is full. Save your photos now.'));
  } catch (e) { console.error(e); tell("That shot didn't work. Try again."); }
  busy = false;
}
$('shutter').onclick = shoot;

function showGallery() {
  const on = shots.filter(s => s.on).length, n = shots.length;
  $('note').textContent = n ? 'These are only inside Frame. Tap Save, then choose Save Image to put them in Photos.' : 'No photos yet.';
  $('picked').textContent = n ? `${on} of ${n}` : '';
  $('save').disabled = $('remove').disabled = !on;
  $('all').textContent = on === n && n ? 'Select none' : 'Select all'; $('all').hidden = !n;
  $('grid').replaceChildren(...shots.slice().reverse().map((s, i) => {
    const b = document.createElement('button');
    b.style.backgroundImage = `url(${s.url})`; b.setAttribute('aria-pressed', s.on); b.setAttribute('aria-label', `Photo ${n - i}`);
    b.onclick = () => { s.on = !s.on; armed = false; showGallery(); };
    return b;
  }));
  $('remove').textContent = armed ? 'Really delete?' : 'Delete';
}
let armed = false;
$('shots').onclick = () => { shots.forEach((s, i) => s.on = i === shots.length - 1); armed = false; $('gallery').hidden = false; showGallery(); };
$('close').onclick = () => { $('gallery').hidden = true; };
$('all').onclick = () => { const v = !shots.every(s => s.on); shots.forEach(s => s.on = v); armed = false; showGallery(); };
$('remove').onclick = async () => {
  if (!armed) { armed = true; return showGallery(); }
  armed = false;
  for (const s of shots.filter(s => s.on)) { await store.remove(s.id).catch(() => {}); URL.revokeObjectURL(s.url); }
  shots = shots.filter(s => !s.on); showShots(); showGallery();
};
$('save').onclick = async () => {
  const files = shots.filter(s => s.on).map(s => new File([s.blob], `Frame-${s.id}.jpg`, { type: 'image/jpeg' }));
  if (navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); } catch (e) { if (e.name !== 'AbortError') $('note').textContent = "Saving didn't open. Try fewer photos at once."; }
    return;
  }
  for (const f of files) { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
};

showHint();
if (settings.started) begin();                               // after the first time, go straight to the camera
