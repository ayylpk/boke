import { campus, icon, vignette } from './illustrations.mjs';
import { cp, mkdir, readFile, writeFile, readdir, unlink } from 'node:fs/promises';
import { categories, levels, kinds, loadPosts, escape as e, inCategory, parentCategory } from './content.mjs';

const root = new URL('../',import.meta.url);
const out = new URL('dist/',root);
const file = (path, data) => writeFile(new URL(path,out),data.trim()+'\n');
const site = new URL(process.env.SITE_URL || 'http://127.0.0.1:'+(process.env.PORT || 8766));
if (site.username || site.password || site.href !== site.origin+'/' || !/^https?:$/.test(site.protocol)) {
  throw Error('SITE_URL 应为站点根地址');
}
const url = path => new URL(path,site).href;
const posts = await loadPosts(new URL('content/',root));
const tracks = Object.keys(categories);
const track = key => posts.filter(p=>inCategory(p.category,key));
const pages = new Set(['index.html']);
const project = 'https://github.com/ayylpk/boke';
const choices = map => Object.entries(map).map(([v,label])=>`<option value="${e(v)}">${e(label)}</option>`).join('');
const asMap = list => Object.fromEntries(list.map(v=>[v,v]));
const archive = path => path==='knowledge.html' || path.startsWith('category-');
const escapeJSON = data => JSON.stringify(data).replace(/</g,'\\u003c');

