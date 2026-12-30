---
title: "MySQL 事务与 ACID：四个特性与四种隔离级别"
summary: "事务把多条 SQL 绑成一个不可分割的单位，ACID 四条特性分别由 undo log、锁与 MVCC、redo log 以及数据库约束和业务代码保证。这篇从一次宝可梦交换讲起，用两个会话实测脏读、不可重复读、幻读，逐级拆解四种隔离级别，并验证 InnoDB 可重复读下的快照读、当前读、next-key 锁与残留幻读。"
category: mysql
date: 2026-12-30
level: 基础
type: 概念
tags: ["MySQL", "事务", "ACID", "隔离级别", "MVCC", "undo log", "redo log"]
draft: false
---

图鉴里有一只皮卡丘（id=25）和一只妙蛙种子（id=1），分属玩家 A 和玩家 B。两人约定交换：把 id=25 的归属改成 B，把 id=1 的归属改成 A，数据库里要执行两条 UPDATE。假设第一条更新成功之后，第二条因为违反约束失败，或者连接刚好断开，或者实例在两条语句之间崩溃，库里就会出现 A 既没有皮卡丘、B 也没有妙蛙种子，或者两只宝可梦同时挂在一个人名下的状态：交换这个动作只完成了一半。事务要解决的就是这一类问题：把两条 UPDATE 绑成一个不可分割的单位，要么一起生效，要么一起撤销；多个玩家同时发起交换时，还要让彼此的操作互不干扰；提交之后即使实例立刻断电，已经确认的结果也不能丢。本篇按这个例子展开：事务与 ACID 四条特性、并发事务带来的三个问题、四种隔离级别，最后回到事务在这类业务里到底起什么作用。

## 事务与 ACID

### 从一次交换说起

事务（transaction）是数据库执行的一组操作的集合，是一个不可分割的工作单位：要么全部提交成功，要么全部撤销。把上面的交换写进事务：

```sql
START TRANSACTION;
UPDATE pokemon_owner SET trainer = 'B' WHERE pokemon_id = 25;
UPDATE pokemon_owner SET trainer = 'A' WHERE pokemon_id = 1;
COMMIT;
```

第一条 UPDATE 改掉皮卡丘的归属，第二条 UPDATE 改掉妙蛙种子的归属，执行 COMMIT 时两条修改一起生效；如果第二条失败，执行 ROLLBACK 把第一条也撤销，两条都没发生。连接在提交前异常断开时，服务器同样会回滚这个连接上未提交的事务。

MySQL 默认开启自动提交（实测 `@@autocommit = 1`），此时每一条语句自成一个事务，执行完立即提交。要显式控制事务边界，用 `START TRANSACTION`（或 `BEGIN`）开启事务，用 `COMMIT` 提交、`ROLLBACK` 回滚；也可以执行 `SET autocommit = 0` 关闭自动提交，让后续语句都处在同一个事务里，直到手动提交或回滚。需要注意，`CREATE`、`ALTER`、`DROP`、`TRUNCATE` 这类 DDL 会隐式提交当前事务，不能和业务更新放进同一个可回滚的事务里。

### ACID 四条特性

事务的四个特性合称 ACID：

| 特性 | 含义 | 保证机制 |
| --- | --- | --- |
| 原子性 A | 事务是不可分割的最小单元，里面的操作要么全部成功，要么全部失败 | undo log（回滚日志） |
| 一致性 C | 事务执行前后，数据都满足完整性约束和业务规则 | 目的而非单一机制：A、I、D，加上数据库约束与业务代码 |
| 隔离性 I | 并发执行的事务互不干扰，各自看到的数据不受其他事务中间状态的影响 | 锁 + MVCC，效果由隔离级别调节 |
| 持久性 D | 事务一旦提交，修改就是永久的，实例崩溃、断电也不丢 | redo log（重做日志）加刷盘策略 |

