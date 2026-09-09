/* Shared theme toggle. Every page gets the same three-state control:
   light / system / dark, stored per browser. */

export function initTheme() {
  const stored = (() => {
    try { return localStorage.getItem('theme'); } catch { return null; }
  })();
  apply(stored === 'light' || stored === 'dark' ? stored : 'system');

  document.querySelectorAll('.theme-toggle button').forEach(b => {
    b.addEventListener('click', () => apply(b.dataset.theme));
  });
}

function apply(mode) {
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
