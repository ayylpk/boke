---
title: "指针为什么能改掉函数外面的值？"
summary: "对照两个加一函数，分清传入一个数和传入它的地址。"
category: c
order: 2
date: 2026-12-16
level: 基础
type: 实验
tags: ["指针","函数"]
---

假设计数器当前为 4，把它传给一个函数再加一，调用结束后会变成 5 吗？看函数实际写入哪块存储。

## 两种写法放在一起

```c
#include <stdio.h>

void plus_value(int n) {
    n += 1;
    printf("inside: %d\n", n);
}

void plus_at(int *p) {
    *p += 1;
}

int main(void) {
    int count = 4;
    plus_value(count);
    printf("outside: %d\n", count);
    plus_at(&count);
    printf("outside: %d\n", count);
    return 0;
}
```

依次打印 5、4、5。`plus_value` 修改了局部变量 n，它拿到的是 count 的值的副本。

## 读懂两个符号

- `&count` 取出 count 的地址。
- `int *p` 声明一个指向 int 的指针。
- 在表达式 `*p += 1` 中，星号表示访问地址指向的对象。

第二个函数同样按值接收参数。不过这次复制的是一个地址，两个地址值都指向 main 中那份 count，所以可以通过它改动原来的变量。

## 什么时候不能这么写

解引用之前必须确保指针有效、目标对象仍然存活且允许写入。示例里 count 在 main 结束前都存在。不要返回函数内普通局部变量的地址供调用者稍后访问。

> 练习。再定义一个 int 变量 second，初始值为 7，只修改 plus_at 的实参让 second 变成 8。count 应该仍为 4。
