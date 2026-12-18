import { Composer } from './composer.js';
import { Vision, Tracker } from './vision.js';
import { Darkroom, LOOKS, recipe } from './look.js';
import { store } from './store.js';
import { openEditor, thumb } from './editor.js';
import { LANGS, t, setLang, getLang, guessLang } from './words.js';

const $ = id => document.getElementById(id);
const video = $('video'), view = $('view'), draw = $('draw'), hint = $('hint');
const composer = new Composer(), vision = new Vision(), tracker = new Tracker();
const MIN = 1, MAX = 4, GO = '#ccff52';
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const still = matchMedia('(prefers-reduced-motion:reduce)');

let running = false, zoom = 1, zoomGoal = null, shown = null, lastShot = 0, stream = null;
let result = { phase: 'searching', target: null, hint: 'look', icon: 'look' };
let pickAt = null, own = null, sketch = null, scanUntil = 0, measure = false, light = 0;

// ---------- settings and language ----------
const settings = { autoZoom: true, autoShoot: false, voice: false, grid: false, look: 'asl', lang: guessLang() };
try { Object.assign(settings, JSON.parse(localStorage.getItem('frame') || '{}')); } catch {}
if (!LOOKS[settings.look]) settings.look = 'asl';
const keep = () => { try { localStorage.setItem('frame', JSON.stringify(settings)); } catch {} };
let startKey = 'intro', goKey = 'start';
function words() {
  setLang(settings.lang); document.documentElement.lang = getLang();
  for (const e of document.querySelectorAll('[data-t]')) e.textContent = t(e.dataset.t);
  for (const [id, key] of [['shutter', 'shutter'], ['shots', 'photos'], ['scan', 'scan'], ['openSettings', 'settings'], ['again', 'look'], ['prev', 'prev'], ['next', 'next']]) $(id).setAttribute('aria-label', t(key));
  $('startText').textContent = t(startKey); $('go').textContent = t(goKey);
  $('langs').innerHTML = langButtons();
  for (const b of $('looks').children) b.lastChild.textContent = t(b.dataset.look);
  showHint(true);
}
const langButtons = () => Object.entries(LANGS).map(([k, name]) => `<button data-lang="${k}" aria-pressed="${k === getLang()}">${name}</button>`).join('');
const pickLang = e => { const l = e.target.closest('[data-lang]')?.dataset.lang; if (l) { settings.lang = l; keep(); words(); return true; } };
$('langs').onclick = pickLang;

let beeper = null;
function speak(text) {
  const code = { uz: 'uz', ru: 'ru', en: 'en' }[getLang()];
  const v = window.speechSynthesis?.getVoices().find(v => v.lang.toLowerCase().startsWith(code));
  if (v) { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.voice = v; u.lang = v.lang; return speechSynthesis.speak(u); }
  try {                                                      // no voice for this language: a short rising sound
    beeper ??= new (window.AudioContext || window.webkitAudioContext)(); beeper.resume();
    const o = beeper.createOscillator(), g = beeper.createGain(), n = beeper.currentTime;
    o.frequency.setValueAtTime(660, n); o.frequency.setValueAtTime(990, n + 0.09);
    g.gain.setValueAtTime(0.16, n); g.gain.exponentialRampToValueAtTime(0.001, n + 0.28); o.connect(g).connect(beeper.destination); o.start(n); o.stop(n + 0.3);
  } catch {}
}