原子性保证不会出现“付了钱没收到货”“只改了一半”的中间状态。一致性要求表结构上的主键、唯一、非空、外键、CHECK 约束不能被破坏，业务上的约束同样不能被破坏：交换中两只宝可梦各出现一次，玩家与宝可梦的对应关系一进一出、总数量守恒。隔离性针对并发：两个玩家同时交换同一只宝可梦时，不能出现两边都以为交换成功的局面。持久性针对崩溃：提交成功后，数据不会因为实例重启或断电而退回。

四条特性分别由不同的机制保证：

- **原子性由 undo log 保证**。事务每次修改记录之前，先在 undo log 里记下如何撤销这次修改；执行 `ROLLBACK` 时，或者提交前实例崩溃、重启恢复时，InnoDB 按 undo log 里的记录把未提交的修改反向执行，回到事务开始前的状态。undo log 同时用于 MVCC 一致性读：其他事务需要看旧版本数据时，从 undo 记录里取出原始值。
- **持久性由 redo log 保证**。InnoDB 修改数据时，先把修改记入 redo log（顺序写日志），数据页按自己的节奏写回磁盘；事务提交时，按 `innodb_flush_log_at_trx_commit` 的策略决定 redo log 什么时候必须刷盘。默认值 1 表示每次提交都刷盘，修改已经落盘再返回提交成功；实例崩溃后重启，InnoDB 从检查点开始重放 redo log，把已经提交但还没有写回数据文件的页补回来。这个参数改成 0 或 2 后，提交时不一定立即刷盘，实例或操作系统崩溃时可能丢失最近约一秒内已提交的事务。官方 ACID 页面还把 doublewrite buffer、`sync_binlog` 以及磁盘缓存、UPS 等硬件条件列在持久性与一致性的相关机制里。
- **隔离性由锁和 MVCC 共同实现**。写操作加行锁（需要时还会加间隙锁、next-key 锁），读操作在 MVCC 下读某个版本的数据快照，读写不必互相等待。事务之间到底能看到哪些修改、哪些操作会被阻塞，由隔离级别决定，下一节展开。
- **一致性是目的，另外三个特性是手段**。A、I、D 保证了数据不会半完成、不会被并发操作干扰、提交后不会丢失，但业务规则本身（比如交换双方的数量守恒）仍然要由数据库约束和业务代码来保证。数据库只能保证事务这个边界内的约束不被破坏，边界之外该改谁的归属、改多少，是业务代码要写对的事。

[![图 1 一次宝可梦交换的两条 UPDATE，以及 ACID 四条特性分别由什么保证](../assets/5-4/fig-1-acid.svg)](../assets/5-4/fig-1-acid.svg)

## 并发事务带来的三个问题

多个事务同时执行、彼此没有隔离时，会出现三类读异常：脏读、不可重复读、幻读。下面用两个会话 A、B 在 `pokemon` 表上的实测输出来对照。`pokemon` 表有 9 行，id=25 的皮卡丘 `speed` 是 90，`type1='电'` 的有 2 行（id=25 的皮卡丘和 id=26 的雷丘）；MySQL 版本 8.0.45。

### 脏读（Dirty Read）

脏读是一个事务读到了另一个事务尚未提交的数据。

会话 A 开启事务，把 id=25 的 `speed` 从 90 改成 190，先不提交。会话 B 把会话隔离级别设为 `READ UNCOMMITTED`，第一次读 id=25：`speed` 是 190。随后 A 执行 `ROLLBACK`，B 再读一次：`speed` 回到 90。B 第一次读到的 190 是一个从未生效的中间值，A 一回滚就消失了；如果 B 基于这个 190 做了计算、校验或写回，结果都会错。

### 不可重复读（Non-repeatable Read）

不可重复读是同一个事务内两次读同一行，后一次看到了前一次没有看到的已提交修改，两次结果不一样。

会话 B 在 `READ COMMITTED` 下开启事务，第一次读 id=25：`speed` 是 90；此时会话 A 修改 `speed=190` 的语句尚未提交，B 读不到它。随后 A 提交。B 在同一个事务里第二次读 id=25：`speed` 变成 190。同一个事务、同一行数据，两次读取结果不同。

### 幻读（Phantom Read）

