---
title: "Redis 集群：主从复制、哨兵与 Cluster 分片"
summary: "单机 Redis 的内存、写吞吐和可用性都有天花板。这一篇按演进顺序讲三步：主从复制靠 PSYNC 做全量 / 增量同步，解决读扩展和备份但主库挂了不会自动切；哨兵用主观 / 客观下线判定、epoch 选举 leader、按优先级和 offset 选出新主，并当客户端的配置中心；Cluster 把 16384 个槽分给多个主节点，用 CRC16 定位、MOVED / ASK 重定向、Gossip 通信，自带故障转移；最后说清脑裂为什么会丢数据、min-replicas-to-write 能缓解到什么程度。"
category: redis
date: 2026-12-27
level: 进阶
type: 概念
tags: ["Redis", "主从复制", "哨兵", "Cluster", "哈希槽", "脑裂"]
draft: false
---

前五篇里 Redis 一直是单机：数据结构、缓存、持久化、过期淘汰、分布式锁，都默认数据放在一台机器上。单机能做的事情有上限，到了某个点就得从「一台」变成「多台」。

先看单机的三个天花板。

第一是**内存**。数据全放内存，一台机器的内存是有数的（32GB、64GB 就到头了），数据集再大就装不下。

第二是**写吞吐**。读可以加从库分担，写不行：一个主库接所有写，而 Redis 执行命令的主线程是单线程（6.0 起网络 I/O 可以多线程，命令执行仍然串行），单实例的写 QPS 有上限。

第三是**可用性**。进程挂了、机器断电了，服务直接不可用；RDB/AOF 只能减少丢数据，不能自动把服务拉起来。

对应这三个天花板，Redis 的「集群」分三块，也正好是三种形态：

| 形态 | 解决什么 | 没解决什么 | 典型部署 |
| --- | --- | --- | --- |
| 主从 | 读扩展、数据备份 | 主库挂了不会自动切 | 1 主 N 从 |
| 主从 + 哨兵 | 在主从基础上自动切换主库 | 单机内存和写吞吐上限 | 3 哨兵 + 1 主 2 从 |
| Cluster | 容量和写吞吐横向扩展 + 自动切换 | 跨槽操作受限、运维更复杂 | 3 主 3 从起 |

注意名字：狭义的「Redis 集群」指 Cluster；日常说的「集群」可能是上面任意一种。这三块也不是三选一——Cluster 自带主从复制和自动故障转移，是「主从 + 分片」的组合；哨兵只管切换，数据本身仍然在主从上。

整篇的顺序按演进走：先主从（数据怎么复制同步），再哨兵（主挂了怎么自动切），再 Cluster（一台装不下怎么分片、怎么路由），最后单独讲脑裂——它是异步复制和自动切换共同留下的窟窿，哨兵和 Cluster 都躲不开。

## 一、主从模式：一主多从，主写从读

主从是最基础的复制结构：一个**主节点**（master）负责写，多个**从节点**（replica）负责读。主库把写命令异步地发给从库执行，从库的数据和主库保持一致。它解决了读扩展和数据备份，但主库挂了不会自动切。

配置和查看：

```ini
# 从库的 redis.conf 里指定主库（5.0 起叫 replicaof，之前叫 slaveof）
replicaof 10.0.0.10 6379
```

```text
127.0.0.1:6379> INFO replication
# Replication
role:master
connected_slaves:1
slave0:ip=10.0.0.11,port=6379,state=online,offset=1234567,lag=0
master_replid:7b1c0f2d...（40 位十六进制）
master_repl_offset:1234567
```

- 运行时也能改：`REPLICAOF host port` 让当前实例成为某个主库的从库；`REPLICAOF NO ONE` 让自己变成主库——哨兵提升新主时用的就是它（把旧主降级用的是 `REPLICAOF <新主>`）。
- `INFO replication` 里：`role` 是角色，`connected_slaves` 是连着的从库数，`slave0` 的 `offset` 是从库已经复制到的位置，`lag` 是最近一次心跳滞后了多少秒。
- 从库第一次连上主库会先做一次全量同步把数据拉全，之后主库的每条写命令持续传给从库。

### 1. 异步复制

主库处理写请求的流程：客户端发 `SET` → 主库执行命令、改内存 → 立刻返回 OK 给客户端 → 之后才把这条写命令发给从库。主库不等从库确认。

```text
客户端 ──SET k v──→ master ──OK──→ 客户端
                    │
                    │ 异步：之后才把 SET k v 发给从库
                    ↓
                  replica
```

**「主库返回 OK」只代表主库记下了，不代表从库收到了**。如果主库在复制完成前宕机，而某个从库此时被提升为新主，这条写就不在新主上——数据丢失。

这不是小概率事件：主库每秒几万写、主从之间网络抖一下、从库在加载大 RDB、主库有个大 key 复制慢，都会拉开主从之间的差距。差距有多大，宕机时可能丢的数据就有多少。

第 5 篇讲分布式锁时说过「主从切换会丢锁」，就是同一个根因：`SET lock NX PX` 在主库返回 OK 了，但还没复制到从库，主库就宕机；哨兵把从库升成新主，新主上没有这把锁，第二个客户端趁机拿到了同一把锁。

那能不能等从库确认？可以，用 `WAIT`：

```text
127.0.0.1:6379> SET order:1001 paid
OK
127.0.0.1:6379> WAIT 1 1000
(integer) 1
```

`WAIT 1 1000` 表示「阻塞当前客户端，直到至少 1 个从库确认收下了我之前的写，最多等 1000 毫秒」，返回实际确认的从库数。返回 1 说明等到了，0 说明超时。

