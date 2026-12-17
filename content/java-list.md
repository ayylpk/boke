---
title: "遍历 ArrayList 时，怎样删掉不及格的分数？"
summary: "先明确删除条件，再比较按下标删除与 removeIf 的结果。"
category: java
order: 4
date: 2026-12-16
level: 基础
type: 教程
tags: ["集合","循环"]
---

有一列成绩 `[55, 58, 91, 60]`。去掉小于 60 的分数，结果应该是 `[91, 60]`。这里把两个不及格成绩放在一起，正好能发现循环漏掉元素的问题。

## 前面的元素消失后

从下标 0 开始，删掉 55，列表马上变成 `[58, 91, 60]`。58 已经移到下标 0。若循环接下来把下标加一，就会从 91 继续检查，58 被漏掉了。

## 直接写出保留规则的反面

使用 JDK 17，将下面的程序保存成 `Main.java`，运行 `java Main.java`。

```java
import java.util.ArrayList;
import java.util.List;

public class Main {
    public static void main(String[] args) {
        var original = List.of(55, 58, 91, 60);
        var passing = new ArrayList<>(original);
        boolean changed = passing.removeIf(score -> score < 60);
        System.out.println(changed);
        System.out.println(passing);
        System.out.println(original);
    }
}
```

`removeIf` 删除满足条件的元素。如果发生过删除操作，它会返回 true。这里先创建了可以修改的列表副本，因此最后一行仍会打印全部四个成绩。直接在 `List.of` 的结果上调用修改操作会遇到 `UnsupportedOperationException`。

## 用边界值检查条件

把输入改成 `List.of(60, 61)`，第一次输出应是 false，列表保持不变。再改成 `List.of(0, 1, 2)`，应返回 true 和空列表。两次测试分别确认及格线和连续删除的行为。

> 延伸练习。若要求保留原顺序，同时需要知道被删除了多少项，可以记录删除前后的 size 并计算差值。
