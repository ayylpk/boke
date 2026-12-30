---
title: "MySQL 慢 SQL 排查：慢查询日志、EXPLAIN 执行计划与索引未生效"
summary: "慢 SQL 的排查分三件事：找出语句、读懂执行计划、判断索引为什么没有生效。这篇先量化四类天然容易慢的查询，再对比实时进程列表、慢查询日志与 performance_schema 三条找语句的路，逐列拆解 EXPLAIN 的 12 种 type 与 Extra 常见取值，用 EXPLAIN ANALYZE 对照估算与实际行数，最后把 12 种索引没有生效的情形逐条在 pokemon 表上验证。"
category: mysql
date: 2026-12-30
level: 进阶
type: 排错
tags: ["MySQL", "慢查询", "慢查询日志", "EXPLAIN", "执行计划", "索引"]
draft: false
---

上一篇讲索引的结构：数据按主键排好序，二级索引的叶子里存索引列和主键，走索引就是把逐行扫描换成按树查找。到了实际工作里，问题往往以另一种形式出现：某个接口变慢了，某个页面加载不出来。这时要回答的不是“索引是什么”，而是“慢在哪一条 SQL 上，这条 SQL 的执行计划是什么，索引为什么没有按预期生效”。本篇按这个顺序展开：先看哪几类 SQL 天然容易慢、慢在系统里有哪些表现，再讲怎么把那条 SQL 找出来，然后逐列读 EXPLAIN 和 EXPLAIN ANALYZE，最后把索引没有生效的情形在 pokemon 表上逐个对照。范围只到排查和诊断，怎么改 SQL、怎么加索引属于优化，留到后面单独讲。

## 慢 SQL

### 四类天然容易慢的 SQL

慢查询不是随机出现的，下面四类 SQL 天然容易慢：

| 类型 | 为什么慢 |
| --- | --- |
| 聚合查询 | `COUNT(*)`、`SUM`、`GROUP BY` 要把参与计算的行都读一遍；分组列没有合适的索引，或者 `GROUP BY` 与 `ORDER BY` 的列不同，还要建临时表再排序。InnoDB 不维护可以直接读的行数，`COUNT(*)` 也要扫一棵索引树：在 20 万行的测试表上，`SELECT COUNT(*)` 的计划是扫完 `idx_legendary` 整棵索引（`type=index`、`rows` 约 19.9 万），`EXPLAIN ANALYZE` 显示的耗时是 18.9 毫秒；数据到千万行，这个时间按行数增长。 |
| 多表查询 | 驱动表选错、被驱动表的连接列没有索引，嵌套循环的次数会被放大；等值连接没有可用索引时，8.0.18 起会改用 hash join，要先把一侧的行读进内存建哈希表，表大时同样不便宜。两张 20 万行的表按没有索引的列等值连接，`EXPLAIN` 两行的 `type` 都是 `ALL`，第二张表的 `Extra` 是 `Using join buffer (hash join)`。 |
| 表数据量过大 | 表越大，全表扫描要读的页越多，按行数线性增长：1000 万行、每行 1KB 时数据约 10GB，按 16KB 一页算约 62 万页。B+ 树的高度涨得慢，按上一篇的估算，3 层约放 2190 万行，到 2000 多万行以后才会出现 4 层，每次查询多读一页。所以大表慢的主因是扫描的行数，树变高只是其中一部分。 |
| 深度分页 | `LIMIT 190000, 10` 要先读出前 190010 行，再把前 190000 行丢掉，只返回 10 行，开销与偏移量成正比。20 万行表上这条语句的计划 `rows=199294`，`EXPLAIN ANALYZE` 显示表扫描实际读 190010 行、用时 90.9 毫秒；偏移量到 900 万（`LIMIT 9000000, 10`）时按同样的比例放大。带 `ORDER BY` 时还要加上排序的代价。 |

这四类有一个共同点：读取的行数（或页数）和最终返回的行数差得很远。后面读慢日志时会看到，`Rows_examined` 与 `Rows_sent` 的比例大，往往比单看耗时更能说明问题。

### 慢的外部表现

常见现象有三类：页面加载变慢；接口在压测下响应时间超过 1 秒；监控上某个接口的 RT 突增。RT 突增而应用服务器的 CPU、内存在正常范围，说明应用进程没有在计算，时间花在了等待上：可能在等数据库返回，也可能在等锁、等连接池、等网络。要确定是不是慢 SQL，下一步是看数据库这一侧：当前活跃线程数（`Threads_running`）、`SHOW PROCESSLIST` 里有没有 `Time` 很大的 `Query`、慢查询计数（`Slow_queries`）是否在上涨、行锁等待（`Innodb_row_lock_waits`）是否跟着涨。

还有一层容易被忽略：慢的口径不止一个。业务说“接口 RT 超过 200ms 就不能接受”，MySQL 慢查询日志的默认口径是 10 秒（`long_query_time` 的默认值）。一条 30ms 的语句每秒执行 500 次，单条看都不慢，累计起来却可能占满数据库的 CPU 时间。所以判断慢 SQL 要分两种口径：单次耗时看慢查询日志里的 `Query_time`，累计耗时看 `performance_schema` 的摘要表，两者下面都会讲。

### 找到那条 SQL

找语句有三条路：实时看正在执行的语句，事后看慢查询日志，按语句模板看累计耗时。三条路可以配合使用。

**（1）实时：SHOW PROCESSLIST**

```sql
SHOW FULL PROCESSLIST;

-- 也可以在 SQL 里筛选 performance_schema.processlist
SELECT id, user, host, db, time, state, info
FROM performance_schema.processlist
WHERE command <> 'Sleep'
ORDER BY time DESC;
```

各列的含义：

| 列 | 含义 |
| --- | --- |
| `Id` | 连接号 |
| `User`、`Host` | 来源 |
| `db` | 当前库 |
| `Command` | 线程正在执行的命令类型，`Query` 表示在执行语句，`Sleep` 表示空闲 |
| `Time` | 处于当前状态的秒数 |
| `State` | 当前状态 |
| `Info` | 正在执行的语句 |

- 不带 `FULL` 时 `Info` 只显示每条语句的前 100 个字符，语句长时要用 `SHOW FULL PROCESSLIST`。
- 有 `PROCESS` 权限才能看到所有连接，否则只能看到自己的线程。
- 拿到 `Id` 之后可以 `KILL QUERY <Id>` 终止这条语句（连接保留），`KILL <Id>` 会连同连接一起终止。
- `State` 大多数时候变化很快；官方文档说明，如果一个线程在某个状态上停留很多秒，可能存在问题，需要调查。
- 8.0.22 起 `SHOW PROCESSLIST` 有基于 `performance_schema.processlist` 的替代实现，不再需要互斥锁；`information_schema` 里的 `PROCESSLIST` 实现已标记为废弃。
- 还可以用 `EXPLAIN FOR CONNECTION <Id>` 查看那个连接正在执行的语句打算怎么执行（查看别人的连接需要 `PROCESS` 权限），这把实时观察和下文的 `EXPLAIN` 连在了一起。

**（2）事后：慢查询日志**

慢查询日志默认关闭。相关参数如下（默认值以 8.0 为准）：

