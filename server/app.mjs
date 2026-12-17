import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { dashboard } from './dashboard.mjs';
import { openStats } from './stats.mjs';

const types = {'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml',
  '.xml':'application/xml','.txt':'text/plain','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg',
  '.webp':'image/webp','.avif':'image/avif','.gif':'image/gif','.woff2':'font/woff2'};
const digest = v=>createHash('sha256').update(v).digest();

export async function createApp({root,dbPath,password,preview=false}) {
  if (!preview && (!password || password.length<24)) throw Error('请在 .env 设置至少 24 位随机 STATS_PASSWORD。');
  const expected = digest('Basic '+Buffer.from('admin:'+password).toString('base64'));
  const titles = new Map();
  const publicFiles = new Map();
  async function collect(dir) {
    for (const entry of await readdir(new URL(dir,root),{withFileTypes:true})) {
      const path = dir+entry.name;
      if (entry.isDirectory() && (dir || ['posts','assets'].includes(path))) {
        await collect(path+'/');
        continue;
      }
      if (!entry.isFile() || entry.name.startsWith('.') || !Object.hasOwn(types,extname(path))) continue;
      const href = '/'+path;
      publicFiles.set(href,new URL(path,root));
      if (path.endsWith('.html')) {
        const html = await readFile(new URL(path,root),'utf8');
        titles.set(href,html.match(/<title>(.*?)<\/title>/)?.[1].split(' · ')[0] || path);
      }
    }
  }
  await collect('');
  if (!publicFiles.has('/index.html')) throw Error('请先执行 npm run build');
  titles.set('/','封面');
  const stats = openStats(dbPath);
  const server = createServer(async (req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('Cache-Control','no-store');
    function send(code,body,mime='text/plain') {
      res.writeHead(code,{'Content-Type':mime+'; charset=utf-8'});
      res.end(req.method==='HEAD'?undefined:body);
    }
    try {
      if (!['GET','HEAD'].includes(req.method)) return send(405,'Method not allowed');
      if (preview && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host || '')) return send(403,'仅限本机预览');
      const {pathname,searchParams} = new URL(req.url,'http://localhost');
      const path = decodeURIComponent(pathname);
      if (path==='/stats' || path==='/stats/') {
        res.setHeader('X-Robots-Tag','noindex, nofollow');
        if (!preview && !timingSafeEqual(expected,digest(req.headers.authorization || ''))) {
          res.setHeader('WWW-Authenticate','Basic realm="Stackside stats", charset="UTF-8"');
          return send(401,'请先登录统计后台');
        }
        const days = Number(searchParams.get('days'));
        return send(200,dashboard(stats.report([7,30,90].includes(days)?days:7),titles,preview),'text/html');
      }
      const key = path==='/'?'/index.html':path;
      const file = publicFiles.get(key);
      if (!file || key==='/404.html') return send(404,await readFile(publicFiles.get('/404.html')),'text/html');
      const bytes = await readFile(file);
      const html = key.endsWith('.html');
      res.setHeader('Cache-Control',html?'no-cache':'public, max-age=300');
      if (html && req.method==='GET' && !/bot|spider|crawler|slurp|preview/i.test(req.headers['user-agent']||'')
          && !/prefetch|prerender/i.test((req.headers['sec-purpose']||'')+(req.headers.purpose||''))) {
        try { stats.record(key==='/index.html'?'/':key); }
        catch (err) { console.error('统计写入失败',err.code); }
      }
      send(200,bytes,types[extname(key)]);
    } catch(err) {
      if (err instanceof URIError || err.code==='ERR_INVALID_URL') return send(400,'Bad request');
      console.error('请求处理失败',err.code);
      send(500,'暂时无法处理请求');
    }
  });
  server.once('close',()=>stats.close());
  return server;
}
