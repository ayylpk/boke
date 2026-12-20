---
title: "Redis 中如何使用缓存，容易出现哪些问题？"
summary: "先讲清旁路缓存的读写流程，再把缓存穿透、击穿、雪崩逐个拆开：是什么、为什么打垮数据库、有哪些解法（缓存空值、布隆过滤器、互斥锁、逻辑过期、TTL 随机、降级限流、多级缓存、预热），以及每种解法的代价和怎么选。代码用 Java + Spring Boot + Spring Data Redis。"
category: redis
date: 2026-12-20
level: 进阶
type: 教程
tags: ["Redis", "缓存", "缓存穿透", "缓存击穿", "缓存雪崩", "布隆过滤器"]
draft: false
---

上一篇把 Redis 的常用数据结构和命令过了一遍，这一篇回到 Redis 最主要的用途——**缓存**。先用一节把“缓存怎么用”讲清楚，重点放在后面：用了缓存之后最容易遇到的三个问题——**缓存穿透、缓存击穿、缓存雪崩**。每个问题都按“是什么 → 为什么会出问题 → 怎么解决 → 每种解法的代价”来讲，代码用 Java + Spring Boot + Spring Data Redis。

## Redis 怎么用于缓存

这一节只做铺垫，重点在后面。

### 旁路缓存是怎么走的

业务代码里最常用的缓存写法叫**旁路缓存（Cache Aside）**：数据库是数据的“底稿”，Redis 是放在数据库前面的一层“热数据”。读的时候先看 Redis，Redis 没有再去数据库找，顺手把结果记到 Redis 里；写的时候先改数据库，再把 Redis 里对应的那份删掉，等下次读的时候自然重建。

**读的流程：**

1. 应用先查 Redis：`GET article:1001`。
2. **命中**：Redis 有值，反序列化后直接返回，完全不碰数据库。
3. **未命中**：Redis 返回 nil，去数据库查。
4. 查到后写回 Redis 并设置过期时间 TTL，再返回；数据库也没有，就走空结果的处理（这正是后面“缓存穿透”要讲的地方）。

**写的流程：**

1. 先更新数据库。
2. 再删除缓存：`DEL article:1001`。为什么是删而不是把新值写进缓存？因为两个写请求一前一后写数据库、再写缓存，缓存的顺序可能和数据库相反，留下旧值；删掉更简单，下一次读自然按数据库重建。而且删缓存只有一次操作，代价小。

敲出来大概是：

```bash
127.0.0.1:6379> SET article:1001 '{"id":1001,"title":"Redis 缓存"}' EX 1800
OK
127.0.0.1:6379> GET article:1001
"{\"id\":1001,\"title\":\"Redis 缓存\"}"
127.0.0.1:6379> TTL article:1001
(integer) 1793
127.0.0.1:6379> DEL article:1001
(integer) 1
```

应用侧的代码：

```java
public Article getById(Long id) {
    String key = "article:" + id;
    String json = redis.opsForValue().get(key);       // 1. 先查缓存
    if (json != null) {                                // 2. 命中：直接返回
        return JSON.parseObject(json, Article.class);
    }
    Article article = articleMapper.selectById(id);   // 3. 未命中：查数据库
    if (article != null) {                             // 4. 回填缓存，一定要带 TTL
        redis.opsForValue().set(key, JSON.toJSONString(article), 30, TimeUnit.MINUTES);
    }
    return article;
}

public void updateById(Article article) {
    articleMapper.updateById(article);                 // 1. 先更新数据库
    redis.delete("article:" + article.getId());        // 2. 再删除缓存，下次读取时重建
}
```

两个容易被忽略的点：

- **回填缓存一定要设过期时间。** 不设 TTL 的缓存一旦和数据库不一致，就会一直错下去，没有自愈的机会。
- **先更新数据库再删缓存，仍可能有一小段时间读到旧值**：读请求刚好在“写库”和“删缓存”之间把旧值又回填了。对一致性要求极高的场景，要上延迟双删、订阅数据库变更日志删缓存，或者对读写加锁，这些不在本篇展开。对绝大多数业务，“TTL 兜底 + 删缓存”就够了。

