import { cp, mkdir, readFile, writeFile, readdir, unlink } from 'node:fs/promises';
import { categories, levels, kinds, loadPosts, escape as e } from './content.mjs';

const root = new URL('../',import.meta.url);
const out = new URL('dist/',root);
const file = (path, data) => writeFile(new URL(path,out),data.trim()+'\n');
const site = new URL(process.env.SITE_URL || 'http://127.0.0.1:'+(process.env.PORT || 8766));
if (site.username || site.password || site.href !== site.origin+'/' || !/^https?:$/.test(site.protocol)) {
  throw Error('SITE_URL 应为站点根地址');
}
const url = path => new URL(path,site).href;
const posts = await loadPosts(new URL('content/',root));
if (!posts.length) throw Error('至少需要一篇已发布文章');
const tracks = Object.keys(categories).filter(key=>posts.some(p=>p.category===key));
const track = key => posts.filter(p=>p.category===key);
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
  const links = {'knowledge.html':'分类','articles.html':'文章','about.html':'关于'};
  const active = archive(path) ? 'knowledge.html' : isPost ? 'articles.html' : path;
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
  <link rel="stylesheet" href="${base}styles.css">
  <script src="${base}assets/reader.js" defer></script>
</head>
<body>
<header class="bar frame">
  <a class="brand" href="${base}index.html"><img width="32" height="32" src="${base}assets/mark.svg" alt="">栈边札记</a><span class="hina-watch" title="日奈的风纪委员会印记"><img src="${base}assets/hina-sigil.svg" alt=""><span>GEHENNA / ON DUTY</span></span>
  <nav aria-label="主导航">${Object.entries(links).map(([href,label])=>`<a href="${base+href}" ${href===active?'aria-current="page"':''}>${label}</a>`).join('')}</nav>
  <div class="tools"><select class="season" aria-label="季节主题">${choices({auto:'自动',spring:'春',summer:'夏',autumn:'秋',winter:'冬'})}</select><button class="icon mode" aria-label="切换深色模式"></button></div>
