---
title: "Redis 分布式锁：从 SET NX EX 到 Redisson 看门狗"
summary: "synchronized 只锁一个 JVM，多实例部署后互斥得用外部存储。先摆四个必须互斥的场景（只讲问题），再拆 Redis 的锁怎么成立：SET NX EX 手写版的四个坑，Redisson 用 Hash+Lua 加锁、重入计数、看门狗续期、pub/sub 等待怎么补；然后回到四个场景写加锁代码，最后说清主从切换为什么会丢锁、RedLock 和 ZooKeeper 怎么选。"
category: redis
date: 2026-12-26
level: 进阶
type: 概念
tags: ["Redis", "分布式锁", "Redisson", "看门狗", "RedLock", "ZooKeeper"]
draft: false
---

第 0 篇讲「Redis 可以用来做什么」时，「分布式锁」只占了一小节：一行 `SET lock:order:1001 3f6b2c NX PX 10000`，再加一段「先比较再删除」的 Lua；第 2 篇讲缓存击穿，又用 `SET NX PX` 做过「只让一个请求去重建缓存」的互斥锁。两处都只写到「能用」，这一篇把它补完整。

先说边界：`synchronized`、`ReentrantLock` 都是 JVM 里的锁，只能锁住同一个进程里的线程。服务一旦多实例部署，实例 A 锁住了，实例 B 根本不知道，照样会进来。所以多实例互斥必须用外部存储——一个所有实例都能访问到的地方。Redis 的做法很朴素：大家去抢一个全局唯一的 key（`SET key value NX EX`），抢到的执行业务，执行完删掉。

但这只是「能用」。生产环境一般直接用 Redisson，而不是手写。

整篇的顺序：先看四个必须互斥的场景（只讲问题），再拆 Redis 的锁是怎么成立的（手写版差在哪、Redisson 补了什么），然后回到四个场景写加锁代码，最后说主从这个架构边界，以及面试怎么答。

[![图 1 synchronized 只锁一个 JVM，多实例挡不住](../assets/1-5/fig-1-multi-instance.svg)](../assets/1-5/fig-1-multi-instance.svg)

## 一、四个必须互斥的场景（只讲问题）

先看四个不加锁会出事的地方。共同点：**同一件事被多个实例同时做了**；`synchronized` 只在各自的 JVM 里互斥，挡不住别的实例。

### 1. 集群下的定时任务

三个实例都配了同一个定时任务：

```java
@Scheduled(cron = "0 0 1 * * ?")
public void grantDailyCoupon() {
    couponService.grantToActiveUsers();   // 三个实例都会执行到这里
}
```

每天凌晨 1 点，三个实例各跑一次：同一批用户发三张券、同一份流水对三次账。实例内的 `synchronized` 最多让「本实例的两个线程」排队，另外两个实例完全不受影响。

### 2. 抢单 / 秒杀

「查库存 → 判断 → 扣减」三步不是原子的：

```java
Integer stock = skuMapper.selectStock(skuId);   // 两个实例都读到 1
if (stock > 0) {
    skuMapper.decreaseStock(skuId);             // 各扣一次，库存变成 -1
}
```

两个实例同时读到库存 1，各自都判断「有货」，各扣一次——**超卖**。加 `synchronized` 也一样：每个实例里只放行一个线程，两个实例各放行一个。

### 3. MQ 消费幂等

消息队列通常是「至少一次」投递：消费者 ack 丢了、消费超时重试、实例扩缩容触发重平衡，同一条消息都可能被再投一次。两个实例同时消费同一条「支付成功」消息，就会重复入账、重复发货。

```java
@RabbitListener(queues = "order.pay.success")
public void onPaySuccess(PaySuccessMessage message) {
    orderMapper.markPaid(message.getOrderId());   // 同一条消息可能进来两次
}
```

注意锁只挡得住「同时」：处理完、锁释放之后再投一次，锁已经不在；这种「先后重复」要靠状态判断 / 唯一键（幂等表）挡。

### 4. 缓存重建

热点 key 过期的瞬间，多个实例同时未命中，一起去查库重建（第 2 篇的缓存击穿）：

```java
String json = redis.opsForValue().get("article:" + id);
if (json == null) {                             // 过期瞬间，多个实例同时走到这里
    Article article = articleMapper.selectById(id);
    redis.opsForValue().set("article:" + id, JSON.toJSONString(article), 30, TimeUnit.MINUTES);
}
```

