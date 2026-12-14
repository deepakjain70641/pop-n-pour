// Print button on the posters (inline onclick is blocked by the site's security policy)
document.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => window.print()));