[![图 1 旁路缓存的读流程与写流程](../assets/1-2/fig-1-cache-aside.svg)](../assets/1-2/fig-1-cache-aside.svg)

### 三个问题先摆出来

缓存加上了，性能确实好了，但流量和异常都集中到了“缓存和数据库之间”这一层。最常见的三个问题：

- **缓存穿透**：查的是数据库里根本不存在的 Key。缓存里自然没有，数据库里也查不到，结果每个这样的请求都穿过缓存直达数据库，缓存形同虚设。
- **缓存击穿**：某个热点 Key 刚好过期的那一瞬间，大量并发请求同时没命中缓存，一起去查数据库。
- **缓存雪崩**：大量 Key 在同一时间集中失效，或者 Redis 整个挂了，请求全部压到数据库。

一句话区分：**穿透是“数据不存在”，击穿是“一个热点 Key 失效”，雪崩是“一大批 Key 失效或整个缓存层没了”。**

[![图 2 缓存穿透、击穿、雪崩对照](../assets/1-2/fig-2-three-problems.svg)](../assets/1-2/fig-2-three-problems.svg)

## 缓存穿透

### 什么是缓存穿透

缓存穿透，就是请求去查一个**数据库中根本不存在的 Key**。正常数据第一次查库之后会写进缓存，后面就命中了；但不存在的数据没有东西可写回缓存，于是每次请求都是“缓存未命中 → 查数据库 → 数据库也没有 → 返回空”，数据库白白挨了每一次打。数据本身不存在，缓存也就永远建不起来，所以叫“穿透”——请求穿过了缓存，直接打到数据库。

典型来源是**恶意攻击**：用 `id = -1`、`id = 99999999` 这种根本不可能存在的参数，高并发地刷接口。参数不在正常范围里，代码不校验，缓存里也没东西，每一下都落到数据库上，数据库很容易被打满。也不只是攻击：商品下架后 ID 被删掉、旧链接还在被访问，也会出现同样的流量。

[![图 3 缓存穿透：没有防护时每次都打到数据库](../assets/1-2/fig-3-penetration.svg)](../assets/1-2/fig-3-penetration.svg)

针对大量请求绕过缓存直接打数据库，常用的办法有两种：**缓存空值**、**布隆过滤器**。实际项目里通常两层一起用。

### 方案一：缓存空值

思路很直接：数据库查出来是 null，也往 Redis 里写一个特殊的值表示“确认不存在”，比如空字符串 `""`，并给它一个较短的有效期。下次同一个 Key 再来，Redis 命中这个空值，应用就知道“不存在”，直接返回 null，不再查库。

```java
public Article getById(Long id) {
    String key = "article:" + id;
    String json = redis.opsForValue().get(key);
    if (json != null) {
        // 空串代表“确认为空”，直接返回 null，不再查库
        return "".equals(json) ? null : JSON.parseObject(json, Article.class);
    }
    Article article = articleMapper.selectById(id);
    if (article == null) {
        // 缓存空值，TTL 必须短（30 秒到 5 分钟），否则数据补录后长时间读不到
        redis.opsForValue().set(key, "", 2, TimeUnit.MINUTES);
        return null;
    }
    redis.opsForValue().set(key, JSON.toJSONString(article), 30, TimeUnit.MINUTES);
    return article;
}
```

**优点：**

- 实现简单，代码改动很小，就在原来 `getById` 上加一个 if 分支。
- 能挡住绝大多数重复的恶意请求：同一个不存在的 Key 第二次来就命中空值了，不再打数据库。

**缺点：**

- 会占用额外内存：攻击者如果每次换一个不同的不存在的 ID，就会写进去一大堆空值。所以要给空值设短 TTL，也可以对空值用单独的内存策略；极端情况要配合限流或布隆过滤器。
- 有一小段时间的数据不一致：比如空值缓存 2 分钟，这 2 分钟内数据被补录进了数据库，读到的还是 null；要等这个空值过期才读到真数据。

所以**空值的 TTL 一定要短，而且要和“数据新增 / 更新”联动**——新增记录时主动把这个 Key 删掉，不必等它自然过期：

```java
// 新增或更新记录成功后，顺手清掉之前占位的空值
redis.delete("article:" + article.getId());
```

### 方案二：布隆过滤器

