import { t } from './words.js?v=3';
import { LOOKS, RATIOS, develop } from './look.js?v=3';
import { store } from './store.js?v=3';

const $ = id => document.getElementById(id);
const SLIDERS = ['ev', 'con', 'warm', 'sat', 'sh', 'hi', 'fade', 'grain', 'vig'];
const TABS = ['looks', 'light', 'crop', 'border'];
let shots = [], at = 0, tab = 'looks', small = null, plain = false, sure = false, changed = () => {}, turn = 0;
let prepared = null;                                        // files waiting for a tap, if the phone wanted a second one

const shot = () => shots[at];
const paint = canvas => { const c = $('photo'); c.width = canvas.width; c.height = canvas.height; c.getContext('2d').drawImage(canvas, 0, 0); };
const toBlob = c => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('no picture')), 'image/jpeg', 0.94));
async function picture(blob, long) {
  const full = await createImageBitmap(blob);
  if (!long || Math.max(full.width, full.height) <= long) return full;
  const k = long / Math.max(full.width, full.height), c = document.createElement('canvas');
  c.width = Math.round(full.width * k); c.height = Math.round(full.height * k);
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(full, 0, 0, c.width, c.height); full.close();
  return c;
}
export async function thumb(s) {
  const c = develop(await picture(s.blob, 240), s.edit, 180);
  return c.toDataURL('image/jpeg', 0.8);
}

let drawing = 0;
const redraw = () => { cancelAnimationFrame(drawing); drawing = requestAnimationFrame(() => small && paint(develop(small, shot().edit, 1500, plain))); };
let saving = 0;
function change(values) {
  Object.assign(shot().edit, values); prepared = null; label(); redraw();
  clearTimeout(saving); const s = shot();
  saving = setTimeout(async () => { await store.put(s).catch(() => {}); s.thumb = await thumb(s); changed(); }, 400);
}
const label = () => { $('save').textContent = prepared ? t('ready') : t('save'); $('save').disabled = false; };

