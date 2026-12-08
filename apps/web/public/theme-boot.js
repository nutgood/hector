(() => {
  let preference = 'system';
  try {
    const stored = window.localStorage.getItem('hector:theme');
    if (stored === 'light' || stored === 'dark') preference = stored;
  } catch {}
  const dark =
    preference === 'dark' || (preference === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.backgroundColor = dark ? '#000000' : '#fcfcfc';
})();