function metadata(path) {
  return `<link rel="canonical" href="${e(url(path==='index.html'?'':path))}">
    <link rel="alternate" type="application/rss+xml" title="栈边札记" href="${e(url('rss.xml'))}">`;
}
async function page(path,title,description,main,cls='',extra='') {
  const isPost = path.startsWith('posts/');
  const base = isPost ? '../' : path==='404.html' ? '/' : '';
  const links = {'knowledge.html':'知识库','articles.html':'搜索','about.html':'关于'};
  const active = archive(path) || isPost ? 'knowledge.html' : path;
  if (path!=='404.html') pages.add(path);
  await file(path,`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${e(title)} · 栈边札记</title>
  <meta name="description" content="${e(description)}">
  <meta property="og:title" content="${e(title)}">
  <meta property="og:description" content="${e(description)}">
  <meta property="og:type" content="${isPost?'article':'website'}">
  ${path==='404.html'?'<meta name="robots" content="noindex">':metadata(path)}
  <link rel="icon" href="${base}assets/mark.svg">
  <script src="${base}theme.js"></script>
  <link rel="stylesheet" href="${base}styles.css?v=5">
  <script src="${base}assets/reader.js?v=4" defer></script>
</head>
<body>
<header class="bar frame">
  <a class="brand" href="${base}index.html"><img width="32" height="32" src="${base}assets/mark.svg" alt="">栈边札记</a>
  <nav aria-label="主导航">${Object.entries(links).map(([href,label])=>`<a href="${base+href}" ${href===active?'aria-current="page"':''}>${label}</a>`).join('')}</nav>
  <div class="tools"><button type="button" class="hina-watch" aria-label="日奈的便笺" title="日奈的便笺" aria-haspopup="dialog"><img src="${base}assets/hina-sigil.svg" alt=""></button><select class="season" aria-label="季节主题">${choices({auto:'自动',spring:'春',summer:'夏',autumn:'秋',winter:'冬'})}</select><button class="icon mode" aria-label="切换深色模式"></button></div>
</header>
<main class="inner frame ${cls}">${main}</main>
<footer class="frame footer"><span>© 2026 栈边札记</span><nav aria-label="页脚"><a href="${base}index.html">封面</a><a href="${base}rss.xml">RSS</a><a href="${project}">GitHub</a></nav></footer>
<dialog id="hina-dialog" class="hina-dialog" aria-labelledby="greeting">
  <form method="dialog"><button class="hina-close" aria-label="关闭">×</button></form>
  <img width="130" src="${base}assets/hina.svg" alt="空崎日奈">
  <h2 id="greeting">辛苦了，老师。</h2><p>忙里也要记得喝口茶。剩下的代码，明天再一起慢慢看吧。</p><small>—— 空崎日奈</small>
</dialog>
${extra}
</body>
</html>`);
}
const intro = (title,desc,action='') => `<section class="intro"><div><h1>${title}</h1><p>${desc}</p></div>${action}</section>`;
function row(p) {
  return `<a class="row" data-category="${p.category}" data-post="${p.slug}" href="${p.url}">
    <div class="body">
      <div class="meta"><span class="tag">${categories[p.category]}</span><span>${p.level} · ${p.type}</span></div>
      <h3>${e(p.title)}</h3><p>${e(p.summary)}</p>
      <div class="byline">${icon('date')}<time datetime="${p.date}">${p.date}</time>${icon('clock')}${p.minutes} 分钟</div>
    </div>
    <div class="sketch">${vignette(p)}</div>
  </a>`;
}
const rows = list => list.map(row).join('');
function library(key) {
  const list = key ? track(key) : posts;
  const parent = key ? parentCategory(key) : null;
  const title = categories[key] || '知识库';
  const description = key ? `${title} · ${list.length} 篇笔记` : `${tracks.length} 个分类 · ${posts.length} 篇笔记`;
  const links = ['',...tracks].map(k=>{
    const count = k ? track(k).length : posts.length;
    const sub = k && parentCategory(k) ? ' class="sub"' : '';
    return `<a${sub} data-category="${k || 'all'}" href="${k?'category-'+k+'.html':'knowledge.html'}" ${key===k?'aria-current="page"':''}>
      ${icon(k||'all')}<span>${categories[k]||'全部文章'}</span><b>${count}</b></a>`;
  }).join('');
  return page(key?'category-'+key+'.html':'knowledge.html',title,description,
    `<section class="archive-hero">
      ${campus}
      <div class="hero-copy">
        <div class="season-sign"><span data-glyph></span><span data-season-name></span></div>
        <h1>${title}</h1>
        <p>${key ? (parent?categories[parent]+' / ':'')+list.length+' 篇笔记' : description}</p>
      </div>
    </section>
    <div class="library">
      <aside class="sidebar">
        <div class="subjects"><h2>文章分类</h2><nav aria-label="文章分类">${links}</nav></div>
        <button class="hina-trigger memo" type="button" aria-haspopup="dialog" aria-label="读日奈的便笺">
          <img src="assets/hina.svg" alt=""><span>老师，<br>要休息一下吗？<small>— 日奈</small></span>
        </button>
      </aside>
      <section class="article-shelf">
        <div class="section-top"><h2>${icon('recent')}最近更新</h2>
          <a href="articles.html${key?'?category='+key:''}#search">${icon('search')}${key?'搜本分类':'搜索文章'}</a>
        </div>
        ${list.length ? rows(list) : '<p class="empty">暂无文章</p>'}
      </section>
    </div>`,'catalog');
}
function post(p) {
  const series = track(p.category), i = series.indexOf(p);
  const link = (target,label) => target ? `<a href="../${target.url}"><small>${label}</small>${e(target.title)}</a>` :
    `<a href="../category-${p.category}.html">${categories[p.category]}分类</a>`;
  const tags = p.tags.map(t=>`<a href="../articles.html?tag=${encodeURIComponent(t)}">#${e(t)}</a>`).join('');
  const parent = parentCategory(p.category);
  const trail = parent ? `<a href="../category-${parent}.html">${categories[parent]}</a> / ` : '';
  return page(p.url,p.title,p.summary,`<article class="article-page" data-category="${p.category}">
    <div class="crumb"><a href="../knowledge.html">知识库</a> / ${trail}<a href="../category-${p.category}.html">${categories[p.category]}</a>
      <button class="article-seal" type="button" aria-haspopup="dialog" aria-label="日奈的便笺"><img src="../assets/hina.svg" alt=""></button>
    </div>
    <h1>${e(p.title)}</h1>
    <p class="lede">${e(p.summary)}</p>
    <div class="meta"><span class="article-category-chip">${p.type}</span><span>${p.level}</span><time>${p.date}</time><span>约 ${p.minutes} 分钟</span>${tags}</div>
    <div class="prose">${p.body}</div>
    <nav class="pager" aria-label="继续阅读">${link(series[i-1],'← 上一篇')}${series[i+1]?link(series[i+1],'下一篇 →'):'<a href="../articles.html">全部文章 →</a>'}</nav>
  </article>${p.toc.length?`<details class="toc" open><summary><span>本文目录</span></summary>${p.toc.map(t=>`<a href="#${t.id}">${e(t.label)}</a>`).join('')}</details>`:''}`,'reader');
}
await mkdir(new URL('posts/',out),{recursive:true});
for (const dir of ['assets','styles.css','theme.js']) await cp(new URL(dir,root),new URL(dir,out),{recursive:true});
const cover = (await readFile(new URL('index.html',root),'utf8')).replace('dist/knowledge.html','knowledge.html').replace('</head>',metadata('index.html')+'</head>');
await file('index.html',cover);
for (const key of ['',...tracks]) await library(key);
for (const p of posts) await post(p);
const tags = [...new Set(posts.flatMap(p=>p.tags))].sort();
const index = posts.map(({slug,category,level,type,tags,text,title,summary})=>({
  slug,category,parent:parentCategory(category)||'',level,type,tags,words:[title,summary,categories[category],level,type,...tags,text].join(' ').toLowerCase()
}));
await page('articles.html','全部文章','搜索标题、标签和正文。',
  intro('全部文章','搜索标题、标签、正文或代码。','<img class="mascot" src="assets/hina.svg" alt="">')+
  `<form id="filters" class="filters" role="search" action="articles.html">
    <input id="search" name="q" aria-label="搜索文章" type="search" placeholder="搜索文章或代码">
    ${[['category','领域',Object.fromEntries(tracks.map(k=>[k,parentCategory(k)?categories[parentCategory(k)]+' / '+categories[k]:categories[k]]))],['level','阶段',asMap(levels.filter(l=>posts.some(p=>p.level===l)))],['type','类型',asMap(kinds.filter(l=>posts.some(p=>p.type===l)))],['tag','标签',asMap(tags)]].map(([k,label,opts])=>`<select name="${k}" aria-label="${label}"><option value="">全部${label}</option>${choices(opts)}</select>`).join('')}
  </form><div class="count"><span id="matches" role="status">共 ${posts.length} 篇</span><button class="reset">清除筛选</button></div>
  ${posts.length ? '<p class="empty" hidden>没找到匹配的文章。试试缩短关键词，或清除筛选。</p>' : '<p class="empty">暂无文章</p>'}
  <section class="results" aria-label="搜索结果">${rows(posts)}</section>`,'content',`<script type="application/json" id="index">${escapeJSON(index)}</script>`);