| 参数 | 默认值 | 作用 |
| --- | --- | --- |
| `slow_query_log` | OFF | 总开关。运行时用 `SET GLOBAL slow_query_log = ON` 打开；要长期生效就写进 `my.cnf` 的 `[mysqld]` 段。 |
| `long_query_time` | 10 秒 | 执行时间超过它才会被记录（严格大于），最小值 0，可精确到微秒。它同时有全局值和会话值：`SET GLOBAL` 只影响之后建立的新连接，当前会话要另外执行 `SET SESSION long_query_time`（实测时漏了这一步，查询没有出现在日志里）。 |
| `slow_query_log_file` | `主机名-slow.log` | 不写绝对路径时，文件放在数据目录下。 |
| `log_output` | FILE | 输出位置可以是 `FILE`（写文件）、`TABLE`（写 `mysql.slow_log` 表）、`NONE`（不写）；慢查询日志开关开着而 `log_output` 为 `NONE` 时同样不记录。 |
| `log_queries_not_using_indexes` | OFF | 把没有用索引做行查找的语句也记下来；表少于 2 行时不记；打开后日志增长会很快。 |
| `log_throttle_queries_not_using_indexes` | 0 | 0 表示不限制。设为正数表示每分钟最多记录多少条未使用索引的语句，超出部分被抑制，窗口结束时输出一条汇总。 |
| `min_examined_row_limit` | 0 | 检查行数少于它的语句不记录。 |
| `log_slow_admin_statements` | OFF | 打开后管理语句也记，包括 `ALTER TABLE`、`ANALYZE TABLE`、`CHECK TABLE`、`CREATE INDEX`、`DROP INDEX`、`OPTIMIZE TABLE`、`REPAIR TABLE`。 |
| `log_slow_extra` | OFF | 8.0.14 起可用。给 `FILE` 输出追加更多字段，对 `TABLE` 输出无效。 |
| `log_timestamps` | UTC | 控制日志文件里时间戳的时区；用北京时间查看会差 8 小时，可以改成 `SYSTEM`。 |

一条语句要不要写入慢查询日志，官方文档给出四步判定：

1. 语句不是管理语句，或者打开了 `log_slow_admin_statements`；
2. 执行时间达到 `long_query_time`，或者打开了 `log_queries_not_using_indexes` 且语句没有用索引做行查找；
3. 检查的行数不少于 `min_examined_row_limit`；
4. 没有被 `log_throttle_queries_not_using_indexes` 限流。

一条真实的日志（MySQL 8.0.45，20 万行的 `pokemon_big` 表，`speed` 列没有索引）：

```text
# Time: 2026-12-30T22:05:03.179187+08:00
# User@Host: root[root] @ localhost [127.0.0.1]  Id:    14
# Query_time: 0.064833  Lock_time: 0.000002 Rows_sent: 71400  Rows_examined: 200000
use pokemon_db;
SET timestamp=1798639503;
SELECT id, name FROM pokemon_big WHERE speed >= 100;
```

字段怎么读：

| 字段 | 含义 |
| --- | --- |
| `Query_time` | 语句执行时间，单位秒。上例是 64.8 毫秒。 |
| `Lock_time` | 获取锁的时间，单位秒。 |
| `Rows_sent` | 发送给客户端的行数。上例返回 71400 行。 |
| `Rows_examined` | 服务层检查的行数，不包含存储引擎内部的处理。上例把 20 万行都检查了一遍，其中只有 71400 行满足 `speed >= 100`。 |
| `use pokemon_db;` | 会话当时选择了库时，日志会在 `SET` 之前记一行 `use`。 |
| `SET timestamp=...` | 8.0.14 起表示语句开始执行的时间；更早的版本表示语句执行完并写入日志的时间。 |

打开 `log_slow_extra` 后（8.0.14 起，只对 `FILE` 输出生效），同一行还会追加这些字段：`Thread_id`、`Errno`、`Killed`、`Bytes_received`、`Bytes_sent`、`Read_first`、`Read_last`、`Read_key`、`Read_next`、`Read_prev`、`Read_rnd`、`Read_rnd_next`、`Sort_merge_passes`、`Sort_range_count`、`Sort_rows`、`Sort_scan_count`、`Created_tmp_disk_tables`、`Created_tmp_tables`、`Start`、`End`。其中 `Read_*` 是各类索引和表读取的次数，`Sort_rows` 是排序处理的行数，`Created_tmp_*` 是创建临时表的次数，排查排序和临时表落盘时用得上。

日志的局限也要知道，它们都来自官方文档：

- 获取初始锁的时间不计入执行时间；语句执行完、锁释放之后才写入日志，所以日志里的顺序可能和实际执行顺序不同。被锁等待拖住的语句不一定出现在慢日志里，锁的问题要看 `PROCESSLIST` 和锁等待视图。
- 默认不记录管理语句，也不记录没有用索引做行查找的查询。
- 副本默认不记复制语句，需要打开 `log_slow_replica_statements`（8.0.26 起；之前叫 `log_slow_slave_statements`），并且 `binlog_format` 为 `ROW` 时这些变量无效。
- 从 8.0.29 起，无法解析的语句（例如语法错误）不写入慢查询日志。
- 语句里的密码会被服务器改写，不会以明文写入日志。
- 日志文件里的时间戳时区由 `log_timestamps` 控制，默认 UTC，对日志表无效。

[![图 1 一条真实慢查询日志的字段拆解：Query_time、Lock_time、Rows_sent、Rows_examined 与默认参数](../assets/5-3/fig-1-slow-log.svg)](../assets/5-3/fig-1-slow-log.svg)

汇总分析：`mysqldumpslow`。慢日志一条语句可能有多行，量大时先汇总。`mysqldumpslow` 会把除了数字和字符串值之外都相同的语句归为一组，显示时把数字抽象成 `N`、字符串抽象成 `'S'`，默认按平均查询时间排序（相当于 `-s at`）。常用选项：

| 选项 | 含义 |
| --- | --- |
| `-s t` / `-s at` | 按总查询时间或平均查询时间排序 |
| `-s l` / `-s al` | 按锁时间排序 |
| `-s r` / `-s ar` | 按返回行数排序 |
| `-s c` | 按出现次数排序 |
| `-t N` | 只显示前 N 条 |
| `-g 模式` | 只统计匹配的语句 |
| `-l` | 不把锁时间从总时间里减掉 |
| `-a` | 不抽象数字和字符串 |
| `-n N` | 位数不少于 N 的数字才抽象 |

示例：

```bash
mysqldumpslow -s t -t 10 /var/lib/mysql/hostname-slow.log
```

如果 `log_output` 设为 `TABLE`，可以直接查表：

```sql
SELECT start_time, query_time, lock_time,
       rows_sent, rows_examined, sql_text
FROM mysql.slow_log
ORDER BY query_time DESC
LIMIT 10;
```

第三方工具 Percona Toolkit 里的 `pt-query-digest` 也能分析慢查询日志、general log、binlog 等，输出按响应时间和执行次数聚合的报告，常用于慢日志条目很多的情况。

**（3）按语句模板累计：performance_schema 摘要表**

慢查询日志逐条记录，受开关和阈值限制；`performance_schema` 的 `events_statements_summary_by_digest` 表按语句摘要聚合。摘要是把常量归一化之后的语句模板，同一条模板的不同参数算作一行。表里能看到每条模板执行了多少次、累计耗时和平均耗时、返回和检查的行数、没用索引的次数、临时表落盘次数。它不依赖 `slow_query_log` 开关，适合找“单条不算慢、次数多、累计耗时高”的语句：

