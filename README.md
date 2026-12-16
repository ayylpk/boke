# 栈边札记

一个面向计算机基础、C、Java、Python 和工程实践的静态学习博客。

## 第一版页面

- `index.html` 展示页，进入知识库前的封面空间
- `knowledge.html` 知识库总览
- `articles.html` 文章索引和筛选入口
- `article.html` 文章详情模板
- `projects.html` 项目实践
- `about.html` 关于作者

## 本地预览

可以直接双击 `index.html`，也可以运行：

```powershell
python -m http.server 8765
```

然后打开 `http://localhost:8765/`。

## 四季主题

默认按浏览器本地月份切换：3-5 月春季，6-8 月夏季，9-11 月秋季，12-2 月冬季。点击页面右上角圆形按钮可以手动轮换主题，手动选择会保存在浏览器本地。

## 访问统计

第一版预留了自托管 Umami 接入，不使用评论系统和数据库。

1. 在你的云服务器部署 Umami。
2. 在 Umami 中创建网站并复制 Website ID。
3. 编辑 `config.js`，填写 Umami 地址和 Website ID。
4. 重新部署博客静态文件。

示例：

```js
window.BLOG_CONFIG = {
  umamiScriptUrl: "https://analytics.example.com/script.js",
  umamiWebsiteId: "替换为你的 Website ID"
};
```

没有填写配置时，博客不会加载任何统计脚本。

## 后续整理

第一版保持无后端。文章内容可以先在此静态模板基础上增加页面，稳定后再迁移到 Astro + Markdown 内容集合。