但 `WAIT` 不能把 Redis 变成强一致：官方文档明确写，「`WAIT` 不会让一组 Redis 实例变成强一致的 CP 系统，被确认的写仍然可能在故障转移中丢失」。一方面它只等「从库收到」，不等「从库持久化」；另一方面它只是让当前客户端多等一会儿，主库崩溃后提升哪个从库、会不会丢，仍取决于复制和持久化配置。它做的是大幅降低丢写概率，不是消除窗口。

[![图 1 主从异步复制：主库返回 OK 只代表主库记下了，切换时可能丢](../assets/1-6/fig-1-async-replication.svg)](../assets/1-6/fig-1-async-replication.svg)

### 2. 从库只读

`replica-read-only yes` 默认开启（Redis 2.6 起）。向从库发写命令会被拒绝：

```text
127.0.0.1:6379> SET k v
(error) READONLY You can't write against a read only replica.
```

为什么必须只读：从库的数据应该完全由主库的复制流决定。如果客户端能直接写从库，主库不知道，主从就分叉了。之后主库那边对同一个 key 的操作传到从库，会在不一致的旧值上执行，结果可能完全不对——比如主库把一个 key 删了、从库上的同名字段还在，主库的 `DEL` 传过去删不掉或者删错。

再补三点：

- **只读不是安全边界**：从库依然允许 `CONFIG`、`DEBUG` 这类管理命令，不能把只读从库直接暴露到公网。
- 主从断连后，从库默认还能继续读旧数据（`replica-serve-stale-data yes`）；要求严格的可以设成 `no`，让断连期间读请求直接报错。
- 读写分离的代价是**主从延迟**：主库刚写完、客户端马上去读从库，可能读到旧值。一致性敏感的读（比如「下单后立刻查订单状态」）要强制走主库；不敏感的（商品列表、粉丝数）才放到从库。

### 3. 级联复制

从库还能再挂从库：主库 → 从 1 → 从 2。从 1 配 `replicaof 主库`，从 2 配 `replicaof 从1`，从 2 的数据最终和主库一致。

好处：主库的 bgsave 和复制流只发给直接下级（从 1），从 1 再把复制流发给它的从库——主库的 fork 成本和出网带宽被分摊了。跨机房/跨可用区常这么用：同机房挂一个「中继从库」，本机房其他从库都挂在它下面，跨机房只走一份流量。

代价是多了一跳：延迟更大、数据更旧；中间节点挂了，挂在它下面的从库要先断线、再重连到别处。

一个容易忽略的版本细节：Redis 4.0 起，子从库收到的是顶层主库透传下来的同一个复制流，中间层即使开了可写（`replica-read-only no`），它自己的写入也不会传给下面的子从库。级联只是转发，不是「主库 → 从 1 → 从 2 各自合并」。

### 4. 全量同步（第一次连接 / 差距太大）

主从之间复制靠 `PSYNC` 命令。从库第一次连主库，或者断线太久、主库的复制积压已经被覆盖，增量补不了，就得**全量同步**。

```text
从库（slave）                          主库（master）
│  PSYNC ? -1  ─────────────────────→  │
│                                      │  1. 回 +FULLRESYNC <replid> <offset>
│                                      │  2. fork 子进程 bgsave 生成 RDB
│                                      │  3. 期间的写命令先攒在复制缓冲区
│  ←──────────── RDB 文件 ───────────  │  4. 发送 RDB
│  清空旧数据，加载 RDB                │
│  ←──── 补发缓冲区里的写命令 ────────  │  5. 补发 RDB 期间攒下的命令
│  记住主库的 replid + offset          │
```

一步步说：

1. 从库发 `PSYNC ? -1`：`?` 表示「我不知道你的 replid（第一次连）」，`-1` 表示「我还没复制过，offset 未知」。
2. 主库回 `+FULLRESYNC <replid> <offset>`：把自己的 replid 和当前写到的 offset 告诉从库，从库记住，这是之后增量同步的基准。
3. 主库 fork 子进程做 `BGSAVE` 生成 RDB（第 3 篇讲的 fork + copy-on-write）。后台保存期间主库不阻塞，继续处理客户端请求。
4. 期间的写命令不能丢：主库把它们先攒在这个从库的复制缓冲区里（`repl_backlog` 也一直在记录）。
5. RDB 发给从库，从库清空旧数据、加载 RDB——这一步从库会阻塞。
6. RDB 发完后，主库把期间攒下的写命令补发给从库；从库执行完，数据追上主库，之后就是持续的命令流复制。

几个工程上的点：

- 多个从库同时要全量，主库不会做多次 bgsave：官方文档写的是「多个并发同步请求只做一次后台保存」来服务正在等待的从库；后到的可能要等下一轮。
- 传输方式：`repl-diskless-sync` 不落盘，子进程直接把 RDB 从 socket 写给从库，适合磁盘慢、网络快的场景。7.x 默认是 `yes`（早期版本默认 `no`）；`repl-diskless-sync-delay` 默认 5 秒，先等一等攒更多从库再一起传，设 0 立即开始。
- 全量的代价：主库 fork 的 CPU 和 COW 内存、网络带宽、从库加载期间的阻塞。生产上要避免反复全量，关键就是让增量同步尽量能成功——也就是 `repl_backlog` 要够大。

### 5. 增量同步（断线重连）

如果从库只是网络抖了一下、断了一小会儿，数据差距不大，就不需要重发全量。断线重连后，从库带着自己记住的主库 replid 和 offset 发 `PSYNC <replid> <offset>`：