先借一句《英雄联盟》里布隆的台词——“**站在布隆后面**”。布隆过滤器就像挡在 Redis 前面的那面盾：请求进来先问它一句“这个 Key 可能存在吗”，它说不可能，请求就到此为止，连 Redis 和数据库都不用碰。下面这张是手绘替身，意思到位就行。

[![图 4 站在布隆后面：布隆过滤器挡在 Redis 前面](../assets/1-2/fig-4-bloom-shield.svg)](../assets/1-2/fig-4-bloom-shield.svg)

**它是什么**：由一个**位数组（bitmap）**和**多个哈希函数**组成，用极小的空间回答一个问题——“这个元素**可能存在**，还是**一定不存在**”。因为用的是位数组，空间效率极高：按每个元素 10 bit 算，1 亿个元素大约只要 120MB 内存。代价是它会误判（说“可能存在”时不一定真的存在），并且标准的布隆过滤器不支持删除。

**原理：bitmap + 多哈希。**

1. 准备一个初始全为 0 的位数组，长度为 m 位；准备 k 个不同的哈希函数。
2. **写入**元素时：用 k 个哈希函数分别算出 k 个下标，把这 k 个位置全部置为 1。
3. **查询**元素时：同样算出 k 个下标，看它们是不是全为 1。
   - 只要有一位是 0 → 这个元素**一定不存在**（如果写入过，那一位早该被置成 1 了）。
   - k 位全是 1 → 这个元素**可能存在**（那些 1 可能是别的元素留下的，不能确定是自己）。

[![图 5 布隆过滤器的位数组与查询判定](../assets/1-2/fig-5-bloom.svg)](../assets/1-2/fig-5-bloom.svg)

**误判从哪来**：不同 Key 经过哈希可能落到相同的位置，哈希位会重叠。某个根本没写入过的 Key，它算出来的 k 个位置如果恰好都被别的元素置成了 1，就会被误判为“可能存在”。位数组越小、元素越多、k 选得不合适，误判率越高。

**参数怎么定**：使用方只需要给两个数——预计要放多少个元素 n、能接受多大的误判率 p；位数组长度 m 和哈希函数个数 k 由公式算出来。

- m = -n × ln(p) ÷ (ln2)²：大约每个元素 9.6 bit，k 取 7 个哈希，误判率约 1%。工程上按每个元素 10 bit 估算内存。
- 位数组越大误判率越低，但内存也越大。n 估小了，元素一多误判率会迅速恶化，所以宁可估大一些。

**为什么不能删除**：一个位置上的 1 可能是好几个元素共同置的，你删元素时把这个位置清 0，会把别的元素也“删”掉。所以标准布隆过滤器只增不减；要支持删除得用计数布隆过滤器（每个位置改成计数器，多占几倍内存）或布谷鸟过滤器，代价都更高。缓存场景里通常这么处理：数据库里数据确实删了，就接受“过滤器还说它可能存在”，让请求走到缓存空值那一层兜底，或者定期重建过滤器。

代码（Redisson 的 `RBloomFilter`，底层用 Redis 的位操作实现，不需要额外装 RedisBloom 模块）：

```java
// 初始化：第一个参数是预计元素个数，第二个是能接受的误判率
RBloomFilter<String> bloom = redissonClient.getBloomFilter("article:bloom");
bloom.tryInit(1_000_000L, 0.01);   // 100 万条，1% 误判

// 写入：数据新增时调用（tryInit 只需在启动时执行一次，过滤器存在 Redis 里，多个实例共用）
bloom.add("article:" + id);

// 查询：缓存未命中之前先过它
if (!bloom.contains("article:" + id)) {
    return null;   // 一定不存在，直接短路，不查 Redis 也不查 DB
}
```

两个前提：上线前要把数据库里已有的 id 全部 `add` 进去（预热），否则老数据会全部被判定成“一定不存在”；之后每新增一条记录，都要 `add` 一次。

**它和缓存空值怎么配合**：请求进来先过布隆过滤器，返回 false 的直接返回 null；返回 true 的（真实的 id，加上那约 1% 的误判）再走“Redis → 数据库 → 缓存空值”的正常流程。一层挡掉绝大多数不存在的 Key，漏网的极少数误判由空值缓存在 Redis 这层接住。

