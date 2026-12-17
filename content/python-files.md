---
title: "写一个文件整理工具，先预览再动手"
summary: "用 pathlib 按扩展名列出分类计划，不移动或覆盖原文件。"
category: python
order: 2
date: 2026-12-16
level: 实战
type: 教程
tags: ["pathlib","自动化"]
---

一个目录里混着图片、笔记和压缩包，先生成一张清单比直接改文件更容易检查。这个版本只读取当前目录下的文件名。

## 设计分类规则

把下方程序存为 `plan.py`，放进一个测试文件夹。再放入 `a.JPG`、`readme.md` 和 `LICENSE`。使用 Python 3.10 或更新版本运行 `python plan.py`。

```python
from pathlib import Path

root = Path(__file__).resolve().parent
groups = {
    ".jpg": "图片",
    ".png": "图片",
    ".md": "笔记",
    ".zip": "压缩包",
}

for path in sorted(root.iterdir()):
    if path.is_symlink() or not path.is_file() or path.name == "plan.py":
        continue
    folder = groups.get(path.suffix.lower(), "其他")
    target = root / folder / path.name
    status = "目标已存在" if target.exists() else "可整理"
    print(status, path.name, "→", target.relative_to(root))
```

`Path(__file__)` 让程序始终以脚本目录为起点。即使你从另一个文件夹启动，扫描范围也不会跟着终端当前目录改变。

## 对照预期

- `a.JPG` 应出现在“图片”下，`lower()` 统一了大小写。
- `readme.md` 应出现在“笔记”下。
- `LICENSE` 没有后缀，被归入“其他”。

`.suffix` 只取最后一个扩展名，`backup.tar.gz` 得到的是 `.gz`。要识别组合后缀，可以使用 `.suffixes`。

## 测试重名

在测试目录下手动创建“图片”文件夹，再放一份同名的 `a.JPG`。重新运行后，第一份图片应该被标记为“目标已存在”。即使看到“可整理”，这个脚本也不会更改磁盘上的文件。

> 练习。增加 PDF 分类，再用字典统计每个目录里会有多少项。最后核对总数有没有漏掉文件。
