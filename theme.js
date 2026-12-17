(() => {
  const root = document.documentElement;
  const keys = ['spring','summer','autumn','winter'];
  const labels = ['春','夏','秋','冬'];
  const paths = {
    spring: 'M12 7C7 -2 1 8 7 12C-2 17 8 23 12 17C17 25 24 16 17 12C25 7 16 0 12 7ZM14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
    summer: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
    autumn: 'M20 3C18 6 10 3 6 8c-4 5 0 11 5 11 7 0 10-7 9-16ZM3 22 15 10M9 16v-5m0 5h5',
    winter: 'M12 1v22M2.5 6.5l19 11m0-11-19 11M9 3l3 3 3-3M9 21l3-3 3 3M3 10l4-1-1-4m15 9-4 1 1 4M3 14l4 1-1 4m15-9-4-1 1-4',
    moon: 'M21 14A9.5 9.5 0 0 1 10 3 9.4 9.4 0 1 0 21 14Z'
  };
  const icon = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + paths[name] + '"/></svg>';
  function read(key) { try { return localStorage.getItem(key); } catch {} }
  function save(key, value) {
    try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key); } catch {}
  }
  let selected = 'auto';
  let mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const byDate = () => keys[Math.floor(((new Date().getMonth()+10)%12)/3)];
  function paint() {
    const season = selected === 'auto' ? byDate() : selected;
    root.dataset.season = season;
    root.dataset.mode = mode;
    document.querySelectorAll('[data-season-name]').forEach(el => el.textContent = season.toUpperCase());
    document.querySelectorAll('[data-glyph]').forEach(el => el.innerHTML = icon(season));
    document.querySelectorAll('.seasons button').forEach(el => {
      el.setAttribute('aria-pressed', String(el.value === selected));
      el.classList.toggle('current', el.value === season);
    });
    document.querySelectorAll('select.season').forEach(el => {
      el.value = selected;
      el.options[0].textContent = '自动 · ' + labels[keys.indexOf(season)];
    });
    document.querySelectorAll('.mode').forEach(el => {
      el.innerHTML = icon(mode === 'dark' ? 'summer' : 'moon');
      el.title = mode === 'dark' ? '切换浅色模式' : '切换深色模式';
      el.setAttribute('aria-label', el.title);
    });
  }
  function restore() {
    const stored = read('stackside-season');
    if (stored !== undefined) selected = keys.includes(stored) ? stored : 'auto';
    mode = read('stackside-mode') || mode;
    paint();
  }
  restore();
  function change(value) {
    selected = value;
    save('stackside-season', value === 'auto' ? null : value);
    paint();
  }
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.seasons').forEach(group => {
      for (const key of ['auto', ...keys]) {
        const button = document.createElement('button');
        button.value = key;
        button.innerHTML = key === 'auto' ? '自动' : icon(key) + labels[keys.indexOf(key)];
        button.onclick = () => change(key);
        group.append(button);
      }
    });
    document.querySelectorAll('select.season').forEach(el => el.onchange = () => change(el.value));
    document.querySelectorAll('.mode').forEach(el => el.onclick = () => {
      mode = mode === 'dark' ? 'light' : 'dark';
      save('stackside-mode', mode);
      paint();
    });
    paint();
  });
  window.addEventListener('pageshow', restore);
  window.addEventListener('storage', restore);
  const check = () => { if (selected === 'auto' && root.dataset.season !== byDate()) paint(); };
  window.addEventListener('focus', check);
  setInterval(check, 60000);
})();