```sql
SELECT DIGEST_TEXT,
       COUNT_STAR AS exec_count,
       ROUND(SUM_TIMER_WAIT / 1e12, 3) AS total_sec,
       ROUND(AVG_TIMER_WAIT / 1e12, 3) AS avg_sec,
       SUM_ROWS_SENT AS rows_sent,
       SUM_ROWS_EXAMINED AS rows_examined,
       SUM_NO_INDEX_USED AS no_idx_used,
       SUM_CREATED_TMP_DISK_TABLES AS disk_tmp
FROM performance_schema.events_statements_summary_by_digest
ORDER BY SUM_TIMER_WAIT DESC
LIMIT 10;
```

几点说明：

- 计时单位是皮秒，1 秒等于 10^12 皮秒，所以除以 `1e12` 换算成秒。
- `QUERY_SAMPLE_TEXT` 保存一条产生该摘要的实际语句（默认最多 1024 字节，由 `performance_schema_max_sql_text_length` 控制），可以直接用它执行 `EXPLAIN`；`FIRST_SEEN`、`LAST_SEEN` 是首次和最近一次出现的时间；`QUANTILE_95`、`QUANTILE_99`、`QUANTILE_999` 是延迟的分位数。
- 这张表有最大行数，启动时自动估算，也可以由 `performance_schema_digests_size` 指定。表满之后，新摘要的统计会并入 `DIGEST` 为 `NULL` 的那一行：那一行的 `COUNT_STAR` 占全部语句的 5% 说明摘要覆盖得比较全，占到 50% 说明表容量太小，需要把这个变量调大。
- MySQL 自带的 `sys` 库里，`statement_analysis` 等视图把这些摘要表整理成了更可读的列。
- 需要重新开始观察时，可以对这张表执行 `TRUNCATE TABLE`。

## EXPLAIN 执行计划

找到语句之后，下一步是看优化器打算怎么执行它：走不走索引、走哪棵索引、预计检查多少行、要不要回表、是否要额外排序或建临时表。下文引用的输出都在 MySQL 8.0.45 上实测：9 行的 `pokemon` 表（索引有 `PRIMARY`、`name`、`idx_type1_speed`，为了对照又补建了 `idx_type2`、`idx_captured_at`、`idx_legendary`）；涉及数据量的例子在结构相同、用脚本生成 20 万行的 `pokemon_big` 表上执行。`rows`、`filtered` 等数值会随版本、数据分布和统计信息变化，重点看各列之间的关系。

### 范围与限制

EXPLAIN 显示优化器对一条语句给出的执行计划：表按什么顺序连接、每张表用什么访问方式、可能用哪些索引、实际选了哪个索引、预估检查多少行、有没有额外动作。

- **适用语句**：`SELECT`、`DELETE`、`INSERT`、`REPLACE`、`UPDATE`；8.0.19 起也适用于 `TABLE` 语句。`EXPLAIN` 后面直接跟表名时（`EXPLAIN tbl_name`）等价于 `DESCRIBE tbl_name`，用来看表结构，不是执行计划。
- **是否执行语句**：`EXPLAIN` 不执行被解释的语句，只把优化器算出来的计划显示出来。会真的执行语句的是后面的 `EXPLAIN ANALYZE`。
- **权限**：需要的权限和被解释的语句相同，涉及视图时还需要 `SHOW VIEW` 权限。
- **输出格式**：`FORMAT=TRADITIONAL`（默认，表格）、`FORMAT=JSON`、`FORMAT=TREE`（8.0.16 起；它是唯一显示 hash join 的格式，`EXPLAIN ANALYZE` 固定使用 `TREE`）。8.0.32 起，不带 `FORMAT` 时的默认格式由系统变量 `explain_format` 决定，默认是 `TRADITIONAL`，可设为 `TREE`、`JSON` 或 `DEFAULT`。
- **扩展信息**：执行 `EXPLAIN` 之后再执行 `SHOW WARNINGS`，可以看到优化器改写后的语句。对 `EXPLAIN SELECT * FROM pokemon WHERE id = 25` 执行 `SHOW WARNINGS`，消息里显示的是 `select '25' AS id, '皮卡丘' AS name, ... from pokemon where true`：主键等值查询在优化阶段就把整行常量填好了，执行时条件变成 `true`。
- **统计信息**：官方给的建议是，认为本该用上索引却没有用上时，先执行 `ANALYZE TABLE` 更新索引基数等统计信息，再重新 `EXPLAIN`。优化器是按统计信息估算代价的。
- **查看其他连接**：`EXPLAIN FOR CONNECTION <连接 id>` 用来查看另一个连接正在执行的语句的计划；不能用于 `EXPLAIN ANALYZE`；查看属于其他用户的连接还需要 `PROCESS` 权限。

### 逐列读一条执行计划

以主键等值查询为例，竖排输出如下：

```sql
mysql> EXPLAIN SELECT * FROM pokemon WHERE id = 25\G
*************************** 1. row ***************************
           id: 1
  select_type: SIMPLE
        table: pokemon
   partitions: NULL
         type: const
possible_keys: PRIMARY
          key: PRIMARY
      key_len: 4
          ref: const
         rows: 1
     filtered: 100.00
        Extra: NULL
1 row in set, 1 warning (0.00 sec)
```

各列的含义与读法：

| 列 | 读法 |
| --- | --- |
| `id` | 查询里各个 SELECT 的序号；UNION 合并结果那一行的 id 可能为 NULL。旧资料有“id 越大越先执行”的口诀，8.0 对子查询做了物化、半连接等改写，这个口诀不再可靠；表被读取的先后，直接看输出行的顺序（官方说明输出行是按 MySQL 读取表的顺序排列的）。 |
| `select_type` | 这一行对应什么类型的查询，见下表。 |
| `table` | 这一行访问的表；也可能是 `<union M,N>`（UNION 合并结果）、`<derived N>`（派生表）、`<subquery N>`（物化的子查询）。 |
| `partitions` | 命中的分区；非分区表为 NULL。 |
| `type` | 访问类型（连接类型），下一节展开。 |
| `possible_keys` | 可能用到的索引。为 NULL 表示没有相关索引，通常意味着 WHERE 里没有适用于这张表的索引列。 |
| `key` | 优化器实际选择的索引。为 NULL 表示没有找到更高效的索引可用。注意 key 可能不在 possible_keys 里：查询需要的列恰好都在另一棵索引里（覆盖索引），扫描这棵索引比扫描表便宜，即使它不用于定位行。 |
| `key_len` | 所选键的长度，可以据此判断联合索引实际用了几列；key 为 NULL 时 key_len 也为 NULL；可空列的键长比 NOT NULL 列多 1 字节。 |
| `ref` | 和索引比较的列或常量；显示 func 表示比较值是某个函数的结果，具体函数用 SHOW WARNINGS 查看。 |
| `rows` | 预估要检查的行数；InnoDB 的数字是估算值，不精确。 |
| `filtered` | 按表条件过滤后剩余行的百分比，最大 100；rows × filtered 是预估要传给下一张表连接的行数。 |
| `Extra` | 额外信息，下一节展开。 |

`select_type` 常见取值：

| 取值 | 含义 |
| --- | --- |
| `SIMPLE` | 简单查询，没有 UNION 和子查询。 |
| `PRIMARY` | 最外层的 SELECT。 |
| `UNION` | UNION 里第二个及之后的 SELECT。 |
| `UNION RESULT` | UNION 合并结果的输出行。 |
| `SUBQUERY` | 子查询里的第一个 SELECT。 |
| `DEPENDENT SUBQUERY` | 相关子查询，依赖外层的值；外层每组不同的变量值只重算一次。 |
| `DERIVED` | FROM 子句里的子查询形成的派生表（物化）。 |
| `MATERIALIZED` | 被物化的子查询。 |