### 两种方案怎么选

- **缓存空值**：改动最小，实现简单；缺点是占内存、有短时间不一致（新增时要顺手删空值 Key）。
- **布隆过滤器**：多引入一个组件和启动预热，误判率和删除要提前想清楚；但内存占用小、挡请求最彻底，适合用户 ID、商品 ID 这类会被恶意枚举的接口。

常见做法：**先上缓存空值，攻击变多或者内存吃紧，再在前面加布隆过滤器。**

## 缓存击穿

### 什么是缓存击穿

缓存击穿和缓存穿透名字像，原因完全不同。击穿指的是**一个真实存在、缓存里也有的热点 Key 刚好过期了**。在过期的那一瞬间，所有并发请求同时未命中缓存，一起打到数据库，把数据库压垮；等第一个请求查完重建好缓存，后面才恢复。

区别记住一句：**穿透是“数据根本不存在，缓存建不起来”；击穿是“数据存在，缓存刚好在这一刻失效”。**

典型场景：秒杀商品的热点详情、热搜榜第一条、置顶公告——这类“热点 + 会过期”的 Key 才容易被击穿。

[![图 6 缓存击穿：热点 Key 过期瞬间，大量请求同时回源](../assets/1-2/fig-6-breakout.svg)](../assets/1-2/fig-6-breakout.svg)

解决思路有两条路：要么只放一个请求去查库重建，其他请求等着——**互斥锁**；要么不让请求等着，先返回旧数据、后台悄悄重建——**逻辑过期**。

### 方案一：互斥锁（强一致，牺牲可用性）

做法：缓存未命中时不急着查数据库，先抢一把分布式锁（Redis 的 `SET NX`）。**只有抢到锁的那一个线程**去查数据库、重建缓存，其他线程等一小会儿再重试读缓存。为了保证强一致，抢到锁之后还要做一次**双重检查**：看一次缓存是不是已经被别人重建好了。

先看锁在 redis-cli 里的样子：

```bash
127.0.0.1:6379> SET lock:article:1001 3f6b2c NX PX 10000
OK
127.0.0.1:6379> SET lock:article:1001 9a41d0 NX PX 10000
(nil)
127.0.0.1:6379> TTL lock:article:1001
(integer) 9
```

`NX` 保证同一时刻只有一个客户端能设置成功，`PX 10000` 让锁 10 秒后自动过期，防止拿到锁的进程挂了之后锁永远不释放。释放锁必须先比较 value 再删除，并用 Lua 保证这两步是原子的，否则可能把别人的锁删掉（上一篇讲分布式锁时详细讲过）：

```lua
-- KEYS[1] = 锁的 Key，ARGV[1] = 加锁时写入的唯一值
if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
end
return 0
```

完整代码：

```java
private static final int MAX_RETRY = 10;

public Article getByIdWithLock(Long id) {
    String key = "article:" + id;
    String lockKey = "lock:article:" + id;

    for (int i = 0; i < MAX_RETRY; i++) {
        String json = redis.opsForValue().get(key);
        if (json != null) return JSON.parseObject(json, Article.class);

        String lockVal = UUID.randomUUID().toString();
        // 只有抢到锁的线程去查库，锁 10 秒自动过期
        Boolean ok = redis.opsForValue().setIfAbsent(lockKey, lockVal, 10, TimeUnit.SECONDS);
        if (Boolean.TRUE.equals(ok)) {
            try {
                // 双重检查：等锁期间可能已经有人重建完并把锁释放了
                json = redis.opsForValue().get(key);
                if (json != null) return JSON.parseObject(json, Article.class);

                Article article = articleMapper.selectById(id);
                if (article == null) return null;
                redis.opsForValue().set(key, JSON.toJSONString(article), 30, TimeUnit.MINUTES);
                return article;
            } finally {
                // 释放锁：比较 value 再删除，Lua 保证原子
                String lua = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
                redis.execute(new DefaultRedisScript<>(lua, Long.class), Collections.singletonList(lockKey), lockVal);
            }
        }
        // 没抢到锁：等 50ms 再回到循环开头看缓存
        try {
            Thread.sleep(50);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
    }
    // 重试次数用完还没等到：兜底直接查一次数据库（也可以降级返回旧值 / 交给上层处理）
    return articleMapper.selectById(id);
}
```