一起回源会把数据库打出一个尖峰。只需要一个实例去查库，其余等它写好缓存再读。

四个场景放在一张表里：

| 场景 | 锁的是什么 | 不加锁的后果 |
| --- | --- | --- |
| 定时任务 | `lock:job:coupon:2026-12-26` | 重复发券、重复对账 |
| 抢单秒杀 | `lock:sku:88` / `lock:order:1001` | 超卖、同一订单被接两次 |
| MQ 幂等 | `lock:mq:order:1001` | 同一消息被两个实例同时处理 |
| 缓存重建 | `lock:cache:rebuild:article:1001` | 大量请求同时回源压垮数据库 |

它们对锁的要求是一样的：**同一时刻只能有一个持有者**；**持有者挂了，锁要能自动释放**；**锁的粒度只到业务键**，不锁整张表、不锁整个服务。下面先拆机制，第三节再按这张表逐个写代码。

## 二、Redis 怎么让一把锁成立

### 起点：SET key value NX EX

```bash
127.0.0.1:6379> SET lock:order:1001 3f6b2c NX PX 30000
OK
127.0.0.1:6379> SET lock:order:1001 9a41d0 NX PX 30000   # 锁还在，第二个客户端失败
(nil)
```

- `NX`：key 不存在才写入成功——这就是「抢」。
- `PX 30000`：30 秒后自动过期——持有者崩了也不会永远锁着。
- `value` 放一个唯一标识（比如 UUID）——删的时候要认出「这把锁是不是我的」。

抢到 → 执行 → 删除，这套已经能跑。但手写版离生产可用还差四个坑。

### 手写版的四个坑

**坑 1：删错别人的锁。** A 拿到锁，业务跑了 30 秒（超过 TTL），锁自动过期；B 趁机拿到锁。A 跑完执行 `DEL lock`，删掉的是 B 的锁——这时候 C 也能进来。

**坑 2：不可重入。** 同一线程第二次 `SET NX` 必然失败（key 已经在了）。业务里如果「加锁的方法又调了另一个也加同一把锁的方法」，线程就把自己锁死了。

**坑 3：TTL 定不了。** 定 10 秒，业务偶尔跑 30 秒 → 锁提前过期；定 5 分钟，实例一挂，别人要等 5 分钟才能拿到锁。

**坑 4：抢不到只能空转。** `while (!setNx()) sleep(50)` 一多，热点锁会让大量客户端反复打 Redis。

四个坑正好对应 Redisson 的四块：

| 坑 | Redisson 的补丁 |
| --- | --- |
| 删错锁 | 值存 `clientId:threadId`，解锁用 Lua 先校验持有者再删 |
| 不可重入 | Hash 结构：value 记重入次数 |
| TTL 难定 | 看门狗：每 10 秒续期回 30 秒 |
| 空转等待 | pub/sub 订阅释放消息，收到通知再试 |

[![图 2 手写 SET NX EX 的四个坑，对应 Redisson 的四块补丁](../assets/1-5/fig-2-setnx-pitfalls.svg)](../assets/1-5/fig-2-setnx-pitfalls.svg)

### Redisson 的 RLock：一段模板

```java
RLock lock = redissonClient.getLock("lock:order:" + orderId);
// 不传 leaseTime → 启用看门狗自动续期
boolean ok = lock.tryLock(3, TimeUnit.SECONDS);   // 最多等 3 秒
if (!ok) throw new BizException("操作太频繁");
try {
    doBusiness();
} finally {
    if (lock.isHeldByCurrentThread()) lock.unlock();   // 必须判断持有者，否则抛异常
}
```

- `getLock` 只是拿到一个客户端对象，不发命令；真正抢锁的是 `tryLock`。
- `tryLock(3, TimeUnit.SECONDS)`：`waitTime` = 3 秒（最多等这么久）；没传 `leaseTime`，锁的租期用默认 30 秒，并启用看门狗。
- 返回 `false`：3 秒内没抢到。直接告诉上层「操作太频繁」或者「稍后再试」，不要无限等。
- `finally` 里的判断不能省：只有当前线程还持有锁时才解锁。锁已经不是自己的（过期了、或者压根没拿到）时直接 `unlock()`，Redisson 会抛 `IllegalMonitorStateException`。
- 需要公平锁用 `getFairLock()`，不允许重入用 `getNonReentrantLock()`，锁数量特别多用 `getSpinLock()`；一般的互斥用默认的 `getLock()` 就够了。

