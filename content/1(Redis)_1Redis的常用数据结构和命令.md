---
title: "Redis 的常用数据结构和命令"
summary: "把 Redis 的五类常用数据结构（String、Hash、List、Set、Sorted Set）和通用命令逐条拆开：每条命令一句话说明，配一段 redis-cli 的命令与输出，再点出容易踩的返回值、版本差异和适用场景。"
category: redis
date: 2026-12-20
level: 基础
type: 速查
tags: ["Redis", "Redis 命令", "数据结构", "redis-cli", "缓存"]
draft: false
---

上一篇讲了 Redis 是什么、能用来做什么。这一篇把日常最常用的东西过一遍：一组和类型无关的通用命令，五种数据类型 String、Hash、List、Set、Sorted Set，还有 Key 的命名方式。

格式约定：**一个类型一节，一条命令一条**。每条命令先用一句话说清它做什么，再给一段在 redis-cli 里敲出来的命令和输出，最后补一句容易踩的坑。所有命令和输出统一用下面这种终端样式：以 `127.0.0.1:6379>` 开头的行是输入，其余行是 Redis 的返回。

```bash
127.0.0.1:6379> SET hina:user:4 Mike
OK
127.0.0.1:6379> GET hina:user:4
"Mike"
```

例子里的 Key 是按顺序延续的，后一条可能建立在前一条的结果上。示例基于 Redis 7.x，旧版本没有的选项会单独标出来。

## 先学会查帮助

记不住命令不用背。redis-cli 自带帮助：`HELP` 后面跟命令名，看这一条命令的完整语法；`HELP @` 后面跟类型名，看这一类下面的全部命令。

```bash
127.0.0.1:6379> HELP SET
  SET key value [NX | XX] [GET] [EX seconds | PX milliseconds |
  EXAT unix-time-seconds | PXAT unix-time-milliseconds | KEEPTTL]
  summary: Set the string value of a key
  since: 1.0.0
  group: string
```

`summary` 是一句话说明，`since` 是这个命令从哪个版本开始有，`group` 是它属于哪一类。`HELP @string`、`HELP @hash`、`HELP @list`、`HELP @set`、`HELP @sorted_set` 分别列出五类数据结构的全部命令；不知道命令全名时，也可以直接敲 `HELP ` 再按 Tab 补全。

[![图 1 用 HELP 查命令，以及五种数据类型的 Value 形状](../assets/1-1/fig-1-help-types.svg)](../assets/1-1/fig-1-help-types.svg)

## 通用命令

通用命令不绑定某一种 Value 类型，对所有 Key 都能用：查有哪些 Key、判断存不存在、删除、设置过期时间和查看剩余时间。

### KEYS：查看符合模板的所有 key

```bash
127.0.0.1:6379> KEYS hina:user:*
1) "hina:user:1"
2) "hina:user:2"
127.0.0.1:6379> KEYS *
1) "hina:user:1"
2) "hina:user:2"
3) "hina:product:1"
```

模板支持通配符：`*` 匹配任意多个字符，`?` 匹配一个字符，`[abc]` 匹配括号里的某一个字符，`[a-c]` 匹配一个范围。

> 坑：KEYS 会把整个库扫一遍，执行期间 Redis 忙着找 Key，其他请求都得等着。生产环境不要用 `KEYS *`，要遍历用 SCAN 分批拿：

```bash
127.0.0.1:6379> SCAN 0 MATCH hina:user:* COUNT 10
1) "0"
2) 1) "hina:user:1"
   2) "hina:user:2"
```

SCAN 返回的第一项是下一次要带的游标，回到 `"0"` 就表示遍历完了；`COUNT` 只是给 Redis 的建议值，不保证每次正好返回 10 个。SCAN 不阻塞，但在遍历过程中新增或删除的 Key 不保证一定被看到，这个取舍用之前要清楚。

### EXISTS：判断 key 是否存在

```bash
127.0.0.1:6379> EXISTS hina:user:1
(integer) 1
127.0.0.1:6379> EXISTS hina:user:99
(integer) 0
127.0.0.1:6379> EXISTS hina:user:1 hina:user:2 hina:user:99
(integer) 2
```

存在返回 1，不存在返回 0；一次传多个 Key 时，返回其中存在的个数。注意它返回的是**数量**，不是 true / false。

### DEL：删除 key

```bash
127.0.0.1:6379> DEL hina:user:2 hina:user:99
(integer) 1
```

返回真正被删掉的 Key 个数，不存在的忽略。DEL 不分类型，String、Hash、List 都能删。

> 坑：删除一个很大的 Key（比如几十万个元素的 List）会占住主线程。Redis 4.0 起可以用 `UNLINK`，把释放内存的操作交给后台线程。

### EXPIRE：给 key 设置有效期

```bash
127.0.0.1:6379> EXPIRE hina:user:1 60
(integer) 1
127.0.0.1:6379> EXPIRE hina:user:99 60
(integer) 0
```

单位是秒，到期后这个 Key 自动消失；设置成功返回 1，Key 不存在返回 0。对已经有过期时间的 Key 再执行一次，会把时间覆盖成新的。毫秒版是 `PEXPIRE`。Redis 7 之后 EXPIRE 还可以带 `NX`（只在没设过期时设）、`XX`（只在已设过期时设）、`GT` / `LT`（只在更大 / 更小时才更新）选项。

