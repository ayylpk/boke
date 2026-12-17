const escape = value => String(value).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

export function dashboard({series,pages,total,today}, titles, preview) {
  const n = series.length;
  const max = Math.max(...series.map(d=>d.total),1);
  const articles = pages.filter(p=>p.path.startsWith('/posts/'));
  const list = rows => rows.length ? rows.slice(0,10).map(({path,total})=>`<li><span>${escape(titles.get(path)||path)}</span><b>${total}</b></li>`).join('') : '<li>这段时间还没有浏览记录。</li>';
  return `<!doctype html><html lang="zh-CN"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex,nofollow"><title>访问统计 · 栈边札记</title>
    <link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/assets/report.css">
    <script src="/theme.js"></script></head><body>
    <header class="frame bar"><a class="brand" href="/"><img src="/assets/mark.svg" alt="">栈边札记</a>
    <div class="tools"><a href="/knowledge.html">知识库</a><button class="icon mode" aria-label="切换深色模式"></button></div></header>
    <main class="frame inner content">
      <div class="intro"><div><h1>访问统计</h1><p>${preview?'本机预览数据 · ':''}按北京时间统计，刷新页面会重新计数。</p></div>
        <nav aria-label="时间范围">${[7,30,90].map(i=>`<a href="?days=${i}" ${n===i?'aria-current="page"':''}>${i} 天</a>`).join('')}</nav>
      </div>
      <section class="metrics">${[['今日浏览',today],['近'+n+'天浏览',total],['其中，文章浏览',articles.reduce((sum,p)=>sum+p.total,0)]].map(([name,num])=>`<div>${name}<strong>${num}</strong></div>`).join('')}</section>
      <section class="panel"><h2>每日浏览</h2><div class="chart">${series.map(d=>`<div title="${d.day} · ${d.total} 次"><span style="height:${100*d.total/max}%"></span>${n===7?`<small>${d.total}</small>`:''}</div>`).join('')}</div>
      <div class="range"><span>${series[0].day}</span><span>${series.at(-1).day}</span></div>
      <details><summary>查看每日明细</summary><ol>${series.toReversed().map(d=>`<li>${d.day}<b>${d.total}</b></li>`).join('')}</ol></details></section>
      <div class="ranking"><section class="panel"><h2>热门文章</h2><ol>${list(articles)}</ol></section>
      <section class="panel"><h2>其他页面</h2><ol>${list(pages.filter(p=>!articles.includes(p)))}</ol></section></div>
      <p>仅统计成功返回的公开 HTML 页面。已排除常见爬虫、预取和统计后台，仍可能包含自动请求。这里显示浏览次数，不区分访客。</p>
    </main></body></html>`;
}
