---
title: "二分查找为什么会漏掉最后一个数？"
summary: "固定左闭右开的区间约定，手算三轮查找并验证边界。"
category: algorithms
order: 2
date: 2026-12-16
level: 进阶
type: 教程
tags: ["算法","二分查找"]
---

在有序数组里找一个数，每次检查中间位置。最常见的失误是把右端点有时当作候选元素，有时又把它排除。

## 固定区间的含义

约定候选下标满足 `left <= i < right`。最初 left 为 0，right 是列表长度。只要 left 小于 right，就还有元素可以检查。

```python
def locate(values, target):
    left, right = 0, len(values)
    while left < right:
        mid = (left + right) // 2
        if values[mid] == target:
            return mid
        if values[mid] < target:
            left = mid + 1
        else:
            right = mid
    return -1
```

## 手算一次

在 `[2, 5, 7, 9, 14, 18]` 里查找 14。第一次 mid 为 3，值是 9。第二次区间变成 [4, 6)，mid 为 5，值是 18。第三次只剩 [4, 5)，下标 4 命中。

如果第二次错误地写成 `right = mid - 1`，区间就成了 [4, 4)，正确答案直接被排除。

## 用小输入检查

```python
assert locate([], 3) == -1
assert locate([3], 3) == 0
assert locate([1, 2, 3], 3) == 2
assert locate([1, 2, 3], 4) == -1
```

这些测试分别覆盖空序列、单个元素、最后一个元素和目标不存在的情况。注意列表须按升序排列。存在重复数字时，该算法返回任意一个匹配位置。