### TTL：查看 key 的剩余有效期

```bash
127.0.0.1:6379> TTL hina:user:1
(integer) 54
127.0.0.1:6379> SET hina:user:3 Lucy
OK
127.0.0.1:6379> TTL hina:user:3
(integer) -1
127.0.0.1:6379> TTL hina:user:2
(integer) -2
```

正数是剩余秒数；**-1 表示 Key 存在但没设过期时间，也就是永久；-2 表示 Key 不存在**（没创建过，或者已经过期被删了）。想取消过期让 Key 变回永久，用 `PERSIST key`，取消成功返回 1。毫秒版是 `PTTL`。

> 坑：过期不是“到点立刻从内存里抹掉”。Redis 用的是惰性删除（下次访问这个 Key 时才发现过期）加定期抽样删除，所以 TTL 已经是 0 的 Key 可能还占一会儿内存，直到被访问或被抽样到。

[![图 2 通用命令，以及一个 Key 从设置过期到被删除的时间线](../assets/1-1/fig-2-general-ttl.svg)](../assets/1-1/fig-2-general-ttl.svg)

## String 类型

String 是最简单的类型：一个 Key 对应一个字符串 Value。按内容的格式，又可以把 Value 看成三类：

| 分类 | 是什么 | 例子 | 能做什么 |
| --- | --- | --- | --- |
| string | 普通字符串 | `"Tom"`、一段 JSON | 读写、当缓存 |
| int | 整数 | `100`、`-5` | 自增、自减 |
| float | 浮点数 | `19.9`、`0.5` | 按小数自增、自减 |

后两类并不是单独的类型，只是“长得像数字的字符串”，Redis 在执行 `INCR` 这类命令时把内容当数字解释。单个 String 最大能存 512MB。

### SET：设置或修改 key 的值

```bash
127.0.0.1:6379> SET hina:user:4 Mike
OK
127.0.0.1:6379> GET hina:user:4
"Mike"
127.0.0.1:6379> SET hina:user:4 Mike2
OK
127.0.0.1:6379> GET hina:user:4
"Mike2"
```

Key 不存在就新建，存在就覆盖，覆盖时不看原来的类型（原来是 Hash 也照样被变成 String）。SET 后面可以带选项：`EX` 秒 / `PX` 毫秒指定过期时间，`NX` 只在 Key 不存在时写入，`XX` 只在 Key 存在时写入。

```bash
127.0.0.1:6379> SET hina:user:4 Again NX
(nil)
127.0.0.1:6379> SET hina:user:5 Mike NX
OK
```

NX 没执行成功时返回 `nil`，成功返回 `OK`。Redis 6.2 之后 SET 能带 `EX`、`NX`，SETNX、SETEX 能做的事基本都能用它一条完成。

### GET：根据 key 获取 String 类型的 value

```bash
127.0.0.1:6379> GET hina:user:4
"Mike2"
127.0.0.1:6379> GET hina:user:99
(nil)
```

Key 不存在返回 nil。如果 Key 存在但 Value 不是 String（比如是个 Hash），会报错 `WRONGTYPE`，不会硬转。

### MSET：批量设置多个 key

```bash
127.0.0.1:6379> MSET hina:user:1 Tom hina:user:2 Jerry hina:user:3 Lucy
OK
```

一次设置多个键值对，Key 和 Value 成对交替写。**MSET 是原子执行的**，要么都成功，要么都不生效，不会出现一半成功一半失败。

### MGET：批量获取多个 key

```bash
127.0.0.1:6379> MGET hina:user:1 hina:user:2 hina:user:99
1) "Tom"
2) "Jerry"
3) (nil)
```

按你传入的顺序返回，不存在的 Key 给 nil。和 GET 不同，MGET 遇到不是 String 类型的 Key 不报错，直接返回 nil。批量读用 MGET 比循环 GET 少很多次网络往返。

### INCR：让一个整型的 key 自增 1

```bash
127.0.0.1:6379> SET article:1001:views 100
OK
127.0.0.1:6379> INCR article:1001:views
(integer) 101
127.0.0.1:6379> INCR article:1001:views
(integer) 102
127.0.0.1:6379> SET hina:user:1 Tom
OK
127.0.0.1:6379> INCR hina:user:1
(error) ERR value is not an integer or out of range
```

把值当整数加 1，返回加完后的结果。Key 不存在时按 0 开始，所以第一次 INCR 得到 1；值不是整数会报错。

**要点**：INCR 是一条命令完成“读出来、加一、写回去”，中间不会插进别的请求，所以并发下做计数不会丢数据。这是它和“先用 GET 读、在程序里加一、再 SET 写回”最大的区别。减 1 用 `DECR`；超出 64 位有符号整数的范围也会报错。

### INCRBY：让一个整型的 key 自增并指定步长

```bash
127.0.0.1:6379> INCRBY article:1001:views 10
(integer) 112
127.0.0.1:6379> INCRBY article:1001:views -2
(integer) 110
```

第二个参数是步长，例如 `INCRBY num 2` 让 num 自增 2。步长可以是负数，等于减；但必须是整数。专门做减法的命令是 `DECRBY key 步长`。

### INCRBYFLOAT：让一个浮点类型的数字自增并指定步长