function panel() {
  const box = $('panel');
  box.setAttribute('aria-label', t('settings'));
  box.innerHTML = `<h2>${t('settings')}</h2>` + ['autoZoom', 'autoShoot', 'voice', 'grid'].map(k => `<button class="switch" role="switch" data-set="${k}" aria-checked="${settings[k]}">${t(k)}<i></i></button>`).join('')
    + `<div class="langs" style="justify-content:flex-start">${langButtons()}</div>
    <p><svg viewBox="0 0 24 24"><path d="M12 3v5M5 6l3 3M19 6l-3 3"/><circle cx="12" cy="15" r="4"/></svg>${t('tipTap')}</p>
    <p><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 15v5h-5M6 18L18 6"/></svg>${t('tipDraw')}</p><button class="main" data-close>${t('done')}</button>`;
  box.hidden = $('shade').hidden = false;
}
$('openSettings').onclick = panel;
$('shade').onclick = () => { $('panel').hidden = $('shade').hidden = true; };
$('panel').onclick = e => {
  if (e.target.closest('[data-close]')) return $('shade').onclick();
  if (pickLang(e)) return panel();
  const b = e.target.closest('[data-set]'); if (!b) return;
  const k = b.dataset.set; settings[k] = !settings[k]; keep(); b.setAttribute('aria-checked', settings[k]);
  if (k === 'voice' && settings.voice) speak(t('shoot'));
};

// ---------- which way up the phone is ----------
// side: -90, 0 or 90, how far the phone is turned (anticlockwise) beyond the page itself.
const apple = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const motion = { gx: 0, gy: 0, gz: 0, spin: 0, known: false };
let side = 0, asked = 0;
addEventListener('devicemotion', e => {                      // iPhones send nothing until the person allows it
  const g = e.accelerationIncludingGravity;
  if (!g || g.x === null) return;
  const s = apple ? 1 : -1, k = motion.known ? 0.25 : 1;      // iPhones report gravity with the opposite sign
  motion.gx += (g.x * s - motion.gx) * k; motion.gy += (g.y * s - motion.gy) * k; motion.gz += (g.z * s - motion.gz) * k;
  motion.known = true;
  const r = e.rotationRate;
  if (r && r.alpha !== null) motion.spin += (Math.hypot(r.alpha, r.beta, r.gamma) * Math.PI / 180 - motion.spin) * 0.35;
});
async function askMotion() { try { await DeviceMotionEvent.requestPermission?.(); } catch {} }
addEventListener('pointerup', () => { if (!motion.known && asked++ < 2) askMotion(); });
const pageAngle = () => { const a = screen.orientation?.angle ?? window.orientation ?? 0; return a > 180 ? a - 360 : a; };
function readTilt() {
  if (!motion.known || Math.hypot(motion.gx, motion.gy) < 0.4 * Math.hypot(motion.gx, motion.gy, motion.gz)) return null;
  let turn = Math.atan2(-motion.gx, -motion.gy) * 180 / Math.PI - pageAngle();
  turn = ((turn + 540) % 360) - 180;
  const next = Math.abs(turn) < 38 ? 0 : turn > 52 && turn < 128 ? 90 : turn < -52 && turn > -128 ? -90 : side;
  if (next !== side) { side = next; composer.reset(); }
  return turn - side;
}
const toPage = p => side === 90 ? { x: 1 - p.y, y: p.x } : side === -90 ? { x: p.y, y: 1 - p.x } : p;
const toUpright = p => side === 90 ? { x: p.y, y: 1 - p.x } : side === -90 ? { x: 1 - p.y, y: p.x } : p;