下面按 ① 加锁 ② 可重入 ③ 看门狗 ④ 等待 的顺序拆开。

### ① 加锁：Hash 结构 + 一段 Lua

Redis 里这把锁不是字符串，是一个 **Hash**：

```text
KEY  lock:order:1001   （Hash）
└── field: "3b6f2c…:1024"     ← Redisson 客户端 id : 线程 id
    └── value: 1               ← 重入次数
```

加锁是一段 Lua（简化版）：

```lua
-- KEYS[1] = 锁 key；ARGV[1] = 租期（毫秒）；ARGV[2] = "clientId:threadId"
if redis.call('exists', KEYS[1]) == 0 then
    redis.call('hset', KEYS[1], ARGV[2], 1);
    redis.call('pexpire', KEYS[1], ARGV[1]);
    return nil;                       -- 加锁成功
end;
if redis.call('hexists', KEYS[1], ARGV[2]) == 1 then
    redis.call('hincrby', KEYS[1], ARGV[2], 1);   -- 重入：次数 +1
    redis.call('pexpire', KEYS[1], ARGV[1]);
    return nil;
end;
return redis.call('pttl', KEYS[1]);   -- 失败：返回剩余 TTL，供客户端决定等多久
```

[![图 3 一把锁的 Hash 结构，以及加锁 / 重入 / 解锁四步](../assets/1-5/fig-3-lock-structure.svg)](../assets/1-5/fig-3-lock-structure.svg)

- **为什么用 Lua**：一段脚本在 Redis 服务端是一次原子执行，中间插不进别的命令。要是拆成「先 exists 再 hset」，两个客户端可能同时判断「不存在」，然后都写成功。
- **返回值**：nil = 加锁成功；正数 = 失败，顺带把锁的剩余时间告诉客户端。
- **field 为什么带客户端 id 和线程 id**：一个锁同一时刻只能被一个持有者拥有，只有把「哪台实例的哪个线程」写进去，解锁时才能判断「这把锁是不是我的」，才能支持重入计数。

### ② 可重入：field 里的计数

同一线程再次加锁（比如 lock1 里调了另一个也要拿 lock1 的方法）：`hexists` 命中 → `hincrby +1` → 续一次 TTL → 返回 nil，还是成功。

解锁同样是 Lua，先认人、再减计数：

```lua
-- KEYS[1] = 锁 key；KEYS[2] = 释放通知频道；ARGV[1] = 租期；ARGV[2] = "clientId:threadId"
if redis.call('hexists', KEYS[1], ARGV[2]) == 0 then
    return nil;                         -- 锁不在自己手里
end;
local count = redis.call('hincrby', KEYS[1], ARGV[2], -1);
if count > 0 then
    redis.call('pexpire', KEYS[1], ARGV[1]);
    return 0;                           -- 外层还持有，不删
end;
redis.call('del', KEYS[1]);
redis.call('publish', KEYS[2], ARGV[3]); -- 通知等待者：锁放出来了
return 1;
```

走一遍 `lock1 → lock2 → unlock2 → unlock1`：计数 1 → 2 → 1（key 还在）→ 0（删 key、发通知）。同一线程嵌套加锁不会把自己锁死。

顺带两个结论：锁是**绑线程**的（field 里带 threadId），谁加锁谁解锁，别把 RLock 跨线程传；也正因为解锁要校验持有者，「删错别人的锁」（坑 1）被堵死了。

### ③ 看门狗：锁快过期时自动续期

生效条件是「没传 `leaseTime`」：`tryLock(3, TimeUnit.SECONDS)`、`lock()` 都算——租期用 `lockWatchdogTimeout`（默认 30 秒），并启动后台续期；一旦写了 `tryLock(3, 10, TimeUnit.SECONDS)`，就是固定租期，到点必释放，看门狗不管。

```text
加锁成功（TTL = 30s）
   ↓
后台每隔 30s / 3 = 10s 检查一次：Hash 里自己的 field 还在吗？
   ├── 在 → pexpire 把 TTL 重置回 30s（续期）
   └── 不在 → 停止续期
业务跑完 unlock() → 取消续期任务 + 删 key + publish 释放消息
```

几个要点：