```bash
127.0.0.1:6379> SET product:1:price 19.9
OK
127.0.0.1:6379> INCRBYFLOAT product:1:price 0.1
"20"
127.0.0.1:6379> INCRBYFLOAT product:1:price -0.5
"19.5"
```

返回的是字符串（带引号），末尾多余的 0 会被去掉，所以 19.9 加 0.1 显示为 `"20"`。

> 坑：价格、金额这类对精度敏感的数字，不要用浮点数累加，工程里通常换成整数按“分”存，或者用定点小数。INCRBYFLOAT 内部用 long double 计算，不是给财务场景设计的。

### SETNX：添加 String 类型的键值对，前提是 key 不存在

```bash
127.0.0.1:6379> SETNX hina:user:1 Jerry
(integer) 0
127.0.0.1:6379> SETNX hina:user:6 Jenny
(integer) 1
```

Key 不存在才设置，返回 1；Key 已存在就什么都不做，返回 0，原来的值不变。它等价于 `SET key value NX`。常用来做“只创建一次”的标记或抢锁；但它不能顺手设过期时间，做分布式锁要写成 `SET lock:1001 唯一标识 NX PX 10000`（上一篇 2.2 节讲过）。

### SETEX：添加键值对并指定有效期

```bash
127.0.0.1:6379> SETEX code:13800000000 300 123456
OK
127.0.0.1:6379> TTL code:13800000000
(integer) 300
127.0.0.1:6379> GET code:13800000000
"123456"
```

语法是 `SETEX key 秒数 value`，注意秒数在 value 前面。它等价于 `SET key value EX 300`，并且“写入”和“设置过期”是一条命令做完的，不会出现写完值还没来得及设过期就出问题的半截状态。毫秒版是 `PSETEX`。验证码、登录 Token 是最典型的用法。

[![图 3 String 的三种 value 与常用命令](../assets/1-1/fig-3-string.svg)](../assets/1-1/fig-3-string.svg)

## Key 的命名

Redis 的 Key 允许由多个单词组成层级结构，单词之间用英文冒号 `:` 隔开，常见的格式是：

```text
项目名:业务名:类型:id
```

这个格式不是强制的，可以按自己的需求增删词段。比如项目名叫 hina，有 user 和 product 两种数据，可以这样命名：

- user 相关：`hina:user:1`、`hina:user:2`
- product 相关：`hina:product:1`

如果 Value 是一个 Java 对象，比如 User，就把对象序列化成 JSON 字符串再存进去：

| KEY | VALUE |
| --- | --- |
| `hina:user:1` | `{"id":1,"name":"Tom","age":18}` |
| `hina:product:1` | `{"id":1,"name":"Cat","price":9999}` |

敲出来是这样：

```bash
127.0.0.1:6379> SET hina:user:1 '{"id":1,"name":"Tom","age":18}'
OK
127.0.0.1:6379> SET hina:product:1 '{"id":1,"name":"Cat","price":9999}'
OK
127.0.0.1:6379> KEYS hina:*
1) "hina:user:1"
2) "hina:product:1"
```

冒号只是大家约定俗成的分隔符，Redis 并不靠它做什么，但很多客户端和可视化工具会按冒号把 Key 显示成树形目录。统一前缀的好处是：看名字就知道存的是什么，同一业务的 Key 排在一起，按前缀查不容易误伤别的业务。

> 坑：这样用 String 存对象，改一个字段也要读出整个 JSON、改完再写回去，而且并发改不同字段会互相覆盖。要单独改某个字段，用下面的 Hash。另外 Key 本身也占内存，别把一大段内容当 Key。

[![图 4 Key 的层级命名与 JSON 值](../assets/1-1/fig-4-key-naming.svg)](../assets/1-1/fig-4-key-naming.svg)

## Hash 类型

Hash 也叫散列，它的 Value 是一个无序字典，结构类似 Java 里的 HashMap：一个 Key 下面挂着若干对 field 和 value。**Hash 可以把对象里的每个字段独立存起来**，针对单个字段做增删改查，不用整个对象读出来再写回去。比如购物车：Key 用购物车 id，field 用商品 id，value 用数量。

### HSET：添加或修改 hash 类型 key 的 field 的值

```bash
127.0.0.1:6379> HSET hina:user:1 name Tom age 18 city Tianjin
(integer) 3
127.0.0.1:6379> HSET hina:user:1 age 19
(integer) 0
127.0.0.1:6379> HSET hina:cart:1 1001 2 1002 1
(integer) 2
```

语法是 `HSET key field value [field value ...]`，可以一次写一对，也可以一次写多对。返回的是**新增的 field 个数**；field 已经存在时就是修改它的值，返回 0。后面的例子会接着用 `hina:user:1`（name=Tom，age=19，city=Tianjin）和 `hina:cart:1`（1001=2，1002=1）。

### HGET：获取一个 hash 类型 key 的 field 的值

```bash
127.0.0.1:6379> HGET hina:user:1 name
"Tom"
127.0.0.1:6379> HGET hina:user:1 age
"19"
127.0.0.1:6379> HGET hina:user:1 email
(nil)
```

一次只能取一个 field，不存在返回 nil。返回的 `"19"` 是字符串，不是数字，要让程序当数字用得自己转。

### HMSET：批量设置多个 field

```bash
127.0.0.1:6379> HMSET hina:user:2 name Jerry age 20
OK
```