```text
从库：PSYNC <replid> <offset>
主库：① replid 是我（或我的 replid2）的吗？
      ② offset 之后的那段命令还在 repl_backlog 里没被覆盖吗？
      ├─ 都在 → 回 +CONTINUE，补发 offset 之后的增量命令（4.0 起回复里带新的 replid）
      └─ 有一条不在 → 回 +FULLRESYNC，退化为全量同步
```

判断条件就这两个：replid 对得上（还是原来那个主库的数据历史），offset 没被挤出积压缓冲区（缺的命令还留着）。两条都满足才是增量，否则全量。

四个复制相关的概念，放在一起看：

| 概念 | 作用 |
| --- | --- |
| `runid` | 每个 Redis 进程启动时生成的 40 位十六进制 ID，标识「这台实例是谁」，重启会变 |
| `offset` | 复制偏移量。主库每发一个字节 +1，从库每收 / 处理一个字节 +1，两边各自维护；从库每秒发 `REPLCONF ACK <offset>` 上报进度，主库据此知道每个从库落后多少 |
| `repl_backlog` | 主库上的环形缓冲区，默认 1MB（`repl-backlog-size 1mb`），存最近的写命令，断线重连时从这里补；只有至少有一个从库连接时才分配；最后一个从库断开 1 小时后释放（`repl-backlog-ttl 3600`，0 表示永不释放） |
| `replid`（4.0+） | 复制 ID，标识「这份数据是哪一段历史」。全量同步时从库继承主库 replid；实例重启会生成新的 replid |

[![图 2 PSYNC 的两条路径：全量同步 FULLRESYNC 与增量同步 CONTINUE](../assets/1-6/fig-2-psync.svg)](../assets/1-6/fig-2-psync.svg)

`runid` 和 `replid` 经常被混，顺手分清：`runid` 是「实例身份」，进程一变就换；`replid` 是「数据历史」，从库会继承主库的 replid。`INFO replication` 里能看到 `master_replid`、`master_repl_offset`，4.0 起还有 `master_replid2` 和 `second_repl_offset`。

`replid2` 是给故障转移用的：从库被提升为新主时，会生成自己的新 replid（因为它开始了一段新的数据历史），同时把旧主的 replid 记到 `replid2`、把切换点的 offset 记到 `second_repl_offset`。这样其他从库（以及旧主恢复后）拿着旧 replid 和 offset 来同步，新主能认出「这是从我接手之前的历史来的」，还能做部分同步而不是全量。这是 Redis 4.0（PSYNC2）带来的能力，也是「切换后尽量少全量」的关键。

`repl_backlog` 多大合适？没有统一值，默认只有 1MB。按「主库每秒写入的复制流字节数 × 希望容错的最大断线秒数」估算：主库写流量大（每秒几十 MB）时 1MB 连 1 秒都撑不住，断线必全量；生产上常调到 64MB、256MB 甚至更大。太小→反复全量；太大→浪费内存（有从库连接时才分配）。

### 6. 主从解决了什么，没解决什么

解决了：

- **读扩展**：多个从库分担读请求，读 QPS 可以横向加。
- **数据备份**：每个从库都是全量副本，主库磁盘坏了、机器没了，数据还在。
- **故障后有数据可用**：主库挂了，从库上数据是完整的，可以作为新主的候选。

没解决：

- **自动切换**：主库挂了，从库不会自己变主，得人工挑一个从库执行 `REPLICAOF NO ONE`，再把其他从库和所有客户端改过去。人工发现、决策、操作，可能是几分钟，还容易改漏。
- **容量和写吞吐**：所有节点存的是同一份全量数据，内存上限还是单机上限；写仍然只有主库一个。
- **复制是异步的**：切换丢写的窗口一直都在。

所以下一步：先用哨兵把「人工切换」变成「自动切换」；数据量或写 QPS 超过单机了，再上 Cluster。

## 二、哨兵

哨兵是什么？**哨兵**（Sentinel）是一组独立的进程（默认端口 26379），不存业务数据，专门做四件事：监控主从、发现故障、自动选主、通知客户端。它解决的是「主库挂了要人工切换」，**不解决容量和写扩展**。

```text
3 个哨兵（奇数个，至少 3 个），分别监控同一个主库
┌──────────┐  ┌──────────┐  ┌──────────┐
│sentinel 1│  │sentinel 2│  │sentinel 3│
└────┬─────┘  └────┬─────┘  └────┬─────┘
     │  PING/INFO  │  PING/INFO  │
┌────▼─────────────▼─────────────▼────┐
│   master（主）  ←──复制── replica1  │
│                      ←──复制── replica2 │
└──────────────────────────────────────┘
```

哨兵本身也是一个小的分布式系统：哨兵之间要互相发现（通过 `__sentinel__:hello` 频道，每 2 秒广播一次自己的地址和配置）、互相问「你觉得主库还活着吗」、一起投票选 leader。部署要点：

- **至少 3 个、奇数个**（3 或 5）：后面投票要过半，2 个哨兵挂 1 个就无法过半，官方文档专门有一节叫「just two Sentinels, DON'T DO THIS」。
- **分散在不同机器 / 机柜 / 可用区**：跟主库放同一台机器，机器一挂哨兵也一起挂，等于没部署。
- **哨兵配置文件必须可写**：切换后的新主地址、配置纪元（epoch）都会写回 `sentinel.conf`。启动：`redis-sentinel /path/sentinel.conf`（等价于 `redis-server sentinel.conf --sentinel`）。

一个最小的 `sentinel.conf`：

```ini
port 26379
sentinel monitor mymaster 10.0.0.10 6379 2
sentinel down-after-milliseconds mymaster 30000
sentinel failover-timeout mymaster 180000
sentinel parallel-syncs mymaster 1
```

