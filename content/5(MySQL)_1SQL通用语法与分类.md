---
title: "SQL 通用语法与分类：在宝可梦表上过一遍 DDL、DML、DQL、DCL"
summary: "SQL 的写法规则只有几条，按作用分四类：DDL 定结构、DML 动数据、DQL 查数据、DCL 管权限。这篇用一张 pokemon 宝可梦表串起常用数据类型、建库建表改表删表、增删改、带执行顺序的查询（WHERE、GROUP BY、HAVING、ORDER BY、LIMIT）和用户权限管理。"
category: mysql
date: 2026-12-28
level: 入门
type: 教程
tags: ["MySQL", "SQL", "DDL", "DML", "DQL", "DCL", "数据类型"]
draft: false
---

建一个库、建一张表、把数据塞进去、查出来、再给别人开一个只读账号，这五件事用到的 SQL 语句长得完全不一样。SQL 的写法规则只有短短几条，按作用却分成四类：定义结构的、操作数据的、查询数据的、控制权限的。这一篇拿一张宝可梦数据表 `pokemon` 当样本，从语法规则和数据类型讲起，把四类语句按顺序走一遍。

## SQL 的通用语法

不管哪一类语句，写法上都守同样的规则：

1. 语句以**分号结尾**。可以写在一行里，也可以折成多行，只要最后有分号。
2. 空格和缩进随意用，只为读起来清楚，MySQL 不在意你换了多少行。
3. 关键字**不区分大小写**，`SELECT` 和 `select` 都行。习惯上关键字大写，库名、表名、字段名小写。
4. 注释有三种写法：`-- ` 单行注释（`--` 后面必须有一个空格）、`#` 单行注释（MySQL 特有）、`/* ... */` 多行注释。

举个例子：

```sql
-- 查看有哪些库；换行和缩进不影响执行
SHOW
    DATABASES;          # MySQL 特有的 # 注释

/* 建库前先记下注释
   下面这行说法：建库语句的结尾同样不能缺少分号 */
CREATE DATABASE pokemon_db;
```

这里有个容易踩的细节：`--` 后面必须跟一个空格或者换行，`--注释` 不加空格在 MySQL 里不生效，会被当成两个减号。

## SQL 按作用分四类

语句再多，按“它要对数据库做什么”来分，只有四类：

| 分类 | 全称 | 作用 | 本篇涉及 |
| --- | --- | --- | --- |
| DDL | Data Definition Language（数据定义语言） | 定义数据库对象：库、表、字段 | SHOW、CREATE、ALTER、DROP、TRUNCATE |
| DML | Data Manipulation Language（数据操作语言） | 对表中的数据进行增、删、改 | INSERT、UPDATE、DELETE |
| DQL | Data Query Language（数据查询语言） | 查询表中的记录 | SELECT |
| DCL | Data Control Language（数据控制语言） | 创建数据库用户、控制访问权限 | CREATE USER、ALTER USER、DROP USER、GRANT、REVOKE |

有的资料还会单分出 TCL（事务控制语言，COMMIT、ROLLBACK 这些），MySQL 的教程常把它并进 DCL。事务留到后面单独讲，这里先记住前四类。

DDL 和 DML 最容易混：都带一个“删”字或“建”字，动的对象不一样。`CREATE TABLE`、`ALTER TABLE`、`DROP TABLE`、`TRUNCATE TABLE` 动的是**表的结构**（TRUNCATE 只是清空数据，但它归在 DDL），而 `INSERT`、`UPDATE`、`DELETE` 动的是**表里的行**。

[![图 1 SQL 的四类：DDL 定结构、DML 动数据、DQL 查数据、DCL 管权限](../assets/5-1/fig-1-four-kinds.svg)](../assets/5-1/fig-1-four-kinds.svg)

四类不是四门语言，是同一种 SQL 的不同用途，语法规则完全一样。

## 数据类型：建表前先定每一列的类型

每一列都要选一个类型，类型决定三件事：能放什么值、占多少空间、比较时怎么算。常看的类型分三组：数值、字符串、日期时间。

### 数值类型

整数按占用的字节数分五档：

