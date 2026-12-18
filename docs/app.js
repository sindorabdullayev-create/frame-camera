import { Guide, plan, agree } from './composer.js?v=3';
import { Darkroom, LOOKS, recipe, develop } from './look.js?v=3';
import { store } from './store.js?v=3';
import { openEditor, thumb } from './editor.js?v=3';
import { LANGS, t, setLang, getLang, guessLang } from './words.js?v=3';

const $ = id => document.getElementById(id);
const video = $('video'), view = $('view'), draw = $('draw'), hint = $('hint');
const guide = new Guide();
const MIN = 1, MAX = 4, GO = '#ccff52';
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const still = matchMedia('(prefers-reduced-motion:reduce)');

let running = false, zoom = 1, zoomGoal = null, shown = null, lastShot = 0, stream = null;
let result = { phase: 'searching', target: null, hint: 'look', icon: 'look' };
let sketch = null, scanUntil = 0, measure = false, light = 0;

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
  if (next !== side) { side = next; drop(); }
  return turn - side;
}
const toPage = p => side === 90 ? { x: 1 - p.y, y: p.x } : side === -90 ? { x: p.y, y: 1 - p.x } : p;
const toUpright = p => side === 90 ? { x: p.y, y: 1 - p.x } : side === -90 ? { x: 1 - p.y, y: p.x } : p;

// ---------- camera ----------
async function openCamera() {
  stream?.getTracks().forEach(k => k.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30, max: 30 } },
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
  try { await (loaded ??= loadEyes()); } catch (e) { console.error(e); loaded = null; return showStart('offline', 'again'); }
  settings.started = true; keep(); awake();
  $('start').hidden = true;
  if (!running) { running = true; requestAnimationFrame(paint); nextFrame(); }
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

// ---------- two helpers in the background ----------
// One follows the scene on every camera frame. The other, slower one finds faces and things.
// The camera picture and the drawing never wait for either of them.
let follower = null, seer = null, following = false, seeing = false, seenTime = 0;
const answer = data => { seeing = false; if (data.error) console.warn(data.error); else seen(data); };
async function loadEyes() {
  follower?.terminate(); seer?.terminate?.(); following = seeing = false;
  follower = new Worker(new URL('track-worker.js?v=3', import.meta.url), { type: 'module' });
  follower.onmessage = ({ data }) => { following = false; moved(data); };
  follower.onerror = e => { console.warn('follower', e.message); following = false; };
  try {
    const w = new Worker(new URL('see-worker.js?v=3', import.meta.url), { type: 'module' });
    await new Promise((ok, no) => {
      w.onerror = e => no(new Error(e.message));
      w.onmessage = ({ data }) => data.ready ? ok() : no(new Error(data.failed));
      w.postMessage({ load: true });
    });
    w.onmessage = ({ data }) => answer(data); seer = w;
  } catch (e) {                                              // no graphics in the background here: look from the page itself
    console.warn('finder moved to the page', e.message);
    const { Vision } = await import('./vision.js?v=3'), v = new Vision(); await v.load();
    seer = { postMessage: d => v.look(d).then(r => answer({ ...r, info: d.info }), x => answer({ error: String(x), info: d.info })) };
  }
}
const shrink = (w, h) => { const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }); return { c, x: c.getContext('2d') }; };
const wide = shrink(120, 160), eye = shrink(240, 320);
const bitmapOf = c => c.transferToImageBitmap ? c.transferToImageBitmap() : createImageBitmap(c);