| 要点 | 说明 |
| --- | --- |
| 生效条件 | 只有不传 `leaseTime` 才启用；`tryLock(3, 10, SECONDS)` 是固定租期，不续期、到点必释放 |
| 续期间隔 | `lockWatchdogTimeout / 3`，默认 30s / 3 = 10s |
| 为什么 1/3 | 留出两次重试机会：一次续期遇到网络抖动，后面还有机会，不会立刻丢锁 |
| 宕机了 | 续期任务随进程消失，锁最多 30s 后自然过期，不会永久死锁 |
| 能调吗 | 可以，`Config.setLockWatchdogTimeout(ms)`，续期间隔跟着变成它的 1/3 |

[![图 4 看门狗时间轴：每 10 秒续期一次，对比固定 leaseTime 不续期](../assets/1-5/fig-4-watchdog.svg)](../assets/1-5/fig-4-watchdog.svg)

看门狗也不是万能的：它的「续期」本身是一段 Lua（`hexists` 自己的 field → `pexpire` 回 30s），网络断了或者进程假死（长时间 GC 停顿），续期一样会失败，30 秒后锁照样过期。它解决的是「业务比 TTL 长」，不是「进程卡住了」。

### ④ 抢不到锁怎么等：pub/sub 通知，不是空转

- 持有者解锁时，会向频道 `redisson_lock__channel:lock:order:1001` 发布一条释放消息。
- 等锁的客户端提前订阅了这个频道，收到通知再试一次加锁，而不是自己循环发 `SET NX`。
- 等待受 `tryLock` 的 `waitTime` 限制：3 秒还没等到就返回 `false`，退订走人。
- 等通知的间隙还会用锁的剩余 TTL 做上限，到点重新试一次，不会锁过期了还傻等。

所以 100 个线程抢同一把锁，99 个是在等通知，不是在空转打 Redis——这是它比 `while (!setNx()) sleep(50)` 强的地方。

## 三、把锁加进四个场景

机制齐了，回到第一节那张表。四段代码同一个骨架：`getLock → tryLock → try / finally → isHeldByCurrentThread + unlock`；不同的只是锁的 key 和「抢不到怎么办」。

### 1. 集群定时任务：抢到的那一个跑

```java
@Component
public class CouponGrantJob {

    @Resource
    private RedissonClient redissonClient;

    @Scheduled(cron = "0 0 1 * * ?")
    public void grantDailyCoupon() {
        RLock lock = redissonClient.getLock("lock:job:coupon:" + LocalDate.now());
        if (!lock.tryLock()) {          // 不等待：别的实例在跑，这一轮直接跳过
            return;
        }
        try {
            couponService.grantToActiveUsers();
        } finally {
            if (lock.isHeldByCurrentThread()) {
                lock.unlock();
            }
        }
    }
}
```

- **锁 key 带上日期**：同一天三个实例抢的是同一个 key，第二天是 `lock:job:coupon:2026-12-27`，互不影响。
- **`tryLock()` 不带参数**：不等待、只试一次——拿到就跑，拿不到立即返回 `false`，不用排队（前一个实例已经在做了，等它没意义）；租期一样交给看门狗。
- 任务跑多久都行，看门狗会续期；但**锁只防重复、不防漏跑**：唯一抢到的那个实例中途挂了，今天就少了这一次，要可靠得靠任务重试或数据库批次表兜底。

### 2. 抢单 / 秒杀：锁 + SQL 条件兜底

```java
public void seckill(long skuId, long userId) {
    RLock lock = redissonClient.getLock("lock:sku:" + skuId);
    boolean locked = false;
    try {
        locked = lock.tryLock(1, TimeUnit.SECONDS);   // 最多等 1 秒
        if (!locked) {
            throw new BizException("当前抢购人数过多，请稍后再试");
        }
        Integer stock = skuMapper.selectStock(skuId);
        if (stock <= 0) {
            throw new BizException("已售罄");
        }
        // 条件里仍带 stock > 0：锁兜不住时，数据库是最后一道
        skuMapper.decreaseStock(skuId);
        orderService.createSeckillOrder(skuId, userId);
    } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        throw new BizException("系统繁忙");
    } finally {
        if (locked && lock.isHeldByCurrentThread()) {
            lock.unlock();
        }
    }
}
```