此外还有 `DEPENDENT UNION`、`DEPENDENT DERIVED`（`LATERAL` 相关派生表）、`UNCACHEABLE SUBQUERY`、`UNCACHEABLE UNION`（结果不能被缓存，外层每一行都要重算），出现得较少。非 SELECT 语句的 `select_type` 直接显示语句类型，例如 `EXPLAIN DELETE` 会显示 `DELETE`。

`key_len` 是本篇最实用的一列。`pokemon` 表里 `id` 是 `INT UNSIGNED`，`type1` 是 `VARCHAR(20) NOT NULL`，`type2` 是 `VARCHAR(20)`（可空），`name` 是 `VARCHAR(50) NOT NULL`，`speed`、`attack` 是 `TINYINT UNSIGNED`，`legendary` 是 `TINYINT(1)`，`captured_at` 是 `DATETIME`。实测得到的 `key_len`：

| 列 | key_len | 说明 |
| --- | --- | --- |
| `id` | 4 | INT UNSIGNED |
| `speed` | 1 | TINYINT UNSIGNED |
| `attack` | 1 | TINYINT UNSIGNED |
| `legendary` | 1 | TINYINT(1) |
| `captured_at` | 5 | DATETIME |
| `type1` | 82 | utf8mb4 下按字符数 × 4 得 80，再加 2 字节长度信息 |
| `type2` | 83 | 与 type1 同长度但可空，多 1 字节 |
| `name` | 202 | VARCHAR(50)，50 × 4 + 2 |

用它可以判断联合索引用了几列：

- 在 `idx_type1_speed (type1, speed)` 上，`WHERE type1 = '电'` 的 `key_len` 是 82，只用了第一列；加上 `AND speed >= 100` 后 `key_len` 是 83，两列都用上了。
- 换成一个三列索引 `(type1, speed, attack)`：三列都等值时 `key_len` 是 84（82 + 1 + 1），`ref` 显示 `const,const,const`；`WHERE type1 = '电' AND speed > 90 AND attack = 55` 的 `key_len` 是 83，只到 `speed` 为止，`attack` 没有参与确定扫描区间；`WHERE type1 = '电' AND speed = 90 AND attack > 50` 的 `key_len` 是 84，第三列作为范围列可以参与。
- 官方文档还提醒一种例外：`key_len` 显示用到了某一列，不一定是直觉中的用法。两列都可空时，条件 `key_part1 >= 1 AND key_part2 < 2` 会显示两列的长度，因为优化器把它改写成了 `key_part1 >= 1 AND key_part2 IS NOT NULL`。所以 `key_len` 要和 `Extra`、`rows` 一起看。

[![图 2 EXPLAIN 一条输出逐列读，突出 type、key、key_len、rows、filtered、Extra](../assets/5-3/fig-2-explain-columns.svg)](../assets/5-3/fig-2-explain-columns.svg)

### type：访问类型

`type` 表示这张表的访问方式。官方按从好到差列出 12 种，实测示例如下：

| type | 含义与实测 |
| --- | --- |
| `system` | 表只有一行（系统表），是 `const` 的特例，极少见到。 |
| `const` | 主键或唯一索引的全部列与常量作等值比较，最多返回一行，只读一次。例：`WHERE id = 25`，得到 `type=const`、`key=PRIMARY`、`key_len=4`、`ref=const`、`rows=1`；`WHERE name = '皮卡丘'`，得到 `key=name`、`key_len=202`、`rows=1`。 |
| `eq_ref` | 连接时被驱动表用主键或 UNIQUE NOT NULL 索引的全部列匹配，外层每一行对应一行。例：`battle b JOIN pokemon p ON p.id = b.pokemon_id`，`p` 那一行是 `type=eq_ref`、`key=PRIMARY`、`key_len=4`、`ref=pokemon_db.b.pokemon_id`。 |
| `ref` | 使用索引的最左前缀，或索引不是主键、唯一索引，等值匹配可能返回多行。例：`WHERE type1 = '电'` 使用 `idx_type1_speed`，得到 `type=ref`、`key_len=82`、`ref=const`、`rows=2`。 |
| `fulltext` | 用 FULLTEXT 全文索引完成连接。 |
| `ref_or_null` | 类似 `ref`，但还要额外查找值为 NULL 的行。例：20 万行表上 `WHERE type2 = '飞行' OR type2 IS NULL`，得到 `type=ref_or_null`、`key=idx_type2`、`key_len=83`。 |
| `index_merge` | 索引合并，从一个以上索引分别取行再合并。例：`WHERE id = 25 OR name = '皮卡丘'`，得到 `type=index_merge`、`possible_keys=PRIMARY,name`、`key=PRIMARY,name`、`key_len=4,202`，`Extra` 是 `Using union(PRIMARY,name); Using where`。 |
| `unique_subquery` | IN 子查询里子查询返回唯一值（如主键），用一次索引查找代替子查询，形式如 `value IN (SELECT primary_key FROM ...)`。 |
| `index_subquery` | 类似 `unique_subquery`，但子查询里用非唯一索引。 |
| `range` | 索引范围扫描。例：`WHERE type1 = '电' AND speed >= 100`，得到 `type=range`、`key=idx_type1_speed`、`key_len=83`、`ref=NULL`、`Extra=Using index condition`；`WHERE id <> 25`（9 行表）得到 `type=range`、`key=PRIMARY`、`rows=8`；`WHERE name LIKE '皮卡%'` 也是 `range`。 |
| `index` | 与 `ALL` 一样是整表扫描，只是扫的是整棵索引树。覆盖索引时只扫索引，`Extra` 显示 `Using index`；不是覆盖索引时按索引顺序逐行回表，`Extra` 不显示 `Using index`。例：`SELECT id FROM pokemon` 得到 `type=index`、`key=idx_type1_speed`、`key_len=83`、`Extra=Using index`；`SELECT * FROM pokemon_big ORDER BY id LIMIT 190000, 10` 得到 `type=index`、`key=PRIMARY`、`rows=190010`、`Extra=NULL`。 |
| `ALL` | 全表扫描。例：`WHERE attack >= 100` 得到 `type=ALL`、`possible_keys=NULL`、`key=NULL`、`rows=9`、`Extra=Using where`；`WHERE speed >= 100` 没有可用索引，得到 `type=ALL`、`possible_keys=NULL`。 |

几点补充：

- **完整顺序**：常被简化成 `system > const > eq_ref > ref > range > index > ALL`。官方完整的顺序是 `system`、`const`、`eq_ref`、`ref`、`fulltext`、`ref_or_null`、`index_merge`、`unique_subquery`、`index_subquery`、`range`、`index`、`ALL`，中间五种各有用途，不能只按位置理解，例如 `ref_or_null` 意味着还要额外找 NULL 行。
- **type 为 NULL**：NULL 不是一种访问类型，官方列表里没有 NULL。当查询不需要访问任何表时，`table`、`type` 等列显示 NULL：`EXPLAIN SELECT 1` 的 `Extra` 是 `No tables used`；`EXPLAIN SELECT MIN(id) FROM pokemon`、`EXPLAIN SELECT MAX(captured_at) FROM pokemon_big` 的 `Extra` 是 `Select tables optimized away`，优化器在优化阶段直接读索引边界取得极值。这比任何一种 `type` 都省事，但不要把它当成“最好的 type”去和 `system` 排先后。
- **type=index 不等于走了索引**：`type=index` 不等于“走了索引所以快”。官方定义是“与 ALL 相同，只是扫描索引树”。覆盖索引时它只扫索引、不回表，但仍然要读完整个索引（`rows` 等于全表行数）；不覆盖时要按索引顺序逐行回表。看到 `type=index` 要看 `rows` 和 `Extra`。
- **InnoDB 的补充**：官方对 InnoDB 的补充是，有用户定义聚集索引的表，当 `type=index` 且 `key=PRIMARY` 时，即使 `Extra` 里没有 `Using index`，也算覆盖索引，因为整行都在聚簇索引的叶子上。

