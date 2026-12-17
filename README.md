# 栈边札记

个人技术博客。文章以 Markdown 和 Git 管理，构建为可直接部署的静态页面，使用轻量 Node 服务记录访问次数。页面按分类浏览，支持全文检索、RSS、四季自动主题和深色模式。四季决定底色与氛围，每种文章分类保留自己的识别色，让目录和文章列表更容易扫读。

## 本地运行

需要 Node.js 24.8 或更新版本。

```sh
npm install
npm run dev
```

打开 `http://127.0.0.1:8766`。统计预览在 `/stats`，只监听本机，并使用独立的 `.data/preview.sqlite`。

## 写文章

在 `content/` 新建 `.md` 文件，文件名使用小写英文和连字符。元数据示例：

```yaml
---
title: "标题"
summary: "简短摘要"
category: python
date: 2026-12-17
level: 入门
type: 教程
tags: [Python, 入门]
---

正文使用 Markdown 编写。
```

可用分类为 `computer-basics`、`c`、`java`、`python`、`algorithms`、`stack`、`projects`。阶段为入门、基础、进阶、实战。文章类型为概念、教程、实验、排错、速查、复盘。设置 `draft: true` 的文章不会进入公开构建。提交文章后运行 `npm run build` 或 `npm test`。

## 统计和部署

服务以 SQLite 按北京时间累计成功返回的公开 HTML 浏览量，排除常见爬虫、预取、404 和统计页。不设置访客追踪 Cookie，不保存搜索词。统计后台为 `/stats`，使用 HTTP Basic 登录，用户名固定为 `admin`。

复制 `.env.example` 为 `.env`，设置真实站点根地址和随机密码（至少 24 个字符）：

```env
SITE_URL=https://your-domain.example
STATS_PASSWORD=请替换为随机长密码
PORT=8766
```

先运行 `npm ci`、`npm test` 和 `npm run build`，再通过 systemd 运行 `npm start`。服务默认只绑定 `127.0.0.1:8766`，由 Nginx 代理到本机，并在 Nginx 配置现有 TLS 证书。示例反代需保留 Host 和转发协议头。统计密码应仅写入服务器 `.env`，权限设为仅服务账户可读。请勿将 `.env`、`.data` 或数据库文件提交到 Git。

为网站配置单独的访问日志策略。应用层统计不保留 IP，反代服务器仍可能按自身配置记录请求信息。

每日或定期运行 `npm run backup` 生成并校验 SQLite 在线备份。备份存放于 `.data/backups/`，应另行复制到安全的异地存储，并按需要清理旧副本。恢复前停止服务，保留当前数据库副本，再将验证过的备份恢复为 `.data/stats.sqlite`。

## 目录结构

- `content/` Markdown 文章
- `scripts/` 静态页面生成、内容解析和数据库备份
- `server/` 页面服务、SQLite 统计与后台
- `assets/` 图标、插画和阅读交互
- `dist/` 构建产物，不纳入 Git
- `.data/` 本地统计数据库和备份，不纳入 Git

季节偏好可自动按月份切换，也可手动选择春夏秋冬。`关于`页面里有一处致敬《蔚蓝档案》日奈的小彩蛋。
