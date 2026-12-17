---
title: "用 Map 统计每门课交了几次作业"
summary: "给一组重复的课程名计数，测试第一次遇到新键时的行为。"
category: java
order: 2
date: 2026-12-16
level: 基础
type: 教程
tags: ["集合","Map"]
---

一人一天内分批交了几份作业。记录里每次只有课程名，怎样把它汇总成一张次数表？

## 先定好键和值

课程名是 `String`，次数是整数。泛型里使用包装类 `Integer`。想让输出保持首次出现的顺序，可以选择 `LinkedHashMap`。

```java
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> counts = new LinkedHashMap<>();
        for (String name : List.of("Java", "C", "Java", "Python")) {
            int before = counts.getOrDefault(name, 0);
            counts.put(name, before + 1);
        }
        System.out.println(counts);
    }
}
```

在 JDK 17 下运行，结果为 `{Java=2, C=1, Python=1}`。

## 新课程为什么从 0 开始

第一次遇到 Java 时，表里没有这个键。`getOrDefault` 返回给定的起始值 0，下一行把加一后的值写回表。第二次遇到 Java 时已经有 1，写回时变成 2。

如果直接使用 `counts.get(name) + 1`，新键返回的 null 在拆箱时会触发 `NullPointerException`。

## 换一个输入验证

把列表换成 `List.of("C", "C", "C")`，应该只剩一个键。再用 `List.<String>of()` 测试空输入，结果应为一张空表。

> 进阶练习。试着把循环体改为 `counts.merge(name, 1, Integer::sum);`，检查三组输入是否都得到相同的结果。