> 改动说明：草稿里用的是“抢不到锁就递归调用自己”。递归没有上限，热点越热、重试的线程越多，容易把线程栈和连接池拖垮；这里改成有上限的循环（最多 10 次、每次等 50ms），次数用完直接查一次库兜底，行为可控。

**优点**：数据一致性强，数据库只会被查一次，重建完缓存之后其他线程读到的就是新值；实现也不算复杂。

**缺点**：

- 其他线程要阻塞等待（自旋重试），吞吐量下降；等的时间就是那一个线程查库 + 写缓存的时间。
- 有死锁风险，必须靠“设置过期时间 + finally 里释放锁”兜底。
- 锁的过期时间不好定：如果查库加重建耗时超过 10 秒，锁提前过期，别的线程会再进来查一次库；定长了又怕故障时锁迟迟不释放。生产上一般直接用 Redisson 的锁（看门狗自动续期）。

### 方案二：逻辑过期（不阻塞，牺牲一致性）

“逻辑过期”就是**假过期**：往 Redis 里存的时候不设置 TTL（Redis 层面这个 Key 永远不过期），而是把“什么时候算过期”写在 value 里，读到数据后由业务代码自己判断这个时间过没过。

value 的结构：

```java
class RedisData<T> {
    private LocalDateTime expireTime;   // 逻辑过期时间
    private T data;                     // 真正的数据
    // 构造方法、getter / setter 省略
}
```

存进去之后在 redis-cli 里看是这样（`TTL` 是 -1，代表没有设置过期时间）：

```bash
127.0.0.1:6379> GET article:1001
"{\"data\":{\"id\":1001,\"title\":\"Redis 缓存\"},\"expireTime\":\"2026-12-20T21:30:00\"}"
127.0.0.1:6379> TTL article:1001
(integer) -1
```

读取逻辑：

1. Redis 里没这个 Key：冷启动场景，另说（可以走预热，或者走互斥锁回源）。
2. 反序列化出 `expireTime` 和 `data`，`expireTime` 还没到：没过期，直接返回。
3. 已经过了 `expireTime`：不管它，**先把旧数据直接返回**给用户，不阻塞；同时用 `SET NX` 抢一把“重建锁”，抢到的线程开一个异步线程去查数据库，把新数据和新的 `expireTime` 写回 Redis（仍然不设 TTL）；抢不到重建锁的直接返回旧值，说明已经有人在重建了。

完整代码：

```java
public Article getByIdLogical(Long id) {
    String key = "article:" + id;
    String json = redis.opsForValue().get(key);
    if (json == null) return null;            // 冷启动场景，另说（预热或走互斥锁回源）

    RedisData<Article> rd = JSON.parseObject(json, new TypeReference<RedisData<Article>>() {});
    if (rd.getExpireTime().isAfter(LocalDateTime.now())) {
        return rd.getData();                  // 没过期，直接返回
    }

    // 已逻辑过期：先返回旧数据，同时异步重建
    String rebuildKey = "lock:rebuild:" + id;
    if (Boolean.TRUE.equals(redis.opsForValue().setIfAbsent(rebuildKey, "1", 10, TimeUnit.SECONDS))) {
        REBUILD_POOL.submit(() -> {           // 单独的线程池，别用业务线程池
            try {
                // 再检查一次：从拿到锁到真正执行，可能别人已经重建好了
                RedisData<Article> now = JSON.parseObject(
                        redis.opsForValue().get(key), new TypeReference<RedisData<Article>>() {});
                if (now != null && now.getExpireTime().isAfter(LocalDateTime.now())) return;

                Article fresh = articleMapper.selectById(id);
                if (fresh == null) return;    // 库里已经没了：保留旧值，等主动删除或下次过期
                RedisData<Article> nd = new RedisData<>(LocalDateTime.now().plusMinutes(30), fresh);
                redis.opsForValue().set(key, JSON.toJSONString(nd));   // 不设 Redis TTL
            } finally {
                redis.delete(rebuildKey);
            }
        });
    }
    return rd.getData();                      // 关键：返回旧值，不阻塞
}
```