| 类型 | 字节 | 有符号范围 | 说明 |
| --- | --- | --- | --- |
| TINYINT | 1 | -128 ~ 127 | 很小的整数 |
| SMALLINT | 2 | -32768 ~ 32767 | 较小整数 |
| MEDIUMINT | 3 | -8388608 ~ 8388607 | 中等整数 |
| INT | 4 | -2147483648 ~ 2147483647 | 最常用的整数 |
| BIGINT | 8 | -2^63 ~ 2^63-1 | 很大的整数（雪花 ID 之类） |

每个整数类型都可以加 `UNSIGNED`，表示只存非负数，上限换成原来正数那一半：`TINYINT UNSIGNED` 是 0 ~ 255，`SMALLINT UNSIGNED` 是 0 ~ 65535，`INT UNSIGNED` 是 0 ~ 4294967295。

小数有三种：

- **FLOAT**：4 字节，单精度，约 7 位有效数字。
- **DOUBLE**：8 字节，双精度，约 15 位有效数字。
- **DECIMAL(M,D)**：精确小数，M 是总共最多几位，D 是小数点后几位。

FLOAT 和 DOUBLE 存的是近似值，0.1 + 0.2 会得到 0.30000000000000004 这类结果；存金额、身高体重这类需要精确到某一位的数，用 `DECIMAL(3,1)` 这样固定下来。

### 字符串类型

| 类型 | 最大长度 | 说明 |
| --- | --- | --- |
| CHAR | 0 ~ 255 字节 | 定长字符串，长度不够用空格补齐 |
| VARCHAR | 0 ~ 65535 字节 | 变长字符串，最常用 |
| TINYTEXT | 0 ~ 255 字节 | 短文本 |
| TEXT | 0 ~ 65535 字节 | 文本 |
| MEDIUMTEXT | 0 ~ 16777215 字节 | 中等长度文本 |
| LONGTEXT | 0 ~ 4294967295 字节 | 超长文本 |

和 TEXT 那一组一一对应，还有四个二进制版本：`TINYBLOB`、`BLOB`、`MEDIUMBLOB`、`LONGBLOB`，长度一样，用来存图片、文件这类字节流。实际项目里很少把图片存进 MySQL，知道有这组就够了。

CHAR 和 VARCHAR 的区别是**定长和变长**：`CHAR(5)` 存一个“电”字，也要占 5 个字符的位置；`VARCHAR(5)` 只占 1 个。所以长度固定的（性别、状态码、手机号）用 CHAR，长短不一的（名字、标题）用 VARCHAR。`VARCHAR(20)` 里的 20 是字符数上限，不是字节数。

### 日期时间类型

| 类型 | 字节 | 范围 | 格式 |
| --- | --- | --- | --- |
| YEAR | 1 | 1901 ~ 2155 | YYYY |
| DATE | 3 | 1000-01-01 ~ 9999-12-31 | YYYY-MM-DD |
| TIME | 3 | -838:59:59 ~ 838:59:59 | HH:MM:SS |
| DATETIME | 5 | 1000-01-01 00:00:00 ~ 9999-12-31 23:59:59 | YYYY-MM-DD HH:MM:SS |
| TIMESTAMP | 4 | 1970-01-01 00:00:01 UTC ~ 2038-01-19 03:14:07 UTC | YYYY-MM-DD HH:MM:SS |

TIME 的范围能到负数、能超过 24 小时，因为它除了时刻还能表示时间间隔（比如“加班 3 小时”）。DATETIME 和 TIMESTAMP 写的格式一样，区别在**时区和范围**：DATETIME 按写进去的样子原样存，TIMESTAMP 会把值按当前时区换算成 UTC 存，取出来再换回当前时区，换个时区看它会变；而且 TIMESTAMP 最多到 2038 年。记录“某一刻发生了什么事”（下单时间）可以用 TIMESTAMP，记录“某个日期时间”（生日、活动开始时间）用 DATETIME。

旧资料里 DATETIME 常写 8 字节，那是 MySQL 5.6.4 之前的定长存法；现在的 DATETIME 是 5 字节，小数秒（如果有）再单独占 0 ~ 3 字节。