幻读是同一个事务内两次执行同一个条件查询，返回的行集合不一样。官方文档的定义是：同一个查询在不同时间产生了不同的行集合；如果第二次 SELECT 返回了第一次没有返回的行，这一行就叫幻行（phantom row）。

会话 B 在 `READ COMMITTED` 下开启事务，第一次统计 `SELECT COUNT(*) FROM pokemon WHERE type1 = '电'`，结果是 2。会话 A 插入一行 id=200、皮丘、`type1='电'`，提交。B 在同一个事务里再次执行相同的统计语句，结果变成 3。

不可重复读与幻读的区别在对象：不可重复读针对同一行数据，值被别的已提交事务修改了；幻读针对结果集，行变多了或变少了，通常由其他事务 `INSERT`、`DELETE`，或者 `UPDATE` 改了条件列使行进入或离开结果集引起。

[![图 2 三个并发读问题的时间线：脏读读到未提交的 190，不可重复读同一事务从 90 变 190，幻读电属性计数从 2 变 3](../assets/5-4/fig-2-three-problems.svg)](../assets/5-4/fig-2-three-problems.svg)

## 四种隔离级别

为了解决上面的问题，SQL 标准定义了四种隔离级别，InnoDB 全部支持，默认是 `REPEATABLE READ`（实测 `@@transaction_isolation` 返回 `REPEATABLE-READ`）。隔离级别越高，能出现的问题越少，加锁与等待通常也越多，它是并发性能与数据一致性之间的一个权衡旋钮。

### 四种级别对照

| 级别 | 读问题 | 实现要点 |
| --- | --- | --- |
| 读未提交 | 三种都可能 | 读不加锁，直接读最新版本，包括其他事务未提交的版本 |
| 读已提交 | 不可重复读、幻读 | 每次一致性读新建快照；当前读不加间隙锁，其他会话可插入新行 |
| 可重复读（默认） | 仅幻读受抑制 | 首次读建快照并复用；当前读走 next-key 锁，残留幻读见下文 |
| 串行化 | 无 | 关闭自动提交时，普通 SELECT 隐式转加锁读，读共享写排他 |

[![图 3 四种隔离级别对照：各自解决哪些问题、InnoDB 的实现要点与代价](../assets/5-4/fig-3-isolation-levels.svg)](../assets/5-4/fig-3-isolation-levels.svg)

### 读未提交（READ UNCOMMITTED）

含义：一个事务可以读到其他事务已经修改但还没有提交的数据。

实现：读操作以非锁定方式执行，不加锁，直接读记录的最新版本，不管这个版本是否已经提交。官方文档的表述是：`READ UNCOMMITTED` 下的 SELECT 以非锁定方式执行，但可能读到一行的更早版本，读本身不一致，也就是脏读；除此之外，它的行为与 `READ COMMITTED` 相同。前面的实测里，B 在 A 未提交时读到了 190，A 回滚后又读回 90，就是脏读。

解决：无。不解决：脏读、不可重复读、幻读都可能出现。

使用场景：生产环境基本不用，只在可以容忍脏数据的临时统计、批量导出或排查问题等场合出现。官方在权衡说明里也把它归到一致性不重要、减少锁开销更重要的报表类场景。

### 读已提交（READ COMMITTED）

含义：只能读到其他事务已经提交的修改。

实现：即使处在同一个事务内，每次一致性读（普通 SELECT）也都设置并读取一个自己的最新快照（也就是每次读新建一个 ReadView），所以能看到查询开始之前刚刚提交的数据，看不到未提交的数据。当前读（`SELECT ... FOR UPDATE`、`SELECT ... FOR SHARE`、`UPDATE`、`DELETE`）只锁住命中的索引记录，不加间隙锁；官方补充说明，`READ COMMITTED` 下的间隙锁只用于外键约束检查和唯一键重复检查。因为不加间隙锁，其他会话可以往锁住的记录旁边插入新行，幻读因此可能出现。

