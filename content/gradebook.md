---
title: "做一个命令行成绩统计器"
summary: "读入一份 CSV，检查无效行，计算有效成绩的平均分和最高分。"
category: projects
order: 1
date: 2026-12-16
level: 实战
type: 实验
tags: ["Python","CSV","课程实验"]
---

实验目标是把一份成绩表变成一小段可核对的报告。约定分数为 0 到 100 的整数，缺考或格式错误的行会列出行号，零分正常参与计算。

## 准备输入

用 UTF-8 保存名为 `scores.csv` 的文件。第一行是列名。

```csv
name,score
小林,82
小周,缺考
小何,0
小孟,95
```

## 实现统计

将脚本保存为同目录的 `report.py`。只需要 Python 3.10 以上的标准库。

```python
import csv
from pathlib import Path

path = Path(__file__).with_name("scores.csv")
scores = []
with path.open(encoding="utf-8-sig", newline="") as file:
    rows = csv.DictReader(file)
    if "score" not in (rows.fieldnames or []):
        raise ValueError("缺少 score 列")
    for row in rows:
        try:
            score = int(row["score"] or "")
            if not 0 <= score <= 100:
                raise ValueError
        except ValueError:
            print(f"跳过第 {rows.line_num} 行")
            continue
        scores.append(score)

if scores:
    print(f"有效人数 {len(scores)}")
    print(f"平均分 {sum(scores) / len(scores):.2f}")
    print(f"最高分 {max(scores)}")
else:
    print("没有有效成绩")
```

## 验收结果

运行 `python report.py` 应提示跳过第 3 行。其余三人的分数相加为 177，平均分 59.00，最高分 95。如果平均分是 88.50，就很可能把 0 当作空值跳过了。

## 再做两次测试

只留表头，程序应输出“没有有效成绩”。再添加一行 `小王,101`，检查它是否被跳过。把规则和测试样本放到一起，以后调整统计器时可以反复使用它们。