### 在这张宝可梦表上选型

要建的表叫 `pokemon`，字段是：图鉴编号 `id`、名字 `name`、主属性 `type1`、副属性 `type2`、血量 `hp`、攻击 `attack`、防御 `defense`、速度 `speed`、身高 `height_m`、体重 `weight_kg`、是否传说 `legendary`、捕获时间 `captured_at`，最后再加一段图鉴描述 `description`。

逐列选类型的理由：

1. `id` 用 `INT UNSIGNED`，编号 1 到 150 不重复，做主键。
2. `name` 用 `VARCHAR(50)`，名字长短不一样，又不会太长。
3. `type1` 用 `VARCHAR(20)` 且不能为空；`type2` 允许为空，因为有的宝可梦只有一个属性，比如皮卡丘只有电属性。
4. `hp`、`attack`、`defense`、`speed` 用 `TINYINT UNSIGNED`：宝可梦的种族值最大是 255，正好落在 0 ~ 255 里。
5. `height_m` 用 `DECIMAL(3,1)`，总 3 位、小数 1 位，最高能放 99.9 米；`weight_kg` 用 `DECIMAL(4,1)`，最重能放 999.9 千克。
6. `legendary` 用 `TINYINT(1)`，只存 0 或 1。MySQL 里 `BOOLEAN` 就是 `TINYINT(1)` 的别名。
7. `captured_at` 用 `DATETIME`，精确到秒，不涉及时区换算。
8. `description` 用 `TEXT`，图鉴文案会长一些。

[![图 2 常用数据类型速查，以及 pokemon 表的字段与类型](../assets/5-1/fig-2-types.svg)](../assets/5-1/fig-2-types.svg)

## DDL：建库、建表、改表、删表

### 库的四个操作

```sql
SHOW DATABASES;              -- 所有数据库
SELECT DATABASE();           -- 当前所在的库，返回 NULL 说明还没选库

-- 创建
CREATE DATABASE [IF NOT EXISTS] 数据库名 [DEFAULT CHARACTER SET 字符集] [COLLATE 排序规则];
CREATE DATABASE pokemon_db DEFAULT CHARACTER SET utf8mb4;

USE pokemon_db;              -- 进入这个库
DROP DATABASE [IF EXISTS] pokemon_db;   -- 删库：库里的表和数据一起没
```

`IF NOT EXISTS` 表示库已存在时不报错，只给一个警告；8.0 起默认字符集就是 `utf8mb4`，不写也行。`DROP DATABASE` 不可恢复。

### 表的查询

```sql
SHOW TABLES;                 -- 当前库有哪些表
DESC pokemon;                -- 看表的字段：名字、类型、是否允许 NULL、键、默认值、注释
SHOW CREATE TABLE pokemon;   -- 看建表原句，字段约束写得更全
```

### 建表

```sql
CREATE TABLE pokemon (
    id          INT UNSIGNED     NOT NULL PRIMARY KEY,
    name        VARCHAR(50)      NOT NULL UNIQUE,
    type1       VARCHAR(20)      NOT NULL,
    type2       VARCHAR(20),
    hp          TINYINT UNSIGNED NOT NULL,
    attack      TINYINT UNSIGNED NOT NULL,
    defense     TINYINT UNSIGNED NOT NULL,
    speed       TINYINT UNSIGNED NOT NULL,
    height_m    DECIMAL(3,1)     NOT NULL,
    weight_kg   DECIMAL(4,1)     NOT NULL,
    legendary   TINYINT(1)       NOT NULL DEFAULT 0,
    captured_at DATETIME         NOT NULL,
    description TEXT             COMMENT '图鉴描述'
) ENGINE = InnoDB COMMENT = '宝可梦图鉴样本表';
```

字段后面的 `NOT NULL`（不能为空）、`PRIMARY KEY`（主键，唯一标识一行）、`UNIQUE`（值不能重复）、`DEFAULT 0`（不填时用 0）都叫**约束**；`type2` 和 `description` 后面没有 NOT NULL，表示可以为空，NULL 就是“没填”。

