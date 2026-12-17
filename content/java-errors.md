---
title: "从异常堆栈定位出错的那一行"
summary: "读一条数组越界异常，找出真正越界的下标和触发它的调用。"
category: java
order: 3
date: 2026-12-16
level: 基础
type: 排错
tags: ["异常","调试"]
---

一串红色的输出里，最有用的通常是异常类型、错误说明和自己代码中的行号。

## 重现问题

把下面一段保存成 `Main.java`，使用 JDK 17 编译运行。

```java
public class Main {
    static int last(int[] xs) {
        return xs[xs.length];
    }
    public static void main(String[] args) {
        System.out.println(last(new int[]{6, 8, 9}));
    }
}
```

它会抛出 `ArrayIndexOutOfBoundsException`。长度是 3，请求的下标也是 3，有效下标却只有 0、1、2。

## 沿着调用关系读

在堆栈里先找 `Main.last`，这里访问了不存在的元素。下一行的 `Main.main` 告诉我们是谁传入了数组。保存时如果增减了空行，堆栈中的具体行号也会变。

## 修复并验证边界

将 last 方法替换为下方版本，约定调用者传入非空引用，长度为 0 时明确报错。

```java
static int last(int[] xs) {
    if (xs.length == 0) {
        throw new IllegalArgumentException("empty array");
    }
    return xs[xs.length - 1];
}
```

再测试长度分别为 3、1、0 的数组。前两组应返回末尾元素，最后一组应得到能解释输入问题的异常。这样才能确认原来的问题已经修复，也处理了最小输入。