`REBUILD_POOL` 是一个有界队列的独立线程池，重建任务和正常业务线程分开，避免重建把业务线程占满；示例里释放重建锁直接 `delete`，生产上同样建议校验 value，或者直接用 Redisson 的锁。

> 改动说明：草稿里 `RedisData` 的 `data` 声明成 `Object`，直接 `(Article) rd.getData()` 强转会出问题——Fastjson 反序列化后 `data` 是 `JSONObject`，不是 `Article`，运行时报 `ClassCastException`。这里改成泛型 `RedisData<Article>`，用 `TypeReference` 指定真实类型解析。

**优点**：不阻塞，所有请求立刻有响应，吞吐量高；缓存永远存在，不会出现“热点 Key 过期瞬间打爆数据库”。

**缺点**：

- **数据不一致**：过期到重建完成之间，一部分请求拿到的是旧数据。能接受“短暂脏读”的业务才适合。
- **数据永远不过期**：内存里会一直留着这些 Key，只能靠定期清理或只对热点数据使用逻辑过期。
- **冷启动和数据不存在要另外处理**：Key 被删了或从没进过缓存，得靠预热或互斥锁回源；重建失败也要保留旧值、等下一次请求再触发重建。

### 两种方案怎么选

[![图 7 互斥锁与逻辑过期对比](../assets/1-2/fig-7-mutex-vs-logical.svg)](../assets/1-2/fig-7-mutex-vs-logical.svg)

- **互斥锁**：强一致，数据库只查一次；代价是想拿新值的请求要等，吞吐下降，还有锁的开销和过期时间的问题。适合**库存、价格、余额**这类不能读错的数据。
- **逻辑过期**：不阻塞、吞吐高；代价是一段时间内的脏数据，以及数据永不过期的内存管理。适合**商品详情、文章详情、榜单**这类“稍微旧一点也能接受”的热点数据。

实际做法：先看这个热点 Key 能不能允许旧值。不能就互斥锁，能就逻辑过期；冷启动问题用预热解决，重建锁用 Redisson。

## 缓存雪崩

### 什么是缓存雪崩

缓存雪崩指的是**大量 Key 在同一时间集中失效，或者 Redis 整个挂了**，缓存层一大片甚至全部不可用，请求全部压到数据库，数据库跟着被压垮，进而牵连整个服务。**击穿是“一个 Key”，雪崩是“一片 Key”或者“整个缓存层”。**

两种典型成因：

1. **大量 Key 的过期时间设成一样**：比如半夜 12 点批量预热，所有 Key 都是 30 分钟过期，到点一起失效；或者缓存重启/清空后，大量请求同时回源、同时回填，TTL 又设成同一个值，到了下一轮又是集体过期。
2. **Redis 本身挂了**：单机宕掉，或者网络抖动、主节点故障，缓存层整体不可用。
3. 另外还有一种：**大流量把 Redis 的带宽、CPU 打满**（热 Key 或超大 Key），效果和“缓存挂了”类似，请求会降级打到数据库。

[![图 8 缓存雪崩的两种成因与对策](../assets/1-2/fig-8-avalanche.svg)](../assets/1-2/fig-8-avalanche.svg)

### 怎么防

先分清两件事：**预防**（尽量不让它发生）和**兜底**（已经发生了，保证数据库不被打死）。

| 方案 | 针对哪种成因 | 具体做法 |
| --- | --- | --- |
| TTL 加随机值 | Key 集中失效 | `EX = 1800 + random(0, 300)`，把过期时间打散到 5 分钟窗口内 |
| 集群 / 哨兵 | Redis 单点宕机 | 主从 + 哨兵自动故障转移；Cluster 分片，单节点挂了只影响一部分槽 |
| 降级限流 | 已经打过来了，兜底 | 网关层（Nginx / Spring Cloud Gateway）限流；DB 前加熔断；缓存全挂时返回兜底默认值或静态页 |
| 多级缓存 | 减少对 Redis 的依赖 | 本地缓存（Caffeine）+ Redis，Redis 挂了本地还能挡一层 |
| 缓存预热 | 冷启动瞬间全穿透 | 上线 / 大促前把热点数据提前灌进 Redis |