一次设置多个 field，成功返回 OK。Redis 4.0 起官方已把它标为**弃用**（deprecated），因为它和 HSET 的多字段写法完全等价，新代码统一写 HSET 就行，不用专门记它。

### HMGET：批量获取多个 field 的值

```bash
127.0.0.1:6379> HMGET hina:user:1 name age email
1) "Tom"
2) "19"
3) (nil)
```

按请求的顺序返回，不存在的 field 给 nil。HGET 只能取一个，要一次取多个字段就用 HMGET。

### HGETALL：获取 hash 类型 key 中的所有 field 和 value

```bash
127.0.0.1:6379> HGETALL hina:user:1
1) "name"
2) "Tom"
3) "age"
4) "19"
5) "city"
6) "Tianjin"
```

把整个 Hash 都取回来，field 和 value 交替排列，返回的条目数是 field 数的两倍。Hash 是无序的，别依赖返回的先后顺序。

> 坑：一个 Hash 有几千个 field 时，HGETALL 一次全取会慢、也占网络带宽。只取需要的字段用 HMGET；要遍历全部用 `HSCAN` 分批。

### HKEYS：获取 hash 类型 key 中的所有 field

```bash
127.0.0.1:6379> HKEYS hina:user:1
1) "name"
2) "age"
3) "city"
```

只要 field 名，不要值。

### HVALS：获取 hash 类型 key 中的所有 value

```bash
127.0.0.1:6379> HVALS hina:user:1
1) "Tom"
2) "19"
3) "Tianjin"
```

只要值，不要 field 名。和 HKEYS 一样都是把整个 Hash 取回来，field 多时同样要小心。

### HDEL：删除 hash 类型 key 的一个或多个 field

```bash
127.0.0.1:6379> HDEL hina:user:1 city
(integer) 1
127.0.0.1:6379> HDEL hina:user:1 city
(integer) 0
```

返回真正删掉的 field 个数，不存在的忽略。HDEL 删的是 field；要删整个 Hash 还是用 `DEL hina:user:1`。当一个 Hash 的最后一个 field 被删掉，这个 Key 也会自动消失（再用 TTL 查就是 -2）。这里的 `hina:user:1` 只剩 name=Tom、age=19。

### HINCRBY：让一个 hash 类型 key 的字段自增并指定步长

```bash
127.0.0.1:6379> HINCRBY hina:cart:1 1001 1
(integer) 3
127.0.0.1:6379> HINCRBY hina:cart:1 1001 -2
(integer) 1
127.0.0.1:6379> HINCRBY hina:user:1 name 1
(error) ERR hash value is not an integer
```

给 Hash 里某个 field 的值加指定步长，返回加完后的结果。field 不存在时按 0 开始，所以新字段第一次就能加出步长来；值是整数才能加，否则报错。购物车里“加一件、减两件”就是它。浮点版是 `HINCRBYFLOAT`。加完的结果：`hina:cart:1` 里 1001 的数量是 1。

### HSETNX：添加 field，前提是这个 field 不存在

```bash
127.0.0.1:6379> HSETNX hina:user:1 name Jerry
(integer) 0
127.0.0.1:6379> HSETNX hina:user:1 email tom@hina.cn
(integer) 1
```

field 不存在才设置，返回 1；field 已存在就不覆盖、返回 0。整个 Key 不存在时会新建 Hash 再写入。它相当于 Hash 版的 SETNX。注意拼写是 **HSETNX**（H + SET + NX），很容易手滑多敲一个 T。

[![图 5 String 存整个 JSON 与 Hash 按字段存储的对比](../assets/1-1/fig-5-string-vs-hash.svg)](../assets/1-1/fig-5-string-vs-hash.svg)

## List 类型

Redis 的 List 可以看成一个**双向链表**：两头都能进出，既支持正向索引（0、1、2…），也支持反向索引（-1、-2…）。特征和 Java 的 LinkedList 类似：

- **有序**：元素按插入位置排好。
- **元素可以重复**。
- **插入和删除快**：在头尾加、删元素是常数时间。
- **查询速度一般**：按索引找中间的元素要从头或尾一个个数过去。

常用来存有序数据，比如朋友圈点赞列表、评论列表。因为两头都能进出，同一个类型既能当栈用（同一边进、同一边出），也能当队列用（一边进、另一边出）。底层实现：Redis 3.2 之后用 quicklist，可以理解为把多段紧凑存储的 listpack 串成一条双向链表，既省内存，也避免了超大链表节点带来的卡顿。

### LPUSH：向列表左侧插入一个或多个元素

```bash
127.0.0.1:6379> LPUSH hina:like:1001 user:1 user:2 user:3
(integer) 3
127.0.0.1:6379> LRANGE hina:like:1001 0 -1
1) "user:3"
2) "user:2"
3) "user:1"
```

从左边（头部）依次插入，返回插入后的列表长度。注意顺序：先插 user:1，再插 user:2 它俩排在 user:1 的左边，所以结果是 3、2、1。想要“最新点赞排最前面”，就用 LPUSH。

### LPOP：移除并返回列表左侧的第一个元素

```bash
127.0.0.1:6379> LPOP hina:like:1001
"user:3"
127.0.0.1:6379> LPOP hina:like:1001 2
1) "user:2"
2) "user:1"
```

