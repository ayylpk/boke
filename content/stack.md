---
title: "用两摞记录实现撤销和重做"
summary: "用 Python 列表模拟编辑器，看看一次新输入为什么会让重做失效。"
category: algorithms
order: 1
date: 2026-12-16
level: 基础
type: 实验
tags: ["栈","数据结构"]
---

在空白文档里先写 A，再写 B。按一次撤销，应该恢复到 A。此时最后一次操作最先被撤回，这正是栈的后进先出。

## 一个栈存过去，另一个存未来

为了把注意力放在顺序上，我们每次保存完整文本。下面用 Python 3 运行。

```python
past, future = [], []
text = ""
for char in "AB":
    past.append(text)
    text += char
    future.clear()

if past:
    future.append(text)
    text = past.pop()
print(text)

if future:
    past.append(text)
    text = future.pop()
print(text)
```

两次打印依次是 A、AB。`append` 把记录压到末尾，`pop` 移除并返回末尾的记录，操作前要检查是否为空。

## 新输入为什么要清掉未来

假设撤销到 A 后又输入了 C。当前文档变成 AC，原来的 AB 属于另一条编辑历史。如果继续保留 future，重做可能突然丢掉刚输入的 C。线性的编辑历史通常在新编辑发生时清空重做栈。

## 存储成本

追加和弹出列表末尾元素的均摊时间是常数级，但保存每次增长的完整文本可能占用大量内存。若连续输入 n 个字符、每次都保留一个独立快照，总字符数是 1 到 n 的累加。真实编辑器可以只记录每次修改的范围和内容。