function nextFrame() {
  if (!running) return;
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame); else requestAnimationFrame(onFrame);
}
const active = () => !document.hidden && $('edit').hidden && $('start').hidden && video.readyState >= 2 && video.videoWidth;
let fresh = true;
async function onFrame() {
  nextFrame(); fresh = true;
  if (!active()) return;
  try { await share(); } catch (e) { following = seeing = false; console.warn(e); }
}
async function share() {
  const now = performance.now();
  if (!following) {
    following = true;
    const c = crop(1), land = c.w > c.h, W = land ? 160 : 120, H = land ? 120 : 160;
    if (wide.c.width !== W) { wide.c.width = W; wide.c.height = H; }
    wide.x.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, W, H);
    const bitmap = await bitmapOf(wide.c);
    follower.postMessage({ bitmap, time: now }, [bitmap]);
  }
  // Look hard while choosing, then only now and then to check that the subject is still there.
  if (!seeing && zoomGoal === null && !lock?.mine && now - seenTime > (lock ? 900 : empty > 5 ? 500 : 130)) {
    seeing = true; seenTime = now;
    upright(eye.c, eye.x, crop(), 320);
    const bitmap = await bitmapOf(eye.c);
    seer.postMessage({ bitmap, measure, info: { time: now, zoom, side, turn } }, [bitmap]);
  }
}

// ---------- the chosen frame, stuck to its place in the scene ----------
// Places in the scene are measured in the 1x picture, less the movement since the start.
let scene = { x: 0, y: 0 }, round = -1, trail = [], lock = null, looks = [], empty = 0, strays = 0, turn = 0, before = null, away = 0, handZoom = false;
const toWide = p => ({ x: 0.5 + (p.x - 0.5) / zoom, y: 0.5 + (p.y - 0.5) / zoom });
const fromWide = p => ({ x: 0.5 + (p.x - 0.5) * zoom, y: 0.5 + (p.y - 0.5) * zoom });
const sceneAt = time => trail.reduce((a, b) => Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a, trail[0] ?? { ...scene, time });
/** Forget the chosen frame and start looking again. */
function drop() { lock = null; looks = []; empty = strays = away = 0; turn++; guide.reset(); }

/** The follower answered: the scene has moved this far. Runs on every camera frame. */
function moved(m) {
  if (!active()) return;
  if (m.round !== round) {                                   // it lost its place and started again
    if (lock?.mine && round >= 0) tell('lost');
    round = m.round; trail = []; drop();
  }
  scene = { x: m.x, y: m.y }; trail.push({ ...scene, time: m.time }); if (trail.length > 120) trail.shift();
  const now = performance.now(), was = result.phase;
  const i = { tilt: readTilt(), zoom, minZoom: MIN, maxZoom: MAX, motion: motion.spin, time: now / 1000 };
  let next;
  if (now < scanUntil) next = { phase: 'searching', target: null, hint: 'scanning', icon: 'look' };
  else if (lock) {
    const p = toUpright(fromWide({ x: lock.x + scene.x, y: lock.y + scene.y }));
    away = Math.hypot(p.x - 0.5, p.y - 0.5) > 0.5 + 0.5 * zoom * lock.size ? away + 1 : 0;
    if (away > 20) { drop(); if (before) { zoomGoal = before; before = null; } return; }      // turned to something else
    next = guide.follow({ ...p, size: lock.size * zoom, close: lock.close }, i);
  } else next = empty > 3 ? guide.wide(i) : { phase: 'searching', target: null, hint: 'look', icon: 'look' };
  if (next.zoomTo) { before ??= zoom; zoomGoal = clamp(next.zoomTo, MIN, MAX); }
  result = next; showHint();
  if (result.phase === 'ready' && was !== 'ready') {
    if (settings.voice) speak(t('shoot'));
    try { navigator.vibrate?.(30); } catch {}
    if (settings.autoShoot && now - lastShot > 3000) shoot();
  }
}

