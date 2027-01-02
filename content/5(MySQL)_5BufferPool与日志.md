---
title: "MySQL buffer pool 与日志：redo log、undo log 和 WAL"
summary: "InnoDB 把 16KB 的数据页读进 buffer pool 修改，改过的脏页由后台刷回磁盘；为了让已提交的事务崩溃不丢、未提交的修改能回滚，每次修改还要写 redo log 和 undo log。这篇沿一条 UPDATE 的路径拆解 InnoDB 在 MySQL 中的位置、buffer pool 与 LRU、redo log 的 WAL、三级写入与刷盘策略、组提交、环形结构和两阶段提交，以及 undo log 的记录方式、版本链与清理。"
category: mysql
date: 2027-01-02
level: 进阶
type: 概念
tags: ["MySQL", "InnoDB", "buffer pool", "redo log", "undo log", "WAL", "binlog"]
draft: false
---

上一篇讲事务与隔离级别时，玩家把皮卡丘的 speed 从 90 改成 91，执行 `UPDATE pokemon SET speed = 91 WHERE id = 25;` 并提交成功。提交返回的那一刻，id=25 所在的 16KB 数据页其实还留在内存里，并没有写进表文件；如果这时候实例断电，磁盘上的表文件还是旧的，可提交已经向客户端确认了，重启后这 1 点 speed 必须还在。补上这个缺口的是 InnoDB 的两类日志和一块内存：buffer pool 负责把数据页读进内存、在内存里修改，改过的页变成脏页，由后台择机刷回磁盘；redo log 记录对数据页做过哪些修改，崩溃后重放这些修改，保证已提交的事务不丢；undo log 记录修改前的旧值，用于回滚，也用于 MVCC 读取历史版本。

本篇沿着一条 UPDATE 的路径把这些机制连起来：先看 InnoDB 在 MySQL 中的位置，再看 buffer pool 与数据页、LRU 链表，然后依次拆解 redo log 的 WAL、写入与刷盘、组提交、环形结构和两阶段提交，最后讲 undo log 的记录方式、版本链以及清理时机。文中的默认值、文件与状态数据都是在 MySQL 8.0.45 实例上实测或对照 8.0 官方手册核对过的，示例表沿用 pokemon（字段 id、name、type1、speed），id=25 的皮卡丘 speed 为 90。

## InnoDB 在 MySQL 里的位置

### Server 层与存储引擎层

MySQL 分为两层。上层是 Server 层，负责连接管理、SQL 解析、优化、执行，以及 binlog、权限、缓存等；下层是插件式的存储引擎层，负责数据的实际读写、事务、锁和崩溃恢复。一条 SQL 在 Server 层被解析成语法树、优化成执行计划，再通过统一的存储引擎接口调用具体的引擎去读写记录。binlog 属于 Server 层，是所有引擎共用的日志，和 InnoDB 自己的 redo log 不是一回事。

查看当前实例支持的存储引擎可以执行 `SHOW ENGINES`。实测 8.0.45 实例的输出里，InnoDB 的 Support 是 `DEFAULT`，Comment 写着 `Supports transactions, row-level locking, and foreign keys`，Transactions、XA、Savepoints 三列都是 YES；MyISAM、MEMORY、ARCHIVE 等引擎的 Transactions 是 NO。MySQL 从 5.5 起把 InnoDB 设为默认存储引擎，8.0 中 `@@default_storage_engine` 实测返回 `InnoDB`，建表不写 ENGINE 就用它。InnoDB 默认每张表一个表空间文件（`innodb_file_per_table` 实测为 ON），在数据目录下对应一个 `.ibd` 文件。

### InnoDB 内部与本文相关的结构

InnoDB 支持 ACID 事务、行级锁、MVCC、外键和崩溃恢复。和本篇相关的主要是内存与磁盘两侧的几块：

| 组件 | 作用 |
| --- | --- |
| buffer pool | 内存组件，缓存磁盘读上来的数据页和索引页，默认 128MB，是读写数据的中转站 |
| log buffer | 内存组件，redo log 的缓冲区，默认 16MB，事务执行中产生的 redo 记录先写到这里 |
| .ibd 表空间 | 磁盘文件，存表数据和索引，以页为单位，页默认 16KB |
| redo log | 磁盘日志，固定容量环形结构，记录对数据页的修改，用于崩溃恢复，8.0.30 后位于 #innodb_redo 目录 |
| undo log | 磁盘日志，存于 undo 表空间（默认 undo_001、undo_002），记录修改前的旧值与撤销方法，用于回滚和 MVCC |

另外还有 change buffer、自适应哈希索引、doublewrite buffer 等，不是本篇的主线，不展开。

把分工先立起来：buffer pool 让读写多在内存里完成；redo log 保证已提交事务在崩溃后不丢；undo log 保证能回滚、能读旧版本；binlog 由 Server 层写，负责主从复制和数据归档。后面每一节都围绕这条分工展开。

[![图 1 MySQL 两层结构与 InnoDB 内部组件：Server 层（连接、解析、优化、执行、binlog）→ 存储引擎接口 → InnoDB（buffer pool、log buffer、redo log、undo log、.ibd 表空间）](../assets/5-5/fig-1-innodb-position.svg)](../assets/5-5/fig-1-innodb-position.svg)

## buffer pool 与数据页

### 数据页与 buffer pool