[![图 3 type 的 12 种取值，按官方从好到差的顺序分组](../assets/5-3/fig-3-type-ladder.svg)](../assets/5-3/fig-3-type-ladder.svg)

### Extra：额外动作

`Extra` 列没有固定取值，常见的几种：

| 作用 | Extra 值与例子 |
| --- | --- |
| 覆盖索引 | `Using index`：只从索引树里取列，不需要回表。例：`SELECT type1, speed FROM pokemon WHERE type1 = '电'`，得到 `type=ref`、`key_len=82`、`Extra=Using index`；`SELECT name FROM pokemon WHERE name = '皮卡丘'`，得到 `const`、`Using index`；20 万行表上 `SELECT COUNT(*) FROM pokemon_big WHERE type1 = '电'`，得到 `ref`、`Using index`（只读索引，不回表）。 |
| 服务层 | `Using where`：服务层拿到行后还要按条件过滤。官方提醒：如果本来不打算读取全表所有行，而 `type` 是 `ALL` 或 `index`、`Extra` 里又没有 `Using where`，说明可能把所有行都读出来并全部发送了。例：`WHERE attack >= 100` 是 `ALL` 加 `Using where`；20 万行表上 `WHERE type1 IS NOT NULL`（条件不筛掉任何行）是 `ALL`、`possible_keys` 为 `NULL`、`Extra` 也为 `NULL`，所有行直接读出返回。 |
| 索引下推 | `Using index condition`：索引条件下推（Index Condition Pushdown），先用索引里的列判断条件，再决定要不要读整行。例：`WHERE type1 = '电' AND speed >= 100` 得到 `range`、`key_len=83`、`Using index condition`。 |
| 额外排序 | `Using filesort`：遍历满足条件的行，保存排序键和行指针，排好序后再按顺序取行；`ORDER BY` 用不上索引顺序时出现。例：`WHERE type1 = '电' ORDER BY attack` 得到 `ref`、`key_len=82`、`Using filesort`，因为 `idx_type1_speed` 的顺序是 `type1`、`speed`，不是 `attack`；同一查询改成 `ORDER BY speed` 时 `Extra` 为 `NULL`，索引顺序就是 `speed` 的顺序。20 万行表上 `SELECT id, name FROM pokemon_big WHERE type1 = '电' ORDER BY attack LIMIT 5` 的 `EXPLAIN ANALYZE` 显示读索引 11111 行、排序后取 5 行。 |
| 临时表 | `Using temporary`：需要临时表保存中间结果，典型情况是 `GROUP BY` 与 `ORDER BY` 的列不同；临时表大到内存放不下会落盘。 |
| 连接缓冲 | `Using join buffer`：前一张表的行放进连接缓冲区，再与当前表连接。括号里可能是 `hash join`、`Batched Key Access` 或 `Block Nested Loop`：hash join 从 8.0.18 开始支持；Block Nested Loop 在 8.0.20 及以后不再使用。例：两张表按没有索引的列等值连接，第二张表的 `Extra` 是 `Using where; Using join buffer (hash join)`。 |
| 取极值 | `Select tables optimized away`：优化器确定最多返回一行，并且在优化阶段读取确定的一行或几行就够（例如从索引取 MIN、MAX），执行阶段不需要读表。例：`SELECT MIN(id) FROM pokemon`、`SELECT MAX(captured_at) FROM pokemon_big`。 |
| 不访问表 | `No tables used`：语句没有 FROM 子句，或者使用了 FROM DUAL。例：`EXPLAIN SELECT 1`。 |

此外还有 `Using MRR`（多范围读）、`Using index for group-by`、`Using index for skip scan`、`Backward index scan`（利用降序索引反向读）等。官方特别建议，想让查询尽可能快，要重点留意 `Extra` 里的 `Using filesort` 和 `Using temporary`。

`Using index` 与 `Using index condition` 名字相似，含义不同：前者是覆盖索引，查询需要的列都在索引里，根本不回表；后者是索引条件下推，仍然要回表取整行，只是先在索引上过滤掉一部分，减少回表次数。两者可以同时出现，例如多列条件里既有覆盖列又有需要下推的过滤列时会出现 `Using index condition; Using where`。

[![图 4 Extra 常见取值与读法：Using index、Using index condition、Using where、Using filesort、Using temporary、Using join buffer](../assets/5-3/fig-4-extra-values.svg)](../assets/5-3/fig-4-extra-values.svg)

### 输出格式与 EXPLAIN ANALYZE

`TRADITIONAL` 是默认的表格格式，列多时可以用竖排（`\G`）查看，也可以换成 `TREE`。`TREE` 格式（8.0.16 起）用迭代器的名字描述每一步，能看出具体的扫描方式和连接算法，也是唯一显示 hash join 的格式。例：

```sql
mysql> EXPLAIN FORMAT=TREE
    -> SELECT * FROM pokemon WHERE type1 = '电' AND speed >= 100\G
*************************** 1. row ***************************
EXPLAIN: -> Index range scan on pokemon using idx_type1_speed
          over (type1 = '电' AND 100 <= speed), with index condition:
          ((pokemon.type1 = '电') and (pokemon.speed >= 100))  (cost=0.71 rows=1)
```

和表格格式对照：`type=range` 对应 `Index range scan`，`Extra` 里的 `Using index condition` 在 `TREE` 里展开成 `with index condition`。hash join 的例子：两张表连接时，`TREE` 输出里出现 `-> Inner hash join (b.attack = a.attack)`，下面挂两路 `Table scan`，其中一路外面套着 `Hash`。

`JSON` 格式把同样的信息按 `query_block`、`table` 等层次输出，带有 `cost_info` 等代价字段；值为 NULL 的属性在 JSON 输出里不显示。

`EXPLAIN ANALYZE`（8.0.18 起）会真的执行语句，并按 `TREE` 格式输出每个迭代器的估算值与实际值：

- 每个节点给出：估算代价、估算返回行数、返回第一行的时间、执行这个迭代器的时间（包含子迭代器，不包含父迭代器，单位毫秒；循环多次时是每次的平均值）、实际返回的行数、循环次数 `loops`。
- 适用范围：`SELECT`、多表 `UPDATE` 和 `DELETE`，8.0.19 起也支持 `TABLE`；官方没有列出 `INSERT` 和 `REPLACE`；不能与 `FOR CONNECTION` 一起使用。
- 8.0.20 起可以用 `KILL QUERY` 或 Ctrl-C 终止；与 `FORMAT=TRADITIONAL`、`FORMAT=JSON` 一起使用总是报错；8.0.32 起，如果 `explain_format` 为 `JSON`，需要显式写出 `FORMAT=TREE`。
- 因为它真的执行语句，对 `UPDATE`、`DELETE` 这类会改数据的语句使用前要明确这一点，例如放在事务里执行完再回滚，或者只在测试库使用。
- `actual time` 的两个数字分别是返回第一行和返回最后一行的时间，不是从查询开始计时的总时间；有 `loops` 时是平均每次循环的时间。

