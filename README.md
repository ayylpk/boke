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

在项目根目录用 PowerShell 复制 [写作模板](templates/post.md)。文件名可用小写英文字母、数字和连字符，也可沿用写作目录的编号命名 `分类序号(分类名)_篇序号标题.md`（如 `1(Redis)_0Redis是什么，可以用来做什么.md`），发布后尽量保持不变，避免文章链接失效。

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
| `category` | `computer-basics` 计算机基础、`c` C 语言、`java` Java、`python` Python、`algorithms` 数据结构与算法、`stack` 技术栈、`redis` Redis（技术栈的细分分类）、`nginx` Nginx（技术栈的细分分类）、`projects` 项目实践、`books` 读书、`yi-ri-wei-jian` 以日为鉴（读书的细分分类，按书名建子分类）、`other` 其他 |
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

4. 推送到 main 后查看 [Blog CI/CD](https://github.com/ayylpk/boke/actions/workflows/blog.yml)。文章和站点资源更新会触发 Docker 构建和测试，通过后发布到 published 分支。Actions 通过 SSH 触发服务器更新，并核对公网版本与提交是否一致。PR 只测试。仅改文档时跳过发布。

5. 打开自己域名下的 `/posts/python-list.html` 核对文章。下架时删除对应的 Markdown 文件或改为草稿，重复上述测试与发布步骤。构建会清理旧文章页面，重启后服务会重新加载文件列表。

## Docker 本地预览

在项目根目录使用 PowerShell。首次启动时生成本机专用配置，已有配置会保留。

```powershell
if (!(Test-Path .env.docker.local)) {
  node -e "require('fs').writeFileSync('.env.docker.local','SITE_URL=http://127.0.0.1:18080\nBLOG_PORT=18766\nSTATS_PASSWORD='+require('crypto').randomBytes(32).toString('hex')+'\n',{flag:'wx'})"
}
docker compose --env-file .env.docker.local -p boke-local -f compose.yaml -f compose.local.yaml up -d --build --wait
```

访问 [本地 Nginx](http://127.0.0.1:18080/) 和 [容器统计](http://127.0.0.1:18080/stats)。登录名为 `admin`，密码见 `.env.docker.local`。修改文章后重新执行上述 Compose 命令。

## 自动发布与恢复

正文放在 `content/`，配图放在 `assets/`，在正文中用 `../assets/目录/文件名.svg` 引用。公开仓库的 published 分支仅保存生成的页面与资源。工作流可从 main 手动重新发布。线上版本见 `/revision.txt`。

服务器使用固定的本地镜像 `boke:site-runtime` 作为运行环境。自动发布只替换 /app/dist。更改 Node 服务、基础镜像或运行环境时，请先按下文手工部署完整镜像，验证后用 `docker tag 新镜像名 boke:site-runtime` 更新基底，再从 main 运行一次工作流。

初次安装时，将 deploy/publish.sh 和 deploy/Dockerfile.site 放到 /opt/boke，脚本须可执行。将 deploy/boke-publish.service 安装到 /etc/systemd/system，执行 `sudo systemctl daemon-reload`。服务以 ubuntu 账户运行，需有管理博客 Docker Compose 的权限。

仓库 Actions Secrets 使用 IP、NAME、KEY。当前部署使用单独的 SSH 密钥，服务器通过以下 authorized_keys 选项将它限制为启动发布服务。请用实际公钥替换占位部分。工作流通过固定的主机公钥校验服务器身份，更换主机时要先核对并更新该公钥。

```text
restrict,command="/usr/bin/systemctl start boke-publish.service" ssh-ed25519 <公钥内容> boke-actions
```

定时器仅作备用，正常情况下保持禁用。若需切换到轮询，可安装 deploy/boke-publish.timer，重新加载 systemd 后执行 `sudo systemctl enable --now boke-publish.timer`。

用 `journalctl -u boke-publish.service -n 40` 查看发布记录。容器启动或版本检查失败会尝试恢复旧镜像。手动回退前暂停发布并确认备用定时器已停用，把 .env 的 BLOG_IMAGE 调整为 /opt/boke/.previous-image 中的值并按下文启动。修复后推送修订或手动运行工作流。

## 统计和部署

正式站点打开 `https://你的域名/stats`，用户名为 `admin`，密码为服务器 `.env` 中的 `STATS_PASSWORD`。可选近 7、30 或 90 天，查看今日浏览、每日趋势和热门文章。统计按北京时间累计页面浏览次数，刷新会再次计数。常见爬虫、预取、404 和统计页不计入浏览量。删除文章会保留历史统计。

服务器在 `/opt/boke` 存放 `compose.yaml` 和权限为 600 的 `.env`。首次安装时设置真实站点根地址、镜像名和至少 24 个字符的随机密码。更新时保留原配置。

```env
SITE_URL=https://your-domain.example
STATS_PASSWORD=请替换为随机长密码
BLOG_PORT=8766
BLOG_IMAGE=boke:release-1
```

更新时在本地 PowerShell 7.4 及以上版本执行，替换为真实域名、SSH 别名和新的镜像版本。构建包含测试。每步成功后再继续。

```powershell
docker build --build-arg SITE_URL=https://your-domain.example -t boke:release-1 .
docker save boke:release-1 | ssh blog-server 'docker load'
scp compose.yaml blog-server:/opt/boke/compose.yaml
```

服务器上把 `/opt/boke/.env` 中的 `BLOG_IMAGE` 更新为刚传入的镜像名，然后执行以下命令。回滚时改回旧镜像名并重复执行。

```sh
cd /opt/boke
docker compose up -d --no-build --pull never --wait
docker compose ps
curl -fsSI http://127.0.0.1:8766/
```

服务只在宿主机的 `127.0.0.1:8766` 开放。公网访问需要在宿主机 Nginx 为域名配置有效的 TLS 证书，公开页面请求和 `/stats` 均转发到此地址。请勿将环境文件或数据库提交到 Git。

为网站配置单独的访问日志策略。应用层统计不保留 IP，反代服务器仍可能按自身配置记录请求信息。

在服务器的 `/opt/boke` 运行 `docker compose exec -T blog node scripts/backup.mjs` 生成并校验 SQLite 在线备份。数据库和备份均位于 Docker 卷 `boke_stats`。用 `docker compose cp blog:/app/.data/backups ./backups` 导出备份，另行保存在安全的异地存储。避免使用会删除数据卷的 `docker compose down -v`。

## 目录结构

- `content/` Markdown 文章
- `scripts/` 静态页面生成、内容解析和数据库备份
- `server/` 页面服务、SQLite 统计与后台
- `assets/` 图标、插画和阅读交互
- `dist/` 构建产物，不纳入 Git
- `.data/` 本地统计数据库和备份，不纳入 Git

季节偏好可自动按月份切换，也可手动选择春夏秋冬。`关于`页面里有一处致敬《蔚蓝档案》日奈的小彩蛋。