`COMMENT` 是注释，`DESC` 和 `SHOW CREATE TABLE` 能看到它，是写给以后的人看的。`ENGINE = InnoDB` 指定存储引擎，不写也是它。

### 改表：ALTER TABLE

```sql
-- 改字段类型：MODIFY 只能改类型和约束，不能改字段名
ALTER TABLE pokemon MODIFY weight_kg DECIMAL(5,1) NOT NULL;

-- 改字段名和类型：CHANGE 写两个名字（旧名 新名），后面必须把类型重写一遍
ALTER TABLE pokemon CHANGE description flavor_text TEXT;

-- 删字段：改名后的 flavor_text 被删掉，表里剩 12 列
ALTER TABLE pokemon DROP flavor_text;

-- 改表名：表名变了，后面所有语句里的 pokemon 都要跟着改，演示完记得改回来
ALTER TABLE pokemon RENAME TO pokemon_old;
```

### 删表

```sql
DROP TABLE [IF EXISTS] pokemon;   -- 表连结构带数据一起没了
TRUNCATE TABLE pokemon;           -- 清空表里所有数据，表结构还在
```

DROP 和 TRUNCATE 放一起看：DROP 之后表不存在了；TRUNCATE 之后表还在，只是空了。TRUNCATE 属于 DDL，速度快、不能带 WHERE、不能回滚，和 DELETE 不一样（DELETE 属于 DML，能按条件删）。

### 一句提醒

`DROP DATABASE`（删库）、`DROP TABLE`（删表）、`TRUNCATE TABLE`（清空表）、`DELETE FROM`（删行），四条都能把数据弄没。写之前先看清楚自己在删什么。

## DML：往表里增、改、删

### 插入 INSERT

```sql
-- 给指定字段插入：没写到的字段走默认值或 NULL
INSERT INTO pokemon (id, name, type1) VALUES (1, '妙蛙种子', '草');

-- 给全部字段插入：不写字段列表，值的顺序必须和建表时的列顺序完全一致
INSERT INTO pokemon VALUES (值1, 值2, 值3, ...);
```

第二条不列字段名，表结构一改就会错位，实际写代码不推荐这么写。批量插入才是日常写法：

```sql
INSERT INTO pokemon (id, name, type1, type2, hp, attack, defense,
                     speed, height_m, weight_kg, legendary, captured_at)
VALUES
(1,   '妙蛙种子', '草',     NULL,   45,  49,  49, 45,  0.7, 6.9,   0, '2024-03-02 10:00:00'),
(6,   '喷火龙',   '火',     '飞行', 78,  84,  78, 100, 1.7, 90.5,  0, '2024-03-05 11:20:00'),
(25,  '皮卡丘',   '电',     NULL,   35,  55,  40, 90,  0.4, 6.0,   0, '2024-04-01 09:30:00'),
(26,  '雷丘',     '电',     NULL,   60,  90,  55, 110, 0.8, 30.0,  0, '2024-04-03 08:15:00'),
(59,  '风速狗',   '火',     NULL,   90,  110, 80, 95,  1.9, 155.0, 0, '2024-04-10 19:40:00'),
(129, '鲤鱼王',   '水',     NULL,   20,  10,  55, 80,  0.9, 10.0,  0, '2024-03-20 07:50:00'),
(130, '暴鲤龙',   '水',     '飞行', 95,  125, 79, 81,  6.5, 235.0, 0, '2024-03-22 21:10:00'),
(143, '卡比兽',   '一般',   NULL,   160, 110, 65, 30,  2.1, 460.0, 0, '2024-05-01 14:00:00'),
(149, '快龙',     '龙',     '飞行', 91,  134, 95, 80,  2.2, 210.0, 0, '2024-05-06 18:30:00'),
(150, '超梦',     '超能力', NULL,   106, 110, 90, 130, 2.0, 122.0, 1, '2024-06-11 03:30:00');
```

这一条插了 10 行。一条 INSERT 带多组 VALUES 比发十条 INSERT 快，是正常的批量写法。

### 修改 UPDATE