// ---------- camera ----------
async function openCamera() {
  stream?.getTracks().forEach(k => k.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
  });
  video.srcObject = stream;
  await video.play();
  for (let i = 0; i < 100 && !video.videoWidth; i++) await new Promise(r => setTimeout(r, 30));
  stream.getVideoTracks()[0].addEventListener('ended', () => { if (!document.hidden) restart(); });
}
async function restart() { try { await openCamera(); } catch { showStart('stopped', 'start'); } }
function showStart(text, button) { startKey = text; goKey = button; words(); $('go').disabled = false; $('start').hidden = false; }
const awake = () => { try { navigator.wakeLock?.request('screen').catch(() => {}); } catch {} };
let loaded = null;
async function begin() {
  const go = $('go'); go.disabled = true; goKey = 'opening'; go.textContent = t(goKey);
  if (!navigator.mediaDevices?.getUserMedia) return showStart('insecure', 'again');
  try { await openCamera(); } catch (e) { return showStart(e.name === 'NotAllowedError' ? 'denied' : 'broken', 'again'); }
  goKey = 'loading'; go.textContent = t(goKey);
  try { await (loaded ??= vision.load()); } catch (e) { console.error(e); loaded = null; return showStart('offline', 'again'); }
  settings.started = true; keep(); awake();
  $('start').hidden = true;
  if (!running) { running = true; requestAnimationFrame(paint); look(); }
}
$('go').onclick = () => { askMotion(); begin(); };
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !running) return;
  awake();
  const k = stream?.getVideoTracks()[0];
  if (!k || k.readyState === 'ended' || k.muted) restart(); else video.play().catch(() => {});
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
function greyFrame() {                                       // whole picture at 1x, so zooming never disturbs the tracker
  const c = crop(1), k = 224 / Math.max(c.w, c.h), W = Math.round(c.w * k), H = Math.round(c.h * k);
  wide.width = W; wide.height = H;
  wctx.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, W, H);
  const d = wctx.getImageData(0, 0, W, H).data, g = new Float32Array(W * H);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11;
  return { g, W, H };
}
const toWide = p => ({ x: 0.5 + (p.x - 0.5) / zoom, y: 0.5 + (p.y - 0.5) / zoom });
const fromWide = p => ({ x: 0.5 + (p.x - 0.5) * zoom, y: 0.5 + (p.y - 0.5) * zoom });
let pickSize = 0.2;
function followPick() {
  if (!pickAt && !tracker.patch) return null;
  const { g, W, H } = greyFrame();
  if (pickAt) { const p = toWide(pickAt); pickAt = null; pickSize = 0.2 / zoom; tracker.start(g, W, H, p.x * W, p.y * H, pickSize * W / 2); }
  const at = tracker.step(g, W, H);
  if (!at) return null;
  const p = fromWide({ x: at.x / W, y: at.y / H });
  if (p.x < -0.05 || p.x > 1.05 || p.y < -0.05 || p.y > 1.05) { tracker.stop(); return null; }
  return { kind: 'object', ...toUpright(p), w: pickSize * zoom, h: pickSize * zoom };
}
/** Where the frame the person drew is now, or null if it can't be found any more. */
function followOwn() {
  const { g, W, H } = greyFrame();
  if (own.fresh) {
    tracker.start(g, W, H, own.x * W, own.y * H, clamp(own.size * W * 0.3, 8, 16));
    own.fresh = false; own.dx = own.x - tracker.x / W; own.dy = own.y - tracker.y / H;
  }
  const at = tracker.step(g, W, H);
  return at && { ...toUpright(fromWide({ x: at.x / W + own.dx, y: at.y / H + own.dy })), size: own.size * zoom };
}
/** How much brighter or darker the subject should be, in stops. */
function wantedLight(s) {
  const W = eye.width, H = eye.height, b = s ?? { x: 0.5, y: 0.5, w: 0.8, h: 0.8 };
  const x = clamp(Math.round((b.x - b.w / 2) * W), 0, W - 2), y = clamp(Math.round((b.y - b.h / 2) * H), 0, H - 2);
  const d = ectx.getImageData(x, y, clamp(Math.round(b.w * W), 1, W - x), clamp(Math.round(b.h * H), 1, H - y)).data;
  let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
  const mean = Math.max(sum / (d.length / 4) / 255, 0.05), ev = clamp(2.2 * Math.log2(0.48 / mean) * 0.5, -0.5, 0.9);
  return Math.abs(ev) < 0.12 ? 0 : Math.round(ev * 20) / 20;
}
let slips = 0;
async function look() {
  const began = performance.now();
  if (!document.hidden && $('edit').hidden && $('start').hidden && video.readyState >= 2 && video.videoWidth) {
    try {
      const tilt = readTilt(), was = result.phase;
      const about = () => ({ tilt, zoom, minZoom: MIN, maxZoom: MAX, motion: motion.spin, autoZoom: settings.autoZoom,
        landscape: (view.clientWidth > view.clientHeight) !== (side !== 0), time: performance.now() / 1000 });
      let next = null;
      if (own) {
        const f = followOwn();
        if (f) next = composer.toFrame(f, about());
        else { own = null; tracker.stop(); composer.reset(); tell('lost'); }
      }
      if (!next) {
        const seenAt = zoom;
        let subject = followPick();
        if (!subject || measure) {
          upright(eye, ectx, crop(), 320);
          subject ??= await vision.find(eye);
          if (measure) { measure = false; light = wantedLight(subject); }
          if (subject && zoom !== seenAt) {                  // the zoom moved while we were looking
            const k = zoom / seenAt;
            subject = { ...subject, x: 0.5 + (subject.x - 0.5) * k, y: 0.5 + (subject.y - 0.5) * k, w: subject.w * k, h: subject.h * k };
          }
        }
        if (own) return setTimeout(look, 0);                 // a frame was drawn meanwhile
        next = composer.update({ ...about(), subject });
      }
      result = next;
      if (performance.now() < scanUntil) result = { phase: 'searching', target: null, hint: 'scanning', icon: 'look' };
      else if (next.zoomTo) zoomGoal = clamp(next.zoomTo, MIN, MAX);
      showHint();
      if (result.phase === 'ready' && was !== 'ready') {
        if (settings.voice) speak(t('shoot'));
        try { navigator.vibrate?.(30); } catch {}
        if (settings.autoShoot && performance.now() - lastShot > 3000) shoot();
      }
      slips = 0;
    } catch (e) {
      console.error(e);
      if (++slips > 20) { running = false; return showStart('stopped', 'start'); }
    }
  }
  setTimeout(look, Math.max(15, 90 - (performance.now() - began)));
}
function fresh() { tracker.stop(); pickAt = own = null; composer.reset(); if (zoom !== 1) zoomGoal = 1; }
$('scan').onclick = () => {
  fresh(); measure = true; light = 0;
  scanUntil = performance.now() + (still.matches ? 300 : 1100);
  const s = $('sweep'); s.classList.remove('on'); void s.offsetWidth; s.classList.add('on');
  result = { phase: 'searching', target: null, hint: 'scanning', icon: 'look' }; showHint();
};
$('again').onclick = () => { fresh(); light = 0; };

