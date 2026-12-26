---
title: "Redis 过期删除与内存淘汰：TTL 到了，key 为什么不消失？"
summary: "设了 EXPIRE 不等于到点就删：Redis 用惰性删除 + 定期抽样删除，过期 key 可能长期占着内存；内存顶到 maxmemory 才轮到淘汰策略兜底——默认 noeviction，其余 7 种是「范围 × 算法」的组合（Redis 8.6 又加了 LRM）。顺带讲清定期删除的 slow/fast 参数、LRU/LFU 的近似实现，以及怎么选、怎么排。"
category: redis
date: 2026-12-26
level: 进阶
type: 概念
tags: ["Redis", "过期删除", "内存淘汰", "LRU", "LFU", "maxmemory"]
draft: false
---

前面几篇讲缓存穿透、击穿、雪崩时，一直在用 TTL；持久化那篇也顺带提过「过期 key 会被处理」。这一篇补上那个一直被默认的前提：**给 key 设了过期时间，到点之后是谁、什么时候把它删掉？** 以及更常见的追问：既然设了过期，为什么 `DBSIZE` 比预期大、内存没降？内存真的到顶了又删谁？

先把两个容易混的概念分开：

- **过期删除**：key 的 TTL 到了，它该被清掉。由「惰性删除 + 定期删除」负责。
- **内存淘汰**：内存到了 `maxmemory`，按 `maxmemory-policy` 挑一批 key 删掉腾地方。是兜底机制。

## 一、过期后不会立刻删：惰性删除 + 定期删除

先记住三个前提：

1. **Redis 不给每个 key 挂定时器。** 百万级 key 就是百万级定时任务，光维护这些定时器的开销就受不了。
2. **TTL 不存在 key 对象里。** 不设过期的 key 不该为「用不到的功能」多占一个字段；设了过期时间的 key，统一记在另一个 `expires` 字典里（key → 过期时间戳）。
3. **过期 ≠ 被删除。** TTL 到点只是「逻辑上过期」，内存里那份键值对还在。真要释放内存，得靠下面两条路径。

两条路径的分工是：**惰性删除**在访问时顺手查，**定期删除**在后台抽样清。两者配合，过期 key 最终都会被删；但「最终」可能是很久以后。

### 惰性删除：被访问到才检查

```bash
127.0.0.1:6379> SET name zhangsan EX 10      # 10 秒后过期
OK

# —— 等 10 秒，中间什么都不做：key 还在内存里 ——
127.0.0.1:6379> DBSIZE                        # 依然会被算进去
(integer) 1

127.0.0.1:6379> GET name                      # 访问时发现过期 → 删除 → 返回 nil
(nil)
```

每次读写 key 之前，Redis 都会先做一次 `expireIfNeeded` 判断：过期了就删掉（并把这次删除同步给从库和 AOF），再把这个 key 当作不存在。

- **优点**：对 CPU 极其友好。只有被访问到的 key 才需要付出检查成本，不浪费任何后台时间。
- **缺点**：对内存不友好。**冷 key 一过期就再也没人碰，它就一直占着内存**——`DBSIZE` 比预期大、内存没及时释放，头号原因就在这里。

### 定期删除：每秒抽 10 次，每次抽 20 个

只靠惰性删除不够，Redis 还会周期性主动扫一遍。它由 `serverCron` 定时任务驱动，调用 `activeExpireCycle()`，不是全量遍历，而是**随机抽样**：

1. 从 `expires` 字典随机抽 **20 个** key（默认配置下）；
2. 逐个判断是否过期，过期的删掉；
3. 如果这一批里过期的比例 **超过 10%**，说明过期 key 还很密，再来一轮；否则换下一个 db；
4. 一轮有**时间上限**，到点立刻退出，把 CPU 让给客户端请求。

> **版本差**：草稿和很多旧资料写的「过期比例超过 25% 就继续抽」是 **Redis 6.0 之前**的规则。6.0 重写了主动过期循环，默认阈值降到 **10%**（源码 `ACTIVE_EXPIRE_CYCLE_ACCEPTABLE_STALE = 10`），并且改成可按 `active-expire-effort` 调整。面试按 6.x / 7.x 答 10%，被追问「以前是多少」再答 25%。

主动过期分两种模式：slow 和 fast。

| 维度 | slow（慢周期） | fast（快周期） |
| --- | --- | --- |
| 触发位置 | `serverCron` 定时任务 | 事件循环 `beforeSleep()`，每次休眠前 |
| 频率 | 每秒 `hz` 次（默认 10，约每 100ms 一次） | 事件循环每次休眠前，但两次 fast 至少间隔 2ms |
| 生效条件 | 到时间就执行 | 估算的过期 key 占比 ≥ 10%，或上一轮 slow 超时没跑完，才启动 |
| 时间上限 | 周期的 25%：`hz=10` 时 = 25ms | 1ms（1000µs） |
| 处理量 | 每个 db 抽 20 个，过期比例 > 10% 继续抽，直到时间用完 | 同上，只是时间更短、更轻量 |