- `sentinel monitor mymaster 10.0.0.10 6379 2`：监控名为 `mymaster` 的主库，最后一个数字 2 是 **quorum**——判定客观下线需要几个哨兵同意。
- 从库不用配：哨兵通过主库的 `INFO` 自动发现从库；其他哨兵也不用配：通过 hello 频道自动发现彼此。
- `down-after-milliseconds` 默认 30 秒；`failover-timeout` 默认 180 秒（3 分钟）；`parallel-syncs` 的示例值是 1。这些取自官方示例 `sentinel.conf`。
- 哨兵知道的信息（哪些从库、哪些哨兵、当前 epoch、当前主库）在运行时写回配置文件，重启后接着用。

[![图 3 哨兵拓扑：3 个哨兵监控 1 主 2 从，判定 ODOWN 后选 leader 切换](../assets/1-6/fig-3-sentinel.svg)](../assets/1-6/fig-3-sentinel.svg)

### 1. 主观下线

某个哨兵每秒向主库、从库和其他哨兵发 `PING`。如果对某个实例，连续 `down-after-milliseconds`（默认 30000 毫秒）都没收到有效回复，这个哨兵就把它标为**主观下线（SDOWN）**。

有效回复指 `+PONG`、`-LOADING`、`-MASTERDOWN`；回其他错误或完全不回，都算无效。注意是「整个时间段内没有一次有效回复」才算，中间偶尔通一次就重新计时。

「主观」的意思是：**只是这一个哨兵的判断**。可能是主库真挂了，也可能只是这个哨兵自己网络抖了、被孤立了。所以 SDOWN 不会触发故障转移，它只是一个哨兵的「我觉得它可能不行了」。

补充：从库和其他哨兵也会被标 SDOWN，但只有主库会走到客观下线（ODOWN）；而且一个从库被哨兵标了 SDOWN，就不会被选为新主。

### 2. 客观下线

一个哨兵把主库标成 SDOWN 后，会去问其他哨兵：「你也觉得这个主库不可达吗？」——底层命令是 `SENTINEL is-master-down-by-addr <ip> <port> <current_epoch> <runid>`，其他哨兵根据自己掌握的情况回答 1（不可达）或 0（没挂）。

如果包括自己在内，有 `quorum` 个哨兵都认为主库不可达，这个哨兵就把主库标成**客观下线（ODOWN）**。ODOWN 才意味着「足够多的相关方都同意它挂了」，可以开始走故障转移。

三个容易混的点：

- **quorum 只负责「判定下线」，不负责「授权切换」**。5 个哨兵、`quorum=2` 时，2 个哨兵同意就能标 ODOWN；但真正做切换还要选出 leader，而 leader 需要**所有哨兵里的过半数**（5 个哨兵要 3 票）授权。quorum 建议就配成过半数（3 个哨兵配 2，5 个配 3）。
- 主观下线是每个哨兵各自判断；客观下线是「足够多哨兵都这么判断」。
- **少数派不会切换**：如果哨兵多数派之间互相失联，不会发起故障转移——否则网络分区两边各自选主，就永久脑裂了。这是哨兵宁可暂时不切、也不乱切的原因。

`redis-cli -p 26379 SENTINEL CKQUORUM mymaster` 可以检查当前哨兵数量和 quorum 是否满足。

### 3. 选举 leader 哨兵

ODOWN 之后，可能不止一个哨兵发现了问题，大家都想负责这次切换。但同一时刻只能有一个 leader 做主，否则可能选出两个新主。选法像 Raft 的 epoch 投票：

- 每个哨兵维护一个 `current_epoch`（配置纪元 / 任期，可以理解成「第几次选举」）。
- 想当 leader 的哨兵把 epoch +1，向其他哨兵发请求（`SENTINEL is-master-down-by-addr`，runid 填自己，意思「请投我」），同时先给自己投一票。
- 每个哨兵在同一个 epoch 里只能投一票，先到先得；收到 epoch 更大的请求时更新自己的 epoch。
- 拿到**过半数票**（3 个哨兵要 2 票，5 个要 3 票）的成为 leader，获得这次故障转移的**配置纪元（configuration epoch）**。
- 没选出（投票分散）→ 等一个随机时间、epoch +1，重新选，避免一直撞。

为什么用 epoch：网络延迟会让不同哨兵对「谁是 leader」意见不一致。配置带版本号、版本大的胜出，旧的切换结果会被新版本覆盖，保证同一时刻最终只有一个有效配置，而不是两个新主互不相让。这和 Raft 的 term 是一个思路，但 Sentinel 不是完整 Raft（不做日志复制），用 epoch + 一票制保证「每次切换的授权唯一」。

### 4. 选取新的主节点并切换

leader 选出来之后，从现有从库里挑新主，规则按顺序来：

1. **过滤不合适的**：被标 SDOWN 的、和主库断连太久的（超过 `down-after-milliseconds × 10` + 主库进入 SDOWN 后的时间，数据可能太旧）、`replica-priority` 为 0 的，都不参选。
2. **按 `replica-priority` 最小选**：优先级数值越小越优先，默认 100。如果某个从库要当作纯只读、永远不当主，把它的 `replica-priority` 设成 0。
3. 优先级一样，**比复制 offset**：offset 越大 = 从主库收到的数据越多 = 数据越新，优先。
4. offset 也一样，**比 runid 字典序最小**：只是为了让结果确定（所有哨兵算出同一个），不是性能考虑。

选出来之后，leader 执行切换：