- **锁 key 用 `skuId`**：抢同一件商品的人互斥；抢单场景用 `orderId`：同一订单只让一个人接。
- 等 1 秒拿不到就给用户「稍后再试」，不要死等。
- 扣库存的 SQL 仍要带 `where id = ? and stock > 0`：锁是第一道，数据库条件是最后一道——锁万一丢了（主从切换）也不至于超卖到负数。
- 同一个商品的请求被串行化了，吞吐有限。秒杀量特别大时，常见做法是 Redis 先原子预扣（Lua 减库存）+ MQ 异步下单；锁更适合并发没那么高、又要简单可靠的场景。

### 3. MQ 消费幂等：锁挡「同时」，状态挡「先后」

```java
@RabbitListener(queues = "order.pay.success")
public void onPaySuccess(PaySuccessMessage message) {
    long orderId = message.getOrderId();
    RLock lock = redissonClient.getLock("lock:mq:order:" + orderId);
    if (!lock.tryLock()) {
        // 另一个实例正在处理同一订单：抛出让 MQ 稍后重投
        throw new RuntimeException("订单 " + orderId + " 正在处理中，稍后重试");
    }
    try {
        if (orderMapper.isPaid(orderId)) {
            return;                   // 重复投递：上次已经处理过
        }
        orderMapper.markPaid(orderId);
        // ……发券、加积分等后续业务
    } finally {
        if (lock.isHeldByCurrentThread()) {
            lock.unlock();
        }
    }
}
```

- **锁 key 用业务键（`orderId`）**，不是 messageId——同一订单的不同消息（「支付成功」和「重复回调」）也要互斥。
- `tryLock()` 拿不到就抛异常让 MQ 重投，别在消费者里死等占着线程。
- **锁只管「同一时刻只有一个实例在处理」**。处理完、锁释放之后消息再投一次，锁已经不在——所以锁里面还得先查状态（`isPaid`）/ 靠数据库唯一键或幂等表。两件事别混为一谈。
- 消费者中途挂了：锁 30 秒后过期，MQ 重投给别的实例，`isPaid` 还没写成功，重新处理，正常。

### 4. 缓存重建：双重检查 + 锁

```java
public Article getArticle(long id) {
    String cacheKey = "article:" + id;
    String json = stringRedisTemplate.opsForValue().get(cacheKey);
    if (json != null) {
        return JSON.parseObject(json, Article.class);
    }

    RLock lock = redissonClient.getLock("lock:cache:rebuild:" + id);
    boolean locked;
    try {
        locked = lock.tryLock(2, TimeUnit.SECONDS);
    } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        return null;
    }
    if (!locked) {
        // 没抢到：不再自旋，兜底读一次缓存（或直接查库），别把请求失败丢给用户
        json = stringRedisTemplate.opsForValue().get(cacheKey);
        return json != null ? JSON.parseObject(json, Article.class) : null;
    }
    try {
        json = stringRedisTemplate.opsForValue().get(cacheKey);   // 双重检查
        if (json != null) {
            return JSON.parseObject(json, Article.class);
        }
        Article article = articleMapper.selectById(id);
        if (article != null) {
            stringRedisTemplate.opsForValue()
                    .set(cacheKey, JSON.toJSONString(article), 30, TimeUnit.MINUTES);
        }
        return article;
    } finally {
        if (lock.isHeldByCurrentThread()) {
            lock.unlock();
        }
    }
}
```

- 这就是第 2 篇「缓存击穿」互斥锁的 Redisson 版：之前手写 `SET NX PX`，既要自己算过期（怕业务比锁 TTL 长），又要在 finally 里比 value 再删；换成 Redisson，这两件交给看门狗和 Lua。
- 拿到锁先做**双重检查**：等锁的这段时间里，前一个拿到锁的请求可能已经把缓存建好了。
- 没抢到锁的请求别自旋：睡一小会儿再读缓存，或直接查一次库兜底（第 2 篇是重试 10 次、每次 50ms）。也别把「没抢到锁」当失败抛给用户。
- 重建慢、并发很高时，更合适的是「逻辑过期」（第 2 篇）：不阻塞等待，先返回旧数据，后台重建。

## 四、主从架构下会丢锁

### 为什么会丢

```text
A 加锁成功（master 返回 OK）→ master 还没来得及把这条写入同步给从库就宕机
→ 哨兵把从库提升为新 master（新 master 上没有这把锁）
→ B 加锁成功 → A、B 同时认为自己持有同一把锁
```

[![图 5 主从切换为什么会丢锁：一次还没复制到从库的加锁](../assets/1-5/fig-5-lost-lock.svg)](../assets/1-5/fig-5-lost-lock.svg)

