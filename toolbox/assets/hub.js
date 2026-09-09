import { createFluidHover } from './fluid-hover.js';
import { initTheme } from './theme.js';

initTheme();

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));

const ARROW = `<svg class="arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;

function card(t) {
  const live = t.status !== 'soon';
  const tags = (t.tags || []).map(x => `<span class="tag">${esc(x)}</span>`).join('');
  const wip = live ? '' : '<span class="tag wip">Coming soon</span>';
  const inner =
    `<div class="row">
       <span class="glyph" aria-hidden="true">${esc(t.glyph || '·')}</span>
       <h3>${esc(t.name)}</h3>
       ${live ? ARROW : ''}
     </div>
     <p>${esc(t.description || '')}</p>
     ${tags || wip ? `<div class="tags">${tags}${wip}</div>` : ''}`;

  return live
    ? `<a class="tool-card" data-fluid-item href="${esc(t.path)}">${inner}</a>`
    : `<div class="tool-card soon">${inner}</div>`;
}

const grid = document.getElementById('grid');

try {
  const res = await fetch('tools.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`tools.json returned ${res.status}`);
  const data = await res.json();
  const tools = data.tools || [];

  if (!tools.length) {
    grid.innerHTML = `<p class="empty">No tools listed yet. Add one to <code>tools.json</code>.</p>`;
  } else {
    grid.innerHTML = tools.map(card).join('');
    document.getElementById('count').textContent =
      `${tools.filter(t => t.status !== 'soon').length} live`;
    // xy axis: this is a grid, so the nearest center is a 2-D question.
    createFluidHover(grid, { axis: 'xy', gapClick: true });
  }
} catch (err) {
  grid.innerHTML =
    `<p class="empty">Couldn't load the tool list — ${esc(err.message)}.<br>
     If you opened this as a file, serve it over HTTP instead.</p>`;
}
