import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { readFile, readdir, mkdir, mkdtemp, writeFile, unlink, rmdir, access } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { openStats } from '../server/stats.mjs';
import { createApp } from '../server/app.mjs';
import { categories, loadPosts, inCategory } from '../scripts/content.mjs';

const root = new URL('../dist/',import.meta.url);
const read = name=>readFile(new URL(name,root),'utf8');
const posts = await loadPosts(new URL('../content/',import.meta.url));
const password = randomBytes(26).toString('hex');
async function serve(t,options={}) {
  const server = await createApp({root,dbPath:':memory:',password,...options});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(done=>server.close(done)));
  return (path,opt)=>fetch('http://127.0.0.1:'+server.address().port+path,opt);
}

test('封面、所有站内链接和目录锚点都有效', async()=>{
  const paths = (await readdir(root,{recursive:true})).filter(f=>f.endsWith('.html')).map(f=>f.replaceAll('\\','/'));
  assert.ok((await read('index.html')).includes('<h1>栈边札记</h1>'));
  for (const path of paths) {
    const page = await read(path);
    assert.equal((page.match(/<h1>/g)||[]).length,1,path);
    for (const [,href] of page.matchAll(/(?:href|src)="([^"]*)"/g)) {
      const link = new URL(href,'http://blog.test/'+path);
      if (link.origin!=='http://blog.test') continue;
      const target = decodeURIComponent(link.pathname.slice(1)) || 'index.html';
      await access(new URL(target,root));
      if (link.hash) assert.ok((await read(target)).includes('id="'+link.hash.slice(1)+'"'),path+' '+href);
    }
  }
});
test('文章、检索索引、RSS 与站点地图同步生成',async()=>{
  const index = await read('articles.html'), rss = await read('rss.xml'), xml = await read('sitemap.xml');
  const data = JSON.parse(index.match(/id="index">(.+?)<\/script>/)[1]);
  assert.equal(data.length,posts.length);
  assert.deepEqual((await readdir(new URL('posts/',root))).filter(f=>f.endsWith('.html')).sort(),
    posts.map(p=>p.slug+'.html').sort());
  if (!posts.length) {
    assert.match(index,/暂无文章/);
    assert.doesNotMatch(xml,/\/posts\//);
  }
  assert.equal((rss.match(/<item>/g)||[]).length,posts.length);
  assert.doesNotMatch(xml,/\/stats|\/404\.html/);
  for (const p of posts) {
    const link = '/' + encodeURI(p.url);
    assert.ok(xml.includes(link));
    assert.ok(rss.includes(link));
    assert.ok(index.includes('href="'+p.url+'"'));
    assert.ok((await read('category-'+p.category+'.html')).includes('href="'+p.url+'"'));
    assert.ok(data.find(x=>x.slug===p.slug).words.includes(p.title.toLowerCase()));
    assert.equal((await read(p.url)).includes(p.body),true);
  }
});
test('分类按最近更新展示，不生成学习路线，并提供日奈彩蛋',async()=>{
  const catalog=await read('knowledge.html');
  assert.match(catalog,/文章分类/);
  assert.doesNotMatch(catalog,/学习路线|学习顺序|按学习顺序/);
  assert.ok(catalog.includes('category-python.html'));
  assert.doesNotMatch(catalog,/category-tile|category-grid/);
  for (const key of ['',...Object.keys(categories)]) {
    const page=key ? await read('category-'+key+'.html') : catalog;
    const nav=page.match(/<nav aria-label="文章分类">([\s\S]*?)<\/nav>/)[1];
    assert.equal((nav.match(/aria-current="page"/g)||[]).length,1);
    assert.ok(nav.includes('href="'+(key?'category-'+key+'.html':'knowledge.html')+'" aria-current="page"'));
    const expected = posts.filter(p=>!key||inCategory(p.category,key)).map(p=>p.slug);
    assert.deepEqual([...page.matchAll(/data-post="([^"]+)"/g)].map(m=>m[1]),expected);
    assert.equal(page.includes('暂无文章'),expected.length===0);
    assert.ok(page.includes('articles.html'+(key?'?category='+key:'')+'#search'));
  }
  assert.ok((await read('about.html')).includes('辛苦了，老师。'));
  assert.ok((await read('about.html')).includes('hina-trigger'));
  assert.ok((await read('category-python.html')).includes('<h1>Python</h1>'));
});
test('所有内页有日奈印记，分类与文章页使用独立视觉层级',async()=>{
  const paths=(await readdir(root,{recursive:true})).filter(p=>p.endsWith('.html')&&p!=='index.html');
  for(const path of paths) assert.match(await read(path),/class="hina-watch"/,path);
  assert.match(await read('knowledge.html'),/class="archive-hero"/);
  assert.match(await read('knowledge.html'),/class="sidebar"/);
  assert.match(await read('knowledge.html'),/class="campus"/);
  for (const p of posts) {
    const page=await read(p.url);
    assert.match(page,/class="article-seal"/);
    assert.equal(page.includes('<details class="toc" open>'),p.toc.length>0);
    assert.equal((page.match(/id="hina-dialog"/g)||[]).length,1);
  }
  assert.match(await read('assets/hina-sigil.svg'),/<svg/);
  assert.match(await read('styles.css'),/prefers-reduced-motion/);
});
test('草稿不进入内容列表，错误元数据构建失败',async t=>{
  await mkdir(new URL('../work/',root),{recursive:true});
  const dir = pathToFileURL((await mkdtemp(new URL('../work/notes-',root)))+'/');
  const article = new URL('draft.md',dir);
  t.after(async()=>{await unlink(article);await rmdir(dir);});
  const template = await readFile(new URL('../templates/post.md',root),'utf8');
  await writeFile(article,template);
  assert.equal((await loadPosts(dir)).length,0);
  await writeFile(article,template.replace('draft: true','draft: false'));
  const [published] = await loadPosts(dir);
  assert.equal(published.url,'posts/draft.html');
  assert.equal(published.toc.length,1);
  assert.doesNotMatch(published.body,/AI 写作提示词/);
  assert.doesNotMatch(published.text,/AI 写作提示词/);
  await writeFile(article,'---\nlevel: 未知\n---\ninvalid');
  await assert.rejects(loadPosts(dir),/请检查/);
});
test('四季映射覆盖全部月份', async()=>{
  const theme = await read('theme.js');
  const expected = 'winter winter spring spring spring summer summer summer autumn autumn autumn winter'.split(' ');
  for (const [i,name] of expected.entries()) {
    const dataset = {};
    runInNewContext(theme,{
      document:{documentElement:{dataset},querySelectorAll:()=>[],addEventListener(){}},
      window:{addEventListener(){}},matchMedia:()=>({matches:false}),setInterval(){},
      Date:class {getMonth(){return i;}}
    });
    assert.equal(dataset.season,name);
  }
});
test('SQLite 按上海日期聚合，关闭重开仍保留，窗口之外的数据不计入',async t=>{
  await mkdir(new URL('../work/',root),{recursive:true});
  const path = fileURLToPath(new URL('../work/'+randomBytes(10).toString('hex')+'.sqlite',root));
  t.after(()=>unlink(path));
  const now = Date.parse('2026-12-15T16:00:00Z');
  const db = openStats(path);
  db.record('/',now-1);
  db.record('/knowledge.html',now);
  db.record('/knowledge.html',now+1000);
  db.record('/old.html',now-8*86400000);
  db.close();
  const saved = openStats(path);
  try {
    const r = saved.report(7,now);
    assert.equal(r.series.length,7);
    assert.equal(r.series.at(-1).day,'2026-12-16');
    assert.equal(r.today,2);
    assert.equal(r.total,3);
    assert.equal(saved.report(30,now).total,4);
  } finally { saved.close(); }
});
test('生产模式缺少密码时拒绝启动，后台要求认证',async t=>{
  await assert.rejects(createApp({root,dbPath:':memory:'}),/STATS_PASSWORD/);
  const get = await serve(t);
  const res = await get('/stats');
  assert.equal(res.status,401);
  assert.ok(res.headers.has('www-authenticate'));
  assert.equal((await get('/stats/',{headers:{authorization:'Basic xxxx'}})).status,401);
  const admin = await get('/stats?days=90',{headers:{authorization:'Basic '+Buffer.from('admin:'+password).toString('base64')}});
  assert.equal(admin.status,200);
  assert.match(await admin.text(),/近90天浏览/);
  assert.equal(admin.headers.get('cache-control'),'no-store');
});
test('只计算公开页面浏览，忽略静态资源、后台、404、预取和已知爬虫',async t=>{
  const get = await serve(t,{preview:true});
  for (const path of ['/.env','/.data/preview.sqlite','/README.md','/404.html','/content/stack.md']) {
    assert.equal((await get(path)).status,404);
  }
  const article = posts[0] ? '/'+posts[0].url : '/knowledge.html';
  for (const path of ['/','/index.html','/articles.html?q=private-keyword',article,'/styles.css','/stats','/rss.xml']) {
    assert.equal((await get(path)).status,200,path);
  }
  await get('/',{method:'HEAD'});
  await get('/',{headers:{purpose:'prefetch'}});
  await get('/',{headers:{'user-agent':'ExampleBot'}});
  const rendered = await (await get('/stats?days=30')).text();
  assert.match(rendered,/今日浏览<strong>4</);
  assert.ok(rendered.includes('其中，文章浏览<strong>'+(posts.length ? 1 : 0)+'</strong>'));
  assert.match(rendered,/封面<\/span><b>2</);
  assert.doesNotMatch(rendered,/private-keyword/);
});