解决：脏读。不解决：不可重复读、幻读。实测里，B 在同一个 RC 事务里两次读 id=25，第一次 90、第二次 190；两次统计电属性行数，第一次 2、第二次 3，分别是不可重复读和幻读。

使用场景：Oracle、PostgreSQL 的默认隔离级别都是读已提交。不少公司也会把 MySQL 调到 `READ COMMITTED` 来提高并发：每次读都是新快照，锁范围更小、没有间隙锁，锁等待和死锁通常比可重复读少。代价是业务要能接受同一事务内两次读可能不一致，需要稳定结果的查询要么放进只读事务/单条语句，要么显式加锁。另外官方说明，`READ COMMITTED` 只支持基于行的二进制日志（row-based binary logging）；如果 `binlog_format` 是 `MIXED`，服务器会自动使用基于行的日志格式。

### 可重复读（REPEATABLE READ）

含义：同一个事务内，多次读取同一批普通查询的结果一致，即使期间其他事务提交了修改。

实现：只在事务中第一次一致性读时创建 ReadView（快照），整个事务都复用这个快照，所以后面再读，看到的还是那个时间点的数据；提交之后再发起新查询，才会得到新快照。实测：B 在可重复读事务里第一次读 id=25 是 90，A 把 `speed` 改成 190 并提交后，B 在同一事务里再读仍是 90；B 提交后重新查询才是 190。

当前读走另一条路。`SELECT ... FOR UPDATE`、`SELECT ... FOR SHARE`、`UPDATE`、`DELETE` 都是当前读：不读快照，直接读最新已提交的版本，并对读到的索引记录加锁。实测同一个可重复读事务里，普通 `SELECT` 读到 90 之后执行 `SELECT ... FOR UPDATE`，读到的是 190。官方说明里也强调，快照只对 SELECT 成立，不一定对 DML 成立；如果事务对别的已提交事务刚提交的行执行了 `UPDATE` 或 `DELETE`，这些修改对当前事务是可见的。

可重复读下 InnoDB 对幻读做了两层处理：

- **快照读**：普通 SELECT 走 MVCC，读事务开始时的快照，看不到其他事务之后新插入并提交的行。实测中，A 插入 id=200 的皮丘并提交之后，B 事务里两次统计电属性行数都是 2。
- **当前读**：带范围条件的当前读会加 next-key 锁（记录锁加记录之前间隙的间隙锁），锁住扫描到的索引区间和间隙，其他事务插不进新行。实测：会话 A 执行 `SELECT * FROM pokemon WHERE id >= 140 FOR UPDATE`，查询 `performance_schema.data_locks`，可以看到 id=143、149、150 以及 supremum pseudo-record 上都有 X 锁；supremum 表示最后一条记录之后的间隙。会话 B 在 A 持有锁期间插入 id=200，被阻塞约 1.7 秒，直到 A 提交后才插入成功。官方还说明，如果当前读用唯一索引做唯一条件的等值查找，只锁找到的那条索引记录，不锁记录前的间隙；范围查找才锁整个扫描区间。

**残留幻读**：快照读和当前读混用，可重复读仍然会出现幻行的边界情况。实测如下：表里没有 id=201 的行。B 在可重复读事务里第一次执行 `SELECT COUNT(*) FROM pokemon WHERE id = 201`，结果是 0；A 插入 id=201 的皮卡丘二号并提交；B 在同一个事务里第二次统计 id=201，结果仍是 0。接着 B 执行 `UPDATE pokemon SET speed = 70 WHERE id = 201`，返回 Query OK, 1 row affected，说明当前读看到了 A 刚插入的行并改了它；B 再统计 id=201，结果是 1，查询该行看到 `speed=70`。B 回滚后，A 插入的行仍然存在，`speed` 回到 90。

这件事的根源是快照读与当前读读的不是同一份数据：快照读停在事务第一次读的时间点，当前读和写操作面对的是最新已提交的数据。官方在一致性读文档里专门提醒，快照只作用于 SELECT，不保证作用于 DML，并给出了 DELETE、UPDATE 影响其他事务刚提交行的例子；隔离级别文档也建议不要在同一个可重复读事务里混用锁定语句（`UPDATE`、`INSERT`、`DELETE`、带 `FOR` 的 `SELECT`）和非锁定 SELECT，因为两种操作看到的数据状态不一致，如果业务确实需要这种语义，通常应该使用 `SERIALIZABLE`。