InnoDB 读写数据的最小单位不是行，而是页。需要某一行时，先把这一行所在的 16KB 页从磁盘读进 buffer pool，在内存里定位到行并修改；改过的页就叫脏页，等后台线程找合适的时机把它写回磁盘。

| 概念 | 说明 |
| --- | --- |
| buffer pool | 主内存中缓存数据页和索引页的区域。默认 128MB（`innodb_buffer_pool_size` 默认 134217728 字节，实测一致）；官方说专用服务器上最多可分配物理内存的 80%，实际部署常留余量取 50%~70%；可按 chunk（`innodb_buffer_pool_chunk_size` 默认 128MB）在线扩缩 |
| 数据页 | 数据页（page）是 InnoDB 磁盘管理与内存交换的基本单位，默认 16KB（`innodb_page_size` 默认 16384），初始化时确定；数据页、索引页（B+ 树节点）、undo 页、系统页都按同样大小的页组织，所以读一行实际读的是一整页 |
| 脏页 | 脏页（dirty page）指在 buffer pool 里被修改、还没写回磁盘数据文件的页；修改只在内存，实例崩溃会丢，需要 redo log 找回 |
| LRU 链表 | buffer pool 用改良 LRU 管理页的淘汰，分 young（新）和 old（旧）两段，新读入的页插到链表中间而不是头部，避免全表扫描把热页挤出去 |

buffer pool 可以拆成多个实例以减少并发争用，`innodb_buffer_pool_instances` 默认是 8，但当 buffer pool 小于 1GB 时实际为 1（实测 128MB 的实例该值为 1）。内部实际维护着几条链：free 链表记录还没使用的空闲页；LRU 链表记录已缓存、可以被淘汰的页；flush 链表记录脏页，按页上最早修改的 LSN 排序，刷脏页做 checkpoint 时会从这里挑页写回。一个页可以在 LRU 链表里，同时又因为被改过而挂在 flush 链表上。

### 一条 UPDATE 的完整路径

以刚才那条 `UPDATE pokemon SET speed = 91 WHERE id = 25;`（自动提交开启）为例，InnoDB 内部按下面的顺序执行：

1. **定位数据页**：用主键索引找到 id=25 所在的叶子页。如果这个页不在 buffer pool，先从 .ibd 表空间读一个 16KB 的页进来。
2. **加锁、写 undo**：对 id=25 这条索引记录加行锁，防止别的事务同时改它；然后在 undo 表空间的 undo 页里写入 undo 记录，记下修改前的旧值（speed=90）等回滚需要的信息。undo 页本身也是 buffer pool 里的页，对它的修改同样要记日志。
3. **改页、写 redo**：在 buffer pool 里把 speed 从 90 改成 91。这个数据页变成脏页，同时 InnoDB 为这次页修改生成 redo 记录，追加到 redo log buffer，记录的是哪个表空间、哪个页、页内做了什么改动；第 2 步对 undo 页的修改也会生成 redo。
4. **提交**：按 `innodb_flush_log_at_trx_commit` 的策略把 redo log buffer 里的日志刷盘（默认值为 1，每次提交写入并 fsync），然后向客户端返回提交成功。如果开启了 binlog，还要写 binlog 并保证两份日志一致，涉及两阶段提交，后面单独讲。
5. **后台刷脏页**：脏页不会在提交时写回 .ibd，而由后台线程在之后的某个时刻批量写回，例如 checkpoint 推进、buffer pool 需要空闲页、后台刷脏线程定期刷。写回完成后，这个页就变成干净页，对应的 redo 也就可以被覆盖。

关键在第 4 步和第 5 步的先后：第 4 步就返回了，第 5 步是异步的。事务提交成功不等于数据已经写进表文件；提交之后立刻断电，数据页上的修改可能还在内存里，重启后靠 redo 重放补回来。还要注意 redo 不是在提交时才产生的，它在事务执行、每次修改页时就已经生成并写进 log buffer，提交只是确保日志已经落盘。

实测：8.0.45 实例上，查询 `SHOW STATUS LIKE 'Innodb_buffer_pool_pages_dirty'` 初始为 0；对 pokemon 表执行一条 UPDATE 之后立即再查，该值变成 4，`Innodb_buffer_pool_pages_data` 从 1018 变 1019。UPDATE 已经执行完，但修改过的页是脏页，并没有逐条语句写回磁盘数据文件。脏页数量会随后台刷盘波动，这个数字只说明改动先落在了内存中的页上。

[![图 2 一条 UPDATE 的完整路径：读页入 buffer pool → 写 undo 旧值 → 改页变脏页并写 redo buffer → 提交按策略刷 redo → 后台把脏页刷回 .ibd](../assets/5-5/fig-2-update-path.svg)](../assets/5-5/fig-2-update-path.svg)

### LRU 链表与全表扫描

如果按教科书里的严格 LRU：最新访问的页插链表头，内存不够就淘汰链表尾。这对 OLTP 是合适的，但一条不带 WHERE 的全表扫描、一次 mysqldump 会把成千上万个只读一次的页插到链表头，把之前的热页全部挤到尾部淘汰；等业务查询回来，热页又得从磁盘一页页读回，缓存命中率骤降。

InnoDB 的做法叫中点插入（midpoint insertion），把链表分成两段：

