/* ============================================================================
   fluid-hover.js
   A vanilla port of Fluid Functionalism's `useFluidHover` + FluidHoverHighlight.
   (MIT © Micka Touillaud — github.com/mickadesign/fluid-functionalism)

   One highlight per list. The item whose center is nearest the cursor wins,
   and a single absolutely positioned overlay travels to that item's rect.

   Rules carried over from the original:
   - A containing item always wins; otherwise the nearest center does. The
     cursor in a gap, in the container padding, or past the last row still lands.
   - One overlay per list, travelling on `transform` so the per-frame work stays
     on the compositor. Width/height are layout values but only change when the
     target rect's size does.
   - The pointer session increments on mouseenter, so the highlight fades in at
     the nearest row instead of sliding over from where it was last.
   - Rects are measured with offset* (transform-proof) one frame after
     registration; the overlay stays hidden until measured, so it never
     animates from a rect a later pass corrects.
   - A gap click routes to the lit row, so what is lit is what a click hits.
   - Reduced motion drops the travel and keeps the fade.
============================================================================ */

export function pickNearest(rects, x, y, axis) {
  if (!rects.length) return -1;

  // A containing item always wins.
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (!r) continue;
    if (x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height) return i;
  }

  // Otherwise the nearest center on the tracked axis.
  let best = -1, bestDist = Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (!r) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let d;
    if (axis === 'x') d = Math.abs(x - cx);
    else if (axis === 'xy') d = Math.hypot(x - cx, y - cy);
    else d = Math.abs(y - cy);
    if (d < bestDist) { bestDist = d; best = i; }
  }
  return best;
}

export function createFluidHover(container, options = {}) {
  const {
    axis = 'y',
    itemSelector = '[data-fluid-item]',
    gapClick = true,
    highlightClass = 'fluid-highlight',
    isItemDisabled = el => el.hasAttribute('data-disabled'),
  } = options;

  const highlight = document.createElement('div');
  highlight.className = highlightClass;
  highlight.setAttribute('aria-hidden', 'true');
  container.prepend(highlight);

  let items = [], rects = [], measured = false, index = -1, session = 0;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  function measure() {
    items = [...container.querySelectorAll(itemSelector)].filter(el => !isItemDisabled(el));
    // offset* is transform-proof: a travelling overlay elsewhere on the page
    // cannot skew these numbers the way getBoundingClientRect would.
    rects = items.map(el => ({
      left: el.offsetLeft, top: el.offsetTop,
      width: el.offsetWidth, height: el.offsetHeight,
    }));
    measured = rects.length > 0;
  }

  // Coalesce measurement passes into one frame.
  let queued = false;
  function remeasure() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; measure(); if (index >= 0) place(index, true); });
  }

  function place(i, snap) {
    const r = rects[i];
    if (!r) return;
    // Snap (no travel) when only a reflow moved the rows, on the first paint of
    // a fresh pointer session, or under reduced motion.
    highlight.dataset.snap = snap || reduced.matches ? 'true' : 'false';
    highlight.style.width = r.width + 'px';
    highlight.style.height = r.height + 'px';
    highlight.style.transform = `translate(${r.left}px, ${r.top}px)`;
  }

  function onMove(e) {
    if (!measured) { measure(); if (!measured) return; }
    const box = container.getBoundingClientRect();
    const x = e.clientX - box.left + container.scrollLeft;
    const y = e.clientY - box.top + container.scrollTop;
    const next = pickNearest(rects, x, y, axis);
    if (next < 0) return;
    const fresh = highlight.dataset.visible !== 'true';
    if (next !== index || fresh) {
      index = next;
      place(index, fresh);           // fade in at the nearest row, don't slide in
      highlight.dataset.visible = 'true';
    }
  }

  function onEnter() {
    session++;                        // a new pointer session starts unanchored
    highlight.dataset.visible = 'false';
    index = -1;
    remeasure();
  }

  function onLeave() {
    highlight.dataset.visible = 'false';
    index = -1;
  }

  function onClick(e) {
    if (!gapClick || index < 0) return;
    // Only route clicks that landed on the container itself — a click inside a
    // row, or on a control between rows, is left alone.
    if (e.target !== container && e.target.closest(itemSelector)) return;
    const el = items[index];
    if (!el) return;
    const activator = el.querySelector('a,button') || el;
    if (activator !== e.target) activator.click();
  }

  container.addEventListener('mouseenter', onEnter);
  container.addEventListener('mousemove', onMove);
  container.addEventListener('mouseleave', onLeave);
  container.addEventListener('click', onClick);
  container.addEventListener('scroll', remeasure, { passive: true });

  const ro = new ResizeObserver(remeasure);
  ro.observe(container);

  measure();

  return {
    remeasure,
    get index() { return index; },
    get session() { return session; },
    destroy() {
      ro.disconnect();
      container.removeEventListener('mouseenter', onEnter);
      container.removeEventListener('mousemove', onMove);
      container.removeEventListener('mouseleave', onLeave);
      container.removeEventListener('click', onClick);
      container.removeEventListener('scroll', remeasure);
      highlight.remove();
    },
  };
}