解决：脏读、不可重复读。幻读在标准定义下仍是可能的，InnoDB 用 MVCC 加 next-key 锁把快照读和当前读两侧的幻读都大幅压制，但残留幻读仍会出现，不能当成完全消除。

代价：事务里的旧版本要保留到没有任何事务还需要它为止。长事务会让 ReadView 长期存活，旧版本 undo 记录不能被及时清理，undo 表空间会不断增长，这是不建议把事务开得很长的原因之一。

[![图 4 RR 下的快照读与当前读：同一事务普通 SELECT 一直读到 90，FOR UPDATE 读到 190；以及残留幻读，快照读 0 行，UPDATE 影响 1 行](../assets/5-4/fig-4-rr-snapshot-current.svg)](../assets/5-4/fig-4-rr-snapshot-current.svg)

### 串行化（SERIALIZABLE）

含义：隔离性最强，所有事务的效果等价于按某个顺序串行执行。

实现：在可重复读的基础上，关闭自动提交时，InnoDB 会把普通 SELECT 隐式转换成 `SELECT ... FOR SHARE`，读的时候加共享锁（S 锁），写的时候加排他锁（X 锁），读与写、写与写互相阻塞。如果 autocommit 是开启的，SELECT 本身就是它自己的只读事务，可以作为一致性读执行，不必阻塞其他事务（官方说明），所以要让普通 SELECT 加锁，需要关闭自动提交或在显式事务里执行。

实测：会话 A 设置 `SERIALIZABLE`，`START TRANSACTION` 之后执行普通 SELECT 查询 id=25。此时查 `performance_schema.data_locks`，可以看到 id=25 上有一条 `RECORD`、`LOCK_MODE` 为 `S,REC_NOT_GAP` 的锁，`LOCK_STATUS` 是 `GRANTED`，说明普通 SELECT 拿到了共享记录锁。会话 B 把 `innodb_lock_wait_timeout` 设为 1，更新同一行 id=25，报错 `ERROR 1205 (HY000): Lock wait timeout exceeded; try restarting transaction`。B 如果不超时，就会一直等到 A 提交才能更新；在等待关系里还可能形成死锁，由 InnoDB 回滚其中一个事务。

解决：脏读、不可重复读、幻读都不会出现。不解决：并发度低的问题。串行化下读写互相阻塞，锁等待、超时和死锁的概率都明显上升，吞吐量通常比其他级别低很多。

使用场景：官方说明主要用于 XA 事务、排查并发和死锁等专门场合。业务里只在对一致性要求极高、并发很低的批处理场景才考虑，例如某些账务结算；绝大多数业务用不到这一级。

[![图 5 两种锁如何挡住并发写：next-key lock 锁住 id 大于等于 140 的区间与间隙，插入 id=200 被阻塞；SERIALIZABLE 下普通 SELECT 加 S 锁，UPDATE 等待超时](../assets/5-4/fig-5-locks-in-action.svg)](../assets/5-4/fig-5-locks-in-action.svg)

### 查看与设置

查看与设置隔离级别的常用语句：

```sql
-- 查看当前会话和全局的隔离级别（MySQL 8.0）
SELECT @@session.transaction_isolation;
SELECT @@global.transaction_isolation;

-- 会话级：只影响当前连接，直到连接关闭
SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;

-- 全局级：只影响之后建立的新连接，已有会话不受影响
SET GLOBAL TRANSACTION ISOLATION LEVEL REPEATABLE READ;

-- 不带 SESSION 或 GLOBAL：只影响下一个事务
SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
```

说明：