- 头部 young 区放最近被访问过的热页；尾部 old 区放冷页，是淘汰的候选。old 区默认占整个 buffer pool 的 3/8，对应 `innodb_old_blocks_pct` 默认 37。
- 新从磁盘读入的页不插到头部，而是插到两段的交界处，即 old 区的头部、距链表尾部约 3/8 的位置。
- 页在 old 区被再次访问时，才有机会被移到 young 区头部；而且带一个冷却时间：`innodb_old_blocks_time` 默认 1000 毫秒，页第一次在内存中被访问后的 1 秒内，即使再次被访问也不会被移到头部。全表扫描把一页读进来，通常在一瞬间把页面里的行读完，之后再也不会访问这一页，于是它一直停在 old 区，随着新页不断插入被推到 old 区尾部淘汰；young 区里的热页不会被冲掉。

如果一条批量扫描的表远大于 buffer pool，可以把 `innodb_old_blocks_pct` 调小，比如设成 5，表示一次性的扫描数据最多占 buffer pool 的 5%；临时的大批量任务也可以临时调大 `innodb_old_blocks_time`（全局变量，会影响所有连接）。官方也提醒这两个参数的效果受硬件、数据和工作负载影响，改动前应该在目标环境做基准测试。

[![图 3 buffer pool 的 LRU 链表：young 区与 old 区（默认 old 占 3/8 即 37%），新页插入中点；全表扫描的页停在 old 区被淘汰，热页留在 young 区](../assets/5-5/fig-3-lru.svg)](../assets/5-5/fig-3-lru.svg)

## redo log

redo log 是磁盘上的数据结构，崩溃恢复时用来修正不完整事务写入的数据。正常运行时它记录对表数据的修改请求；redo log 数据随数据修改不断追加，旧数据在 checkpoint 推进后被截断。官方原文是：the redo log is a disk-based data structure used during crash recovery to correct data written by incomplete transactions。redo log 文件里的数据用“修改了哪些记录”的方式编码，日志经过的进展用一个不断增大的 LSN（日志序列号）表示，每条 redo 记录都有自己的 LSN。

从记录的粒度看，redo 记的是对数据页的修改（哪个表空间、哪个页、页内怎样改），通常称为物理日志；和下面要讲的、记录旧值与反向操作的 undo log 相对。redo 是 InnoDB 自己的日志，只有 InnoDB 使用，Server 层和别的存储引擎不读它。

### WAL 是什么

WAL 全称 Write-Ahead Logging，预写日志：在把数据页刷到磁盘之前，必须先把对应的修改日志写到磁盘。它包含两层要求：其一，脏页落盘之前，它对应的 redo 必须先落盘，否则崩溃后既没有页的新数据也没有日志可以重放；其二，事务提交时要按策略保证 redo 落盘，这样已确认的提交在崩溃后才能恢复。前一条保证恢复的基础，后一条保证持久性。

用一个假设的对照来理解 WAL 减少了什么开销。假设没有 redo，每次 UPDATE 提交时都要把修改后的数据页写回磁盘：一次 UPDATE 至少一次随机写，而且哪怕只改了 speed 一个整数（4 字节），也要把 16KB 的整页写一遍；一万次 UPDATE 就是一万次 16KB 的随机写，吞吐被磁盘随机写的 IOPS 限制。而且没有 redo 的话，写到一半断电还会留下半页损坏的问题，这里不展开。

有 WAL 时：每次 UPDATE 先在 buffer pool 里改页，同时向 redo log buffer 追加一条几十到几百字节的 redo 记录；提交时只需要顺序写日志并 fsync（默认策略），确认提交；被修改的 16KB 脏页由后台在之后批量刷回 .ibd。随机写大页从提交路径上挪走了，提交路径变成顺序写小日志，延迟更低、吞吐可随并发提升。需要说明，“不用 WAL”只是帮助理解的假设对照，MySQL 的 InnoDB 一直都有 redo。

再换一个角度看为什么必须先写日志：改完 buffer pool 里的脏页、还没刷盘，实例突然断电。

- 没有 redo log：内存里的修改丢失，磁盘上的数据页还是旧的，已经向客户端确认的提交也没了，持久性被破坏。
- 有 redo log：已经确认提交的事务，它的 redo 在返回前就已经按策略刷盘；重启时 InnoDB 从最近一次 checkpoint 的 LSN 开始重放 redo，把还没写回数据页的修改重新应用到页上，数据被推到崩溃前的最新状态。

所以 redo log 常被叫作“前滚日志”：崩溃后把数据往前推。相对的，undo log 叫“后滚日志”：回滚时把没提交的修改拉回修改前。需要补充一个细节：redo 里不只包含已提交事务的修改，未提交事务产生的 redo 也会被写入；崩溃恢复时先重放 redo（前滚，不按提交与否筛选），把页推进到崩溃时一致的状态，再用 undo log 回滚那些没有提交的事务（后滚），恢复才是完整的。

[![图 4 无 WAL 与有 WAL 的对比：左侧每次提交随机写 16KB 数据页；右侧提交只追加 redo 并 fsync，脏页由后台批量刷盘，崩溃后重放 redo](../assets/5-5/fig-4-wal-compare.svg)](../assets/5-5/fig-4-wal-compare.svg)

### redo log 的写入路径与刷盘策略

redo 记录从产生到落到磁盘，经过三层：

