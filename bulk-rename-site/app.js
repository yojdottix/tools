import { createFluidHover } from './fluid-hover.js';

const $ = id => document.getElementById(id);

/* ── state ──────────────────────────────────────────────────────────────── */

let allFiles = [];       // everything read, junk included
let files = [];          // what the rename actually applies to, derived per render
let pad = 2;
let hover = null;

const JUNK_NAME = n => {
  const base = n.split('/').pop();
  return n.startsWith('__MACOSX/') || base.startsWith('._')
      || base === '.DS_Store' || base === 'Thumbs.db' || base.startsWith('.');
};

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const esc = s => s.replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
const mb = b => (b / 1048576).toFixed(1) + ' MB';

/* ── theme ──────────────────────────────────────────────────────────────── */

const stored = (() => { try { return localStorage.getItem('theme'); } catch { return null; } })();
setTheme(stored === 'light' || stored === 'dark' ? stored : 'system');

function setTheme(mode) {
  document.documentElement.classList.remove('light', 'dark');
  if (mode !== 'system') document.documentElement.classList.add(mode);
  try {
    if (mode === 'system') localStorage.removeItem('theme');
    else localStorage.setItem('theme', mode);
  } catch {}
  document.querySelectorAll('.theme-toggle button').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.theme === mode));
  });
}
document.querySelectorAll('.theme-toggle button').forEach(b => {
  b.addEventListener('click', () => setTheme(b.dataset.theme));
});

/* ── segmented control ──────────────────────────────────────────────────── */

const seg = $('digits');
const segIndicator = seg.querySelector('.indicator');
const segButtons = [...seg.querySelectorAll('button')];

function moveIndicator(instant) {
  const active = seg.querySelector('[aria-selected="true"]');
  if (!active) return;
  if (instant) segIndicator.style.transition = 'none';
  // offsetLeft and the indicator's own `left: 0` share the padding-box origin,
  // so the offset translates straight across with no fudge factor.
  segIndicator.style.width = active.offsetWidth + 'px';
  segIndicator.style.transform = `translateX(${active.offsetLeft}px)`;
  if (instant) requestAnimationFrame(() => { segIndicator.style.transition = ''; });
}
segButtons.forEach(b => b.addEventListener('click', () => {
  segButtons.forEach(o => o.setAttribute('aria-selected', String(o === b)));
  pad = Number(b.dataset.pad);
  moveIndicator(false);
  render();
}));
new ResizeObserver(() => moveIndicator(true)).observe(seg);
requestAnimationFrame(() => moveIndicator(true));

/* ── intake ─────────────────────────────────────────────────────────────── */

const drop = $('drop'), fileInput = $('file');

drop.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => handle([...fileInput.files]));

['dragenter', 'dragover'].forEach(ev =>
  drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('is-over'); }));
['dragleave', 'dragend'].forEach(ev =>
  drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('is-over'); }));
drop.addEventListener('drop', e => {
  e.preventDefault();
  drop.classList.remove('is-over');
  handle([...e.dataTransfer.files]);
});
// Stop the browser opening a file dropped anywhere else on the page.
['dragover', 'drop'].forEach(ev => window.addEventListener(ev, e => {
  if (!drop.contains(e.target)) e.preventDefault();
}));

async function handle(list) {
  if (!list.length) return;
  setStatus('Reading…');

  try {
    if (list.length === 1 && /\.zip$/i.test(list[0].name)) {
      const zip = await JSZip.loadAsync(list[0]);
      const entries = [];
      zip.forEach((path, entry) => { if (!entry.dir) entries.push({ path, entry }); });
      entries.sort((a, b) => natural.compare(a.path, b.path));
      allFiles = [];
      for (const { path, entry } of entries) {
        allFiles.push({
          path,
          name: path.split('/').pop(),
          blob: await entry.async('blob'),
        });
      }
    } else {
      allFiles = list.map(f => ({
        path: f.webkitRelativePath || f.name,
        name: f.name,
        blob: f,
      }));
    }
  } catch (err) {
    setStatus('Could not read that file — ' + err.message, 'bad');
    return;
  }

  if (!visible().length) {
    setStatus('No usable files in there.', 'bad');
    return;
  }

  setStatus('');
  const panel = $('panel');
  panel.hidden = false;
  requestAnimationFrame(() => { panel.dataset.shown = 'true'; });
  render();
}

/* ── naming ─────────────────────────────────────────────────────────────── */

const extOf = n => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i) : ''; };

// Derived per render, so the junk toggle is live rather than baked in at load.
function visible() {
  const strip = $('clean').checked;
  return allFiles
    .filter(f => !strip || !JUNK_NAME(f.path))
    .sort((a, b) => natural.compare(a.name, b.name));
}

function computeWidth() {
  if (pad) return pad;
  const start = parseInt($('start').value, 10) || 0;
  return String(start + files.length - 1).length;
}