一个实际例子（20 万行表）：

```sql
mysql> EXPLAIN ANALYZE
    -> SELECT id, name FROM pokemon_big
    -> WHERE type1 = '电' ORDER BY attack LIMIT 5\G
*************************** 1. row ***************************
EXPLAIN: -> Limit: 5 row(s)  (cost=2066 rows=5)
            (actual time=59.2..59.2 rows=5 loops=1)
    -> Sort: pokemon_big.attack, limit input to 5 row(s) per chunk
            (cost=2066 rows=20648)
            (actual time=59.2..59.2 rows=5 loops=1)
        -> Index lookup on pokemon_big using idx_type1_speed (type1='电')
            (cost=2066 rows=20648)
            (actual time=1.17..58.5 rows=11111 loops=1)
```

从内向外读：最内层用 `idx_type1_speed` 按 `type1='电'` 找到行（`Index lookup`），实际读了 11111 行、耗时到 58.5 毫秒；外层对这 11111 行排序（`Sort`），耗时到 59.2 毫秒；最外层 `Limit` 只返回 5 行，整条语句耗时 59.2 毫秒。估算这棵索引会读 20648 行，实际是 11111 行，相差约一倍，说明 `rows` 只是估算，实际行数要用 `EXPLAIN ANALYZE` 才能拿到。

小表上的对照（9 行表）：

```sql
mysql> EXPLAIN ANALYZE
    -> SELECT * FROM pokemon WHERE type1 = '电' AND speed >= 100\G
*************************** 1. row ***************************
EXPLAIN: -> Index range scan on pokemon using idx_type1_speed
          over (type1 = '电' AND 100 <= speed), with index condition:
          ((pokemon.type1 = '电') and (pokemon.speed >= 100))  (cost=0.71 rows=1)
          (actual time=0.0209..0.0245 rows=1 loops=1)
```

估算 `rows=1`，实际 `rows=1`。`EXPLAIN` 只给计划，`EXPLAIN ANALYZE` 才给实际数字；两者给出的访问路径应当一致，不一致时通常是统计信息、缓存或执行时的数据分布造成的，值得重新 `ANALYZE TABLE` 后再对比。

[![图 5 EXPLAIN ANALYZE 输出怎么读：估算、实际时间、实际行数、循环次数](../assets/5-3/fig-5-explain-analyze.svg)](../assets/5-3/fig-5-explain-analyze.svg)

### 索引没有生效的情形

在 `EXPLAIN` 里判断索引有没有按预期工作，主要看四处：

- `possible_keys` 有值而 `key` 为 `NULL`：有候选索引，优化器权衡之后没有选它。
- `key` 有值但 `type` 是 `ALL` 或 `index`：索引没有用于定位行，或者只是被整棵扫描。
- `key_len` 比预期短：联合索引只用了一部分列。
- `Extra` 里出现 `Using filesort`、`Using temporary`：排序或分组没有用上索引顺序。

原因可以按索引的结构归成三类：写法让索引列失去有序性；联合索引的最左前缀或范围后面的列断掉；数据量和数据分布让优化器按代价放弃索引。另有一类不是写法问题：统计信息和字符集这类元数据。下面逐个对照，SQL 都在 `pokemon` 表上实际执行过；涉及数据量效应的用 20 万行的 `pokemon_big` 表。为对照补建的索引有 `idx_type2 (type2)`、`idx_captured_at (captured_at)`、`idx_legendary (legendary)`，以及三列索引 `(type1, speed, attack)`。

**（1）违反最左前缀**

索引 `idx_type1_speed (type1, speed)`。

- 用得上：`SELECT * FROM pokemon WHERE type1 = '电'` 得到 `type=ref`、`key=idx_type1_speed`、`key_len=82`、`ref=const`、`rows=2`。
- 用得上：`SELECT * FROM pokemon WHERE type1 = '电' AND speed >= 100` 得到 `type=range`、`key_len=83`、`Extra=Using index condition`。
- 用不上：`SELECT * FROM pokemon WHERE speed >= 100` 得到 `type=ALL`、`possible_keys=NULL`、`key=NULL`、`rows=9`；20 万行表上 `rows=200000`。

原因：索引先按 `type1` 排，`speed` 只在同一个 `type1` 块内有序。没有 `type1` 的条件，`speed` 的值分散在各块里，写不出一个连续的扫描区间。最左前缀不是额外规定，是排序规则的结果。

**（2）范围条件右边的列不再用于确定区间**

三列索引 `(type1, speed, attack)`。

- 三列都等值：`WHERE type1 = '电' AND speed = 90 AND attack = 55` 得到 `type=ref`、`key_len=84`、`ref=const,const,const`。
- 第二列范围：`WHERE type1 = '电' AND speed > 90 AND attack = 55` 得到 `type=range`、`key_len=83`（只到 `speed`）、`Extra=Using index condition`。`attack` 只作为索引条件下推的过滤条件，不参与确定扫描区间。
- 第三列范围：`WHERE type1 = '电' AND speed = 90 AND attack > 50` 得到 `type=range`、`key_len=84`、`Extra=Using index condition`；等值列之后的范围列可以参与。

规则：官方文档写得很明确，优化器只有在比较符是 `=`、`<=>`、`IS NULL` 时才继续使用下一列来构造区间；遇到 `>`、`<`、`>=`、`<=`、`!=`、`<>`、`BETWEEN`、`LIKE`，就把这一列用作区间边界并停止。这与上一篇“等值在前、范围在后”是同一件事的两面。

**（3）在索引列上做运算或套函数**

- 对常量做运算不影响：`WHERE id = 25 + 0` 得到 `type=const`、`key=PRIMARY`、`key_len=4`。
- 对列做运算用不上：`WHERE id + 1 = 26` 得到 `type=ALL`、`possible_keys=NULL`、`key=NULL`。
- 字符串函数：`WHERE name LIKE '皮卡%'` 得到 `type=range`、`key=name`、`key_len=202`；`WHERE LEFT(name, 2) = '皮卡'` 得到 `type=ALL`、`possible_keys=NULL`。
- 日期函数：`WHERE captured_at = '2024-04-01 09:30:00'` 得到 `type=ref`、`key=idx_captured_at`、`key_len=5`；`WHERE DATE(captured_at) = '2024-04-01'` 得到 `type=ALL`、`possible_keys=NULL`，20 万行表上 `rows=200000`。作为对照，范围写法 `captured_at >= '2024-04-01' AND captured_at < '2024-04-02'` 得到 `type=range`、`key=idx_captured_at`、`key_len=5`。

原因：索引里存的是列的原始值。条件写成函数或表达式之后，优化器不知道满足条件的原始值落在哪个区间，只能逐行计算。常量上的运算可以先算出结果再与索引比较，所以不受影响。

**（4）字符串列与数字比较（字符串常量不加引号）**

- 数字列比字符串常量：`WHERE id = '25'` 得到 `type=const`、`key=PRIMARY`、`key_len=4`。比较前常量 `'25'` 被转换成数字 25，索引照常使用。
- 字符串列比数字：`WHERE name = 0` 得到 `type=ALL`、`possible_keys=name`、`key=NULL`、`rows=9`、`filtered=11.11`；实际执行返回了全部 9 行，并给出 9 条 `Truncated incorrect DOUBLE value` 警告。原因：MySQL 把列值转换成数字再比较，每个中文名字转数字都得到 0，所以 `0 = 0` 成立，行全部匹配；转换发生在列上，索引失效，结果也不是想要的。