**TTL 加随机值**：给基础过期时间加一个随机偏移，把过期时间打散。

```java
long ttlSeconds = 1800 + ThreadLocalRandom.current().nextInt(0, 300);
redis.opsForValue().set(key, JSON.toJSONString(article), ttlSeconds, TimeUnit.SECONDS);
```

这样同一批回填的 Key 不会在同一秒一起失效，最多一小批一小批地过期，数据库压力被摊平。

**集群 / 哨兵**：防的是 Redis 宕机。主从加哨兵做主从切换；数据量大、写入量大的场景用 Cluster 分片，一个节点挂了只影响它负责的那部分槽。

**降级限流**：前两条都是预防，真正兜底的是这条。网关层限流，别让所有请求都放进来；数据库前面加熔断（Sentinel 等）；缓存不可用时返回兜底数据（默认值、静态页、旧值），保住数据库不被打死。

**多级缓存**：本地缓存（Caffeine）+ Redis。Redis 挂了，本地缓存还能挡一层；代价是本地缓存和 Redis 之间有一致性问题，而且只对热数据有效，要设小容量和短过期。

**缓存预热**：上线、发布重启、大促开始之前，把热点数据提前查出来灌进 Redis；也可以重启前做持久化、重启后自动加载。避免冷启动瞬间所有请求都未命中。

另外，热 Key 和大 Key 的治理也属于这一类：单个 Key 的 QPS 太高会打满一个节点，可以加本地缓存或把热 Key 打散成多个副本；大 Key 要拆分，别让一次读写拖慢整个实例。

### 一句话总结

缓存雪崩是两种情况：一是大量 Key 的过期时间一样，同一时刻集体失效；二是 Redis 本身挂了，整个缓存层没了。对应的解法也不一样：针对集中失效，给 TTL 加随机值，把过期时间打散；针对 Redis 挂掉，用主从加哨兵做自动故障转移，或者上 Cluster 分片，单节点故障只影响部分槽。这两个都是“预防”，真正兜底的是**降级限流**：网关层限流，DB 前加熔断，缓存不可用时返回兜底数据，保证数据库不被压死。另外可以上多级缓存，本地 Caffeine 加 Redis，Redis 挂了本地还能顶一阵；再用**预热**避免冷启动时全量穿透。

## 一页速查

三个问题的对比：

| 问题 | 一句话 | 数据在不在 | 典型触发 | 常用解法 | 代价 |
| --- | --- | --- | --- | --- | --- |
| 缓存穿透 | 查不存在的 Key，缓存永远建不起来 | 数据库里也没有 | 恶意攻击 `id = -1`、下架数据被反复访问 | 缓存空值（短 TTL）；布隆过滤器前置 | 空值占内存、短时间不一致；布隆误判、不支持删除 |
| 缓存击穿 | 热点 Key 过期瞬间，并发全部回源 | 有，但缓存刚好失效 | 秒杀商品、热搜第一条 | 互斥锁（强一致）；逻辑过期（不阻塞） | 互斥锁：等待、吞吐降、锁开销；逻辑过期：短暂脏数据 |
| 缓存雪崩 | 大批 Key 同时失效，或 Redis 挂了 | 有，但缓存层大面积不可用 | 同一批 TTL、Redis 宕机、冷启动 | TTL 随机、哨兵 / Cluster、降级限流、多级缓存、预热 | 实现和运维成本，多级缓存有一致性问题 |

落到项目里的顺序：

1. 所有缓存都设 TTL，TTL 加随机值。
2. 查不到的数据写空值（短 TTL），新增 / 更新时删掉空值 Key；接口会被恶意枚举就加布隆过滤器。
3. 核心热点 Key：不能读旧值就加互斥锁（生产用 Redisson），能读旧值就逻辑过期 + 异步重建。
4. 做好兜底：网关限流、数据库前熔断、缓存不可用时返回兜底数据；热点数据预热。
5. 盯住监控：缓存命中率、回源数据库的 QPS、慢查询、热 Key / 大 Key。

最后记一句：**穿透是“查无此数”，击穿是“热点到点”，雪崩是“成片失效或缓存宕机”。** 看到缓存相关的问题，先问是哪一种，再对症下药。
