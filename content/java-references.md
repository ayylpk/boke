---
title: "Java 里的两个变量，为什么会一起变？"
summary: "让两个变量引用同一个对象，再重新赋值，观察两次输出的差别。"
category: java
order: 1
date: 2026-12-16
level: 入门
type: 实验
tags: ["对象","引用"]
---

给 a 赋值之后写下 `Box b = a;`，到底复制了什么？我们做一次能看见差别的实验。

## 先预测输出

将文件保存为 `Main.java`，使用 JDK 17 或更新版本运行 `java Main.java`。

```java
public class Main {
    static class Box {
        int value;
    }

    public static void main(String[] args) {
        Box a = new Box();
        Box b = a;
        b.value = 7;
        System.out.println(a.value);
        b = new Box();
        b.value = 9;
        System.out.println(a.value);
        System.out.println(a == b);
    }
}
```

输出依次是 `7`、`7`、`false`。第一次读到 7，是因为 a 和 b 都能找到同一份 Box 对象。

## 改字段和改变量

| 执行后 | a 引用的对象 | b 引用的对象 |
| --- | --- | --- |
| Box b = a | 第一个 | 第一个 |
| b.value = 7 | 第一个，值为 7 | 第一个，值为 7 |
| b = new Box() | 第一个，值为 7 | 第二个，值为 0 |
| b.value = 9 | 第一个，值为 7 | 第二个，值为 9 |

赋值会复制引用值。`new Box()` 创建不同的对象，把新引用写入 b 不会改动 a 保存的引用。

## 哪种比较有用

比较两个引用类型变量时，`==` 判断是否指向同一对象，或二者是否都为空。比较字符串内容时一般用 `equals`，因为内容相同的两个字符串可以是两个对象。

> 练习。把 b 第二次赋值的那一行删掉，再运行一次。最后两行应变成 9 和 true。