方向决定结果：列被转换时索引用不上，常量被转换时不受影响。

**（5）LIKE 以 % 开头**

- `WHERE name LIKE '皮卡%'` 得到 `type=range`、`key=name`、`key_len=202`、`Extra=Using index condition`：前缀确定，能定位到一个区间。
- `WHERE name LIKE '%卡丘'` 得到 `type=ALL`、`possible_keys=NULL`：开头不确定，按前缀排序的索引用不上。
- 20 万行表上 `WHERE name LIKE '宝可梦1%'` 得到 `type=ALL`、`possible_keys=name`、`key=NULL`、`rows=200000`、`filtered=50.00`：能写出区间，但匹配的行占了一半，优化器算完成本后选了全表扫描。

两种用不上的区别：以 `%` 开头是写法上写不出区间（`possible_keys` 为 `NULL`）；不以 `%` 开头也可能因代价被放弃（`possible_keys` 有值而 `key` 为 `NULL`）。

**（6）OR 连接，一侧没有索引**

- 两侧都有索引：`WHERE id = 25 OR name = '皮卡丘'` 得到 `type=index_merge`、`possible_keys=PRIMARY,name`、`key=PRIMARY,name`、`key_len=4,202`，`Extra` 是 `Using union(PRIMARY,name); Using where`，即两个索引各取一段再合并。
- 一侧没有索引：`WHERE id = 25 OR attack = 49` 得到 `type=ALL`、`possible_keys=PRIMARY`、`key=NULL`、`rows=9`。`attack` 没有索引，判断 `attack = 49` 必须逐行检查，整个条件无法只靠索引完成。

说明：OR 两侧都能各自定位时，才可能用上 `index_merge` 或合并后的 `range`；只要有一侧必须逐行判断，另一侧的索引也无法让整体走索引。

**（7）反向条件：`!=`、`<>`、`NOT IN`、`NOT LIKE`**

- 主键上的 `<>`：`WHERE id <> 25` 在 9 行表上得到 `type=range`、`key=PRIMARY`、`key_len=4`、`rows=8`；20 万行表上也是 `type=range`、`key=PRIMARY`、`rows=100024`。官方 range 优化文档把 `!=` 和 `<>` 列为 BTREE 索引上可以构造区间的比较符（`<>` 会拆成小于和大于两段）。
- 二级索引上的 `<>`：20 万行表 `WHERE type1 <> '电'` 得到 `type=ALL`、`possible_keys=idx_type1_speed`、`key=NULL`、`rows=199294`。条件放过了约 94% 的行，按索引逐行回表不如直接全表扫描，优化器选了 `ALL`。
- `WHERE type1 NOT IN ('电', '火')`：20 万行表得到 `type=ALL`、`possible_keys=idx_type1_speed`、`key=NULL`、`rows=199294`。
- `WHERE name NOT LIKE '宝可梦1%'`：得到 `type=ALL`、`possible_keys=NULL`、`filtered=88.89`。

结论：反向条件不是语法上禁止使用索引。`<>` 本来就在 `range` 支持的运算符里，主键上仍然给出 `range`；是否真的走索引，取决于条件放过的行数和代价。常见的印象“反向条件不走索引”，更准确的说法是“反向条件通常放过大部分行，优化器往往选 ALL”。

**（8）IS NULL 与 IS NOT NULL**

- 9 行表（`type2` 有 5 个 NULL、4 个非 NULL）：`WHERE type2 IS NULL` 得到 `type=ref`、`key=idx_type2`、`key_len=83`、`ref=const`、`rows=5`、`Extra=Using index condition`；`WHERE type2 IS NOT NULL` 得到 `type=range`、`key=idx_type2`、`key_len=83`、`rows=4`、`Extra=Using index condition`。两者都用了索引。
- 20 万行表（`type2` 约 17.1 万 NULL、2.9 万非 NULL）：`IS NULL` 得到 `type=ref`、`key=idx_type2`、`rows=100000`（估算）、`Using index condition`；`IS NOT NULL` 得到 `type=range`、`key=idx_type2`、`key_len=83`、`rows=54492`、`Using index condition`。两者也都用了索引。
- 20 万行表 `WHERE type1 IS NOT NULL`（`type1` 声明为 NOT NULL，所有行都满足）得到 `type=ALL`、`possible_keys=NULL`、`key=NULL`、`rows=199294`、`Extra=NULL`：条件不筛掉任何行，走索引没有意义。

说明：官方 range 优化文档同样把 `IS NULL`、`IS NOT NULL` 列为可构造区间的条件。关键是条件命中的行数：`IS NOT NULL` 命中的非空行只占少数时适合走索引；列几乎全是非空值时它等同于全表，优化器就不再选索引。流传的说法“NULL 占比高时 IS NOT NULL 可能失效”方向正好相反：NULL 越多，非空行越少，`IS NOT NULL` 越有选择性；NULL 很少（非空行占绝大多数）时，它才越接近全表。

**（9）区分度低的列**

`legendary` 只有 0 和 1：9 行表里 8 个 0、1 个 1；20 万行表里 19 万个 0、1 万个 1。

- `WHERE legendary = 1`：9 行表得到 `type=ref`、`key=idx_legendary`、`key_len=1`、`rows=1`；20 万行表得到 `type=ref`、`rows=10000`。
- `WHERE legendary = 0`：9 行表得到 `type=ref`、`rows=8`；20 万行表得到 `type=ref`、`rows=100000`。

在这组测试里，优化器并没有因为区分度低就放弃索引，两个值都用了 `ref`。区分度低影响的是代价：命中的行多，回表就多，代价接近或超过全表扫描时优化器才改选 `ALL`。前面真正观察到“有候选索引却选 ALL”的例子是 `WHERE type1 <> '电'`（放过 94% 的行）和 `WHERE name LIKE '宝可梦1%'`（放过约一半的行）。因此“区分度太低导致索引失效”不能当规则用，只能作为“更容易被放弃”的解释。另外 `SHOW INDEX` 里的 `Cardinality` 是估算值：20 万行表的 `legendary` 明明有两个值，`Cardinality` 显示 1，它只能参考。

**（10）表数据量太小**

9 行的 `pokemon` 表整表放在一个数据页里。`SELECT * FROM pokemon ORDER BY name` 得到 `type=ALL`、`possible_keys=NULL`、`key=NULL`、`rows=9`、`Extra=Using filesort`：`name` 上有唯一索引，但优化器算下来扫描一页再排序比走索引再回表便宜，没有用 `name` 索引的顺序。

同一张表上 `SELECT id FROM pokemon` 得到 `type=index`、`key=idx_type1_speed`、`key_len=83`、`Extra=Using index`：表只有 9 行，扫描一棵小索引同样要读 9 条，这里的 `Using index` 只说明不用回表。

“小表一定不走索引”也不成立：9 行表上 `WHERE type1 = '电'` 依然是 `ref`，`WHERE id = 25` 是 `const`。小表的计划同样由代价决定，样本太小，不能用来推断大表的行为，只能用来熟悉输出格式。

**（11）关联列的字符集或排序规则不一致**