// ---------- hints ----------
const ICONS = {
  left: 'M19 12H5M11 6l-6 6 6 6', right: 'M5 12h14M13 6l6 6-6 6', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6',
  cw: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5', ccw: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
  check: 'M4 13l5 5L20 6', zoom: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l5 5M11 8v6M8 11h6',
  still: 'M12 4v4M12 16v4M4 12h4M16 12h4', look: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', back: 'M9 4v5H4M15 20v-5h5M4 4l5 5M20 20l-5-5', photo: 'M4 6h16v13H4zM4 16l5-5 4 4 3-3 4 4',
};
let notice = null, hintKey = '';
function tell(key) { notice = key; showHint(); setTimeout(() => { if (notice === key) { notice = null; showHint(); } }, 1800); }
function showHint(force) {
  const key = notice ?? result.hint, icon = notice ? 'photo' : result.icon, go = result.phase === 'ready';
  $('shutter').classList.toggle('go', go); hint.classList.toggle('go', go);
  view.classList.toggle('side', side !== 0); view.style.setProperty('--r', side + 'deg');
  hint.style.left = side === 90 ? 'calc(100% - 34px)' : side === -90 ? '34px' : '50%';
  hint.style.top = side ? '50%' : '34px';
  hint.dataset.key = key;
  if (force || hintKey !== key + icon) {
    hintKey = key + icon;
    hint.innerHTML = `<svg viewBox="0 0 24 24"><path d="${ICONS[icon]}"/></svg><span></span>`;
    hint.lastChild.textContent = t(key);
  }
}