1. **内存里的 redo log buffer**：用户线程改页时生成 redo 记录，追加进来。默认大小 16MB（`innodb_log_buffer_size` 默认 16777216，实测一致），可以在运行时调大。大事务会产生很多 redo，log buffer 够大时，事务提交前不需要因为空间不够而提前写盘；官方也建议大量更新、插入的事务可以适当增大它。
2. **操作系统的 page cache**：事务提交或后台刷盘时，先通过 `write()` 把 log buffer 里的日志拷贝到内核页缓存。这一步没有真正写到磁盘，只是从用户态内存进了内核态内存；mysqld 进程崩溃时数据还在内核里，但如果操作系统崩溃或断电，page cache 里的数据会丢。
3. **磁盘上的 redo log 文件**：调用 `fsync()` 才把 page cache 的内容刷到磁盘，掉电后仍在。write 和 fsync 是两件事：write 只是拷贝进内核缓存，fsync 才落到持久介质。理解这一点，就能理解三个刷盘策略的差别。

redo log buffer 什么时候写盘：

- 事务提交时：由 `innodb_flush_log_at_trx_commit` 决定这次提交把日志写到哪一层，默认值为 1，每次提交都 write + fsync。
- 后台线程定期刷：由 `innodb_flush_log_at_timeout` 控制，默认 1 秒；即使没有事务提交，也会每秒把 buffer 里已有的日志写并刷盘。值为 0 或 2 时所谓的每秒刷盘，靠的就是这个机制。
- log buffer 快写满时：在事务提交前，如果日志把 log buffer 塞满，会先写盘腾出空间，避免大事务没有空间继续写日志。
- 实例正常关闭时：把剩余日志刷盘。

`innodb_flush_log_at_trx_commit` 的三个取值（默认 1）：

| 值 | 提交时的动作 | 后台每秒 | 崩溃会丢什么 | 性能 |
| --- | --- | --- | --- | --- |
| 1 | write 到 page cache 并 fsync | 无 | 已提交事务不丢（磁盘如实执行刷盘） | 单事务提交延迟最高，靠组提交摊薄 |
| 2 | 只 write 到 page cache | fsync 一次 | mysqld 崩溃不丢；操作系统崩溃或断电丢约 1 秒内已提交事务 | 较好 |
| 0 | 什么都不做，留在 log buffer | 写并 fsync 一次 | 进程崩溃也可能丢约 1 秒内已提交事务 | 最好，安全性最差 |

官方说明完整 ACID 需要该值为 1。实测该 8.0.45 实例的 `innodb_flush_log_at_trx_commit` 为 1，`innodb_flush_log_at_timeout` 为 1，`innodb_log_buffer_size` 为 16777216。生产上常见的“双 1”是把 `innodb_flush_log_at_trx_commit` 和 `sync_binlog` 都设为 1：前者保证 redo 每次提交刷盘，后者保证 binlog 每次提交刷盘，代价是每个事务至少两次刷盘（组提交后分摊）。如果为了性能改成 redo=2、sync_binlog=0/N，就必须接受崩溃时可能丢约 1 秒数据、主从数据不一致的风险。

[![图 5 redo log buffer → OS page cache → 磁盘 redo 文件；策略 1/2/0 提交后数据分别停在哪一层，分别能承受实例崩溃还是系统断电](../assets/5-5/fig-5-redo-write-path.svg)](../assets/5-5/fig-5-redo-write-path.svg)

### 组提交

默认策略下每次提交都要 fsync，如果磁盘一秒只能完成几百次 fsync，那么逐个事务串行提交的 TPS 上限就被 fsync 次数限制，和 CPU、SQL 快慢关系不大。

组提交（group commit）把并发提交的事务合成一组，共用一次刷盘。多个事务的 redo 记录都已经追加在 log buffer 里；最先进入刷盘的线程成为 leader，它触发并等待当前队列里所有事务的日志一起 write + fsync，这一批事务的日志就此全部落盘，leader 最后唤醒这些事务一起返回成功。100 个同时提交的事务共享 1 次 redo fsync，平均到每个事务的刷盘成本就降到了百分之一。组内事务仍要等待这一组刷盘完成才能返回，所以单个事务的延迟不会凭空变小；换来的是吞吐不再随提交数线性受限于磁盘 fsync 次数，并发越高，一组能装下的事务越多，摊薄效果越明显。需要区分的是：redo 和 binlog 各有自己的刷盘，开启 binlog 时一个事务通常要等两次刷盘（redo 一次、binlog 一次），这两次都由组提交合并。

开 binlog 时，redo 与 binlog 两套日志的提交由 Server 层的组提交统一排队。二进制日志组提交是 MySQL 5.6 引入的（不是 5.7），提交过程分为三个阶段，每个阶段有自己的队列，队列里第一个线程担任该阶段的 leader：

- **Flush 阶段**：leader 收集队列中的事务，推动这一组事务的 redo 日志刷盘（8.0 中由日志写线程完成写盘，事务等待刷盘完成），同时把每个事务缓存的 binlog 写入 binlog 文件的缓存。
- **Sync 阶段**：leader 按 `sync_binlog` 的设置决定是否对 binlog 文件执行 fsync，把这一组事务的 binlog 刷到磁盘。`sync_binlog=1` 时每次都刷；设为 N 时累计到 N 次再刷。`sync_binlog` 默认值是 1（实测一致）。
- **Commit 阶段**：leader 按顺序调用存储引擎把这一组事务逐个提交、释放锁，使 binlog 里的事务顺序与引擎提交顺序一致（`binlog_order_commits` 默认开启），然后再返回客户端。