[![图 1 过期不等于删除：惰性删除与定期删除两条路径](../assets/1-4/fig-1-expire-paths.svg)](../assets/1-4/fig-1-expire-paths.svg)

几个值得多看一眼的点：

- **为什么抽样、不全量？** 全量遍历所有 key 会长时间阻塞单线程主线程，延迟直接起飞。抽样 + 时间片，是在 CPU 和内存之间取折中：过期 key 密集时快速清，稀疏时少干活。
- **「过期了内存没降」是预期行为，不是 bug。** 假设活跃 key 有几百万、真正过期的只占 1%，抽 20 个很可能一个都抽不中；这些冷 key 只能等下一次被访问（惰性）或者等过期比例升上来（定期）。极端情况下，大量一次性短 TTL key 又没人读，内存会一直挂着——这时才轮到淘汰策略兜底。
- **`active-expire-effort`（1~10，默认 1）是「力度」不是「开关」。** 每加 1：每轮抽样 +5 个（最多 65 个），fast 上限 +0.25ms，slow 时间占比 +2%，可容忍的过期比例 −1%（拉满时只容忍 1%）。调高清理更积极，但更耗 CPU。
- **别一上来就 `hz 100`。** 定期删除确实更勤了，但 `serverCron` 里的其他后台任务也跟着变勤，CPU 抖动和尾延迟都会变大。真要让内存降下来，先把 TTL 设合理、给过期时间加随机抖动（防同一秒大批过期，也就是上一篇说的雪崩），还紧再上淘汰策略。
- **从库不自己删过期 key。** 主库删掉后把 `DEL` 同步给从库；从库读到一个「逻辑上已过期、但还没收到 DEL」的 key 时，按过期处理返回 `nil`，不会把脏数据读出去。

## 二、内存到顶：maxmemory 与 8 种淘汰策略

过期删除管的是「到期的 key」，淘汰管的是「还没到期但内存不够了」——两件不同的事。

### 触发时机：maxmemory

- `maxmemory` 设内存上限（64 位系统默认 0，不限制）。每次执行命令时都会检查内存，一旦 `used_memory` 超过上限，就按 `maxmemory-policy` 淘汰 key，直到降回上限以下。
- 默认策略是 **`noeviction`**：不淘汰，写命令直接报错 `OOM command not allowed when used memory > 'maxmemory'`；读命令和 `DEL` 之类的照常能用。线上「突然写不进去」多半就是没改默认值。
- 如果策略跑完也腾不出足够内存，同样是报 OOM 错误。
- 一个小口径：`maxmemory` 比的是 `used_memory`，不含主从复制缓冲、AOF 缓冲这些（`INFO memory` 里的 `mem_not_counted_for_evict` 单独统计）。开着复制或持久化时，要给缓冲留余量，别把 `maxmemory` 顶着物理内存设。

### 8 种策略：2 个范围 × 4 种算法 + 不淘汰

**范围**两种：

- `allkeys-*`：所有 key 都可能被淘汰，不管有没有 TTL；
- `volatile-*`：只在**设了 TTL 的 key** 里挑，没有过期时间的数据永远不会被淘汰。

**算法**四种：`random`（随机）、`lru`（最近最少使用，看上次访问时间）、`lfu`（最不经常使用，看访问频率，Redis 4.0+）、`ttl`（剩余 TTL 最小的先删，只有 volatile 有）。

| 策略 | 范围 | 淘汰谁 | 适用 |
| --- | --- | --- | --- |
| `noeviction` | — | 不淘汰，写入直接报错（默认） | 当数据库用、数据不能丢 |
| `allkeys-random` | 全体 key | 随机删 | 访问分布均匀、无明显热点 |
| `allkeys-lru` | 全体 key | 最近最少使用（时间维度） | 纯缓存首选 |
| `allkeys-lfu` | 全体 key | 最不经常使用（频率维度） | 有明显热点、怕被批量任务冲掉 |
| `volatile-random` | 设了 TTL 的 key | 随机删 | 缓存与持久数据混存 |
| `volatile-lru` | 设了 TTL 的 key | 最近最少使用 | 缓存与持久数据混存 |
| `volatile-lfu` | 设了 TTL 的 key | 最不经常使用 | 同上，按频率 |
| `volatile-ttl` | 设了 TTL 的 key | 剩余 TTL 最小的先删 | 给「可先扔」的数据设更短 TTL |