根因是 Redis 主从是**异步复制**的：「主库返回 OK」只代表主库记下了，不代表从库收到了；而故障切换不会等这把锁复制完。另外切换的脑裂窗口里，旧主还在接受写入，也可能出现两个「主」。

影响大小看场景：防重复发券、缓存重建这类，概率低、又能靠幂等兜底，可以接受；「锁丢了会扣两次款、超卖」的场景，它给不了强一致保证。官方也承认主从异步复制下这把锁不是强一致的。

### RedLock：多数派投票

做法：准备 N 个（通常 5 个）**互相独立**的 Redis 主节点——不是主从，也不是 Cluster 分片。客户端同时向每个节点用 `SET lock value NX PX 30000` 申请（key 和 value 都相同），每个节点给一个很短的超时（远小于锁的有效期）：

- 超过半数（≥ 3 个）成功，并且**总耗时小于锁的有效期** → 加锁成功；
- 锁的实际有效期 = 租期 − 已经花掉的耗时；
- 没到半数、或者超时了 → 向所有节点释放，加锁失败。

为什么看起来能解决：单个节点挂了，最多丢掉它那一票，其余 4 个里还有 3 个记着这把锁；多数派也避免了「主从切换后新主没有锁」的单点。

缺点，也是它很少有人用的原因：

- **成本**：要 5 个独立的主节点，不能用主从省，运维监控翻倍。
- **性能**：每次加锁、解锁都跨 5 个节点，延迟和 QPS 都比单实例差一截。
- **依然依赖时钟和停顿**：Martin Kleppmann 2016 年的文章指出，Redlock 的安全性建立在「节点时钟基本准确、进程停顿时长有上界」的假设上；GC 停顿、时钟跳变一旦超过假设，仍可能两个客户端同时认为自己拿着锁。要彻底解决得靠 **fencing token**（被保护的资源只认更大的令牌）。
- **现实里算不过账**：多一套复杂东西，收益抵不过成本——大多数要么用普通 Redisson 锁 + 幂等兜底，要么直接换 ZooKeeper / etcd。

Redisson 的态度：官方文档现在直接把 RedLock 标成 deprecated，理由写的是「安全保证有争议，还要一套独立的实例做多数派，运维成本高」；替代方案是普通 RLock + 从节点同步校验、需要 fencing token 时用 RFencedLock。另外它还有一个 RedissonMultiLock，可以把多个 RLock 合成一把——但它要求**每个**锁都拿到才算成功，和「过半即可」的 RedLock 不是一回事，别混。

> **版本差**：Redisson 的 `Config` 里默认开了 `checkLockSyncedSlaves = true`（3.20 的版本里就有），3.30 起还配了 `slavesSyncTimeout = 1000`（毫秒）：加锁成功后等从节点确认已经收到这把锁，1 秒内没等到就释放锁、本次加锁失败。这是对「主从丢锁」最直接的缓解。用很老的版本、或者把这一项显式关掉（`false`），就没有这层校验。（2026-12 对照 Redisson 3.20 / 3.30 / 3.50 与主干源码。）

### ZooKeeper / etcd：换 CP 方案

- **做法（ZooKeeper）**：每个客户端在 `/lock/order-1001` 下创建一个**临时顺序节点**；编号最小的那个拿到锁，其余节点监听前一个节点的删除事件，前面删了就轮到自己。会话断开时临时节点自动消失，相当于自动释放。Curator 里现成的实现是 `InterProcessMutex`。
- **为什么不会丢锁**：ZooKeeper 是 CP 的，写操作要过半节点确认才返回成功；leader 挂了，只有拥有最新数据的节点能当选新 leader，已经确认成功的锁不会凭空消失。
- **代价**：每次加解锁都要写多数派，性能比 Redis 低一截；还要多部署、多维护一套 ZK（etcd 同理）；Session 超时也有坑——业务停太久超过 `sessionTimeout`，临时节点被删、锁被释放，但业务还在跑，又变成两个持有者，得靠会话保活 + 业务幂等兜底。

[![图 6 主从丢锁之后的三条路：RedLock、ZooKeeper、幂等兜底](../assets/1-5/fig-6-choose.svg)](../assets/1-5/fig-6-choose.svg)

### 怎么选