// ---------- the live picture ----------
let film = null, chips = null;
try { film = new Darkroom($('film')); chips = new Darkroom(); } catch (e) { console.warn(e); view.classList.add('plain'); }
$('looks').innerHTML = Object.keys(LOOKS).map(k => `<button class="look" data-look="${k}" aria-pressed="${k === settings.look}"><canvas width="108" height="108"></canvas><span></span></button>`).join('');
$('looks').hidden = !film;
$('looks').onclick = e => {
  const b = e.target.closest('.look'); if (!b) return;
  settings.look = b.dataset.look; keep();
  for (const x of $('looks').children) x.setAttribute('aria-pressed', x === b);
  b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: still.matches ? 'auto' : 'smooth' });
};
const editNow = () => ({ look: settings.look, strength: 1, ev: light });
const tiny = document.createElement('canvas'), tctx = tiny.getContext('2d'); 
let tw = 120, th = 160;
function shape() {                                           // small pictures take the shape of the big one
  const land = view.clientWidth > view.clientHeight; tw = land ? 160 : 120; th = land ? 120 : 160;
  if (tiny.width === tw) return;
  tiny.width = tw; tiny.height = th; gctx.canvas.width = tw * 1.1; gctx.canvas.height = th * 1.1; view.classList.toggle('land', land);
}
let chipTime = -9999;
function drawChips(now) {                                    // each look shown on what the camera sees
  if (!chips?.gl || now - chipTime < 1500) return;
  chipTime = now;
  shape();
  const c = crop(); tctx.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, tw, th);
  chips.load(tiny);
  for (const b of $('looks').children) {
    chips.draw({ x: (tw - 120) / 2, y: (th - 120) / 2, w: 120, h: 120 }, tw, th, 108, 108, recipe({ look: b.dataset.look, ev: light }), 1);
    b.firstChild.getContext('2d').drawImage(chips.canvas, 0, 0);
  }
}
const ghost = $('ghost'), gctx = ghost.firstElementChild.getContext('2d');
let ghostTime = 0;
function drawGhost(now) {                                    // a small preview of the photo you will get
  const g = result.target, on = result.phase === 'aiming' && g && !sketch && (g.size < 0.8 || Math.hypot(g.x - 0.5, g.y - 0.5) > 0.07);
  ghost.hidden = !on;
  if (!on || now - ghostTime < 120) return;
  ghostTime = now;
  const p = toPage(g), c = crop(), w = c.w * g.size, h = c.h * g.size, vw = video.videoWidth, vh = video.videoHeight;
  const x = clamp(c.x + p.x * c.w - w / 2, 0, vw - w), y = clamp(c.y + p.y * c.h - h / 2, 0, vh - h);
  shape(); tctx.drawImage(video, x, y, w, h, 0, 0, tw, th);
  if (!chips?.gl) return gctx.drawImage(tiny, 0, 0, tw * 1.1, th * 1.1);
  chips.load(tiny); chips.draw({ x: 0, y: 0, w: tw, h: th }, tw, th, tw * 1.1, th * 1.1, recipe(editNow()), 1);
  gctx.drawImage(chips.canvas, 0, 0);
}
const dctx = draw.getContext('2d');
function brackets(cx, cy, w, h, color, width) {
  const l = cx - w / 2, k = cy - h / 2, r = cx + w / 2, b = cy + h / 2, a = Math.min(w, h) * 0.16, q = Math.min(10, a / 2);
  dctx.beginPath();
  for (const [x, y, sx, sy] of [[l, k, 1, 1], [r, k, -1, 1], [r, b, -1, -1], [l, b, 1, -1]]) {
    dctx.moveTo(x, y + sy * a); dctx.lineTo(x, y + sy * q); dctx.quadraticCurveTo(x, y, x + sx * q, y); dctx.lineTo(x + sx * a, y);
  }
  dctx.strokeStyle = color; dctx.lineWidth = width; dctx.stroke();
}
function line(x1, y1, x2, y2, color, width) { dctx.beginPath(); dctx.moveTo(x1, y1); dctx.lineTo(x2, y2); dctx.strokeStyle = color; dctx.lineWidth = width; dctx.stroke(); }
let last = 0;
function paint(now) {
  if (running) requestAnimationFrame(paint);
  if (!$('edit').hidden || !video.videoWidth) return;
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  if (zoomGoal !== null) {                                   // glide: four times closer in a second
    const step = Math.log2(zoomGoal / zoom);
    if (Math.abs(step) < 0.01) { zoom = zoomGoal; zoomGoal = null; } else zoom *= 2 ** (Math.sign(step) * Math.min(Math.abs(step), 2 * dt));
    showZoom();
  }
  const W = view.clientWidth, H = view.clientHeight, d = Math.min(devicePixelRatio || 1, 3);
  if (film?.gl && video.readyState >= 2) {
    const k = Math.min(d, 2);
    film.load(video); film.draw(crop(), video.videoWidth, video.videoHeight, Math.round(W * k), Math.round(H * k), recipe(editNow()), Math.floor(now / 80) % 64);
  } else if (!film) video.style.transform = `scale(${zoom})`;
  drawChips(now); drawGhost(now);

  const pw = Math.round(W * d), ph = Math.round(H * d);
  if (draw.width !== pw || draw.height !== ph) { draw.width = pw; draw.height = ph; }
  dctx.setTransform(d, 0, 0, d, 0, 0); dctx.clearRect(0, 0, W, H);
  dctx.lineCap = dctx.lineJoin = 'round';
  if (settings.grid) for (const f of [1 / 3, 2 / 3]) { line(W * f, 0, W * f, H, '#ffffff59', 1); line(0, H * f, W, H * f, '#ffffff59', 1); }
  dctx.shadowColor = '#0009'; dctx.shadowBlur = 5;
  if (sketch) {
    const s = sketch.size; brackets(sketch.x * W, sketch.y * H, W * s, H * s, GO, 4);
  } else if (result.target) {
    const g = result.target, p = toPage(g), want = { x: p.x * W, y: p.y * H, s: g.size }, k = 1 - Math.exp(-dt * 14);
    shown = shown ? { x: shown.x + (want.x - shown.x) * k, y: shown.y + (want.y - shown.y) * k, s: shown.s + (want.s - shown.s) * k } : want;
    const locked = result.phase !== 'aiming';
    if (!locked) {
      dctx.setLineDash([2, 8]); line(W / 2, H / 2, shown.x, shown.y, '#fffc', 2.5); dctx.setLineDash([]);
      dctx.beginPath(); dctx.arc(W / 2, H / 2, 7, 0, 7); dctx.fillStyle = '#fff'; dctx.fill();
      dctx.beginPath(); dctx.arc(shown.x, shown.y, 17, 0, 7); dctx.strokeStyle = GO; dctx.lineWidth = 4; dctx.stroke();
    }
    brackets(shown.x, shown.y, W * shown.s, H * shown.s, locked ? GO : '#fff', locked ? 5 : 4);
  } else shown = null;
  if (result.icon === 'cw' || result.icon === 'ccw') {       // a line that shows true level
    dctx.save(); dctx.translate(W / 2, H / 2); dctx.rotate(Math.atan2(-motion.gx, -motion.gy) - pageAngle() * Math.PI / 180);
    line(-60, 0, 60, 0, GO, 3); dctx.restore();
  }
}