[![图 2 8 种淘汰策略：2 个范围 × 4 种算法](../assets/1-4/fig-2-evict-matrix.svg)](../assets/1-4/fig-2-evict-matrix.svg)

三个容易踩的坑：

1. **`volatile-*` 遇到没有 TTL 的 key，等于 `noeviction`。** 实例里全是持久 key 时，它会一个都不淘汰、然后写命令报 OOM。混存场景最常见。
2. **设 TTL 本身是要占内存的**（`expires` 字典）。纯缓存场景用 `allkeys-*` 更省，也不需要给每个 key 都设过期。
3. **「缓存 + 不能丢的数据」放一个实例本来就是不推荐的。** 官方文档也建议：能拆就拆成两个实例，而不是靠 `volatile-*` 硬扛。

> **版本补丁**：Redis 8.6 官方文档新增了 `allkeys-lrm` / `volatile-lrm`。LRM（Least Recently Modified）只看「上次修改时间」——只在写操作时更新时间戳，读不更新，适合「读得多、但很久没改过就可以扔」的数据。面试按主流的 8 种答，被追问再补这一条。

### LRU 与 LFU：都是近似实现

| | LRU | LFU |
| --- | --- | --- |
| 判断依据 | 距上次访问的时间，越久越先淘汰 | 近期访问次数，越少越先淘汰 |
| 解决什么 | 通用缓存：最近没用过的先走 | 有明显热点的场景 |
| 典型问题 | 一次批量扫表 / 全量导出会把大量冷 key 刷成「最近访问」，把真热点挤掉（缓存污染） | 新 key 天生计数低，刚写入时容易被误杀；计数需要时间积累 |
| Redis 实现 | 近似 LRU：随机采样 `maxmemory-samples`（默认 5）个 key，挑其中最久未访问的；3.0 起还维护 16 个候选的淘汰池（eviction pool），不保存全局链表 | 近似 LFU：对象的 24bit 字段拆成 8bit 对数计数（0~255，概率递增，`lfu-log-factor` 默认 10，约 100 万次访问到顶）+ 16bit 上次衰减时间（分钟）；`lfu-decay-time` 默认 1 分钟，新 key 初始计数 5 |

为什么不用精确 LRU？维护所有 key 的全局链表，每个 key 多两个指针，每次访问还要挪节点，内存和 CPU 都不划算；而真实访问大多服从幂律分布（少数 key 拿走多数访问），采样近似和理论 LRU 的命中率差不了多少。文档也说：把 `maxmemory-samples` 调到 10，就已经非常接近理论 LRU，代价是每次淘汰多采样、多费点 CPU。

[![图 3 LRU 与 LFU：近似实现与那个 24bit 字段](../assets/1-4/fig-3-lru-vs-lfu.svg)](../assets/1-4/fig-3-lru-vs-lfu.svg)

LFU 两个参数值得记一下：

- `lfu-log-factor`（默认 10）：控制计数涨得多快。越大越难涨、越能区分高频；越小对低频访问的分辨率越高。
- `lfu-decay-time`（默认 1，单位分钟）：访问频率会被「衰减」，避免一个曾经很热、现在已经没人访问的 key 永远赖着不走；设 0 表示永不衰减（RDB 里存的是绝对值）。

## 三、怎么选、怎么配、怎么查

### 选型：先问一句「这个实例里有没有不能丢的数据」

[![图 4 maxmemory-policy 选型决策](../assets/1-4/fig-4-choose-policy.svg)](../assets/1-4/fig-4-choose-policy.svg)

1. **有绝对不能丢的数据**（当数据库 / 队列 / 配置中心用）：`noeviction`，靠内存监控和扩容保平安，别指望淘汰策略替你兜；更好的做法是把缓存和持久数据拆成两个实例。
2. **纯缓存**：
   - 访问有热点（二八分布，绝大多数场景）：`allkeys-lru`。官方说法是「没有理由选别的，它就是默认推荐」。
   - 热点很稳定，但怕全表扫描、离线导出这类批量访问把热点冲掉：`allkeys-lfu`。
   - 所有 key 访问频率差不多、循环读取：`allkeys-random`。
3. **缓存 + 持久数据混存**：`volatile-lru` / `volatile-lfu` / `volatile-ttl`（给「可以先扔」的数据设更短的 TTL，就选 `volatile-ttl`）。但能拆实例就拆。

### 配置示例