有两个用于调优组大小的参数：`binlog_group_commit_sync_delay`（默认 0 微秒，Sync 阶段的 leader 主动多等一会儿，让更多事务进入这一组）、`binlog_group_commit_sync_no_delay_count`（默认 0，组里事务数达到这个值就不再等）。两个条件只要满足一个就结束等待，所以调大 delay 是用少量延迟换更大的组和更高的吞吐；实测该实例两个值都是 0，即默认不等。不开 binlog 时，InnoDB 对等待日志刷盘的并发事务同样会成组刷 redo，原理一致。

[![图 6 组提交：多个并发提交进入队列，leader 一次刷盘覆盖整组；开启 binlog 时分为 Flush、Sync、Commit 三个阶段](../assets/5-5/fig-6-group-commit.svg)](../assets/5-5/fig-6-group-commit.svg)

### redo log 的磁盘结构与循环写

MySQL 8.0.30 及以后：redo log 文件放在数据目录下的 `#innodb_redo` 目录里，文件名形如 `#ib_redoN`。总容量由 `innodb_redo_log_capacity` 控制，默认 104857600 字节（100MB），可以在运行时用 `SET GLOBAL` 修改。InnoDB 尽量维持 32 个 redo 文件，每个文件大小等于 1/32 的容量；正在使用的是普通文件，等待使用的是备用文件（文件名带 `_tmp` 后缀），所以目录里会同时有普通文件和带 `_tmp` 的备用文件。和容量相关的状态变量有 `Innodb_redo_log_current_lsn`、`Innodb_redo_log_checkpoint_lsn`、`Innodb_redo_log_flushed_to_disk_lsn`、`Innodb_redo_log_capacity_resized` 等，`performance_schema.innodb_redo_log_files` 表列出正在使用的普通文件的 FILE_NAME、START_LSN、END_LSN、SIZE_IN_BYTES。

8.0.30 之前：数据目录下是 `ib_logfile0` 和 `ib_logfile1` 两个文件，默认大小各 48MB（`innodb_log_file_size` 默认 48MB，`innodb_log_files_in_group` 默认 2），合计 96MB，两个文件轮流循环写。8.0.30 起 `innodb_log_file_size` 和 `innodb_log_files_in_group` 被弃用，由 `innodb_redo_log_capacity` 取代；旧变量还存在，但只在没有设置 capacity 时按两者乘积折算容量。实测 8.0.45 实例里这两个旧变量值仍是 50331648 和 2，但 redo 目录已经是 `#innodb_redo` 及 32 个文件，容量按 100MB 计算。

实测 8.0.45 实例的 `#innodb_redo` 目录：32 个文件，其中 1 个正在使用的普通文件 `#ib_redo17`，31 个 `*_tmp` 备用文件；每个文件 3276800 字节，32 × 3276800 = 104857600 字节，正好等于 100MB 容量；`performance_schema.innodb_redo_log_files` 此时只列出 1 行（正在使用的普通文件），`Innodb_redo_log_capacity_resized` 为 104857600。空闲实例里只有 1 个普通文件在用、其余都是备用，随着写入推进和轮转，普通文件会增多。

逻辑结构是一个固定容量的环加两个位置。redo 用不断增大的 LSN 编号：

- **写入位置（write pos，对应当前 LSN）**：新 redo 记录从这里往后追加，写满一个文件就切到下一个，写到环尾回到开头。
- **checkpoint（已刷盘边界，对应 checkpoint LSN）**：这之前的日志所涉及的脏页都已经刷回磁盘，对应日志可以覆盖；checkpoint 到 write pos 之间的日志所涉及的脏页还没全部落盘，不能覆盖。
- **空白区**：checkpoint 与 write pos 之间已经腾出的空间，可以继续写。

正常运行时 write pos 随着写入不断前移，前面是 checkpoint 和中间的空白区。如果写入太快、刷脏页太慢，或者 redo 容量本身就小，write pos 会追上 checkpoint，环写满了：InnoDB 必须主动推进 checkpoint，强制刷一批脏页，把 checkpoint 前移腾出空间后才能继续写日志。这时写入可能会等待刷脏页完成，业务表现为偶发的延迟抖动、QPS 短暂下降。官方在优化 redo 的建议里也写明：redo 文件写满时，InnoDB 必须在 checkpoint 中把 buffer pool 里修改的内容写回磁盘；redo 文件过小会造成很多不必要的磁盘写。因此 redo 容量和刷脏能力要和写入量匹配，容量太小会频繁触发强制刷脏。

为什么用循环写：

- 日志不能无限增长：磁盘空间有限，如果只追加不覆盖，写入量大了迟早占满磁盘。
- 刷完的日志就没用了：checkpoint 之前的日志对应的页已经在表空间里，redo 只用于崩溃恢复，这些日志可以丢弃。
- 定长可预测：容量固定，磁盘占用和崩溃恢复的起点都可控，恢复只需要从最近的 checkpoint LSN 开始重放，不用从头回放全部历史。
- 覆盖即复用：环满时推进 checkpoint 腾出空间继续写，形成一个闭环。