await page('about.html','关于','栈边札记的文章分类、订阅与隐私说明。',`<article class="prose">
  <h1>关于栈边札记</h1><p>个人技术博客，涵盖计算机基础、C、Java、Python、数据结构与算法、技术栈和项目实践。</p>
  <p><a href="knowledge.html">文章分类</a> · <a href="articles.html">搜索文章</a> · <a href="rss.xml">RSS 订阅</a> · <a href="${project}">GitHub</a></p>
  <h2>隐私说明</h2>
  <p>季节和深浅色偏好保存在你的浏览器里。本站的统计服务按天累计页面请求次数，只保存日期、页面路径和次数。它不设置跟踪 Cookie，也不保存搜索词。服务器的常规访问日志由部署环境单独管理。</p>
  <div class="hina-note" id="hina"><span>风纪委员会 · 小小彩蛋</span><button type="button" class="hina-trigger about-note" aria-haspopup="dialog" aria-controls="hina-dialog">敲一下这里</button></div>
</article>`,'narrow');
await page('404.html','页面不存在','页面不存在',intro('找不到这一页','这篇文章可能改了名字。')+'<a href="/knowledge.html">返回知识库 →</a>','narrow');
await file('robots.txt','User-agent: *\nAllow: /\nDisallow: /stats\nSitemap: '+url('sitemap.xml'));
await file('sitemap.xml',`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...pages].map(p=>`<url><loc>${e(url(p==='index.html'?'':p))}</loc></url>`).join('\n')}</urlset>`);
await file('rss.xml',`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>栈边札记</title><link>${e(url(''))}</link><description>计算机基础与编程笔记</description><language>zh-CN</language>
${posts.map(p=>`<item><title>${e(p.title)}</title><link>${e(url(p.url))}</link><guid>${e(url(p.url))}</guid><pubDate>${new Date(p.date).toUTCString()}</pubDate><description>${e(p.summary)}</description></item>`).join('\n')}</channel></rss>`);
// Remove retired generated articles and subject pages on every successful build.
for (const prefix of ['','posts/']) {
  for (const name of await readdir(new URL(prefix,out))) {
    if ((prefix || name.startsWith('learn-') || name.startsWith('category-') || name==='projects.html') && /^[a-z0-9-]+\.html$/.test(name) && !pages.has(prefix+name)) {
      await unlink(new URL(prefix+name,out));
    }
  }
}
console.log(`栈边札记 · ${posts.length} 篇文章 · ${tracks.length} 个分类 · ${pages.size} 个页面 · ${site.origin}`);