1. 向选中从库发 `REPLICAOF NO ONE`，它变成新主，开始接受写；
2. 向其他从库发 `REPLICAOF <新主 ip> <新主 port>`，改成复制新主；
3. `parallel-syncs`（示例值 1）控制同时改几个从库：一次全改，多个从库会同时对从新主做 RDB 全量同步，把新主 CPU / 带宽压住；设 1 是一个同步完再改下一个；
4. `failover-timeout`（默认 180 秒）是各步骤的重试上限，包括等所有从库完成重配。

旧主恢复了怎么办？哨兵发现它重新可达，但它现在是被替换的旧主——会向它发 `REPLICAOF <新主>`，把它降级成从库，先做全量同步。如果旧主在分区期间还接了写（脑裂），这些多出来的数据会在全量同步时被清掉。

故障转移过程会通过 Pub/Sub 广播事件，监控 / 运维常订阅这几个：

- `+sdown` / `+odown`：某实例主观 / 客观下线；
- `+try-failover`：开始故障转移；
- `+elected-leader`：某个哨兵当选 leader；
- `+switch-master mymaster <oldip> <oldport> <newip> <newport>`：切换完成，新主地址——运维告警最常盯的就是这条。

[![图 4 一次故障转移的时间轴：SDOWN → ODOWN → 选 leader → 选主 → 切换](../assets/1-6/fig-4-failover-timeline.svg)](../assets/1-6/fig-4-failover-timeline.svg)

验证 / 演练：`redis-cli -p 6379 DEBUG sleep 30` 让主库「卡住」30 秒，哨兵日志里能依次看到 sdown → odown → 投票 → 选主 → switch-master；也可以用 `redis-cli -p 26379 SENTINEL FAILOVER mymaster` 主动触发一次切换（不必等主库挂）。

### 5. 客户端怎么知道新主节点的地址？

哨兵同时还是**配置中心**：客户端不记主库 IP，而是配一组哨兵地址，需要时问哨兵「现在主库是谁」。

两种机制配合：

- **查询**：`SENTINEL get-master-addr-by-name mymaster` → 返回当前主库的 `ip` 和 `port`。客户端启动时用它拿到主库地址。
- **订阅**：客户端通过 Pub/Sub 订阅哨兵的事件，收到 `+switch-master` 后重新查一次主库地址，重建连接池。切换过程中会先尝试新主，连不上就等下一次通知 / 退避重试。

各客户端的写法：

- Java：Jedis 用 `JedisSentinelPool`；Lettuce 用 `RedisClient` + `RedisURI` 的 sentinel 配置；Redisson 用 `Config.useSentinelServers().addSentinelAddress(...).setMasterName("mymaster")`。Spring Boot 里就是配一个 master 名 + 哨兵节点列表：

```yaml
spring:
  data:
    redis:
      sentinel:
        master: mymaster
        nodes: 10.0.0.21:26379,10.0.0.22:26379,10.0.0.23:26379
```

（Spring Boot 2.x 的前缀是 `spring.redis`，3.x 改成了 `spring.data.redis`。）

- 客户端库自己处理：选支持 sentinel 的客户端，业务代码不用碰主库地址，只调 API。
- 验证：`redis-cli -p 26379 SENTINEL get-master-addr-by-name mymaster`、`SENTINEL replicas mymaster`、`SENTINEL sentinels mymaster`。

注意：业务代码里不要写死主库 IP，也不要写死「连主库端口」。写死就退回人工改了——主库切换后，写请求会收到 `READONLY` 错误（连到从库）或连不上（旧主挂了）。

一句话：哨兵解决了「主库挂了自动换、并告诉客户端新地址」，但所有数据仍然在每个节点上存全量；内存上限和写吞吐还是单机上限。当一台机器装不下数据、或者写 QPS 顶不住时，该 Cluster 了。

## 三、Cluster 分片集群

Cluster 把数据按**槽**（slot）打散到多个主节点，每个主节点带自己的从节点。它一次解决三件事：分片（多台机器一起存全量数据）、每主带从（数据有多份）、内置故障转移（主挂了从库自动接管，不需要哨兵）。代价是跨槽操作受限、只有 db 0、运维更复杂。

一个最小的 Redis Cluster：

```ini
# 每个实例的 redis.conf
port 7000
cluster-enabled yes
cluster-config-file nodes.conf    # 节点自动维护的集群状态文件，不要手改
cluster-node-timeout 15000        # 默认 15 秒；判故障/切主的超时基准
appendonly yes
```

```bash
# 创建集群：3 主 3 从，--cluster-replicas 1 表示每个主配 1 个从
redis-cli --cluster create 10.0.0.1:7000 10.0.0.2:7000 10.0.0.3:7000 \
  10.0.0.4:7000 10.0.0.5:7000 10.0.0.6:7000 --cluster-replicas 1

# 成功时会输出：[OK] All 16384 slots covered
```

查看：`redis-cli -p 7000 CLUSTER INFO`（`cluster_state:ok`、`cluster_slots_assigned:16384`）、`CLUSTER SLOTS`（槽范围 → 主从地址）、`CLUSTER SHARDS`（7.0+，更好读）、`CLUSTER NODES`（节点表）。

一个关键差异：Cluster 里每个主节点管一部分槽，从节点只复制自己所属的主节点；它和「主从 + 哨兵」是两种方案——哨兵方案里所有节点存全量、哨兵管切换；Cluster 里数据分片、每个主带从、Cluster 自己管切换。**不要给 Cluster 再配一套哨兵。**

### 1. 16384 个槽与 key 的归属

Cluster 把整个键空间分成 **16384 个槽**（slot，编号 0 ~ 16383），每个槽归一个主节点；每个 key 通过公式计算归哪个槽：