弹出左边第一个元素，**弹出即从列表里删掉**；列表为空时返回 nil。第二条带了个数（`LPOP key count`），返回一组元素。count 参数是 Redis 6.2 才有的，旧版本一次只能弹一个。弹完这个列表就空了。

### RPUSH：向列表右侧插入一个或多个元素

```bash
127.0.0.1:6379> RPUSH hina:like:1001 user:1 user:2 user:3
(integer) 3
127.0.0.1:6379> LRANGE hina:like:1001 0 -1
1) "user:1"
2) "user:2"
3) "user:3"
```

从右边（尾部）依次插入，返回长度。和 LPUSH 对比：同样插 1、2、3，LPUSH 得到倒序，RPUSH 得到正序。队列常见的写法是 LPUSH 进、RPOP 出，或者 RPUSH 进、LPOP 出，两种都能先进先出。

### RPOP：移除并返回列表右侧的第一个元素

```bash
127.0.0.1:6379> RPOP hina:like:1001
"user:3"
127.0.0.1:6379> LRANGE hina:like:1001 0 -1
1) "user:1"
2) "user:2"
```

从右边弹出，弹出即删除；空列表返回 nil，同样支持 `RPOP key count`（6.2+）。

### LRANGE：返回一段下标范围内的所有元素

```bash
127.0.0.1:6379> RPUSH hina:like:1001 user:3 user:4 user:5
(integer) 5
127.0.0.1:6379> LRANGE hina:like:1001 0 -1
1) "user:1"
2) "user:2"
3) "user:3"
4) "user:4"
5) "user:5"
127.0.0.1:6379> LRANGE hina:like:1001 1 3
1) "user:2"
2) "user:3"
3) "user:4"
127.0.0.1:6379> LRANGE hina:like:1001 -1 -1
1) "user:5"
```

语法是 `LRANGE key start stop`，下标从 0 开始，**start 和 stop 都包含在内**；-1 表示最后一个，-2 是倒数第二个，所以 `0 -1` 就是全部。范围越界不报错，会截到实际存在的下标上（比如 `0 99` 只返回有的那些）。

LRANGE 不是 O(1)，取很靠后的范围或一次取很多元素会慢，分页可以每次取 `0 9`、`10 19` 这样的小段。

### BLPOP：阻塞式地弹出列表左侧第一个元素

```bash
127.0.0.1:6379> DEL task:queue
(integer) 0
127.0.0.1:6379> BLPOP task:queue 3
(nil)
(3.03s)
```

和 LPOP 类似，但列表里没有元素时不立刻返回，而是等着，最多等 timeout 秒；等到别的客户端往这个列表里放了元素，就马上弹出并返回；等满超时还没等到，返回 nil，redis-cli 会在下一行显示实际等了多久。timeout 写 0 表示一直等下去。

```bash
# 另一个客户端此时执行：
LPUSH task:queue task:1
# 被阻塞的 BLPOP 立刻返回：
1) "task:queue"
2) "task:1"
```

返回值是两个元素的数组：第一个是 Key 名，第二个是弹出的元素。之所以要返回 Key 名，是因为 BLPOP 可以同时监听多个 Key，比如 `BLPOP q1 q2 5`，从左到右检查，哪个先有元素就弹哪个；第一个元素告诉你数据来自哪个队列。

**要点**：阻塞期间客户端被挂起，不会空转占 CPU，也不会挡住其他客户端执行命令。但在 MULTI 事务里 BLPOP 不会阻塞，取不到就直接返回 nil，拿它做队列时要注意这一点。

### BRPOP：阻塞式地弹出列表右侧第一个元素

```bash
127.0.0.1:6379> RPUSH task:queue task:1 task:2
(integer) 2
127.0.0.1:6379> BRPOP task:queue 3
1) "task:queue"
2) "task:2"
```

阻塞版的 RPOP，从右边弹，其余和 BLPOP 一样。简单的消息队列就是：生产者 LPUSH 任务，消费者 BRPOP 阻塞等待。

> 坑：消费者拿到任务后进程挂了，任务就丢了（弹出即删除，没有确认机制）。要可靠的消息队列得用 Stream 的消费者组 + ACK，或者专业 MQ。

[![图 6 List 的双向链表结构与两端进出](../assets/1-1/fig-6-list.svg)](../assets/1-1/fig-6-list.svg)

## Set 类型

Redis 的 Set 结构和 Java 中的 HashSet 类似，可以看成是一个 value 为 null 的 HashMap。因为底层也是哈希表，所以具备和 HashSet 类似的特征：

- **无序**：元素没有先后位置。
- **元素不可重复**：同一个元素放多次只算一个。
- **查找快**：判断某个元素在不在是近似 O(1)。
- **支持交集、并集、差集**等集合运算。

常见用途：去重（点赞、抽奖的用户 id 丢进集合）、标签、共同关注（两个关注列表求交集）。

### SADD：向 set 中添加一个或多个元素

```bash
127.0.0.1:6379> SADD hina:post:1001:tags redis cache nosql
(integer) 3
127.0.0.1:6379> SADD hina:post:1001:tags redis mysql
(integer) 1
```

返回新增的元素个数。第二条里 redis 已经存在被忽略、mysql 是新的，所以只返回 1。元素重复不报错，直接忽略，所以去重就交给 SADD：返回值小于你传入的个数，就说明有重复。

