---
title: "读取文本文件时，编码应该怎么选？"
summary: "区分路径错误和解码错误，再用几行代码检查一份 UTF-8 笔记。"
category: python
order: 3
date: 2026-12-16
level: 基础
type: 排错
tags: ["编码","pathlib"]
---

同一份中文笔记在编辑器里显示正常，换成程序读取却报错。先看异常名称，别急着换编码。

## 找到要读的那份文件

把内容为“栈边札记”的 `note.txt` 按 UTF-8 格式保存在脚本旁。以下代码在 Python 3.10 中可用。

```python
from pathlib import Path

path = Path(__file__).with_name("note.txt")
print(path.resolve())
text = path.read_text(encoding="utf-8")
print(text.strip())
```

如果出现 `FileNotFoundError`，核对终端打印出来的完整路径。Windows 上也要确认真实文件名有没有额外的 .txt 后缀。

## 读得到但解不开

`UnicodeDecodeError` 表示找到文件并读到了字节，但无法按指定编码还原文字。先在编辑器里核对保存编码。已知文件是 UTF-8 且可能带有字节顺序标记时，可以使用 `utf-8-sig` 去除开头的标记。

## 为什么不要直接忽略错误

`errors="ignore"` 会丢弃无法解码的字节，表面看程序能继续运行，实际内容可能已经缺失。处理课程名单或数据表时，这会造成更难查的问题。

> 练习。保留原文件，另存一份不同编码的副本。比较两者的 `read_bytes()[:12]`，再用各自的保存编码读回，检查文字是否相同。