表连接时，如果两边的关联列字符集或排序规则不同，MySQL 在比较前要做转换或套用另一套排序规则。转换如果落在某一侧的列上，那一侧的索引就用不上，计划里被驱动表会从 `ref`、`eq_ref` 退成 `ALL`，或者出现 `Using join buffer`。

常见场景：旧表用 `utf8`（即 `utf8mb3`），新表用 MySQL 8.0 默认的 `utf8mb4`；或者两边都是 `utf8mb4`，排序规则一个是 `utf8mb4_general_ci`、一个是 8.0 默认的 `utf8mb4_0900_ai_ci`。

排查方法：对连接语句执行 `EXPLAIN`，看两行里哪一张表的 `type` 退成了 `ALL`、`key` 为 `NULL`，再去对比两张表关联列的字符集（`SHOW CREATE TABLE` 或 `information_schema.COLUMNS` 里的 `CHARACTER_SET_NAME`、`COLLATION_NAME`）。

**（12）不是写法问题：统计信息与估算偏差**

优化器不是按真实数据选计划，而是按统计信息估算代价：索引基数（`Cardinality`）、平均行长度、页数等。统计信息陈旧或偏差大，就可能选出不理想的计划：以为索引选择性好、实际命中很多行，或者相反。

官方建议：认为应该走索引却没有走时，先执行 `ANALYZE TABLE` 更新索引基数等统计信息，再重新 `EXPLAIN`。InnoDB 会自动更新一部分统计，但值可能滞后。

实例：20 万行的测试表在刚灌完数据时，`ORDER BY captured_at LIMIT 10` 的计划是全表扫描加 `Using filesort`；统计信息更新之后，同一条语句变成 `type=index`、`key=idx_captured_at`、`rows=10`，按索引顺序读 10 行就停。SQL 和数据都没变，变的只是统计信息。

`rows` 的偏差可以直接量出来：20 万行表上 `WHERE type1 = '电'` 的 `rows` 估算是 20648；换成 `EXPLAIN ANALYZE` 执行，内层索引查找实际读到 11111 行（对应上一节 `ORDER BY attack LIMIT 5` 的例子）。估算准不准，用 `EXPLAIN ANALYZE` 对照即可（只对 SELECT 方便这样做）。

把上面这些归到一起：索引能不能用上，先看写法有没有让列保持“有序、可直接比较”，列上做运算或套函数、字符串列比数字、`%` 开头、最左前缀断掉、范围后面的列，都会让索引找不到连续区间；再看代价是否划算，命中行多、表小、要回表，优化器可能直接选 `ALL`；最后看容易被忽略的统计信息与字符集。这些内容只解释“为什么没有生效”，怎么改（加索引、改写法、调整表结构）属于优化，不在本篇范围。

## 把排查流程串起来

把前面的工具按顺序排，排查一条慢 SQL 大致分六步：

1. **确认慢在数据库**。看接口 RT 和监控，同时看数据库的 `Threads_running`、`Slow_queries`、`Innodb_row_lock_waits`；用 `SHOW FULL PROCESSLIST` 看有没有 `Time` 很大的 `Query`。如果行锁等待在涨，慢日志不一定记录，先查锁等待。
2. **采集语句**。打开 `slow_query_log`、设置 `long_query_time`；不依赖慢日志的话，直接查 `performance_schema.events_statements_summary_by_digest`，按 `SUM_TIMER_WAIT` 排序。
3. **聚合排序**。慢日志用 `mysqldumpslow` 按总耗时或平均耗时排；摘要表看 `exec_count`、`total_sec`，以及 `rows_examined` 与 `rows_sent` 的比值。
4. **看执行计划**。对目标语句执行 `EXPLAIN`，按 `possible_keys`、`key`、`type`、`key_len`、`rows` 与 `filtered`、`Extra` 的顺序读；需要看扫描方式细节用 `FORMAT=TREE`，需要实际行数和耗时用 `EXPLAIN ANALYZE`（会真的执行，对会修改数据的语句要谨慎）。
5. **交叉验证**。`EXPLAIN` 的 `rows` 和 `ANALYZE` 的实际 `rows` 对不上，说明估算有偏差；怀疑统计信息就执行 `ANALYZE TABLE`；怀疑字符集就对比两边表的字符集与排序规则；怀疑锁等待就回到 `PROCESSLIST` 和锁等待视图。
6. **下结论并回归**。把结论写成“哪条语句、哪一步慢、依据是哪几列”，改动之后用同样的方法（慢日志阈值、摘要表）复查。

[![图 6 排查慢 SQL 的六个步骤：确认慢在数据库、采集语句、聚合排序、看执行计划、用 EXPLAIN ANALYZE 对照实际数字、下结论并回归](../assets/5-3/fig-6-troubleshoot-steps.svg)](../assets/5-3/fig-6-troubleshoot-steps.svg)

一个实际例子。假设图鉴接口的 RT 突增，应用服务器的 CPU、内存正常，数据库的 InnoDB 行锁等待没有变化：

- 实时查看：`PROCESSLIST` 里出现多条同一类查询，`SELECT id, name FROM pokemon_big WHERE type1 = '电' ORDER BY attack LIMIT 5`。
- `EXPLAIN`：`type=ref`、`key=idx_type1_speed`、`key_len=82`、`rows=20648`、`Extra=Using filesort`。索引用上了，但只用了联合索引的第一列 `type1`。
- `EXPLAIN ANALYZE`：最内层 `Index lookup` 实际读 11111 行、到 58.5 毫秒，之后 `Sort` 到 59.2 毫秒，`Limit` 返回 5 行。
- 结论：不是没走索引。`type1 = '电'` 命中 11111 行，`name` 和 `attack` 不在 `idx_type1_speed` 里，每一行都要回表取数据；取完还要对这 11111 行做 filesort，最后只要 5 行。慢在回表行数和排序上。
- 对照：同一张表，使用同一索引第二列排序的 `SELECT ... WHERE type1 = '电' ORDER BY speed`，计划是 `type=ref`、`Extra=NULL`，不出现 filesort；`ORDER BY attack` 才是 `ref` 加 `Using filesort`。

这个例子的意义在于：排查不能停在“执行计划里出现了索引”就结束。`type`、`key`、`key_len` 说明索引用了多少，`rows`、`Extra` 和 `EXPLAIN ANALYZE` 的实际数字说明它读了多少行、又做了哪些额外的事，几列合起来才是完整的判断。

## 总结

慢 SQL 的排查顺序是：先分清哪类语句天然容易慢，再从实时进程列表、慢查询日志和 `performance_schema` 摘要里找到那条语句，用 `EXPLAIN` 看优化器给出的执行计划，必要时用 `EXPLAIN ANALYZE` 拿到实际行数和耗时，最后按索引的结构归因：是写法让列失去了有序性，是联合索引的最左前缀或范围后面的列断了，还是代价和统计信息让优化器放弃了索引。

读执行计划重点看 `type`、`key`、`key_len`、`rows`、`filtered`、`Extra`：`type` 和 `key` 说明怎么访问、用了哪棵索引，`key_len` 说明联合索引用了多少列，`rows` 和 `filtered` 是估算的扫描量与过滤比例，`Extra` 说明有没有回表、索引下推、额外排序、临时表和连接缓冲区。判断索引有没有生效，不看“表上有没有索引”，看计划里的这六列和慢日志里的 `Rows_examined`；判断一条走了索引的语句慢不慢，看它实际读了多少行、回表了多少、排序和临时表有没有出现。这些内容都停在诊断，拿到结论之后怎么改，留到后面单独讲。