### SREM：移除 set 中的指定元素

```bash
127.0.0.1:6379> SREM hina:post:1001:tags mysql redis
(integer) 2
```

移除一个或多个元素，返回真正移除的个数，不存在的忽略。删完这个集合只剩 cache、nosql。

### SCARD：返回 set 中元素的个数

```bash
127.0.0.1:6379> SCARD hina:post:1001:tags
(integer) 2
```

集合的“基数”，Key 不存在返回 0。

### SISMEMBER：判断一个元素是否存在于 set 中

```bash
127.0.0.1:6379> SISMEMBER hina:post:1001:tags cache
(integer) 1
127.0.0.1:6379> SISMEMBER hina:post:1001:tags redis
(integer) 0
```

在返回 1，不在返回 0。底层是哈希查找，集合里有几十万个元素也很快。

### SMEMBERS：获取 set 中的所有元素

```bash
127.0.0.1:6379> SMEMBERS hina:post:1001:tags
1) "cache"
2) "nosql"
```

取出全部元素，Set 无序，输出顺序不代表任何含义。元素很多时 SMEMBERS 会一次全取回来，遍历用 `SSCAN`，想随机取几个用 `SRANDMEMBER`，想随机取一个并删掉（抽奖）用 `SPOP`。

### SINTER：求多个 set 的交集

```bash
127.0.0.1:6379> SADD s1 a b c
(integer) 3
127.0.0.1:6379> SADD s2 b c d
(integer) 3
127.0.0.1:6379> SINTER s1 s2
1) "b"
2) "c"
```

交集，返回同时属于所有集合的元素。比如“我的关注”和“他的关注”求交集就是共同关注。想把结果存成一个新集合，用 `SINTERSTORE 新key s1 s2`。

### SDIFF：求多个 set 的差集

```bash
127.0.0.1:6379> SDIFF s1 s2
1) "a"
127.0.0.1:6379> SDIFF s2 s1
1) "d"
```

差集，返回“属于第一个集合、且不属于后面任何集合”的元素。**注意方向**：`SDIFF s1 s2` 是 s1 减 s2，反过来结果是另一个。想把结果存起来用 `SDIFFSTORE`。

### SUNION：求多个 set 的并集

```bash
127.0.0.1:6379> SUNION s1 s2
1) "a"
2) "b"
3) "c"
4) "d"
```

并集，把几个集合合在一起，重复的只留一个。想把结果存起来用 `SUNIONSTORE`。

> 注：SINTER、SDIFF、SUNION 的示例输出是按小集合常见顺序写的，Set 无序，你那里顺序不同是正常的。

[![图 7 Set 的交集、差集、并集](../assets/1-1/fig-7-set.svg)](../assets/1-1/fig-7-set.svg)

## Sorted Set 类型

Sorted Set（ZSet，有序集合）可以看成在 Set 的基础上，给每个元素挂了一个分数（score）。Redis 会按 score 从小到大自动排好序。和 Set 对比：

- 元素（member）仍然不能重复，但 **score 可以重复**；score 相同的元素按成员的字典序排。
- 每个元素都带着 score，随时可以改，改完位置自动调整。
- 按 rank（排名）取一段、按 score（分数）取一段都很快。底层是**跳表 + 哈希表**：跳表负责排序和范围查询，哈希表负责按成员快速找 score。

普通 Set 无序，凡是要“排序、排名、按分数范围取”的，就用 ZSet。典型用途：排行榜（积分榜、热搜榜）、延迟队列（score 存到期时间戳）。

### ZADD：添加元素；成员已存在时更新它的 score

```bash
127.0.0.1:6379> ZADD rank:score 3500 user:1 4200 user:2 2800 user:3 3900 user:4
(integer) 4
127.0.0.1:6379> ZADD rank:score 3600 user:1
(integer) 0
```

语法是 `ZADD key score member [score member ...]`，**score 在前、member 在后**，成对出现。返回新增的成员数；成员已存在时是更新它的分数，返回 0，位置会自动按新分数调整。所以这里是 user:1 从 3500 改成 3600。

Redis 6.2 起 ZADD 支持选项 `NX`（只新增）、`XX`（只更新）、`GT` / `LT`（新分数更大 / 更小时才更新）、`CH`（返回值改成“新增 + 被修改”的个数）。注意 score 是双精度浮点数，排行榜、时间戳用整数没问题，不要拿它做需要精确的小数累加。

### ZINCRBY：让指定元素的 score 自增，步长为指定的增量

```bash
127.0.0.1:6379> ZINCRBY rank:score 100 user:1
"3700"
```

给某个成员的 score 加上增量，返回加完后的分数（字符串形式，带引号）。成员不存在时从 0 开始加并创建它。点赞加一、赢一局加分就是它。现在分数是：user:3 2800、user:1 3700、user:4 3900、user:2 4200。

### ZSCORE：获取指定元素的 score 值

```bash
127.0.0.1:6379> ZSCORE rank:score user:1
"3700"
127.0.0.1:6379> ZSCORE rank:score user:99
(nil)
```

返回字符串，成员不存在返回 nil。

### ZRANK：获取指定元素的排名（从低到高）

```bash
127.0.0.1:6379> ZRANK rank:score user:1
(integer) 1
```