```ini
maxmemory 4gb
maxmemory-policy allkeys-lru
maxmemory-samples 5        # 采样数：越大越接近真实 LRU/LFU，越耗 CPU

# 用 lfu 策略时再关心这两项
lfu-log-factor 10          # 计数增长快慢：越大越难涨
lfu-decay-time 1           # 衰减周期（分钟）；0 表示不衰减

# 过期清理
hz 10                      # 后台任务频率，默认 10
active-expire-effort 1     # 清理力度 1~10，默认 1
```

运行时可以 `CONFIG SET maxmemory 4gb`、`CONFIG SET maxmemory-policy allkeys-lru` 动态改，再 `CONFIG REWRITE` 写回配置文件。改之前先看 `INFO keyspace`：`keys=X,expires=Y`，如果 `expires` 远小于 `keys`，说明大部分 key 根本没设 TTL，`volatile-*` 要慎用。

### 排查：到底是谁删了我的 key？

```bash
INFO stats
# expired_keys   过期被清掉的
# evicted_keys   内存不够被淘汰掉的
# keyspace_hits / keyspace_misses

INFO memory
# used_memory_human / used_memory_dataset / mem_fragmentation_ratio

INFO keyspace
# db0:keys=4812331,expires=120,avg_ttl=0   ← expires 占比一眼可见
```

- `expired_keys` 高：正常，TTL 在起作用；但如果 TTL 设得太短，命中率也会跟着掉。
- `evicted_keys` 高：内存不够了。要么扩容，要么查大 key，要么换策略。
- `DBSIZE` 比预期大、内存不降：先看 `expires` 占比，再看是不是一批「写了就没人读」的冷 key——这是惰性删除 + 抽样的正常结果；可以把 `active-expire-effort` 从 1 调到 2~4，别一上来拉高 `hz`。
- 删大 key 用 `UNLINK`（4.0+，异步释放内存）而不是 `DEL`（同步删，大 key 会卡主线程）；查单个 key 占用用 `MEMORY USAGE key`，找大 key 用 `redis-cli --bigkeys` / `--memkeys`，生产别用 `KEYS *`。
- 过期时间加随机抖动：`基础值 + 随机(0, 10%)`，避免一大批 key 在同一秒过期、同时触发清理又同时回源。

## 一页速查

- **过期 ≠ 删除**：TTL 到点只是逻辑过期，键值对还在内存里占着。
- **两条删除路径**：惰性删除（访问时 `expireIfNeeded`，过期就删并返回 nil）+ 定期删除（`serverCron` 调 `activeExpireCycle` 抽样清理）。
- **定期删除参数（6.x/7.x）**：`hz` 默认 10；每次每 db 抽 20 个；过期比例 > 10% 继续抽（6.0 之前是 25%）；slow 上限为周期的 25%（`hz=10` → 25ms）；fast 在 `beforeSleep` 跑、上限 1ms、过期占比 ≥ 10% 才启动、间隔至少 2ms。
- **为什么抽样**：全量扫会阻塞单线程主线程；抽样 + 时间片是折中，所以「过期了内存没降」是预期行为。
- **`active-expire-effort`**：默认 1，范围 1~10；每 +1，抽样 +5 个、fast +0.25ms、slow 占比 +2%、容忍过期比例 −1%。别乱拉 `hz`。
- **从库**：不主动删过期 key，等主库同步 `DEL`；读到已过期 key 返回 nil。
- **淘汰触发**：`used_memory > maxmemory` 时按 `maxmemory-policy` 淘汰直到降回上限；`noeviction`（默认）直接对写命令报 OOM。
- **8 种策略**：1 个不淘汰 + 2 个范围（allkeys / volatile）× 4 个算法（random / lru / lfu / ttl）；`volatile-*` 没有带 TTL 的 key 时等价于 `noeviction`。Redis 8.6 新增 LRM（`allkeys-lrm` / `volatile-lrm`）。
- **LRU 近似**：采样 `maxmemory-samples`（默认 5）个 + 16 个候选的淘汰池，不维护链表。
- **LFU 近似**：8bit 对数计数（`lfu-log-factor` 默认 10，初始 5）+ 16bit 衰减时间（`lfu-decay-time` 默认 1 分钟）。
- **选型**：纯缓存 `allkeys-lru`（不知道选啥就它），怕批量任务冲热点用 `allkeys-lfu`，访问均匀用 `allkeys-random`，混存用 `volatile-*`（最好拆实例），不能丢用 `noeviction`。
- **排查**：分清 `expired_keys` 和 `evicted_keys`；删大 key 用 `UNLINK`；过期时间加随机抖动。

记一句：**过期删除管「到期的」，内存淘汰管「没钱了的」——前者靠访问和抽样慢慢清，后者靠近似 LRU/LFU 在满了以后替你做取舍。所以 TTL 不是定时器，maxmemory 也不是保险箱。**