</header>
<main class="inner frame ${cls}">${main}</main>
<footer class="frame footer"><span>© 2026 栈边札记</span><nav aria-label="页脚"><a href="${base}index.html">封面</a><a href="${base}rss.xml">RSS</a><a href="${project}">GitHub</a></nav></footer>
${extra}
</body>
</html>`);
}
const intro = (title,desc,action='') => `<section class="intro"><div><h1>${title}</h1><p>${desc}</p></div>${action}</section>`;
function row(p,i,ordered=false) {
  return `<a class="row" data-category="${p.category}" data-post="${p.slug}" href="${p.url}">${ordered?`<span class="num">${String(i+1).padStart(2,'0')}</span>`:''}
    <div class="body"><div class="meta">${categories[p.category]} · ${p.level} · ${p.type} · ${p.minutes} 分钟</div>
    <h3>${e(p.title)}</h3><p>${e(p.summary)}</p></div><time datetime="${p.date}">${p.date}</time><span class="arrow" aria-hidden="true">→</span></a>`;
}
const rows = (list,ordered=false) => list.map((p,i)=>row(p,i,ordered)).join('');
function library(key) {
  const list = key ? track(key) : posts;
  const title = key ? categories[key] : '按分类阅读';
  const desc = key ? `${list.length} 篇文章，最近更新于 ${list[0]?.date || '稍后'}。` : '计算机基础、编程语言与技术实践，按分类慢慢逛。';
  const feature = list[0];
  const glyphs = {'computer-basics':'⌘',c:'C',java:'J',python:'Py',algorithms:'⌁',stack:'{ }',projects:'✳'};
  const tiles = tracks.map(category=>{
    const sample=track(category)[0];
    return `<a class="category-tile" data-category="${category}" href="category-${category}.html"><span class="tile-top"><i>${glyphs[category]}</i><small>${String(track(category).length).padStart(2,'0')} 篇</small></span><strong>${e(categories[category])}</strong><span>${e(sample?.summary||'正在整理中')}</span><b>浏览这个分类　↗</b></a>`;
  }).join('');
  if (!key) return page('knowledge.html',title,desc,
    `<section class="archive-hero"><div class="hero-copy"><div class="hero-kicker"><img src="assets/hina-sigil.svg" alt=""><span>GEHENNA FIELD NOTES</span><i></i><span>${tracks.length} CATEGORIES</span></div><h1>按分类阅读</h1><p>${e(desc)}</p><a class="hero-link" href="articles.html#search">找一篇想读的文章 <span>↗</span></a></div><div class="hero-art" aria-hidden="true"><div class="halo-orbit"><span>H</span><i>✦</i><b>✧</b></div><small>HINA'S<br>QUIET HOUR</small></div></section>
    <section class="category-grid" aria-label="选择文章分类">${tiles}</section>
    <section class="recent-shelf"><div class="section-top"><div><span class="section-eyebrow">刚整理好的笔记</span><h2>最近更新</h2></div><a href="articles.html">搜索全部文章 →</a></div>${rows(posts.slice(0,7))}</section>`);
  return page(key?'category-'+key+'.html':'knowledge.html',title,desc,
    `<section class="archive-hero" data-category="${key}"><div class="hero-copy"><div class="hero-kicker"><img src="assets/hina-sigil.svg" alt=""><span>GEHENNA FIELD NOTES</span><i></i><span>${list.length} ENTRIES</span></div><h1>${e(title)}</h1><p>${e(desc)}</p><a class="hero-link" href="articles.html#search">搜索这个分类 <span>↗</span></a></div><div class="hero-art" aria-hidden="true"><div class="halo-orbit"><span>${glyphs[key]||'H'}</span><i>✦</i><b>✧</b></div><small>HINA'S<br>QUIET HOUR</small></div></section>`+
    `<div class="library"><aside class="sidebar"><h2>文章分类</h2><nav aria-label="文章分类">
      ${tracks.map(k=>`<a data-category="${k}" href="category-${k}.html" ${key===k?'aria-current="page"':''}><i>${glyphs[k]}</i><span>${categories[k]}</span><b>${track(k).length}</b></a>`).join('')}
    </nav></aside>
    <section class="article-shelf"><div class="section-top"><div><span class="section-eyebrow">${e(categories[key])} · ${list.length} 篇</span><h2>${e(categories[key])}文章</h2></div><a href="articles.html?category=${key}">筛选本栏 →</a></div>
      ${feature?`<a class="featured-post" data-category="${feature.category}" href="${feature.url}"><span class="featured-art" aria-hidden="true"><img src="assets/hina-sigil.svg" alt=""><i>✦</i></span><span class="featured-copy"><small>本栏新近更新 · ${feature.date}</small><strong>${e(feature.title)}</strong><span>${e(feature.summary)}</span><b>开始阅读　↗</b></span></a>`:''}
      ${rows(list.slice(1))}</section></div>`);
}
function post(p) {
  const series = track(p.category), i = series.indexOf(p);
  const link = (target,label) => target ? `<a href="../${target.url}"><small>${label}</small>${e(target.title)}</a>` :
    `<a href="../category-${p.category}.html">${categories[p.category]}分类</a>`;
  const tags = p.tags.map(t=>`<a href="../articles.html?tag=${encodeURIComponent(t)}">#${e(t)}</a>`).join('');
  return page(p.url,p.title,p.summary,`<article class="article-page" data-category="${p.category}">
    <div class="crumb"><a href="../knowledge.html">文章分类</a> / <a href="../category-${p.category}.html">${categories[p.category]}</a><span class="crumb-sigil"><img src="../assets/hina-sigil.svg" alt="">GEHENNA FIELD LOG</span></div>
    <div class="article-heading"><div><span class="article-kicker">${categories[p.category]}　/　${p.type}</span><h1>${e(p.title)}</h1><p class="lede">${e(p.summary)}</p></div><div class="article-seal" aria-hidden="true"><img src="../assets/hina-sigil.svg" alt=""><span>静心<br>读一页</span></div></div>
    <div class="meta"><span class="article-category-chip" data-category="${p.category}">${e(categories[p.category])}</span><span>${p.level} · ${p.type}</span><time>${p.date}</time><span>约 ${p.minutes} 分钟</span>${tags}</div>
    <div class="prose">${p.body}</div>
    <nav class="pager" aria-label="继续阅读">${link(series[i-1],'← 上一篇')}${series[i+1]?link(series[i+1],'下一篇 →'):'<a href="../articles.html">全部文章 →</a>'}</nav>
  </article>${p.toc.length?`<details class="toc" open><summary>本文目录</summary>${p.toc.map(t=>`<a href="#${t.id}">${e(t.label)}</a>`).join('')}</details>`:''}`,'reader');
}
await mkdir(new URL('posts/',out),{recursive:true});
for (const dir of ['assets','styles.css','theme.js']) await cp(new URL(dir,root),new URL(dir,out),{recursive:true});
const cover = (await readFile(new URL('index.html',root),'utf8')).replace('dist/knowledge.html','knowledge.html').replace('</head>',metadata('index.html')+'</head>');
await file('index.html',cover);
for (const key of ['',...tracks]) await library(key);
for (const p of posts) await post(p);
const tags = [...new Set(posts.flatMap(p=>p.tags))].sort();
const index = posts.map(({slug,category,level,type,tags,text,title,summary})=>({
  slug,category,level,type,tags,words:[title,summary,categories[category],level,type,...tags,text].join(' ').toLowerCase()
}));
await page('articles.html','全部文章','搜索标题、标签和正文。',
  intro('全部文章','在标题、标签和正文里搜索，也可以组合筛选。')+
  `<form id="filters" class="filters" role="search" action="articles.html">
    <input id="search" name="q" aria-label="搜索文章" type="search" placeholder="搜索文章或代码">
    ${[['category','领域',Object.fromEntries(tracks.map(k=>[k,categories[k]]))],['level','阶段',asMap(levels.filter(l=>posts.some(p=>p.level===l)))],['type','类型',asMap(kinds.filter(l=>posts.some(p=>p.type===l)))],['tag','标签',asMap(tags)]].map(([k,label,opts])=>`<select name="${k}" aria-label="${label}"><option value="">全部${label}</option>${choices(opts)}</select>`).join('')}
  </form><div class="count"><span id="matches" role="status">共 ${posts.length} 篇</span><button class="reset">清除筛选</button></div>
  <p class="empty" hidden>没找到匹配的文章。试试缩短关键词，或清除筛选。</p>
  <section aria-label="搜索结果">${rows(posts)}</section>`,'content',`<script type="application/json" id="index">${escapeJSON(index)}</script>`);
