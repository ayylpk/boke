---
title: "用 Python 列表算一次平均分"
summary: "从三个分数出发，比较列表长度、求和与格式化输出。"
category: python
order: 1
date: 2026-12-16
level: 入门
type: 教程
tags: ["列表","函数"]
---

把数学、英语、物理的成绩写在三个变量里，再加一门课就要改求和表达式。用一个列表保存这些数字，增加课程时只改数据即可。

## 跑通第一版

在 Python 3.10 或更新版本中，把下面几行存成 `scores.py`。运行 `python scores.py`，有些系统的命令名是 `python3`。

```python
scores = [85, 90, 92]
total = sum(scores)
average = total / len(scores)
print(f"共 {len(scores)} 门，平均 {average:.2f} 分")
```

总分是 267，除以 3 得到 89。输出中的 `.2f` 要求用两位小数显示，变量本身仍然可以参与后续计算。

## 处理缺考

缺考记作 0 分，和完全不参加平均分计算是两条不同的规则。这里采用后者，使用 `None` 表示缺考。

```python
scores = [85, None, 0, 92]
valid = [s for s in scores if s is not None]
if valid:
    print(sum(valid) / len(valid))
else:
    print("还没有成绩")
```

结果是 59.0。条件如果写成 `if s`，真正的零分也会被跳过，平均分会偏高。

## 自己检查一次

把所有元素都换成 `None`，这时应该打印“还没有成绩”。再只保留一个 0，输出应是 0.0。两种输入可以检查程序有没有混淆零分和缺少数据。