function newNames() {
  const prefix = $('prefix').value.trim();
  const sep = $('sep').value;
  const start = parseInt($('start').value, 10) || 0;
  const width = computeWidth();
  return files.map((f, i) =>
    prefix + sep + String(start + i).padStart(width, '0') + extOf(f.name));
}

/* ── render ─────────────────────────────────────────────────────────────── */

function render() {
  files = visible();
  const names = newNames();
  const width = computeWidth();
  const start = parseInt($('start').value, 10) || 0;
  const total = files.reduce((s, f) => s + f.blob.size, 0);

  $('patternHint').textContent =
    `${names[0] || '—'} → ${names[names.length - 1] || '—'}`;

  // Outliers: files far smaller than the median usually mean a dropped or
  // misexported frame. Worth surfacing before the rename buries the evidence.
  const sizes = files.map(f => f.blob.size).slice().sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)] || 0;
  const flagged = new Set();
  if (median > 0) {
    files.forEach((f, i) => { if (f.blob.size < median * 0.3) flagged.add(i); });
  }
  const showFlags = flagged.size > 0 && flagged.size < files.length / 2;

  const stripped = allFiles.length - files.length;
  $('stats').innerHTML =
    `<span class="badge">${files.length} file${files.length === 1 ? '' : 's'}</span>` +
    `<span class="badge">${mb(total)}</span>` +
    `<span class="badge">${width} digit${width === 1 ? '' : 's'} · from ${String(start).padStart(width, '0')}</span>` +
    (stripped > 0 ? `<span class="badge">${stripped} junk skipped</span>` : '') +
    (showFlags ? `<span class="badge warn"><span class="dot"></span>${flagged.size} size outlier${flagged.size === 1 ? '' : 's'}</span>` : '');

  const prefix = esc($('prefix').value.trim() + $('sep').value);
  $('rows').innerHTML = files.map((f, i) => {
    const num = esc(names[i].slice(($('prefix').value.trim() + $('sep').value).length));
    return `<tr data-fluid-item${showFlags && flagged.has(i) ? ' data-flagged="true"' : ''}>` +
           `<td class="idx">${i + 1}</td>` +
           `<td class="old">${esc(f.name)}</td>` +
           `<td class="new">${prefix}<mark>${num}</mark></td></tr>`;
  }).join('');

  const callout = $('callout');
  if (showFlags) {
    const names6 = [...flagged].slice(0, 6).map(i => files[i].name);
    $('calloutText').innerHTML =
      `<b>Check these before shipping.</b> ${flagged.size} file${flagged.size === 1 ? ' is' : 's are'} ` +
      `far smaller than the rest — ${names6.map(esc).join(', ')}${flagged.size > 6 ? ', and more' : ''}. ` +
      `That usually means a frame dropped out or exported at the wrong settings.`;
    callout.hidden = false;
  } else {
    callout.hidden = true;
  }

  // The highlight lives in the scroll box (a real block container) and measures
  // rows against it — a <div> inside <tbody> would be invalid markup.
  if (hover) hover.destroy();
  hover = createFluidHover($('scroll'), {
    axis: 'y',
    itemSelector: 'tbody tr',
    gapClick: false,          // rows aren't clickable, so nothing to route to
  });
}

['prefix', 'sep', 'start'].forEach(id =>
  $(id).addEventListener('input', () => allFiles.length && render()));
$('clean').addEventListener('change', () => allFiles.length && render());

/* ── actions ────────────────────────────────────────────────────────────── */

function setStatus(text, tone) {
  const el = $('status');
  el.textContent = text;
  if (tone) el.dataset.tone = tone; else delete el.dataset.tone;
}

$('reset').addEventListener('click', () => {
  allFiles = [];
  files = [];
  fileInput.value = '';
  const panel = $('panel');
  panel.dataset.shown = 'false';
  setTimeout(() => { panel.hidden = true; }, 160);   // exit tier
  setStatus('');
});

$('go').addEventListener('click', async () => {
  const names = newNames();
  const prefix = $('prefix').value.trim() || 'renamed';
  const root = $('folder').checked ? prefix + '/' : '';

  const zip = new JSZip();
  files.forEach((f, i) => zip.file(root + names[i], f.blob));

  const bar = $('progress'), fill = bar.querySelector('i');
  $('go').disabled = true;
  bar.dataset.on = 'true';
  setStatus('Zipping…');

  try {
    const blob = await zip.generateAsync(
      { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 1 } },
      meta => { fill.style.transform = `scaleX(${meta.percent / 100})`; }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = prefix + '.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    setStatus(`Done — ${files.length} files, ${mb(blob.size)}`, 'ok');
  } catch (err) {
    setStatus('Zip failed: ' + err.message + ' — try a smaller batch.', 'bad');
  }

  bar.dataset.on = 'false';
  fill.style.transform = 'scaleX(0)';
  $('go').disabled = false;
});