为什么磁盘上是两个或多个文件：它们不是两份互为备份的副本，而是一个逻辑环切成的若干段。8.0.30 之前的 `ib_logfile0`、`ib_logfile1` 是同一个环的两段，8.0.30 之后的 32 个 `#ib_redo` 文件同样是同一个环的分段；分文件只是为了方便分配、扩展和回收旧段，内容并不重复。

[![图 7 redo log 环形结构：checkpoint、空闲区和 write pos，哪些日志可以覆盖；环满时强制刷脏页、checkpoint 前移腾出空间](../assets/5-5/fig-7-redo-ring.svg)](../assets/5-5/fig-7-redo-ring.svg)

### redo log 与 binlog、两阶段提交

建表、备份、排查问题时经常同时听到 redo log 和 binlog，两者不是同一种日志：

| 维度 | redo log | binlog |
| --- | --- | --- |
| 所属层 | InnoDB 存储引擎 | MySQL Server 层，所有引擎共用 |
| 记录内容 | 物理日志：数据页级别的修改（表空间、页、页内怎么改） | 逻辑日志：语句或行变更，格式有 STATEMENT、ROW、MIXED，8.0 默认 ROW（实测） |
| 写入方式 | 固定容量环形文件，循环覆盖 | 追加写，写满切下一个文件，不原地覆盖；按过期策略清理 |
| 用途 | 崩溃恢复，保证持久性 | 主从复制、数据恢复、时间点恢复和归档 |
| 是否必需 | InnoDB 必需组件 | 默认开启（log_bin=ON），可用 --skip-log-bin 关闭 |
| 刷盘控制 | innodb_flush_log_at_trx_commit，默认 1 | sync_binlog，默认 1 |

binlog 的过期清理用 `binlog_expire_logs_seconds`（默认 2592000 秒，即 30 天，实测）；旧的 `expire_logs_days` 已废弃（实例中该变量仍可查到，值为 0）。本篇测试实例启动时加了 `--skip-log-bin`，所以不用于演示 binlog 实测。

开启 binlog 后，一个事务的修改要写两套日志：InnoDB 的 redo 和 Server 层的 binlog。两套日志必须同时生效或同时不生效，否则会出现主库和从库数据不一致：若 redo 生效而 binlog 没写，主库有这条事务但从库收不到；若 binlog 写了而主库没提交，从库执行了但主库回滚了。MySQL 用两阶段提交（内部 XA）来保证两者一致：

1. **Prepare 阶段**：事务的 SQL 执行完，InnoDB 把事务状态置为 prepare（PREPARED），把 XID（事务 ID）记入 undo 日志头，并把该事务的 redo 日志刷盘。此时事务还没有真正提交，如果此刻崩溃，恢复时会根据 binlog 判断它该提交还是回滚。
2. **写 binlog 阶段**：Server 层把该事务的 binlog 写入 binlog 文件并按 `sync_binlog` 刷盘；binlog 中带有该事务的 XID，事务的 binlog 事件结尾有 XID event 标记这个事务完整。
3. **Commit 阶段**：binlog 落盘后，InnoDB 把该事务在 redo 里标记为已提交，真正提交事务、释放锁，然后返回客户端。

崩溃恢复时的判定规则以 binlog 为准：redo 中处于 prepare 状态的事务，如果在 binlog 里能找到完整的事务记录（XID 完整出现），就提交它；如果 binlog 里没有或者不完整，就回滚它。redo 里已经是 commit 状态的事务直接提交。这样，binlog 里存在的事务主库一定提交，从库也会执行；binlog 里没有的事务主库一定回滚，主从数据保持一致。关闭 binlog 时不需要 prepare 阶段，提交变成单阶段。生产上 redo 与 binlog 的刷盘参数要一起考虑，前面提到的“双 1”就是最严格也最常用的组合。

[![图 8 redo log 与 binlog 的两阶段提交：Prepare（写 redo、记 XID）→ 写 binlog、刷盘 → Commit；右侧给出崩溃时按 binlog 是否完整决定提交或回滚的判定](../assets/5-5/fig-8-two-phase-commit.svg)](../assets/5-5/fig-8-two-phase-commit.svg)

### 为什么 redo log 能降低 IO 压力

把前面几节的机制归纳如下：

- **顺序写代替随机写**：提交路径只向 redo 文件追加日志，是顺序写；数据页散落在表空间各处，随机写回；WAL 把大页的随机写从提交路径上挪到后台批量做。
- **写入量小**：一条 redo 记录只记页内改了什么，通常几十到几百字节；一个数据页 16KB，哪怕只改了一个整数也要写整页，而且刷脏页还要经过 doublewrite buffer，进一步放大。
- **内存缓冲与批量刷盘**：日志先攒在 16MB 的 log buffer 里，由提交、后台每秒、快满时等时机成批写出；脏页由后台根据 flush 链表批量刷，不用每个事务各写一次磁盘。
- **组提交摊薄 fsync**：多个并发事务共享一次 fsync（binlog 场景下分 Flush/Sync/Commit 三阶段组提交），fsync 次数与事务数不再一比一。

也要说清楚代价和边界：WAL 并不是让写入磁盘的总量变少到零。数据页最终还是要写回，改得越多、在内存里留得越久，同一页可能被刷多次，再加上 doublewrite，物理写入总量甚至可能比“每次直接写页”的账面上更多；WAL 换来的是低提交延迟、高并发吞吐和崩溃可恢复。代价是 redo 容量、刷脏速度必须匹配写入量，否则环满会强制刷脏、反压业务；undo 也有自己的空间成本，长事务会让 undo 无法清理。