```text
slot = CRC16(key) % 16384
```

CRC16 用的是 XMODEM 变体，Redis 取它的低 14 位（等价于 % 16384）。一种典型的分法（不强制，只是 `--cluster create` 默认平均分）：

```text
master1: 0     ~ 5460     （slave1 复制 master1）
master2: 5461  ~ 10922    （slave2 复制 master2）
master3: 10923 ~ 16383    （slave3 复制 master3）
```

```text
# 算一个 key 归哪个槽
127.0.0.1:7000> CLUSTER KEYSLOT user:1000
(integer) 5474
# 看这个槽里有几个 key
127.0.0.1:7000> CLUSTER COUNTKEYSINSLOT 5474
(integer) 1
```

这个公式带来三个设计点：

- **为什么要有「槽」这个中间层**：如果直接 `hash(key) % 节点数`，节点数一变（加一台、挂一台）几乎所有 key 的归属都变了，整个集群要重算重搬。有槽之后，节点数变化只是「某些槽换主人」，把槽从旧节点搬到新节点即可，其他槽的 key 不用动，扩容的迁移粒度（槽）是可控的。
- **槽数为什么是 16384**：心跳包（gossip）里要带发送方的槽位 bitmap。16384 个槽 = 16384 bit = 2KB；如果直接用 CRC16 的 65536 个值，bitmap 就是 8KB，每次心跳多背 6KB，节点多的时候很贵。同时集群设计目标约 1000 个主节点，16384 个槽平均每个主节点 16 个槽，够细；再少就不够分、迁移粒度太粗。这是 Redis 作者 antirez 在 GitHub issue #2576 里给出的解释。
- **hash tag 强制同槽**：key 里有 `{...}` 时，只对第一对 `{}` 之间的内容算哈希。规则是：第一个 `{` 后面紧跟的 `}` 之间有至少一个字符才生效：

```text
{user1000}:name   → 只按 user1000 算槽
{user1000}:age    → 只按 user1000 算槽 → 和上面同一个槽
foo{bar}{zap}     → 只取 bar（第一个有效的 {}）
foo{}{bar}        → 无效的 {}，整体按 foo{}{bar} 算
```

为什么需要 hash tag：多 key 操作（`MGET` / `MSET`、事务 `MULTI` / `EXEC`、Lua 脚本）要求涉及的 key 在同一个槽，否则报 `CROSSSLOT`。`{user1000}:name` 和 `{user1000}:age` 同槽后，`MGET`、事务就能一起用。代价是**数据倾斜**：`{user1000}` 里的所有 key 都落在同一个节点上，热点用户、大对象别用大范围的 tag（比如不要 `{all}:xxx`，那等于把整个集群退化成单机）。

### 2. 客户端怎么存取：路由与 MOVED

Cluster 节点**没有代理**：一个节点不会帮客户端把请求转发给另一个节点。每个节点只处理自己负责的槽；如果请求的 key 不属于自己，就返回一个重定向，让客户端自己去正确的节点。

```text
客户端 ──GET user:1000──→ 任意节点 A
                            │ 算槽：user:1000 → 5474，不归我管
                            ↓
                        -MOVED 5474 10.0.0.2:6379
                            ↓
客户端收到 MOVED → 更新本地「槽 → 节点」路由表 → 直连正确节点 B → 命中
```

客户端（cluster-aware 的客户端）的做法：

- 启动时拉一份槽位表：`CLUSTER SLOTS` 或 `CLUSTER SHARDS`；
- 之后每次请求先算槽（客户端本地也算 `CRC16 % 16384`），查表直连对应节点，正常情况只有一跳；
- 收到 `-MOVED <slot> <ip>:<port>`：说明这个槽已经归别的节点了，更新本地槽位表，把请求重发到那个节点；之后这个槽都走新节点；
- 槽位表可能过期（扩容、迁移、主从切换），所以 MOVED 是常态纠错，不是异常。

用 `redis-cli` 体验（要加 `-c` 才会自动跟随重定向）：

```text
$ redis-cli -c -p 7000
127.0.0.1:7000> GET user:1000
-> Redirected to slot [5474] located at 10.0.0.2:6379
"tom"
```

不加 `-c` 会直接打印 `(error) MOVED 5474 10.0.0.2:6379`。生产用 Java 的 `JedisCluster`、Lettuce 的集群模式、Redisson 的 cluster 模式，它们都内置了槽位表维护和重定向处理。

### 3. MOVED 与 ASK：两种重定向的区别

常态下收到 MOVED；扩缩容迁移槽的过程中会出现 **ASK**。区别在于槽有没有正式换主人：

- **MOVED**：这个槽**永久**归另一个节点了。客户端要更新本地槽位表，以后这个槽都发新节点。
- **ASK**：这个槽正在从源节点迁到目标节点，**这一次**请求去目标节点问一下，客户端**不**更新槽位表，下一个请求还回源节点（因为下一个 key 可能还没搬过去）。

迁移过程中的两个状态：

- 源节点把这个槽标 `MIGRATING`：对这个槽的请求它还接；它手里有的 key 正常处理，它手里**没有**的 key 回 `-ASK <slot> <目标节点>`——因为 key 可能已经被搬走了。
- 目标节点把这个槽标 `IMPORTING`：只有带着 `ASKING` 的请求才处理；没带 `ASKING` 的请求回 MOVED 让客户端去源节点。
- 客户端收到 ASK 后：只把这一次请求发到目标节点，发命令前先发一条 `ASKING`，不更新本地槽位表。
- 迁移完成后，源 / 目标执行 `CLUSTER SETSLOT <slot> NODE <目标节点id>` 把槽正式归目标；之后源节点对这个槽的请求回 MOVED（即使客户端提前更新了表，不带 `ASKING` 发到目标，目标也会回 MOVED 把它指回源节点，不会乱）。

