import { readFile, readdir } from 'node:fs/promises';
import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import { parse } from 'yaml';

export const categories = {
  'computer-basics': '计算机基础', c:'C 语言', java:'Java', python:'Python',
  algorithms:'数据结构与算法', ai:'AI 概念', stack:'技术栈', redis:'Redis', nginx:'Nginx', mysql:'MySQL', projects:'项目实践',
  books:'读书', 'yi-ri-wei-jian':'以日为鉴', other:'其他'
};
// 大类下按技术方向细分：父分类仍可有自己的文章，子分类各自有分类页
export const subcategories = { stack: ['redis', 'nginx', 'mysql'], books: ['yi-ri-wei-jian'] };
export const inCategory = (category, key) => category === key || (subcategories[key] || []).includes(category);
export const parentCategory = key => Object.keys(subcategories).find(parent => subcategories[parent].includes(key));
export const levels = ['入门','基础','进阶','实战'];
export const kinds = ['概念','教程','实验','排错','速查','复盘'];
export const escape = value => String(value).replace(/[&<>"']/g, ch => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[ch]);

const md = new MarkdownIt({html:false,linkify:false});
md.renderer.rules.fence = (tokens,i) => {
  const {info,content} = tokens[i];
  const lang = info.trim().split(/\s+/)[0] || 'text';
  const code = hljs.getLanguage(lang) ? hljs.highlight(content,{language:lang}).value : escape(content);
  return `<section class="snippet"><header>${escape(lang)}<button type="button">复制代码</button></header><pre tabindex="0"><code>${code}</code></pre></section>`;
};
export async function loadPosts(folder) {
  const result = [];
  for (const file of (await readdir(folder)).sort()) {
    if (!file.endsWith('.md')) continue;
    const slug = file.slice(0,-3);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) && !/^\d+\([^()\\/:*?"<>|]+\)_\d+[^\\/:*?"<>|]+$/.test(slug))
      throw Error('请使用小写英文短名或“分类序号(分类名)_篇序号标题”命名 '+file);
    const raw = (await readFile(new URL(file,folder),'utf8')).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!match) throw Error('缺少文章元数据 '+file);
    const [,front,source] = match;
    const item = parse(front,{maxAliasCount:0});
    if (item?.draft === true) continue;
    const {title,summary,category,level,type,date,tags} = item || {};
    if (![title,summary,source].every(v=>typeof v==='string' && v.trim()) ||
        !Object.hasOwn(categories,category) || !levels.includes(level) || !kinds.includes(type) ||
        !Array.isArray(tags) || !tags.every(t=>typeof t==='string' && t.trim()) ||
        !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0,10)!==date ||
        (item.draft!=null && item.draft!==false)) {
      throw Error('请检查标题、摘要、类别、阶段、类型、日期、标签、草稿标记和正文 '+file);
    }
    const env = {};
    const tokens = md.parse(source,env);
    const toc = [];
    for (const [i,t] of tokens.entries()) {
      if (t.type==='heading_open' && t.tag==='h2') {
        const id = 'part-'+(toc.length+1);
        t.attrSet('id',id);
        toc.push({id,label:tokens[i+1].content});
      }
    }
    const body = md.renderer.render(tokens,md.options,env);
    const text = tokens.map(t=>t.content).join(' ');
    const minutes = Math.max(1,Math.ceil((text.match(/[\u3400-\u9fff]|[a-z0-9_]+|[^\s]/gi)||[]).length/290));
    result.push({slug,title,summary,category,level,type,date,tags,body,toc,text,minutes,
      url:'posts/'+slug+'.html'});
  }
  // 同一“分类序号(分类名)_篇序号”系列按篇序号升序（1_0 → 1_1 → 1_2）连在一起；
  // 系列之间、以及英文短名文章之间，按最新一篇的日期倒序。
  const byDate = (a,b)=>b.date.localeCompare(a.date) || a.title.localeCompare(b.title,'zh-CN');
  const seriesNumber = slug => /^(\d+)\(([^)]+)\)_(\d+)/.exec(slug);
  const groups = new Map();
  for (const post of result) {
    const m = seriesNumber(post.slug);
    const key = m ? `series:${m[1]}(${m[2]})` : `single:${post.slug}`;
    if (!groups.has(key)) groups.set(key,{m,posts:[]});
    groups.get(key).posts.push(post);
  }
  const list = [...groups.values()];
  for (const g of list) {
    g.latest = [...g.posts].sort(byDate)[0];
    g.posts.sort(g.m
      ? (a,b)=>Number(seriesNumber(a.slug)[3])-Number(seriesNumber(b.slug)[3]) || a.slug.localeCompare(b.slug)
      : byDate);
  }
  return list.sort((a,b)=>byDate(a.latest,b.latest)).flatMap(g=>g.posts);
}