1. MySQL 8.0 的变量名是 `transaction_isolation`；5.7.20 之前写作 `@@tx_isolation`，现在已不可用，实测执行 `SELECT @@tx_isolation` 报 `ERROR 1193 Unknown system variable 'tx_isolation'`。
2. `SET GLOBAL` 只影响之后新建的连接，当前已存在的会话不会被改变；设置全局事务特性需要 `CONNECTION_ADMIN` 权限（或已被弃用的 `SUPER` 权限）。
3. 不带 `SESSION` 或 `GLOBAL` 的 `SET TRANSACTION` 只作用于下一个事务，之后自动回到会话级的值。这条语句不能在事务进行中执行，实测报 `ERROR 1568 (25001): Transaction characteristics can't be changed while a transaction is in progress`。它设置的是“下一个事务”的级别，执行后查看 `@@transaction_isolation` 仍显示会话级的值（实测如此），不要用它来验证设置结果。
4. 长期生效的设置在 `my.cnf` 的 `[mysqld]` 段：`transaction-isolation = READ-COMMITTED`。配置文件、命令行选项 `transaction-isolation` 使用带连字符的取值，可以写 `READ-UNCOMMITTED`、`READ-COMMITTED`、`REPEATABLE-READ`、`SERIALIZABLE`；`SET TRANSACTION ISOLATION LEVEL` 语句里用空格写法；直接给变量赋值时用带连字符的字符串，例如 `SET SESSION transaction_isolation = 'READ-COMMITTED'`（实测有效）。事务特性还包括只读与读写模式，可用 `START TRANSACTION READ ONLY` 或 `transaction_read_only` 设置，本篇不展开。

### 实际选型：默认的 RR 与常见改法 RC

1. 多数业务保持 MySQL 默认的 `REPEATABLE READ`。快照读不阻塞写，事务内多次查询结果稳定，当前读用 next-key 锁挡住范围插入，兼顾了一致性与并发。
2. 读多写多、热点分散、间隙锁导致的锁等待和死锁偏多的场景，不少团队会把隔离级别改成 `READ COMMITTED`。RC 每次读新快照、当前读不加间隙锁，锁范围更小，并发更好；代价是不可重复读与幻读可能出现，需要业务侧接受，或者对必须稳定的查询显式加锁、用版本号等方式补偿。另外 RC 要求 binlog 使用基于行的格式。
3. `READ UNCOMMITTED` 生产基本不用；`SERIALIZABLE` 只用于 XA、死锁排查或极低并发强一致的特殊批处理。
4. 使用习惯上，事务要尽量短小，避免长事务长期占用 ReadView 和锁；显式事务里尽量不要混用普通 SELECT 与加锁读、更新语句，需要看最新数据就用当前读或数据库连接层的约定；改隔离级别时，会话级设置适合单个任务，连接池场景可以配合连接初始化语句统一设置。

## 总结

回到开头的交换：事务把“改皮卡丘归属”和“改妙蛙种子归属”两条 UPDATE 绑成一个不可分割的单位，第二条失败或实例崩溃时由 undo log 一起撤销，不会出现只改了一半的中间状态；提交成功之后，redo log 按刷盘策略保证结果落盘，实例重启也不丢；两个玩家同时发起交换时，由隔离级别决定各自能看到什么，读写冲突由锁与 MVCC 处理；最终两只宝可梦各出现一次、归属一一对应，满足约束与守恒，这就是一致性。ACID 里一致性是目的，原子性、隔离性、持久性是达成一致性的三个手段。

四种隔离级别可以按解决的问题来记：读未提交不解决任何问题；读已提交解决脏读，同一个事务两次读可能不同；可重复读解决脏读和不可重复读，并通过 MVCC 快照与 next-key 锁大幅抑制幻读，但先快照读再当前读的残留幻读仍然存在；串行化用共享锁和排他锁让事务排队，三个问题都不会出现，代价是并发最低。MySQL 默认是可重复读，能否改成读已提交，取决于业务能不能接受同一事务内两次读不一致、能不能承担相应对锁策略变化的代价。

MVCC 的版本链与 ReadView 判定规则、next-key 锁在唯一索引和范围条件下的具体加锁范围、undo log 与 redo log 的写入和恢复流程，这几块机制留到后面单独展开。
