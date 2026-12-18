import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.mjs';

const preview = process.argv.includes('--preview');
const host = !preview && process.env.HOST === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
const port = Number(process.env.PORT || 8766);
const root = new URL('../dist/',import.meta.url);
const data = new URL('../.data/',import.meta.url);
await mkdir(data,{recursive:true});
const dbPath = fileURLToPath(new URL(preview?'preview.sqlite':'stats.sqlite',data));
const server = await createApp({root,dbPath,password:process.env.STATS_PASSWORD,preview});
server.listen(port,host,()=>{
  console.log(`栈边札记 http://${host}:${port}/`);
  console.log('统计 /stats '+(preview?'仅本机预览，数据与正式环境隔离':'请通过 HTTPS 登录'));
});
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close());