```sql
UPDATE pokemon SET type2 = '毒' WHERE name = '妙蛙种子';
```

妙蛙种子的草属性后面补上了毒。SET 后面可以同时改多个字段，用逗号隔开：`SET 字段1 = 值1, 字段2 = 值2`。

条件可以写，也可以不写，但如果没写：

```sql
UPDATE pokemon SET type2 = '毒';     -- 十条数据的 type2 全被改成 毒
```

**WHERE 是给更新划范围的那道线。** 除了“我就是要改全表”，否则 UPDATE 后面一定跟上 WHERE；写完先 SELECT 一遍同样的 WHERE 条件，确认选中的就是你要改的那些行。

### 删除 DELETE

```sql
DELETE FROM pokemon WHERE id = 129;    -- 把鲤鱼王从表里删掉
```

注意两点：DELETE 的条件可以写也可以不写，不写就删整张表的所有数据（表还在）；DELETE 不能删掉“某一行的某个字段值”，要把某个字段置空，用 `UPDATE` 的 `SET 字段 = NULL`。另外，执行 DELETE 后表里剩 9 行，下面 DQL 的示例都基于这 9 行。

## DQL：查询

### 书写顺序与执行顺序

SELECT 语句的完整写法按这个顺序排：

```sql
SELECT   字段列表
FROM     表名
WHERE    条件
GROUP BY 分组字段
HAVING   分组后的条件
ORDER BY 排序字段
LIMIT    分页参数
```

这是写给人看的顺序，数据库不是从上往下执行的。真正的顺序是：

```text
FROM（找到表，取出数据）→ WHERE（筛原始行）→ GROUP BY（分组）→ 聚合函数（按组算）
  → HAVING（筛分组结果）→ SELECT（挑要显示的列）→ ORDER BY（排序）→ LIMIT（截取）
```

[![图 3 DQL 的书写顺序与执行顺序](../assets/5-1/fig-3-execution-order.svg)](../assets/5-1/fig-3-execution-order.svg)

为什么要先讲执行顺序：它解释了后面几个“为什么”。WHERE 里不能写聚合函数，因为那时还没分组；HAVING 里可以，因为聚合已经算完了；ORDER BY 能用 SELECT 里刚起的别名，因为 SELECT 在它前面执行；SELECT 写在最前面，却是最后几步才跑。

### 条件查询与聚合函数

先看条件查询，WHERE 后面怎么写都行，这里用一个简单的：

```sql
SELECT name, speed FROM pokemon WHERE speed >= 100;
```

```text
name    speed
超梦     130
雷丘     110
喷火龙   100
```

**聚合函数**把一列数据当成一个整体做纵向计算，而不是一行一行地算。五个常用的：

| 函数 | 功能 |
| --- | --- |
| COUNT() | 统计数量 |
| MAX() | 最大值 |
| MIN() | 最小值 |
| AVG() | 平均值 |
| SUM() | 求和 |

```sql
SELECT COUNT(*) AS total FROM pokemon;                        -- 9
SELECT MAX(hp) AS max_hp, MIN(hp) AS min_hp FROM pokemon;     -- 160（卡比兽）、35（皮卡丘）
```

`COUNT(*)` 数的是行数；`COUNT(字段)` 会跳过该字段为 NULL 的行。这条差别在统计 `type2` 这种有空值的列时很明显。

### GROUP BY 分组与 HAVING

按主属性分组，每组算数量和平均速度：

```sql
SELECT type1, COUNT(*) AS cnt, AVG(speed) AS avg_speed
FROM pokemon
GROUP BY type1;
```

```text
type1    cnt  avg_speed
火        2    97.5
电        2    100.0
水        1    81.0
龙        1    80.0
超能力    1    130.0
草        1    45.0
一般      1    30.0
```

没有 ORDER BY 时，分组结果出来的顺序不保证，别依赖上面这个排列。

分组之后能查什么，有个硬规则：**查询的字段只能是分组字段或聚合函数，查其他字段没有意义。** 因为一组里有多行，比如“电”这一组有皮卡丘和雷丘两只，SELECT 里写个 `speed`，MySQL 该显示哪一只的？MySQL 8.0 默认开启 `ONLY_FULL_GROUP_BY` 模式，这么查会直接报错 1055；老版本或关掉这个模式后虽然不报错，但取到哪一行的值是随机的，更不能依赖。