// ---------- zoom, taps, drawing a frame ----------
const STOPS = [1, 2, 3, 4];
$('zoom').innerHTML = STOPS.map(z => `<button data-z="${z}" aria-label="${z}x"></button>`).join('');
function showZoom() {
  const on = STOPS.filter(z => z <= zoom + 0.02).pop();
  for (const b of $('zoom').children) {
    const z = +b.dataset.z, label = z === on ? (Math.round(zoom * 10) / 10) + 'x' : String(z);
    if (b.textContent !== label) b.textContent = label;
    b.setAttribute('aria-pressed', z === on);
  }
  view.dataset.zoom = zoom.toFixed(3);
}
showZoom();
$('zoom').onclick = e => { const z = e.target.closest('button')?.dataset.z; if (z) { composer.userZoomed(); zoomGoal = +z; } };
const fingers = new Map();
let pinch = null, press = null;
const gap = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
view.addEventListener('pointerdown', e => {
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 1) { press = { x: e.clientX, y: e.clientY }; try { view.setPointerCapture(e.pointerId); } catch {} }
  if (fingers.size === 2) { press = sketch = null; pinch = { gap: gap(), zoom }; composer.userZoomed(); zoomGoal = null; }
});
view.addEventListener('pointermove', e => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && fingers.size === 2) { zoom = clamp(pinch.zoom * gap() / pinch.gap, MIN, MAX); return showZoom(); }
  if (!press) return;
  const r = view.getBoundingClientRect(), x0 = (press.x - r.left) / r.width, y0 = (press.y - r.top) / r.height;
  const dx = (e.clientX - press.x) / r.width, dy = (e.clientY - press.y) / r.height;
  if (!sketch && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 14) return;
  const sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;          // same shape as the picture, and never outside it
  const size = Math.min(Math.max(Math.abs(dx), Math.abs(dy)), sx > 0 ? 1 - x0 : x0, sy > 0 ? 1 - y0 : y0);
  sketch = { x: x0 + sx * size / 2, y: y0 + sy * size / 2, size };
});
for (const type of ['pointerup', 'pointercancel']) view.addEventListener(type, e => {
  if (type === 'pointerup' && press && fingers.size === 1) {
    if (sketch) {
      const s = sketch;
      if (s.size > 0.14) { tracker.stop(); pickAt = null; composer.reset(); own = { ...toWide(s), size: Math.max(s.size / zoom, 1 / MAX), fresh: true }; }
    } else {
      const r = view.getBoundingClientRect();
      own = null; tracker.stop(); pickAt = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; composer.reset();
    }
  }
  sketch = null; fingers.delete(e.pointerId); if (fingers.size < 2) pinch = null; if (!fingers.size) press = null;
});
document.addEventListener('gesturestart', e => e.preventDefault());

