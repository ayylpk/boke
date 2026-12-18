# 栈边札记

个人技术博客。文章以 Markdown 和 Git 管理，构建为可直接部署的静态页面，使用轻量 Node 服务记录访问次数。页面按分类浏览，支持全文检索、RSS、四季自动主题和深色模式。四季决定底色与氛围，每种文章分类保留自己的识别色，让目录和文章列表更容易扫读。

## 本地运行

需要 Node.js 24.8 或更新版本。

```sh
npm install
npm run dev
```

打开 [本地博客](http://127.0.0.1:8766/) 或 [本地统计](http://127.0.0.1:8766/stats)。预览仅监听本机，无需登录，数据保存在 `.data/preview.sqlite`。正式站点使用独立的 `.data/stats.sqlite`。

## 写文章

在项目根目录用 PowerShell 复制 [写作模板](templates/post.md)。文件名可用小写英文字母、数字和连字符，发布后尽量保持不变，避免文章链接失效。

```powershell
Copy-Item -LiteralPath .\templates\post.md -Destination .\content\python-list.md
```

用 Markdown 编辑器打开新文件，填写开头两行 `---` 之间的字段。日期改为实际发布日期。页面标题由 `title` 生成，正文中的二级标题会自动进入目录。

```markdown
---
title: "Python 列表"
summary: "列表的创建、索引与切片。"
category: python
date: 2026-12-17
level: 入门
type: 教程
tags: [Python, 入门]
draft: false
---

## 创建列表

用方括号创建列表，例如 `items = [1, 2, 3]`。
```

| 字段 | 可用值 |
| --- | --- |
| `category` | `computer-basics` 计算机基础、`c` C 语言、`java` Java、`python` Python、`algorithms` 数据结构与算法、`stack` 技术栈、`projects` 项目实践 |
| `level` | 入门、基础、进阶、实战 |
| `type` | 概念、教程、实验、排错、速查、复盘 |

模板默认为 `draft: true`，本地预览和正式构建都会跳过草稿。草稿一旦推到公开仓库，源码依然可见。私密草稿可放在 Git 忽略的 `drafts/`，定稿后移到 `content/`。

## 预览和发布

1. 把 `draft` 改为 `false` 并保存。日期只影响显示和排序，未来日期也会立即进入构建。
2. 如果预览正在运行，先按 Ctrl+C 停止，再运行 `npm run dev`。打开 [文章预览](http://127.0.0.1:8766/posts/python-list.html)。每次修改后重新运行，预览不会自动刷新构建。
3. 在项目根目录运行 `npm test`。通过后提交文章，文件名替换为实际文件名。

```sh
git add -- content/python-list.md
git commit -m "发布 Python 列表"
git push origin main
```

4. 推送只会更新 GitHub。已完成首次部署的服务器需要在项目目录更新代码、构建并重启 Node 服务。以下示例假设 systemd 服务名为 `boke`，请替换为实际名称。

```sh
git pull --ff-only origin main && npm ci && npm test && sudo systemctl restart boke
```

5. 打开自己域名下的 `/posts/python-list.html` 核对文章。下架时删除对应的 Markdown 文件或改为草稿，重复上述测试与发布步骤。构建会清理旧文章页面，重启后服务会重新加载文件列表。

## 统计和部署

正式站点打开 `https://你的域名/stats`，用户名为 `admin`，密码为服务器 `.env` 中的 `STATS_PASSWORD`。可选近 7、30 或 90 天，查看今日浏览、每日趋势和热门文章。统计按北京时间累计页面浏览次数，刷新会再次计数。常见爬虫、预取、404 和统计页不计入浏览量。删除文章会保留历史统计。

复制 `.env.example` 为 `.env`，设置真实站点根地址和随机密码（至少 24 个字符）：

```env
SITE_URL=https://your-domain.example
STATS_PASSWORD=请替换为随机长密码
PORT=8766
```

首次部署时先运行 `npm ci` 和 `npm test`，测试包含构建。再通过 systemd 运行 `npm start`。服务默认只绑定 `127.0.0.1:8766`，由 Nginx 代理到本机，并在 Nginx 配置现有 TLS 证书。公开页面请求和 `/stats` 都需要转发到 Node 服务，直接托管 `dist/` 无法记录浏览量。统计密码应仅写入服务器 `.env`，权限设为仅服务账户可读。请勿将 `.env`、`.data` 或数据库文件提交到 Git。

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