await page('about.html','关于','栈边札记的内容与阅读方式。',`<article class="prose">
  <h1>关于栈边札记</h1><p>这里收着我的计算机课程笔记和编程练习。有些问题很小，比如一个中文字符要占几个字节。有些问题得写段程序，才能看清到底发生了什么。</p>
  <h2>怎么读</h2><p>可以从<a href="knowledge.html">文章分类</a>里挑感兴趣的主题，也可以在<a href="articles.html">文章索引</a>里按标题、标签和正文搜索。代码里的函数名也能搜到。</p>
  <h2>更新与隐私</h2><p>文章以 Markdown 保存，修改记录可以在 <a href="${project}">GitHub</a> 查看。也可以通过 <a href="rss.xml">RSS</a> 订阅更新。</p>
  <p>季节和深浅色偏好保存在你的浏览器里。本站的统计服务按天累计页面请求次数，只保存日期、页面路径和次数。它不设置跟踪 Cookie，也不保存搜索词。服务器的常规访问日志由部署环境单独管理。</p>
  <div class="hina-note"><span>风纪委员会 · 小小彩蛋</span><button type="button" class="hina-trigger" aria-haspopup="dialog" aria-controls="hina-dialog">敲一下这里</button></div>
  <dialog id="hina-dialog" class="hina-dialog"><form method="dialog"><button class="hina-close" aria-label="关闭">×</button></form><div class="hina-halo" aria-hidden="true">✦</div><p class="hina-kicker">GEHENNA · DISCIPLINARY COMMITTEE</p><h2>辛苦了，老师。</h2><p>忙里也要记得喝口茶。剩下的代码，明天再一起慢慢看吧。</p><small>—— 日奈</small></dialog></article>`,'narrow');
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