// ---------- photos ----------
let shots = [];
function showShots() {
  const n = shots.length;
  $('shots').style.backgroundImage = n && shots[n - 1].thumb ? `url(${shots[n - 1].thumb})` : '';
  $('count').hidden = !n; $('count').textContent = n;
}
store.all().then(async list => {
  shots.unshift(...list);
  if (list.length) list.at(-1).thumb ??= await thumb(list.at(-1)).catch(() => null);
  showShots();
}).catch(() => {});
$('shots').onclick = () => { if (shots.length) openEditor(shots, async () => { const l = shots.at(-1); if (l) l.thumb ??= await thumb(l); showShots(); }); else tell('none'); };

const sheet = document.createElement('canvas'), sctx = sheet.getContext('2d');
let busy = false;
async function shoot() {
  if (busy || !running || !video.videoWidth) return;
  busy = true; lastShot = performance.now();
  try {
    $('blink').classList.add('on'); setTimeout(() => $('blink').classList.remove('on'), 90);
    const c = crop(); sctx.imageSmoothingQuality = 'high';
    upright(sheet, sctx, c, Math.max(c.w, c.h));              // every pixel the camera gives; colour is added later, so it can be undone
    const blob = await new Promise(r => sheet.toBlob(r, 'image/jpeg', 0.95));
    if (!blob) throw new Error('no picture');
    const shot = { id: Date.now(), blob, edit: editNow() };
    shot.thumb = await thumb(shot).catch(() => null);
    shots.push(shot); showShots(); tell('got');
    await store.put(shot).catch(() => tell('full'));
  } catch (e) { console.error(e); tell('badShot'); }
  busy = false;
}
$('shutter').onclick = shoot;

words();
if (settings.started) begin();                               // after the first time, go straight to the camera