按 score 从小到大排，**排名从 0 开始**，成员不存在返回 nil。当前顺序：user:3（2800）第 0、user:1（3700）第 1、user:4（3900）第 2、user:2（4200）第 3。

### ZREVRANK：获取指定元素的排名（从高到低）

```bash
127.0.0.1:6379> ZREVRANK rank:score user:1
(integer) 2
```

按 score 从大到小排时的名次。榜单一般分数越高越靠前，展示“第几名”用 ZREVRANK，而且它从 0 开始，给用户看要加 1。

### ZCARD：获取有序集合的元素个数

```bash
127.0.0.1:6379> ZCARD rank:score
(integer) 4
```

Key 不存在返回 0。

### ZCOUNT：统计 score 值在给定范围内的元素个数

```bash
127.0.0.1:6379> ZCOUNT rank:score 3500 4000
(integer) 2
127.0.0.1:6379> ZCOUNT rank:score (3700 4000
(integer) 1
```

min 和 max 默认都包含在内：第一条 3500 到 4000 包含 user:1（3700）和 user:4（3900）。在数字前加半角括号 `(` 表示**开区间**，不包含这个端点：第二条是大于 3700 且小于等于 4000，只剩 user:4。min / max 也可以写 `-inf`、`+inf` 表示负无穷和正无穷。

### ZRANGE：按 score 从小到大取指定排名范围内的元素

```bash
127.0.0.1:6379> ZRANGE rank:score 0 2 WITHSCORES
1) "user:3"
2) "2800"
3) "user:1"
4) "3700"
5) "user:4"
6) "3900"
127.0.0.1:6379> ZRANGE rank:score 0 -1
1) "user:3"
2) "user:1"
3) "user:4"
4) "user:2"
```

start、stop 是排名下标，从 0 开始，闭区间，-1 表示最后一个，和 LRANGE 的下标规则一样。`WITHSCORES` 会带上分数，按“成员、分数”交替返回，条数翻倍；不加就只返回成员。

Redis 6.2 起 ZRANGE 还支持 `REV`（倒序，等于 ZREVRANGE）、`BYSCORE`（按分数范围取，等于 ZRANGEBYSCORE）、`LIMIT offset count`（分页），旧的那几个命令仍然可以用。

### ZREVRANGE：按 score 从大到小取指定排名范围内的元素

```bash
127.0.0.1:6379> ZREVRANGE rank:score 0 2 WITHSCORES
1) "user:2"
2) "4200"
3) "user:4"
4) "3900"
5) "user:1"
6) "3700"
```

从高到低排着取。取积分榜前 3 名就是 `ZREVRANGE rank:score 0 2 WITHSCORES`。

### ZRANGEBYSCORE：按 score 范围取元素

```bash
127.0.0.1:6379> ZRANGEBYSCORE rank:score 3500 4000
1) "user:1"
2) "user:4"
127.0.0.1:6379> ZRANGEBYSCORE rank:score 3500 4000 WITHSCORES LIMIT 0 1
1) "user:1"
2) "3700"
```

和 ZCOUNT 的范围写法一样（闭区间，加 `(` 是开区间，`-inf` / `+inf` 可用），区别是返回元素本身，并且按 score 从小到大排好。`WITHSCORES` 带上分数，`LIMIT offset count` 在结果里分页：第一条是取范围内全部，第二条是从第 0 个起只取 1 个。

上一篇的延迟队列（4.2 节）就是 score 存到期时间戳，用 `ZRANGEBYSCORE delay:orders 0 <当前时间戳> LIMIT 0 10` 取到时间的任务。

### ZREM：删除有序集合中的一个或多个指定元素

```bash
127.0.0.1:6379> ZREM rank:score user:4 user:99
(integer) 1
```

只比成员名，和 score 无关；返回真正删掉的个数，user:99 不存在不计。删掉后其他成员的排名自动前移。删完剩 user:3（2800）、user:1（3700）、user:2（4200）。

### ZDIFF：求多个有序集合的差集

```bash
127.0.0.1:6379> ZADD z1 1 a 2 b 3 c
(integer) 3
127.0.0.1:6379> ZADD z2 2 b 3 c 4 d
(integer) 3
127.0.0.1:6379> ZDIFF 2 z1 z2
1) "a"
127.0.0.1:6379> ZDIFF 2 z1 z2 WITHSCORES
1) "a"
2) "1"
```

第一个参数 `numkeys` 是要参与运算的集合个数，后面紧跟这么多个 Key（所以是 `ZDIFF 2 z1 z2`，不是 `ZDIFF z1 z2`）。返回在 z1 里、不在 z2 里的成员（差集只看成员在不在，不看分数），结果按 score 从小到大排；`WITHSCORES` 带上分数。

### ZINTER：求多个有序集合的交集

```bash
127.0.0.1:6379> ZINTER 2 z1 z2 WITHSCORES
1) "b"
2) "4"
3) "c"
4) "6"
```

只保留所有集合里都有的成员。和 Set 的交集不同，**ZSet 求交集时每个成员的分数要按规则合并**：默认 `AGGREGATE SUM`，把各个集合里的分数相加，所以 b 是 2 + 2 = 4，c 是 3 + 3 = 6。可以改成 `MIN`（取最小）、`MAX`（取最大），还能用 `WEIGHTS` 给每个集合的分数乘权重（例如 `ZINTER 2 z1 z2 WEIGHTS 1 2`）。结果按合并后的 score 排序。