分组后的过滤用 HAVING：

```sql
SELECT type1, COUNT(*) AS cnt FROM pokemon GROUP BY type1 HAVING COUNT(*) >= 2;   -- 电 2；火 2

SELECT type1, AVG(speed) AS avg_speed FROM pokemon GROUP BY type1 HAVING AVG(speed) > 90;
-- 超能力 130.0；电 100.0；火 97.5
```

WHERE 和 HAVING 都像筛子，区别两条：

1. **筛选时机不同**：WHERE 在分组之前，不满足条件的行直接不参与分组；HAVING 在分组和聚合之后，筛的是组。
2. **能不能用聚合函数不同**：WHERE 里不能对聚合函数做判断，HAVING 里可以。把上面的条件写进 WHERE：

```sql
SELECT type1, AVG(speed) FROM pokemon WHERE AVG(speed) > 90 GROUP BY type1;
-- ERROR 1111: Invalid use of group function
```

一句话选：筛“某一行”用 WHERE，筛“某一组”用 HAVING。

### 把整句连起来

```sql
SELECT type1, COUNT(*) AS cnt, AVG(speed) AS avg_speed
FROM pokemon
WHERE speed >= 60
GROUP BY type1
HAVING AVG(speed) >= 90
ORDER BY avg_speed DESC
LIMIT 3;
```

按执行顺序拆开：

1. FROM 取出 9 行；
2. WHERE 去掉 `speed < 60` 的妙蛙种子（45）和卡比兽（30），剩 7 行；
3. GROUP BY 按 `type1` 分成 5 组：火 2 只、电 2 只、水 1 只（暴鲤龙 81）、龙 1 只（快龙 80）、超能力 1 只（超梦 130）；
4. AVG 算出每组平均速度：火 97.5、电 100.0、水 81.0、龙 80.0、超能力 130.0；
5. HAVING 去掉平均不到 90 的水和龙，剩 3 组；
6. SELECT 取出三列；
7. ORDER BY 按 `avg_speed` 降序：超能力、电、火；
8. LIMIT 3 取前 3 行。

```text
type1    cnt  avg_speed
超能力    1    130.0
电        2    100.0
火        2    97.5
```

[![图 4 同一条查询的数据流：9 行 → WHERE 剩 7 行 → 分组 5 组 → HAVING 剩 3 组](../assets/5-1/fig-4-group-filter.svg)](../assets/5-1/fig-4-group-filter.svg)

### 排序 ORDER BY

```sql
SELECT 字段列表 FROM 表名 ORDER BY 字段1 [ASC | DESC], 字段2 [ASC | DESC];
```

`ASC` 是升序（默认，可以省略），`DESC` 是降序。

```sql
SELECT name, speed FROM pokemon ORDER BY speed DESC;
-- 超梦 130、雷丘 110、喷火龙 100、风速狗 95、皮卡丘 90、暴鲤龙 81、快龙 80、妙蛙种子 45、卡比兽 30
```

多字段排序：

```sql
SELECT name, legendary, speed FROM pokemon ORDER BY legendary DESC, speed DESC;
```

规则是：先按第一个字段排；**只有当第一个字段的值相同时，才接着按第二个字段排**。这里 `legendary` 是 1 或 0：超梦（1）排第一，其余 8 只的 legendary 都是 0，在这 8 只内部再按 speed 降序：雷丘、喷火龙、风速狗、皮卡丘……legendary 不同就不用比 speed。

顺带一句：ASC、DESC 直接跟在字段后面，不写括号。

### 分页 LIMIT

```sql
SELECT 字段列表 FROM 表名 LIMIT 起始索引, 查询记录数;
```

起始索引从 0 开始，**起始索引 = (页码 - 1) × 每页显示条数**。每页 4 条，9 行数据分 3 页：

