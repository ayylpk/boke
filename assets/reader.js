(() => {
  const form = document.querySelector('#filters');
  if (form) {
    const entries = JSON.parse(document.getElementById('index').textContent);
    const rows = new Map([...document.querySelectorAll('[data-post]')].map(el=>[el.dataset.post,el]));
    const filters = ['category','level','type'];
    const match = document.querySelector('#matches');
    const params = new URLSearchParams(location.search);
    for (const field of form.elements) {
      if (params.has(field.name)) field.value = params.get(field.name);
      if (field.tagName==='SELECT' && field.selectedIndex < 0) field.selectedIndex = 0;
    }
    const search = document.getElementById('search');
    if (location.hash==='#search') search.focus();
    function apply() {
      const values = Object.fromEntries(new FormData(form));
      const terms = values.q.trim().toLowerCase().split(/\s+/);
      let count = 0;
      for (const entry of entries) {
        const show = filters.every(k=> !values[k] || (k==='category' ? (values[k]===entry.category || values[k]===entry.parent) : values[k]===entry[k]))
          && (!values.tag || entry.tags.includes(values.tag)) && terms.every(term=>entry.words.includes(term));
        rows.get(entry.slug).hidden = !show;
        if (show) count++;
      }
      match.textContent = `共 ${count} 篇`;
      document.querySelector('.empty').hidden = count!==0;
      const next = new URL(location.href);
      next.search = new URLSearchParams(Object.entries(values).filter(([,v])=>v)).toString();
      try { history.replaceState(null,'',next); } catch {}
    }
    form.addEventListener('input',apply);
    form.onsubmit = event=>{event.preventDefault();apply();};
    document.querySelector('.reset').onclick = () => { form.reset(); apply(); search.focus(); };
    apply();
    addEventListener('pageshow',apply);
  }
  for (const button of document.querySelectorAll('.snippet button')) {
    button.onclick = async () => {
      const code = button.closest('.snippet').querySelector('code');
      try {
        await navigator.clipboard.writeText(code.textContent);
        button.textContent = '已复制';
      } catch {
        const range = document.createRange();
        range.selectNodeContents(code);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        button.textContent = '已选中，请手动复制';
      }
      setTimeout(()=>button.textContent='复制代码',2200);
    };
  }
  const toc = document.querySelector('.toc');
  if (toc) {
    const links = [...toc.querySelectorAll('a')];
    const headings = links.map(link=>document.getElementById(link.hash.slice(1)));
    const compact = matchMedia('(max-width:900px)');
    const fit = () => { toc.open = !compact.matches; };
    fit();
    compact.addEventListener('change',fit);
    toc.addEventListener('click',event=>{
      if (compact.matches && event.target.closest('a')) toc.open = false;
    });
    function update() {
      const index = Math.max(0,headings.findLastIndex(h=>h.getBoundingClientRect().top<100));
      links.forEach((a,i)=>i===index?a.setAttribute('aria-current','location'):a.removeAttribute('aria-current'));
    }
    update();
    toc.addEventListener("toggle",update);
    window.addEventListener('scroll',update,{passive:true});
  }
  const hina = document.querySelector('#hina-dialog');
  if (hina) {
    document.querySelectorAll('.hina-trigger,.hina-watch,.article-seal').forEach(button=>{
      button.addEventListener('click',()=>hina.showModal());
    });
    hina.addEventListener('click',event=>{if(event.target===hina)hina.close();});
  }
})();
