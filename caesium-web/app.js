import { createFluidHover } from '../assets/fluid-hover.js';
import { initTheme } from '../assets/theme.js';
import initOxipng, { optimise } from '../vendor/oxipng/squoosh_oxipng.js';

initTheme();

const $ = id => document.getElementById(id);
const items = [];
const EXT = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' };
const kb = b => b > 1048576 ? (b / 1048576).toFixed(2) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = (cv, t, q) => new Promise(r => cv.toBlob(r, t, q));

/* PNG goes through oxipng (what Caesium uses): lossless, so pixels never change.
   If the PNG is not being resized, its original bytes are optimised directly,
   which beats re-encoding through a canvas. */
let oxReady = null;
async function optimisePng(bytes) {
  oxReady ||= initOxipng();
  await oxReady;
  return new Blob([optimise(new Uint8Array(bytes), 3, false, true)], { type: "image/png" });
}

/* ── settings, remembered per browser ─────────────────────────────────────── */
const KEYS = ['fmt', 'q', 'mx', 'sk', 'ts'];
try {
  const s = JSON.parse(localStorage.getItem('caesium-web') || '{}');
  KEYS.forEach(k => { if (s[k] != null) $(k).value = s[k]; });
} catch {}
const saveSettings = () => {
  try { localStorage.setItem('caesium-web', JSON.stringify(Object.fromEntries(KEYS.map(k => [k, $(k).value])))); } catch {}
};
const syncQ = () => { $('qv').textContent = $('q').value + '%'; };
syncQ();
$('q').addEventListener('input', () => { syncQ(); saveSettings(); reapply(); });
['fmt', 'mx', 'sk', 'ts'].forEach(k => $(k).addEventListener('change', () => { saveSettings(); reapply(); }));

/* ── compression ──────────────────────────────────────────────────────────── */
async function compress(it) {
  let type = $('fmt').value === 'same' ? (EXT[it.file.type] ? it.file.type : 'image/jpeg') : $('fmt').value;
  const q = $('q').value / 100;
  const mx = parseInt($('mx').value) || 0;
  const bmp = await createImageBitmap(it.file);
  let w = bmp.width, h = bmp.height;
  if (mx && Math.max(w, h) > mx) {
    const r = mx / Math.max(w, h);
    w = Math.round(w * r); h = Math.round(h * r);
  }
  const mk = (cw, ch, white) => {
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const x = c.getContext('2d');
    if (white) { x.fillStyle = '#fff'; x.fillRect(0, 0, cw, ch); }
    x.imageSmoothingQuality = 'high';
    return [c, x];
  };
  let [c, x] = mk(w, h, type === 'image/jpeg');
  x.drawImage(bmp, 0, 0, w, h);
  bmp.close && bmp.close();

  // One encode path for everything, so PNG and lossy formats share the target-size loop.
  const encode = async (cv, t, qq, fromOriginal) => {
    if (t !== "image/png") return enc(cv, t, qq);
    try {
      const src = fromOriginal && it.file.type === "image/png"
        ? await it.file.arrayBuffer()
        : await (await enc(cv, "image/png")).arrayBuffer();
      return await optimisePng(src);
    } catch { return enc(cv, "image/png"); }
  };
  let blob = await encode(c, type, q, w === it.w0 && h === it.h0);
  const tgt = (parseFloat($('ts').value) || 0) * 1024;
  let hit = null;

if (tgt && blob.size > tgt) {
  // The format never changes behind your back. PNG has no quality knob, so it
  // shrinks by dimensions only; JPEG and WebP bisect quality first.
  const lossy = type !== "image/png";
  for (let pass = 0; pass < 8; pass++) {
    if (lossy) {
      let lo = 0.05, hi = Math.min(q, 0.95), best = null;
      for (let k = 0; k < 7; k++) {
        const m = (lo + hi) / 2, bl = await enc(c, type, m);
        if (bl.size <= tgt) { best = bl; lo = m; } else hi = m;
      }
      if (best) { blob = best; hit = true; break; }
    }
    const nw = Math.max(1, Math.round(c.width * (lossy ? 0.8 : 0.85))), nh = Math.max(1, Math.round(c.height * (lossy ? 0.8 : 0.85)));
    const [c3, x3] = mk(nw, nh, type === "image/jpeg"); x3.drawImage(c, 0, 0, nw, nh);
    c = c3; w = nw; h = nh;
    blob = await enc(c, type, lossy ? 0.05 : undefined);
    if (!lossy && blob.size <= tgt) { hit = true; break; }
  }
  if (!hit) hit = false;
}

  let usedOrig = false;
  if (!hit && $('sk').value === '1' && blob.size >= it.file.size && type === it.file.type && w === it.w0) {
    blob = it.file; usedOrig = true;
  }
  const base = it.file.name.replace(/\.[^.]+$/, '');
  it.err = false;
  it.out = { hit, blob, w, h, usedOrig, name: base + '.' + (usedOrig ? it.file.name.split('.').pop() : EXT[type]) };
}