```sql
SELECT id, name FROM pokemon ORDER BY id LIMIT 0, 4;   -- 第 1 页：妙蛙种子、喷火龙、皮卡丘、雷丘
SELECT id, name FROM pokemon ORDER BY id LIMIT 4, 4;   -- 第 2 页：风速狗、暴鲤龙、卡比兽、快龙
SELECT id, name FROM pokemon ORDER BY id LIMIT 8, 4;   -- 第 3 页：超梦（只剩 1 条）
```

第 1 页的起始索引 0 可以省略，`LIMIT 4` 等同于 `LIMIT 0, 4`。分页一定要跟 ORDER BY 一起用，不然每一页的顺序可能不一样，翻页会漏数据或重复。

另外 LIMIT 是 MySQL 的写法（方言），别的数据库不一样：PostgreSQL、SQLite 也有 LIMIT，SQL Server 用 `OFFSET ... FETCH`，Oracle 12c 之前用 ROWNUM。写可移植的代码要留意。

## DCL：用户与权限

DCL 管的是“谁能连这个库、能干什么”，和表里存什么数据无关。

### 用户管理

```sql
USE mysql;
SELECT user, host FROM user;
```

`mysql` 是系统库，`user` 表里每一行是一个账号，`user` 列是用户名，`host` 列是允许从哪台主机登录。

```sql
-- 创建用户：localhost 只允许本机登录；主机名写 % 表示任意主机都能连
CREATE USER 'pokedex_reader'@'localhost' IDENTIFIED BY 'ReadOnly@2026';

-- 修改密码
ALTER USER 'pokedex_reader'@'localhost' IDENTIFIED BY 'NewPass@2026';

-- 删除用户
DROP USER 'pokedex_reader'@'localhost';
```

有些教程改密码写的是 `IDENTIFIED WITH mysql_native_password BY '新密码'`，那是点名用 `mysql_native_password` 这个认证插件。8.0 默认插件是 `caching_sha2_password`，直接 `IDENTIFIED BY` 就够了；`mysql_native_password` 从 8.4 起默认关闭，只有很老的客户端不支持新插件时才考虑启用它。

### 权限控制

| 权限 | 说明 |
| --- | --- |
| ALL | 所有权限（也可写 ALL PRIVILEGES） |
| SELECT | 查询数据 |
| INSERT | 插入数据 |
| UPDATE | 修改数据 |
| DELETE | 删除数据 |
| ALTER | 修改表 |
| DROP | 删除数据库 / 表 / 视图 |
| CREATE | 创建数据库 / 表 |

```sql
-- 查询某个用户有什么权限
SHOW GRANTS FOR 'pokedex_reader'@'localhost';

-- 授予权限：整个库就写 pokemon_db.*，多个权限用逗号隔开
GRANT SELECT ON pokemon_db.pokemon TO 'pokedex_reader'@'localhost';

-- 撤销权限
REVOKE SELECT ON pokemon_db.pokemon FROM 'pokedex_reader'@'localhost';
```

授权和撤销都是立即生效的。有些老资料会在 GRANT 后面写一句 `FLUSH PRIVILEGES`，其实只有直接去改 mysql 库里的权限表时才需要，用 GRANT / REVOKE 不需要。

### 一个只读账号的完整流程

```sql
CREATE USER 'pokedex_reader'@'localhost' IDENTIFIED BY 'ReadOnly@2026';
GRANT SELECT ON pokemon_db.pokemon TO 'pokedex_reader'@'localhost';
SHOW GRANTS FOR 'pokedex_reader'@'localhost';
REVOKE SELECT ON pokemon_db.pokemon FROM 'pokedex_reader'@'localhost';
DROP USER 'pokedex_reader'@'localhost';
```

创建、只给这一张表的查权限、看一眼、收回、删掉。主机名、库名、表名任意一处写错，授权都不会落到你想的那个对象上。

## 总结

这一篇的四类语句，正好是一张表从无到有：DDL 把库和表的形状定下来，DML 往里面放数据，DQL 把数据按条件和聚合取出来，DCL 决定哪个账号能碰它。语句骨架都在这里了，下一篇再往下钻一层，看查询为什么慢、索引是怎么把查找变快的。