- **默认**：Redisson RLock + 业务幂等兜底。绝大多数业务（防重复、防并发热点重建）够了。
- **锁错了会出事故、要求强一致**：ZooKeeper / etcd，或者用数据库唯一键 / 乐观锁直接守住数据。
- **RedLock**：知道原理、能说清为什么少用就行，Redisson 已经标了 deprecated。

## 五、面试口述版

被问到「你们分布式锁怎么做的」，可以按这个顺序说：

- **先给场景**：我们服务三实例部署，集群定时任务、抢单、MQ 消费幂等这几处必须互斥，不然会重复执行。
- **再说实现**：没手写 SETNX，用的 Redisson 的 RLock。它底层不是一条 SETNX——加锁是一段 Lua：key 不存在就 HSET 写入 `clientId:threadId` 字段并 PEXPIRE；解锁也是 Lua，先校验持有者再减计数，减到 0 才 DEL 并 publish 释放消息。
- **可重入**：Hash 的 value 记重入次数，同线程再次加锁 +1，解锁 -1，减到 0 才删。
- **看门狗**：不传 `leaseTime` 时生效，默认锁 30 秒，后台每 10 秒（30 秒的 1/3）检查一次，自己的字段还在就续回 30 秒；业务结束 unlock 时取消。传了 `leaseTime` 就没有看门狗，到点必释放。
- **等待**：tryLock 带等待时间，抢不到时订阅释放消息（`redisson_lock__channel:…`），收到通知再试，不空转。
- **最后主动说边界**：主从异步复制，master 加锁后还没同步就宕机、新 master 上没有这把锁，普通 Redisson 锁解决不了。更重的方案是 RedLock（5 个独立实例、过半成功，性能差、时钟假设有争议，Redisson 已标废弃）或直接换 ZooKeeper（临时顺序节点、过半确认）。所以生产上锁之外还要有业务幂等兜底。

## 一页速查

- **为什么需要**：`synchronized` 只锁一个 JVM；多实例必须用外部存储互斥。Redis 的本质：抢一个全局唯一的 key（`SET key value NX EX`）。
- **四个场景**：集群定时任务（重复发券）、抢单/秒杀（超卖）、MQ 消费幂等（同时重复处理）、缓存重建（同时回源）。
- **手写 SET NX EX 的四个坑**：删错锁、不可重入、TTL 难定、空转等待。
- **Redisson 加锁**：Hash 结构，field = `clientId:threadId`，value = 重入次数；加锁是 Lua（exists → hset + pexpire；hexists → hincrby + pexpire；否则返回 pttl）。
- **Redisson 解锁**：Lua 校验 hexists；hincrby -1；减到 0 才 del + publish 释放消息；不是自己的锁返回 nil。
- **看门狗**：不传 leaseTime 才启用；默认 `lockWatchdogTimeout` 30s，每 1/3 = 10s 续期一次（hexists + pexpire）；传了 leaseTime 就没看门狗。
- **等待**：订阅 `redisson_lock__channel:锁名`，收到释放通知再试；受 tryLock 的 waitTime 限制。
- **使用模板**：`getLock → tryLock(waitTime, 不传 leaseTime) → try/finally → isHeldByCurrentThread() 再 unlock`。
- **定时任务**：`tryLock()` 不等待、只试一次；key 带日期；锁只防重复不防漏跑。
- **秒杀**：key 用 skuId；SQL 仍带 `stock > 0`；量大用 Redis 预扣 + MQ。
- **MQ 幂等**：key 用 orderId；拿不到锁抛异常让 MQ 重投；锁挡同时，`isPaid` / 唯一键挡先后。
- **缓存重建**：双重检查；没抢到别自旋；慢重建用逻辑过期。
- **主从丢锁**：异步复制，master 写成功还没同步就宕机 → 新 master 没锁 → 两个持有者。
- **RedLock**：N（通常 5）个独立主节点，过半成功且耗时 < 有效期；Redisson 已 deprecated；成本高、有时钟假设争议。
- **ZooKeeper**：临时顺序节点 + 监听前一个；写要过半确认（CP）；性能低于 Redis。
- **Redisson 补充**：`checkLockSyncedSlaves` 默认 true（3.20 就有）、`slavesSyncTimeout` 默认 1000ms，加锁后等从节点确认，等不到就失败（缓解主从丢锁）。

记一句：**Redis 给的是一把会过期、也可能在切换时丢掉的锁；Redisson 用 Lua 和看门狗把加锁、重入、续期、等待补齐，但它补不了异步复制——最后兜底的还是业务幂等。**