/** The finder answered, for a picture taken a moment ago. */
function seen({ subject, light: ev, info }) {
  if (ev !== null && measure) { measure = false; light = ev; }
  if (info.side !== side || info.turn !== turn || Math.abs(info.zoom / zoom - 1) > 0.02 || lock?.mine) return;
  // From the upright picture then, to a fixed place in the scene.
  const s = sceneAt(info.time), place = p => { const w = toWide(toPage(p)); return { x: w.x - s.x, y: w.y - s.y }; };
  if (lock) {
    if (!subject || subject.kind !== lock.kind) return;      // one miss proves nothing; the frame stays
    const p = place(subject), gone = Math.hypot(p.x - lock.sx, p.y - lock.sy) * zoom;
    strays = gone > 0.16 ? strays + 1 : 0;
    if (strays > 2) drop();                                  // the subject itself walked away
    return;
  }
  if (!subject) { empty++; if (empty > 1) looks.shift(); return; }       // a single miss is normal for small things
  empty = 0;
  looks.push({ ...subject, ...place(subject), kind: subject.kind, w: subject.w, h: subject.h });
  if (looks.length > 4) looks.shift();
  const sure = agree(looks); if (!sure || performance.now() < scanUntil) return;
  const b = toUpright(fromWide({ x: sure.x + scene.x, y: sure.y + scene.y }));
  const f = plan({ ...sure, ...b }, { landscape: (view.clientWidth > view.clientHeight) !== (side !== 0), zoom, minZoom: MIN, maxZoom: MAX, autoZoom: settings.autoZoom && !handZoom });
  fix(f, { kind: sure.kind, sx: sure.x, sy: sure.y, close: f.close });
}
/** f: a frame in the upright picture as it is now. */
function fix(f, more) {
  const w = toWide(toPage(f)); looks = []; strays = away = 0; turn++; guide.reset();
  lock = { x: w.x - scene.x, y: w.y - scene.y, size: f.size / zoom, ...more };
}
function again() { drop(); before = null; handZoom = false; if (zoom !== 1) zoomGoal = 1; }
$('scan').onclick = () => {
  again(); measure = true; light = 0; seenTime = 0;
  scanUntil = performance.now() + (still.matches ? 300 : 1000);
  const s = $('sweep'); s.classList.remove('on'); void s.offsetWidth; s.classList.add('on');
  result = { phase: 'searching', target: null, hint: 'scanning', icon: 'look' }; showHint();
};
$('again').onclick = () => { again(); light = 0; };