async function show() {
  const mine = ++turn;
  sure = false; prepared = null; plain = false; label();
  $('where').textContent = `${at + 1} / ${shots.length}`;
  $('prev').disabled = at === 0; $('next').disabled = at === shots.length - 1; $('pager').style.visibility = shots.length > 1 ? '' : 'hidden';
  $('remove').textContent = t('remove'); $('saveAll').textContent = `${t('save')}: ${t('saveAll').toLowerCase()} (${shots.length})`; $('saveAll').hidden = shots.length < 2;
  $('note').textContent = '';
  const img = await picture(shot().blob, 1500);
  if (mine !== turn) return;
  small = img; redraw(); tools();
}
function tools() {
  $('tabs').innerHTML = TABS.map(k => `<button data-tab="${k}" aria-pressed="${k === tab}">${t(k)}</button>`).join('');
  const e = shot().edit, box = $('tools');
  if (tab === 'looks') {
    box.innerHTML = `<div class="strip">${Object.keys(LOOKS).map(k => `<button class="look" data-look="${k}" aria-pressed="${k === e.look}"><canvas width="108" height="108"></canvas>${t(k)}</button>`).join('')}</div><label class="slide"${e.look === 'asl' ? ' hidden' : ''}>${t('strength')}<input type="range" id="strength" min="0" max="1.4" step="0.05" value="${e.strength ?? 1}"><output>${Math.round((e.strength ?? 1) * 100)}</output></label>`;
    for (const b of box.querySelectorAll('.look')) {
      const c = develop(small, { look: b.dataset.look }, 160), s = Math.min(c.width, c.height);
      b.firstChild.getContext('2d').drawImage(c, (c.width - s) / 2, (c.height - s) / 2, s, s, 0, 0, 108, 108);
    }
  } else if (tab === 'light') {
    box.innerHTML = `<div id="sliders">${SLIDERS.map(k => `<label>${t(k)}<input type="range" data-key="${k}" min="${['fade', 'grain', 'vig'].includes(k) ? 0 : -1}" max="1" step="0.05" value="${e[k] ?? 0}"><output>${Math.round((e[k] ?? 0) * 100)}</output></label>`).join('')}</div>`;
  } else {
    const list = tab === 'crop' ? Object.keys(RATIOS).map(r => [r, r]) : [['', t('bNone')], ['white', t('bWhite')], ['black', t('bBlack')], ['paper', t('bPaper')]];
    const now = tab === 'crop' ? e.ratio ?? '3:4' : e.border ?? '';
    box.innerHTML = `<div class="choices">${list.map(([v, text]) => `<button class="pill" data-v="${v}" aria-pressed="${v === now}">${text}</button>`).join('')}</div>`;
  }
}
$('tabs').onclick = e => { const k = e.target.closest('button')?.dataset.tab; if (k) { tab = k; tools(); } };
$('tools').addEventListener('input', e => {
  const i = e.target, v = +i.value;
  i.nextElementSibling.textContent = Math.round(v * 100);
  change(i.id === 'strength' ? { strength: v } : { [i.dataset.key]: v });
});
$('tools').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const left = $('tools').querySelector('.strip')?.scrollLeft;
  if (b.dataset.look) change({ look: b.dataset.look, strength: 1 });
  else change(tab === 'crop' ? { ratio: b.dataset.v, cx: 0.5, cy: 0.5 } : { border: b.dataset.v || null });
  tools();
  if (left) $('tools').querySelector('.strip').scrollLeft = left;
};
// Hold the photo to see the original; while cropping, drag to move it.
let grab = null;
$('desk').onpointerdown = e => {
  $('desk').setPointerCapture(e.pointerId);
  if (tab === 'crop' && (shot().edit.ratio ?? '3:4') !== '3:4') grab = { x: e.clientX, y: e.clientY, cx: shot().edit.cx ?? 0.5, cy: shot().edit.cy ?? 0.5 };
  else { plain = true; redraw(); }
};
$('desk').onpointermove = e => {
  if (!grab) return;
  const r = $('photo').getBoundingClientRect(), fit = v => Math.min(Math.max(v, 0), 1);
  change({ cx: fit(grab.cx - (e.clientX - grab.x) / r.width * 2), cy: fit(grab.cy - (e.clientY - grab.y) / r.height * 2) });
};
$('desk').onpointerup = $('desk').onpointercancel = () => { grab = null; if (plain) { plain = false; redraw(); } };

$('prev').onclick = () => { if (at > 0) { at--; show(); } };
$('next').onclick = () => { if (at < shots.length - 1) { at++; show(); } };
$('close').onclick = () => { $('edit').hidden = true; small = null; turn++; };
$('remove').onclick = async () => {
  if (!sure) { sure = true; $('remove').textContent = t('sure'); return; }
  clearTimeout(saving);
  const [gone] = shots.splice(at, 1); await store.remove(gone.id).catch(() => {});
  changed(); at = Math.min(at, shots.length - 1);
  if (shots.length) show(); else $('close').onclick();
};

async function finish(list) {
  const files = [];
  for (const s of list) {
    const img = await picture(s.blob), c = develop(img, s.edit); img.close?.();
    files.push(new File([await toBlob(c)], `Frame-${s.id}.jpg`, { type: 'image/jpeg' }));
  }
  return files;
}
async function hand(files) {
  if (navigator.canShare?.({ files })) {
    $('note').textContent = t('saveHelp');
    try { await navigator.share({ files }); prepared = null; }
    catch (e) { prepared = e.name === 'NotAllowedError' ? files : null; }      // took too long after the tap: ask for one more
  } else {
    for (const f of files) { const a = document.createElement('a'), u = URL.createObjectURL(f); a.href = u; a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 8000); }
  }
  label();
}
async function save(list) {
  if (prepared) return hand(prepared);
  $('save').disabled = true; $('save').textContent = t('wait');
  try { await hand(await finish(list)); } catch (e) { console.error(e); $('note').textContent = t('badShot'); label(); }
}
$('save').onclick = () => save([shot()]);
$('saveAll').onclick = () => { prepared = null; save(shots); };

export function openEditor(list, onChange) {
  shots = list; changed = onChange; at = list.length - 1; tab = 'looks';
  $('edit').hidden = false; show();
}