### redo log 小结

redo log 是 InnoDB 的重做日志，记录事务执行过程中对数据页的修改，用于崩溃恢复，保证持久性；它由内存的 redo log buffer 和磁盘的 redo log 文件组成。核心是 WAL：先写日志再写数据页，提交路径从随机写 16KB 页变成顺序写小日志，提交时按 `innodb_flush_log_at_trx_commit` 刷盘（默认 1），并发提交靠组提交合并 fsync。磁盘上逻辑是一个环形缓冲，用 write pos 和 checkpoint 两个位置管理，环满会强制刷脏页推进 checkpoint；8.0.30 以后文件位于 `#innodb_redo` 目录，默认总容量 100MB、32 个文件，之前是两个 `ib_logfile` 文件。开启 binlog 时，redo 与 binlog 通过两阶段提交保持一致。

## undo log（回滚日志）

### undo log 记录了什么

官方定义：undo log 是与单个读写事务关联的一组 undo log 记录，每条 undo 记录包含如何撤销该事务对聚簇索引（主键索引）记录所做的最新修改的信息；如果其他事务需要看到原始数据做一致性读，未修改的数据就从 undo 记录里取回。

undo log 常被称为逻辑日志，它不记“哪个页的哪个字节变成了什么”，而记“如何把这次修改撤销”。和 redo 对照着记：

- redo log：记修改后的新值，是页级的物理修改记录，用于崩溃恢复、前滚，环形覆盖。
- undo log：记修改前的旧值和撤销方法，是逻辑记录，用于回滚（后滚）和 MVCC 读历史版本，存于 undo 表空间，由 purge 清理。

常见说法是：插入的 undo 是撤销插入，删除的 undo 是撤销删除，更新的 undo 是写回旧值。要看清楚，undo 记的不是 SQL 文本，InnoDB 在 undo 页里写的是 undo log record，里面包含主键、被修改列的旧值、必要的系统字段和事务信息等；回滚时 InnoDB 按当前页结构执行反向操作，而不是按某个固定的字节偏移去复原，所以页即使分裂、合并过也不影响回滚。这也是它被称为逻辑日志的原因。

| 操作 | undo 记录与回滚方式 | 提交后 |
| --- | --- | --- |
| INSERT | 记录用于撤销这次插入的信息；回滚时把插入的记录删除 | 这行之前不存在，其他事务旧快照里也没有它，不需要旧版本，提交后即可丢弃，undo 空间可回收 |
| UPDATE | 保存被修改列的旧值；回滚时把列写回旧值 | 旧版本可能被未结束的一致读事务需要，保留给 MVCC，直到没有 ReadView 需要它 |
| DELETE | InnoDB 给记录打删除标记（delete-mark），记录保存完整记录信息；回滚时清除删除标记恢复记录 | 旧版本可能被旧快照读取，保留到不再需要，之后由 purge 线程物理清除 |

### undo log 的存储

undo 存在 undo 表空间里，默认两个 `undo_001` 和 `undo_002`，在初始化实例时自动创建，初始大小各 16MB（实测文件大小都是 16777216 字节；`information_schema.INNODB_TABLESPACES` 中名为 `innodb_undo_001`、`innodb_undo_002`，SPACE_TYPE 为 Undo）。官方说明至少需要两个 undo 表空间才能支持自动截断 undo 表空间。

每个 undo 表空间最多支持 128 个回滚段（rollback segment），`innodb_rollback_segments` 默认 128；回滚段里的 undo 槽数量是页大小除以 16，16KB 页时是 1024。每个事务最多被分配 4 种 undo log：用户表上的 INSERT、用户表上的 UPDATE 和 DELETE、临时表上的 INSERT、临时表上的 UPDATE 和 DELETE；按需分配，只做 INSERT 的事务只占 1 个，用户表上 INSERT 和 UPDATE 都做的占 2 个。普通表的 undo 记录在 undo 表空间，它的页也由 buffer pool 管理，对 undo 页的修改同样写 redo，因此 undo 本身也受 redo 保护；临时表的 undo 放在全局临时表空间，不写 redo，因为崩溃后不需要恢复它，它只用于运行中回滚。

### 版本链：MVCC 的基础

InnoDB 的聚簇索引记录上有几个隐藏系统列：

- **DB_TRX_ID（6 字节）**：最后一次插入或更新该行的事务 ID。
- **DB_ROLL_PTR（7 字节）**：回滚指针，指向该行上一个版本的 undo log 记录。
- **DB_ROW_ID（6 字节）**：当表没有主键也没有非空唯一索引时，InnoDB 自动生成的隐藏行 ID；有主键时不需要它。

每修改一行一次，就产生一条 undo 记录，记录里保存旧版本的值和指向上一个版本的指针；当前的记录通过 DB_ROLL_PTR 指向这条 undo 记录，这条 undo 记录里又带着上一个版本的 DB_TRX_ID 和 DB_ROLL_PTR，如此一路指下去。同一行的一系列历史版本由 DB_ROLL_PTR 串成一条单向链表，这就是版本链，链头是最新记录，链尾是最早的版本。