// ---------- hints ----------
const ICONS = {
  left: 'M19 12H5M11 6l-6 6 6 6', right: 'M5 12h14M13 6l6 6-6 6', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6',
  cw: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5', ccw: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
  check: 'M4 13l5 5L20 6', zoom: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l5 5M11 8v6M8 11h6',
  still: 'M12 4v4M12 16v4M4 12h4M16 12h4', look: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', back: 'M9 4v5H4M15 20v-5h5M4 4l5 5M20 20l-5-5', photo: 'M4 6h16v13H4zM4 16l5-5 4 4 3-3 4 4',
};
let notice = null, hintKey = '';
function tell(key) { notice = key; showHint(); setTimeout(() => { if (notice === key) { notice = null; showHint(); } }, 1800); }
let wantKey = '', wantTime = 0;
function showHint(force) {
  const wish = notice ?? result.hint, t0 = performance.now();
  if (wish !== wantKey) { wantKey = wish; wantTime = t0; }
  // New words must hold for a moment, so that the label never flickers. Green and notices show at once.
  if (!force && hintKey && wish !== hint.dataset.key && !notice && result.phase === 'aiming' && t0 - wantTime < 220) return;
  const key = wish, icon = notice ? 'photo' : result.icon, go = result.phase === 'ready';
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
let chipTime = -9999, chipNext = 99;
function drawChips(now) {                                    // each look shown on what the camera sees, one per screen refresh
  if (!chips?.gl) return;
  const list = $('looks').children;
  if (chipNext < list.length) {
    const b = list[chipNext++]; if (chipNext === 1) chips.load(tiny);
    chips.draw({ x: (tw - 120) / 2, y: (th - 120) / 2, w: 120, h: 120 }, tw, th, 108, 108, recipe({ look: b.dataset.look, ev: light }), 1);
    return b.firstChild.getContext('2d').drawImage(chips.canvas, 0, 0);
  }
  if (now - chipTime < 6000 || result.phase === 'zooming') return;
  chipTime = now; chipNext = 0;
  shape();
  const c = crop(); tctx.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, tw, th);
}
const ghost = $('ghost'), gctx = ghost.firstElementChild.getContext('2d');
let ghostTime = 0;
function drawGhost(now) {                                    // a small preview of the photo you will get
  const g = result.target, on = result.phase === 'aiming' && g && !sketch && (g.size < 0.8 || Math.hypot(g.x - 0.5, g.y - 0.5) > 0.07);
  ghost.hidden = !on;
  if (!on || now - ghostTime < 250 || chipNext < 99 && chipNext < $('looks').children.length) return;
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
  dctx.strokeStyle = '#0005'; dctx.lineWidth = width + 2.5; dctx.stroke();      // a thin dark edge, so it reads on white too
  dctx.strokeStyle = color; dctx.lineWidth = width; dctx.stroke();
}
function line(x1, y1, x2, y2, color, width) { dctx.beginPath(); dctx.moveTo(x1, y1); dctx.lineTo(x2, y2); dctx.strokeStyle = color; dctx.lineWidth = width; dctx.stroke(); }
/** Calms small shakes and keeps up with real movement (a "one euro" filter). */
class Calm {
  constructor() { this.v = null; this.d = 0; }
  step(x, dt) {
    if (this.v === null || dt <= 0) { this.v = x; this.d = 0; return x; }
    const mix = hz => 1 / (1 + 1 / (2 * Math.PI * hz * dt));
    this.d += ((x - this.v) / dt - this.d) * mix(1.5);
    return this.v += (x - this.v) * mix(1.8 + 0.03 * Math.abs(this.d));
  }
}
let calm = null;
// If this phone can't keep up, use a lighter picture rather than a jerky one.
let slow = 0, ease = 0;
function watch(dt) {
  slow += ((dt > 0.04 ? 1 : 0) - slow) * 0.02;
  if (slow < 0.5 || ease > 1) return;
  slow = 0; ease++;
  if (ease === 2) stream?.getVideoTracks()[0]?.applyConstraints({ width: { ideal: 1920 }, height: { ideal: 1440 }, frameRate: { ideal: 30 } }).catch(() => {});
}
let last = 0, drawnAs = '';
function paint(now) {
  if (running) requestAnimationFrame(paint);
  if (!$('edit').hidden || !video.videoWidth) return;
  const dt = Math.min((now - last) / 1000, 0.1); last = now; watch(dt);
  if (zoomGoal !== null) {                                   // glide: four times closer in a second
    const step = Math.log2(zoomGoal / zoom);
    if (Math.abs(step) < 0.008) { zoom = zoomGoal; zoomGoal = null; }
    else zoom *= 2 ** (Math.sign(step) * Math.min(Math.abs(step), Math.min(2.4, Math.abs(step) * 5 + 0.15) * dt));   // quick, then soft
    showZoom();
  }
  const W = view.clientWidth, H = view.clientHeight, d = Math.min(devicePixelRatio || 1, 3);
  // Without a look, the phone shows the camera itself, which costs nothing. With one, colour each new camera picture once.
  const coloured = film?.gl && (settings.look !== 'asl' || light !== 0);
  view.classList.toggle('plain', !coloured);
  video.style.transform = `scale(${zoom})`;
  if (coloured) {
    const state = settings.look + light + zoom + W;
    if ((fresh || state !== drawnAs) && video.readyState >= 2) {
      const k = ease ? 1 : Math.min(d, 1.5);
      if (fresh) film.load(video);
      film.draw(crop(), video.videoWidth, video.videoHeight, Math.round(W * k), Math.round(H * k), recipe(editNow()), Math.floor(now / 80) % 64);
      fresh = false; drawnAs = state;
    }
  }
  drawChips(now); drawGhost(now);

  const q = Math.min(d, 2), pw = Math.round(W * q), ph = Math.round(H * q);
  if (draw.width !== pw || draw.height !== ph) { draw.width = pw; draw.height = ph; }
  dctx.setTransform(q, 0, 0, q, 0, 0); dctx.clearRect(0, 0, W, H);
  dctx.lineCap = dctx.lineJoin = 'round';
  if (settings.grid) for (const f of [1 / 3, 2 / 3]) { line(W * f, 0, W * f, H, '#ffffff59', 1); line(0, H * f, W, H * f, '#ffffff59', 1); }
  if (sketch) {
    const s = sketch.size; brackets(sketch.x * W, sketch.y * H, W * s, H * s, GO, 4);
  } else if (result.target) {
    const g = result.target, p = toPage(g);
    calm ??= { x: new Calm(), y: new Calm(), s: new Calm() };
    shown = { x: calm.x.step(p.x * W, dt), y: calm.y.step(p.y * H, dt), s: calm.s.step(g.size * 300, dt) / 300 };
    const locked = result.phase !== 'aiming';
    if (!locked) {
      dctx.setLineDash([2, 8]); line(W / 2, H / 2, shown.x, shown.y, '#fffc', 2.5); dctx.setLineDash([]);
      dctx.beginPath(); dctx.arc(W / 2, H / 2, 7, 0, 7); dctx.fillStyle = '#fff'; dctx.fill();
      dctx.beginPath(); dctx.arc(shown.x, shown.y, 17, 0, 7); dctx.strokeStyle = GO; dctx.lineWidth = 4; dctx.stroke();
    }
    brackets(shown.x, shown.y, W * shown.s, H * shown.s, locked ? GO : '#fff', locked ? 5 : 4);
  } else calm = null;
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
$('zoom').onclick = e => { const z = e.target.closest('button')?.dataset.z; if (z) { before = null; handZoom = true; if (!lock?.mine) drop(); guide.userZoomed(); zoomGoal = +z; } };
const fingers = new Map();
let pinch = null, press = null;
const gap = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
view.addEventListener('pointerdown', e => {
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 1) { press = { x: e.clientX, y: e.clientY }; try { view.setPointerCapture(e.pointerId); } catch {} }
  if (fingers.size === 2) { press = sketch = null; pinch = { gap: gap(), zoom }; before = null; handZoom = true; drop(); zoomGoal = null; }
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
    before = null;
    if (sketch) {
      if (sketch.size > 0.14) { const u = toUpright(sketch); fix({ ...u, size: Math.max(sketch.size, zoom / MAX) }, { mine: true }); }
    } else {                                                 // a tap: frame that thing, a third larger than a finger
      const r = view.getBoundingClientRect(), p = toUpright({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
      const f = plan({ kind: 'object', ...p, w: 0.24, h: 0.24 }, { landscape: false, zoom, minZoom: MIN, maxZoom: MAX, autoZoom: settings.autoZoom });
      fix(f, { mine: true });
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
function quickThumb(edit) {
  const c = document.createElement('canvas'), k = 180 / Math.max(sheet.width, sheet.height);
  c.width = Math.round(sheet.width * k); c.height = Math.round(sheet.height * k);
  c.getContext('2d').drawImage(sheet, 0, 0, c.width, c.height);
  return develop(c, edit, 180).toDataURL('image/jpeg', 0.8);
}
let busy = false;
async function shoot() {
  if (busy || !running || !video.videoWidth) return;
  busy = true; lastShot = performance.now();
  try {
    $('blink').classList.add('on'); setTimeout(() => $('blink').classList.remove('on'), 90);
    const c = crop(); sctx.imageSmoothingQuality = 'high';
    upright(sheet, sctx, c, Math.max(c.w, c.h));              // every pixel the camera gives; colour is added later, so it can be undone
    const edit = editNow(), quick = quickThumb(edit);
    const blob = await new Promise(r => sheet.toBlob(r, 'image/jpeg', 0.95));
    if (!blob) throw new Error('no picture');
    const shot = { id: Date.now(), blob, edit, thumb: quick };
    shots.push(shot); showShots(); tell('got');
    await store.put(shot).catch(() => tell('full'));
  } catch (e) { console.error(e); tell('badShot'); }
  busy = false;
}
$('shutter').onclick = shoot;

words();
if (settings.started) begin();                               // after the first time, go straight to the camera