| 项目 | MOVED | ASK |
| --- | --- | --- |
| 含义 | 槽永久归另一个节点 | 槽在迁移中，这次去目标节点找 |
| 触发 | 槽已经归别人（常态） | 迁移中，源节点没有这个 key |
| 客户端行为 | 更新本地槽位表，以后直连 | 不更新槽位表，只这一次临时跳转 |
| 要 `ASKING` | 不需要 | 需要，先发 `ASKING` 再发命令 |
| 后续请求 | 都发新节点 | 仍发源节点 |

[![图 5 16384 个槽与客户端路由：MOVED 永久改道，ASK 临时跳转](../assets/1-6/fig-5-slot-routing.svg)](../assets/1-6/fig-5-slot-routing.svg)

### 4. Cluster 的故障转移（不需要哨兵）

每个主节点带着自己的从节点，Cluster 自己完成故障发现和切换：

1. **故障发现**：节点每秒 ping 一批随机节点。某个节点超过 `cluster-node-timeout`（默认 15 秒）没回应，会被标 PFAIL（可能挂了）；当多数主节点都报告它 PFAIL / FAIL，才升级为 FAIL（确认挂了）。
2. **从节点发起选举**：主节点被标 FAIL 后，它的从节点开始竞选新主。每个从节点延迟 `500ms + 0~500ms 随机 + 复制排名 × 1000ms` 后发起请求，排名按复制 offset 算——offset 最大（数据最新）的从节点 rank 0，最早发起，最容易当选。延迟里带随机数是为了避免同时发起分票。
3. **向所有主节点要票**：每个主节点在一个 epoch 里只投一票；从节点拿到**多数主节点**的票（3 主需要 2 票）就当选，获得新的 `configEpoch`，接管这个主节点的槽，成为新主。
4. **旧主恢复**：它重新加入集群后，发现自己的槽已经被更高 `configEpoch` 的主节点接管，会自动变成新主的从节点，先全量同步。

两个相关配置：

- `cluster-replica-validity-factor`（默认 10）：从节点和主节点失联超过 `cluster-node-timeout × 10`（再加复制 ping 周期）的，不参与竞选——宁可暂时没主，也不让一个数据很旧的从节点当主；设 0 则永远尝试接管（可用性优先，可能丢更多）。
- `cluster-allow-replica-migration`（默认 yes）+ `cluster-migration-barrier`（默认 1）：某个主节点没有从节点时，会从副本多的主节点自动迁一个从节点过来，保证每个主至少有个备份；`barrier` 控制原主至少留几个从节点才允许迁出。

### 5. 其他要点

| 要点 | 说明 |
| --- | --- |
| 最少节点 | 至少 3 个主节点（要过半投票，3 个是最小多数派）；官方推荐 3 主 3 从共 6 个节点。主节点没有可用从节点时，它挂了这些槽就没人服务；`cluster-require-full-coverage yes`（默认）会让整个集群拒绝请求 |
| 通信 | 节点间走 Cluster Bus（数据端口 + 10000，如 6379 → 16379），二进制协议；Gossip 消息有 `MEET`（`CLUSTER MEET` 加入集群）、`PING` / `PONG`（心跳，带节点信息和槽位 bitmap，每秒随机 ping 若干节点）、`FAIL`（通知确认故障）、`PUBLISH`（广播 pub/sub），以及故障转移投票；节点间全互联 TCP 长连接，没有代理 |
| 跨槽操作 | `MGET` / `MSET`、事务 `MULTI` / `EXEC`、Lua 脚本涉及的多个 key 必须同槽，否则报 `CROSSSLOT` 错误；用 hash tag（`{user1000}:name`、`{user1000}:age`）强制同槽；迁移中的槽对多 key 请求可能返回 `TRYAGAIN`，客户端要重试 |
| 扩缩容 | 加节点：`CLUSTER MEET` 或 `redis-cli --cluster add-node`；迁移槽：`redis-cli --cluster reshard`，或手工 `CLUSTER SETSLOT <slot> IMPORTING/MIGRATING` + `CLUSTER GETKEYSINSLOT` + `MIGRATE`；完成后 `CLUSTER SETSLOT <slot> NODE <id>`；删节点前先把它的槽迁走（`--cluster del-node`）；迁移不停服，靠 ASK 重定向保证不断，但大 key 迁移会卡，要避开 |

另外两个限制：

- **Cluster 只有 db 0**，`SELECT` 不可用（标准 Redis 默认 16 个库，Cluster 不用多库）。
- **不带集群支持的客户端**（不会处理 MOVED / ASK 的）不能直接用；`redis-cli` 要加 `-c`。

## 四、脑裂：为什么切换了主，数据还会丢

前面说了异步复制和自动切换，两者一叠加就留下一个必然的窗口。分布式里把「网络分区后两边各认为自己是主」叫**脑裂（split brain）**。Redis 哨兵和 Cluster 都有这个问题，机制类似。

时间轴（以哨兵为例）：

```text
1. 网络分区：master 和哨兵、其他节点失联，但和部分客户端仍然连通
2. 哨兵判定它下线（SDOWN → ODOWN），选 leader 哨兵
3. 从库 replica1 被提升为新主，其他从库改复制新主，客户端拿到新地址
4. 旧 master 还没收到降级通知，以为自己是主，仍接受客户端写入
   → 分区窗口里，同一份数据存在两个「主」，各写各的
5. 分区恢复：哨兵/集群发现旧 master 还活着，向它发 REPLICAOF <新主> 把它降为从
6. 旧 master 从新主全量同步，它自己分区期间多出来的写被清空
   → 第 4 步那些写，丢了
```

