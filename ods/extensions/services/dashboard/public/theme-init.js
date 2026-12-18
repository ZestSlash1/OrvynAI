// Prevent a flash of the wrong theme: runs synchronously in <head>, before
// React and before first paint. Kept as a same-origin file because the
// dashboard CSP (script-src 'self' ...) blocks inline scripts.
(function () {
  try {
    var mode = localStorage.getItem('orvyn-color-mode');
    if (mode !== 'alabaster' && mode !== 'obsidian') mode = 'obsidian';
    document.documentElement.setAttribute('data-theme', mode);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'obsidian');
  }
})();