async function addFiles(files) {
  for (const f of files) {
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) continue;
    const it = { file: f, url: URL.createObjectURL(f) };
    try { const b = await createImageBitmap(f); it.w0 = b.width; it.h0 = b.height; b.close && b.close(); }
    catch { URL.revokeObjectURL(it.url); continue; }
    items.push(it);
  }
  await runAll();
}

let running = false, again = false;
async function runAll() {
  // A change that lands mid-run queues one more pass instead of interleaving.
  if (running) { again = true; return; }
  running = true;
  ["redo", "all", "clr"].forEach(i => { $(i).disabled = true; });
  $("redo").textContent = "Recompressing…";
  do {
    again = false;
    for (let i = 0; i < items.length; i++) {
      $("sum").textContent = `Processing ${i + 1} of ${items.length}…`;
      try { await compress(items[i]); } catch { items[i].err = true; }
    }
  } while (again);
  running = false;
  $("redo").textContent = "Recompress";
  render();
}
const reapply = (() => { let t; return () => { clearTimeout(t); t = setTimeout(() => { if (items.length) runAll(); }, 350); }; })();

/* ── list ─────────────────────────────────────────────────────────────────── */
let hover = null;
function render() {
  const L = $('list');
  ['redo', 'clr', 'all'].forEach(i => { $(i).disabled = !items.length; });
  if (hover) { hover.destroy && hover.destroy(); hover = null; }
  if (!items.length) {
    L.innerHTML = '<p class="empty">Compressed images will show up here.</p>';
    $('sum').textContent = 'No images yet';
    return;
  }
  let a = 0, b = 0;
  L.innerHTML = items.map((it, i) => {
    if (it.err || !it.out) {
      return `<div class="row-item" data-fluid-item><img src="${it.url}" alt=""><div><div class="nm">${esc(it.file.name)}</div><div class="meta">Couldn't process this file</div></div></div>`;
    }
    a += it.file.size; b += it.out.blob.size;
    const p = Math.round((1 - it.out.blob.size / it.file.size) * 100);
    const tag = it.out.usedOrig ? 'original kept' : p >= 0 ? `<span class="save">−${p}%</span>` : `<span class="worse">+${-p}%</span>`;
    const tg = it.out.hit === false ? ' <span class="worse">target not reached</span>' : '';
    const dim = it.out.w !== it.w0 ? ` · ${it.w0}×${it.h0} → ${it.out.w}×${it.out.h}` : ` · ${it.out.w}×${it.out.h}`;
    return `<div class="row-item" data-fluid-item>
      <img src="${it.url}" alt="">
      <div><div class="nm">${esc(it.out.name)}</div><div class="meta">${kb(it.file.size)} → ${kb(it.out.blob.size)} ${tag}${tg}${dim}</div></div>
      <div class="act"><button class="btn ghost" type="button" data-i="${i}">Download</button></div>
    </div>`;
  }).join('');
  const p = a ? Math.round((1 - b / a) * 100) : 0;
  $('sum').textContent = `${items.length} image${items.length > 1 ? 's' : ''} · ${kb(a)} → ${kb(b)} (saved ${p}%)`;
  hover = createFluidHover(L, { axis: 'y' });
}

/* ── downloads ────────────────────────────────────────────────────────────── */
function dl(blob, name) {
  const u = URL.createObjectURL(blob), l = document.createElement('a');
  l.href = u; l.download = name; document.body.appendChild(l); l.click(); l.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}
$('list').addEventListener('click', e => {
  const i = e.target.closest('[data-i]')?.dataset.i;
  if (i != null) { const o = items[i].out; dl(o.blob, o.name); }
});
$('all').addEventListener('click', async () => {
  const ok = items.filter(i => i.out);
  if (window.JSZip) {
    const z = new JSZip(), used = {};
    ok.forEach(i => {
      let n = i.out.name;
      if (used[n]) n = n.replace(/(\.[^.]+)$/, `-${used[n]}$1`);
      used[i.out.name] = (used[i.out.name] || 0) + 1;
      z.file(n, i.out.blob);
    });
    $('sum').textContent = 'Building ZIP…';
    dl(await z.generateAsync({ type: 'blob' }), 'caesium-web-results.zip');
    render();
  } else {
    for (const i of ok) { dl(i.out.blob, i.out.name); await new Promise(r => setTimeout(r, 300)); }
  }
});
$('redo').addEventListener('click', runAll);
$('clr').addEventListener('click', () => { items.forEach(i => URL.revokeObjectURL(i.url)); items.length = 0; render(); });

/* ── drop zone ────────────────────────────────────────────────────────────── */
const d = $('drop');
d.addEventListener('click', () => $('file').click());
$('file').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
['dragenter', 'dragover'].forEach(t => d.addEventListener(t, e => { e.preventDefault(); d.classList.add('is-over'); }));
['dragleave', 'drop'].forEach(t => d.addEventListener(t, e => { e.preventDefault(); d.classList.remove('is-over'); }));
d.addEventListener('drop', e => addFiles([...e.dataTransfer.files]));
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());