### ZUNION：求多个有序集合的并集

```bash
127.0.0.1:6379> ZUNION 2 z1 z2 WITHSCORES
1) "a"
2) "1"
3) "b"
4) "4"
5) "d"
6) "4"
7) "c"
8) "6"
```

并集，所有成员都保留；同时出现在多个集合的成员，分数按和 ZINTER 一样的规则合并（默认相加），所以 b 是 2 + 2 = 4，c 是 3 + 3 = 6，只在 z2 里的 d 保持 4。分数相同按成员字典序排，所以 b 排在 d 前面。

> 注：ZDIFF、ZINTER、ZUNION 是 Redis 6.2 新增的只读命令，不会改动原来的 Key；更早的版本只有 ZDIFFSTORE、ZINTERSTORE、ZUNIONSTORE，会把结果写到一个新 Key 里，需要再读出来。

[![图 8 ZSet 按 score 排序的排行榜](../assets/1-1/fig-8-zset.svg)](../assets/1-1/fig-8-zset.svg)

## 怎么选数据类型

先问一句“这个 Value 是什么形状”，不同形状对应不同类型的 Key：

| 形状 | 类型 | 典型用途 |
| --- | --- | --- |
| 就一个值：字符串、数字、一整段 JSON | String | 缓存、计数、验证码、分布式锁 |
| 一个对象、有多个字段，而且会单独改某个字段 | Hash | 用户资料、购物车 |
| 有顺序、可以有重复、从两端进出 | List | 简单队列、时间线、最近 N 条记录 |
| 不重复，要判断在不在，要做交并差 | Set | 去重、标签、共同关注 |
| 不重复，还要排序、排名、按分数范围取 | Sorted Set | 排行榜、延迟队列 |

[![图 9 按需求选数据类型的决策图](../assets/1-1/fig-9-choose.svg)](../assets/1-1/fig-9-choose.svg)

几条容易踩的坑：

1. **用 String 存整个对象**，改一个字段也要全量反序列化再写回，并发改不同字段还会互相覆盖；字段多、要单独改，用 Hash。
2. **一个 Key 的类型由第一次写入决定**，之后不能直接改类型，只能先删再建；不要前面当 String 用、后面又当 Hash 用。
3. **List 当消息队列**可以，但弹出即删除，消费者崩溃会丢任务，要可靠用 Stream。
4. **集合元素多的时候**，`SMEMBERS`、`ZRANGE key 0 -1`、`HGETALL` 这种全量读很危险，要分批或分页。
5. **单条命令是原子的**，但“先读出来再写回去”是两条命令，中间可能被别的请求插进来；需要组合原子性，用 Lua 脚本或事务。

## 一页速查

通用命令：

| 命令 | 作用 | 返回值 |
| --- | --- | --- |
| `KEYS pattern` | 匹配模板的所有 Key（生产慎用） | Key 列表 |
| `SCAN cursor MATCH ... COUNT ...` | 分批遍历 Key | 游标 + 本批 Key |
| `EXISTS key ...` | 判断是否存在 | 存在的个数（0/1/…） |
| `DEL key ...` | 删除 | 实际删除的个数 |
| `EXPIRE key 秒` | 设置过期时间 | 1 成功 / 0 Key 不存在 |
| `TTL key` | 查看剩余有效期 | 正数秒数 / -1 永久 / -2 不存在 |
| `PERSIST key` | 取消过期，变成永久 | 1 成功 / 0 |

五种数据类型：

| 类型 | 新增 / 修改 | 查询 | 删除 |
| --- | --- | --- | --- |
| String | `SET` `MSET` `INCR` `INCRBY` `INCRBYFLOAT` `SETNX` `SETEX` | `GET` `MGET` | `DEL` |
| Hash | `HSET` `HMSET`（已弃用）`HINCRBY` `HSETNX` | `HGET` `HMGET` `HGETALL` `HKEYS` `HVALS` `HLEN` `HSCAN` | `HDEL` `DEL` |
| List | `LPUSH` `RPUSH` | `LPOP` `RPOP` `LRANGE` `LLEN` `BLPOP` `BRPOP` | `LPOP` `RPOP`（弹出即删）`LREM` |
| Set | `SADD` | `SISMEMBER` `SCARD` `SMEMBERS` `SINTER` `SDIFF` `SUNION` `SSCAN` | `SREM` `SPOP` |
| Sorted Set | `ZADD` `ZINCRBY` | `ZSCORE` `ZRANK` `ZREVRANK` `ZCARD` `ZCOUNT` `ZRANGE` `ZREVRANGE` `ZRANGEBYSCORE` `ZDIFF` `ZINTER` `ZUNION` | `ZREM` `ZPOPMIN` `ZPOPMAX` |

返回值怎么看：`(integer)` 后面是整数，多为个数或 0/1；`"xxx"` 是字符串；`nil` 是没有；`OK` 是成功；`error` 开头是报错，常见的是类型不对（`WRONGTYPE`）和值不是整数（`not an integer`）。

一句话对应：**String 一个值、Hash 一个对象、List 一个有序列表、Set 一个不重复的集合、Sorted Set 一个带分数的排行榜。**