[![图 6 脑裂：分区期间旧主还能写，恢复后全量同步清掉多出来的写](../assets/1-6/fig-6-brain-split.svg)](../assets/1-6/fig-6-brain-split.svg)

为什么必然有窗口：

- **复制是异步的**：主库返回 OK 时，还没复制到从库；提升从库时，从库没收到的那部分就没了。
- **切换是「事后判定」**：哨兵要等 `down-after-milliseconds`（30 秒）才能判定下线，Cluster 要等 `cluster-node-timeout`（15 秒）；在这之前旧主一直合法接写入。
- **恢复时不做合并**：Redis 没有多版本冲突合并，规则是「last failover wins」（最后一次切换的新主胜出），旧主的数据整体作废，全量同步以新主为准。

缓解手段（只能减少，不能完全消除）：

**（1）`min-replicas-to-write` / `min-replicas-max-lag`**

```ini
# 主库配置
min-replicas-to-write 1      # 至少要有 1 个从库在线
min-replicas-max-lag 10      # 且这个从库延迟不超过 10 秒
# 不满足时主库拒绝写：-NOREPLICAS Not enough good replicas to write.
```

默认 `min-replicas-to-write 0`（关闭），`min-replicas-max-lag 10`。配成 1 之后：如果旧主被分区、没有从库跟着它，它就不接写入了 → 少丢数据。但注意两个副作用：

- **它的副作用是牺牲可用性**：所有从库都挂了时，主库也拒绝写（业务可能想要的是「至少还能写」）。
- **它不免疫**：如果分区里旧主身边恰好还跟着一个从库、延迟也在 10 秒内，它照样接受写，照样会在恢复后被清掉。

**（2）`WAIT`**：写后主动等 N 个从库确认（`WAIT 1 1000`）。缩小「主库已返回、从库未收到」的窗口，但官方明确不是强一致：从库确认不等于从库持久化，故障转移依然可能丢；每次写都等还会增加延迟，一般只对关键写用。

**（3）Cluster 的窗口上限**：核心是 `cluster-node-timeout`。主节点与多数主失联超过这个时间后会进入 fail 状态并停止接受写（客户端收到 `CLUSTERDOWN` 报错），之后它的写不再增加——所以丢写窗口最大约 `cluster-node-timeout`。调小（比如 15s → 5s）切换更快、窗口更短，但网络抖动时误判切换的概率上升；调大则相反。

**（4）应用层兜底**：对不能丢的写，加幂等 / 唯一键 / 版本号 / 对账；真要求强一致，Redis 给不了——要么接受性能代价换 ZooKeeper / etcd / 数据库这类 CP 系统，要么用支持同步复制和冲突合并的方案，那已经不是 Redis 了。

一句话：脑裂不是 Redis 的 bug，是「异步复制 + 自动切换 + last failover wins」这套设计为性能和简单付出的代价；`min-replicas-to-write` 是官方给的止血带，不是解药。

## 五、面试口述版：三步演进一串讲

被问到「Redis 集群了解吗」，按时间线说三步，每一步带一句边界：

- **主从**：一主多从，主写从读，主库把写命令异步复制给从库。第一次连接走全量同步：从库发 `PSYNC ? -1`，主库回 `+FULLRESYNC` 给 replid 和 offset，fork 子进程 bgsave 生成 RDB 发给从库，期间的写命令先攒在复制缓冲区（`repl_backlog` 也在记），从库加载完 RDB 再补发；断线重连走增量同步：从库带 replid + offset 发 `PSYNC`，主库检查 replid 对得上、offset 还在 `repl_backlog`（默认 1MB）里，就回 `+CONTINUE` 只补差额，否则退化为全量。主从解决读扩展和数据备份，但主库挂了不会自动切。
- **哨兵**：一组至少 3 个的独立进程监控主从。单个哨兵 PING 超过 `down-after-milliseconds`（默认 30 秒）没有效回复是主观下线；问其他哨兵、达到 quorum 是客观下线；然后按 epoch 投票、拿到多数哨兵的授权选出一个 leader，按 `replica-priority` 最小 → offset 最大 → runid 最小选出新主，`REPLICAOF NO ONE` 提升、其他从库改指新主，并发布 `+switch-master` 事件，客户端从哨兵查新地址。哨兵只解决自动切换，容量和写吞吐仍是一个主库的上限。
- **分片**：Cluster 把 16384 个槽用 `CRC16(key) % 16384` 分给多个主节点，每个主节点带从节点，最少 3 主 3 从；客户端算槽直连，走错收到 MOVED 就更新槽位表，槽迁移过程中用 ASK 临时跳转、要先发 ASKING；节点间用 Gossip 在 Cluster Bus（端口 +10000）上通信；主挂了由从节点向多数主节点要票、拿到多数票后升主，不需要哨兵。
- **边界**：复制是异步的，切换是 last failover wins——分区窗口里旧主还能写，恢复后被降为从、全量同步把多出来的写清掉。`min-replicas-to-write` / `min-replicas-max-lag` 让旧主在没有健康从库时拒绝写，只能缩小窗口、不能完全避免；真强一致得换 CP 系统，Redis 给不了。

记一句：**主从解决「有备份」，哨兵解决「自动换」，Cluster 解决「装得下」；三者都没改变「复制是异步的、切换时可能丢写」这条底线。**