注意一个容易说错的地方：不是“同一个事务 ID 的 undo 记录串成链表”，而是同一行的不同历史版本被串在一起，每个版本对应一次修改，各自带着修改它的事务 ID。不同事务先后改同一行，链条就一节一节加长。

举例：id=25 的皮卡丘 speed 初始是 85，T1 插入它，T2 把它改成 90，T3 把它改成 91。当前记录是 speed=91、DB_TRX_ID=T3，它的 DB_ROLL_PTR 指向 T3 产生的 undo 记录（旧值 speed=90，并指向上一个版本）；这条 undo 记录指向 T2 的 undo 记录（speed=85）；再往后是 T1 插入时该行更早的状态。其他事务做一致性读时，先看自己的 ReadView 判断哪个版本对自己可见，再从当前记录沿着 DB_ROLL_PTR 顺着版本链找到那个可见版本，把 undo 记录里的旧值取出来返回。ReadView 怎样做可见性判断是 MVCC 的核心，下一篇单独展开；这里只需记住版本链靠 DB_ROLL_PTR 串起，历史数据从 undo 记录里取。

[![图 9 版本链：当前行 speed=91（DB_TRX_ID=T3）→ undo 记录 speed=90（T2）→ undo 记录 speed=85（T1），DB_ROLL_PTR 把同一行的历史版本串起来](../assets/5-5/fig-9-version-chain.svg)](../assets/5-5/fig-9-version-chain.svg)

### undo log 的清理与长事务

INSERT undo 在事务提交后即可丢弃，对应的 undo 空间可以复用。UPDATE、DELETE 产生的 undo 要保留给 MVCC：只要还有某个活跃事务的 ReadView 可能需要这行的旧版本，对应的 undo 就不能清理，否则那个事务沿版本链读旧值时读不到数据。ReadView 的生命周期决定了 undo 的最短保留时间，这也是长事务危险的地方：一个早早开启、迟迟不提交的事务会让它的 ReadView 一直存在，旧版本无法清理。

清理由 purge 线程完成（`innodb_purge_threads` 默认 4，实测一致）。purge 从版本链中找出不再被任何 ReadView 需要的旧版本，删除对应的 undo 记录、回收 undo 页；对于打了删除标记且没有旧快照需要的行，做物理删除。清理进度和活跃 ReadView 有关，undo 堆积通常说明有长期未提交的事务或主从延迟（从库的重放延迟也会拖住旧快照）。

空间回收：`innodb_undo_log_truncate` 默认 ON，当 undo 表空间超过 `innodb_max_undo_log_size`（默认 1024MB，实测 1073741824）时会被标记，在 purge 推进后截断回较小尺寸（需要至少两个 undo 表空间，所以默认创建两个）。实测该实例 `innodb_undo_log_truncate=1`、`innodb_purge_threads=4`、`innodb_undo_tablespaces=2`。

### undo log 小结

undo log 是回滚日志，按事务记录对聚簇索引记录的修改如何撤销，是逻辑日志；它有两个用途：回滚（按 undo 记录反向操作保证原子性）和 MVCC（旧版本存在 undo 记录里，通过 DB_ROLL_PTR 串成版本链供一致性读）。存储上位于 undo 表空间（默认 undo_001、undo_002），由 purge 线程清理不再被 ReadView 需要的旧版本；INSERT undo 提交后可丢弃，UPDATE、DELETE 的 undo 要保留到没有快照需要为止，长事务会拖住清理。

## 总结

一条 UPDATE 走完的路径可以串起来记：InnoDB 把 id=25 所在的 16KB 数据页读进 buffer pool，对记录加锁，先往 undo 表空间写旧值，再改内存中的页让它变脏，同时把页的修改写进 redo log buffer；提交时按 `innodb_flush_log_at_trx_commit` 把 redo 刷盘（默认 1），返回成功；脏页不随提交写回，由后台按 checkpoint 择机刷回 .ibd。实例崩溃后重启，InnoDB 从最近的 checkpoint 重放 redo 前滚，再用 undo 回滚没提交的事务；开着 binlog 时，prepare、写 binlog、commit 的三段两阶段提交让 redo 和 binlog 保持一致。

三处容易混淆的地方再强调一次：提交成功不等于数据页已经写回表文件，持久性靠 redo log 和刷盘策略；redo 是固定容量循环覆盖的页级物理日志，8.0.30 之后是 `#innodb_redo` 目录下的一组文件（默认 32 个）组成一个环，之前是两个 `ib_logfile` 文件，这些文件不是多副本备份；undo 是记录旧值的逻辑日志，存在 undo 表空间，由 purge 清理，和 redo 的用途、存放、生命周期都不同。

参数上抓住几个主要的：`innodb_buffer_pool_size`（默认 128MB）、`innodb_old_blocks_pct`（37）与 `innodb_old_blocks_time`（1000ms）、`innodb_log_buffer_size`（16MB）、`innodb_flush_log_at_trx_commit`（默认 1）、`innodb_redo_log_capacity`（8.0.30 起默认 100MB）、`innodb_undo_log_truncate`（ON）。它们分别对应内存命中率、扫描抗性、日志写入缓冲、提交持久性、redo 容量与 undo 回收。

版本链只是 MVCC 的一半，另一半是判断哪个版本可见的 ReadView，以及读操作怎样和行锁配合，留到下一篇单独展开。
