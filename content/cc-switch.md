---
title: "通过 CC Switch 路由到 ChatGPT：从下载到接入中转站"
summary: "在 Windows 上从微软商店装好 ChatGPT，再从 ccswitch.io 下载 CC Switch，打开本地路由与 Codex 开关，在 ChatGPT 面板添加供应商并启用，就能把请求路由到指定线路；以中转站为例附上配置后的 auth.json 与 config.toml 及逐字段说明。"
category: other
date: 2026-12-19
level: 入门
type: 教程
tags: ["CC Switch", "ChatGPT", "Codex", "API 路由", "中转站"]
draft: false
---

ChatGPT 桌面版默认直连 OpenAI。想让它走中转站或别的线路，需要改两个文件：`auth.json` 存 Key，`config.toml` 指定供应商、模型和协议；如果客户端和上游说的接口格式不一样，中间还得有一个本地服务做转换。CC Switch 把这两件事合在一起：在界面里点几下，它替你写这两个文件，并在需要时用本机路由转发请求。

下面按实际操作顺序走一遍，从下载 ChatGPT 开始，到最后在 ChatGPT 面板里接入一个中转站、查看生成的两个配置文件。以 2026 年 12 月 CC Switch 4.x 的 Windows 版为准，不同版本按钮位置略有差别，以你界面为准。

## 先看全流程

整件事一共六步，其中第三步和第四步都在 CC Switch 里完成：

1. 在微软商店下载并安装 **ChatGPT**；
2. 到 `ccswitch.io/zh` 下载 **CC Switch**；
3. 打开 CC Switch，左上角齿轮 → 设置 → 路由，打开**路由总开关**、**在主页面显示本地路由开关**，以及“路由启用”里的 **Codex**；
4. 回到主页面，选中图标栏里**从左往右第三个**（ChatGPT 图标）面板；
5. 点右上角“+”，填好名称、Key、地址，点“获取模型列表”确认有想用的模型，再点“添加”；
6. 回列表点“启用”，重开 ChatGPT 验证。

[![图 1 通过 CC Switch 路由到 ChatGPT 的六个步骤](../assets/cc-switch/fig-1-flow.svg)](../assets/cc-switch/fig-1-flow.svg)

## 第一步：下载 ChatGPT

Windows 打开微软商店（Microsoft Store），搜索“ChatGPT”，选 OpenAI 发布的官方应用，下载并安装。装好先别登录，直接关掉窗口——走 API Key 或中转站时不需要登录 ChatGPT 账号；只有想用官方订阅账号时才需要登录。

这一步装的是客户端，真正发出请求的是它；CC Switch 不改 ChatGPT 的功能，只改它的配置文件。如果你用的是 Codex CLI 而不是桌面版，后面的步骤完全一样——两者读的是同一套 `auth.json` 和 `config.toml`。

## 第二步：下载 CC Switch

打开官网 `https://ccswitch.io/zh/`，按自己的系统版本下载：

- **Windows 10 及以上**：选 Windows 安装包（`.msi`）或免安装的 Portable 压缩包（解压后双击运行）。
- **macOS 10.15 及以上**：下载 `.zip`，或 `brew tap farion1231/ccswitch && brew install --cask cc-switch`。
- **Linux**：`.deb`（Ubuntu 22.04+ / Debian 11+）或 `.AppImage`（Fedora 34+ 等）。

CC Switch 免费开源，官方渠道只有官网 `ccswitch.io` 和源码仓库 `github.com/farion1231/cc-switch`（安装包在 GitHub Releases）。任何收费、或者要你输入账号密码的“CC Switch”都是假的。

首次打开时，它会把本机已有的 Claude Code、Codex 等配置导入成一个叫 `default` 的供应商，原有配置不会丢。

## 第三步：打开本地路由，并把 Codex 打开

双击打开 CC Switch。主界面左上角是绿色的 CC Switch 标题，右边一排小图标：**齿轮**（设置）、向上箭头、柱状图；最右侧是本地路由开关。

1. 点左上角的**齿轮**进入“设置”。顶部标签依次是：通用、**路由**、认证、高级、使用统计、关于。
2. 点**路由**，在“本地路由”卡片里确认状态是“运行中”（默认服务地址 `127.0.0.1:15721`），然后打开三个开关：

   - **路由总开关**：启动本机的路由服务；
   - **在主页面显示本地路由开关**：开启后主页面顶部会显示路由和故障转移开关，方便随时看；
   - **路由启用 → Codex**：让 ChatGPT / Codex 的请求通过本地路由转发。Claude、Gemini 用到时再开。

[![图 2 设置 → 路由：打开路由总开关、主页面显示和 Codex 路由启用](../assets/cc-switch/fig-2-settings-route.svg)](../assets/cc-switch/fig-2-settings-route.svg)

这里容易被绕住的是名字：主页面上的图标是 ChatGPT，但路由开关和配置文件里写的是 **Codex**。原因是 ChatGPT 桌面版和 Codex CLI 共用同一套配置（用户目录下的 `.codex` 文件夹，里面就是 `auth.json` 和 `config.toml`）。所以要让 ChatGPT 走路由，这里勾的是 Codex。

## 第四步：回到主页面，选中 ChatGPT 面板

在设置页左上角点返回箭头回到主页面。顶部是一排应用图标：Claude Code、Claude Desktop、**ChatGPT**、Gemini……，**从左往右数第三个**（ChatGPT 图标，选中时是白色圆角高亮）就是本文要配置的面板。右侧工具区最右边那个橙色圆形“+”是添加供应商。

[![图 3 主页面顶栏：左数第三个 ChatGPT 面板与右上角加号](../assets/cc-switch/fig-3-main-bar.svg)](../assets/cc-switch/fig-3-main-bar.svg)

## 第五步：点“+”，添加供应商

在 ChatGPT 面板右上角点“+”，根据自己的账号或 Key 选择接入方式：

| 手里有什么 | 怎么加 | 要填什么 |
| --- | --- | --- |
| 官方账号（如 ChatGPT 订阅，可选） | 预设 → 账号登录 | 需要登录授权，不用 API Key；走 API Key 或中转站则不用登录 |
| 官方 API 或模型厂商的 Key | 预设 → 模型厂商 | 多数预设只填 API Key |
| 中转站（二手贩子） | 自定义配置 | 名称、API Key、请求地址、模型 |
| 本机跑的模型（Ollama 等） | 预设 → 本地 | 先启动本地服务并下载模型，Key 填占位值 |

下面以**中转站**为例，走一遍自定义配置：

1. **供应商名称**：自己认得出就行，比如对方的名字。
2. **API Key**：中转站发给你的 Key，原样粘贴，不要带空格。
3. **请求地址（`base_url`）**：中转站文档给的地址，例如 `https://www.XXX.xyz`，按它的写法填，不要自己多加路径。
4. **模型名称**：点输入框右侧的**获取模型列表**。CC Switch 会按 OpenAI 兼容的 `/v1/models` 把中转站可用的模型拉下来，在列表里看有没有想用的（例如 `gpt-5.4`、`gpt-6.3-astra`），有就点选；拉取失败或列表里没有，就直接手动填模型名。输入框下方写着“指定使用的模型，将自动更新到 config.toml 中”。
5. **上游格式**（高级选项）：中转站支持 Responses 就保持 `Responses`（原生，可直连）；只给 Chat Completions 就选对应项，这时要靠第三步打开的本地路由做格式转换。
6. 填完点右下角**添加**，回到供应商列表，找到新卡片点**启用**。

[![图 4 添加供应商：填表、获取模型列表并添加](../assets/cc-switch/fig-4-add-provider.svg)](../assets/cc-switch/fig-4-add-provider.svg)

如果启用时提示需要路由服务，回到 设置 → 路由 检查第三步的三个开关是不是都开着。

## 第六步：配置好后，文件里是什么样

启用之后，ChatGPT（Codex）读的是用户目录下 `.codex` 文件夹里的两个文件：`C:\Users\你的用户名\.codex\auth.json` 和 `config.toml`。以接入中转站 `XXX`、模型 `gpt-6.3-astra` 为例，配置好后的内容如下：

`auth.json`（JSON）：

```json
{
  "OPENAI_API_KEY": "......"
}
```

`config.toml`（TOML）：

```toml
model_provider = "XXX"
model = "gpt-6.3-astra"
model_reasoning_effort = "high"
disable_response_storage = true

[model_providers.XXX]
name = "XXX"
base_url = "https://www.XXX.xyz"
wire_api = "responses"
requires_openai_auth = true
```

[![图 5 配置好后的 auth.json 与 config.toml 示例及字段说明](../assets/cc-switch/fig-5-config-files.svg)](../assets/cc-switch/fig-5-config-files.svg)

逐字段说明：

| 字段 | 含义 |
| --- | --- |
| `auth.json` 的 `OPENAI_API_KEY` | 你的 API Key，字段名固定，值是中转站发你的那串 Key |
| `model_provider = "XXX"` | 选用哪家供应商；值要和下面 `[model_providers.XXX]` 的段名一致 |
| `model = "gpt-6.3-astra"` | 实际请求的模型名；在界面里换“模型名称”时这里自动更新 |
| `model_reasoning_effort = "high"` | 思考强度，取 `low` / `medium` / `high`，越高越慢也越耗 token |
| `disable_response_storage = true` | 不让服务端保存响应记录；接第三方接口通常打开，避免对方不支持存储参数 |
| `[model_providers.XXX]` | 这一家供应商的连接参数段 |
| `name = "XXX"` | 供应商显示名 |
| `base_url = "https://www.XXX.xyz"` | 请求地址，中转站给的根地址 |
| `wire_api = "responses"` | 使用的接口协议，Codex 侧固定为 `responses` |
| `requires_openai_auth = true` | 要求携带认证，读取 `auth.json` 里的 Key |

两点提醒：

- `XXX` 是你在 CC Switch 里起的供应商标识，`......` 处是你的真实 Key。这两个文件不要发给别人，也不要提交进 Git。
- 上面的示例是直连形态（`base_url` 直接指向中转站）的写法。如果你开着本地路由并已接管 Codex，`base_url` 可能被改写成 `http://127.0.0.1:15721/v1`，认证项变成占位符，真实 Key 留在 CC Switch 里、由转发时注入。以 CC Switch 实际写入的内容为准，不要手改这两个文件——改界面里的配置即可。

## 第七步：验证是否生效

1. 把 ChatGPT 完全退出（任务栏托盘里也退出），再重新打开；用 Codex CLI 的话，重开一个终端会话。Codex 系在启动时读 `config.toml`，不重开不生效。
2. 发一条消息，确认能正常回复。
3. 回到 CC Switch，在 设置 → 路由 页看当前 Provider 是不是刚启用的那家、总请求数有没有上涨。
4. 改完的生效规则：

| 客户端 | 改完什么时候生效 |
| --- | --- |
| ChatGPT / Codex | 退出并重开应用，或重开终端会话 |
| Claude Code | 即时生效（热重载） |
| Claude Desktop / Gemini CLI / Grok Build | 重启对应客户端 |

## 排错速查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| 启用后没反应，还在用旧模型 | 客户端没重开 | 完全退出 ChatGPT / 重开终端会话 |
| 401 / 403 | Key 填错、带了空格，或认证字段不对 | 重新粘贴 Key；自定义配置里的认证字段保持默认 |
| 404 / 模型不存在 | 模型名不在中转站可用列表里 | 用“获取模型列表”重新选，或核对中转站给的模型名 |
| 提示需要路由服务，或请求连不上 | 路由总开关或 Codex 开关没开；端口被占 | 设置 → 路由 确认“运行中”、Codex 已开；报 `Address already in use` 就换一个 1024–65535 的端口 |
| “获取模型列表”失败或为空 | 中转站没实现 `/v1/models`，或地址写错 | 手动填模型名，核对 `base_url` |
| 关掉 CC Switch 后 ChatGPT 用不了 | 配置还指着本机路由，服务已停 | 重新打开 CC Switch，或把路由启用关掉让其恢复直连 |
| 在 WSL2 里连不上本机路由 | 路由只监听 `127.0.0.1` | 监听地址改 `0.0.0.0`，连接地址填 WSL 能访问的 Windows 主机 IP，防火墙放行端口 |

## 延伸：Claude Code 用 GPT，Codex 用 Claude

这套界面不只服务 ChatGPT 面板。CC Switch 还有两种连接方式，以及反向的用法：

| 模式 | 做什么 | 适合什么时候 |
| --- | --- | --- |
| 直连 | 启用哪个供应商就把哪家的地址和 Key 写进客户端配置，请求不经过 CC Switch | 只用一家，且客户端和上游协议对得上 |
| 路由 | 客户端只连本机 `127.0.0.1:15721`，CC Switch 转发并做格式转换、故障转移、用量记录 | 跨协议（如 Claude Code 用 GPT），或需要换线路 |
| 聚合 | 把多家模型放进同一个模型列表，选哪个就发给哪家；不做故障转移 | 想在一个 `/model` 菜单里切多家模型 |

- **在 Claude Code 里用 GPT 模型**：Claude Code 面板 → “+” → 自定义配置 → 请求地址填网关根地址 → API 格式选 `OpenAI Responses API（需开启路由）` → 认证字段保持默认的 `ANTHROPIC_AUTH_TOKEN` → 填模型映射（至少填默认兜底模型）→ 保存后启用 → 设置 → 路由 里把 Claude 打开 → 重开终端会话，`/model` 里应出现映射的显示名。
- **在 Codex 里用 Claude 模型**：ChatGPT 面板 → “+” → 自定义配置 → 上游格式选 Anthropic Messages，Key 只留在 CC Switch 里由路由注入；若网关限制只能从 Claude Code 使用，再打开“模拟 Claude Code 客户端”。

## 安全与合规

- 中转站是“二手贩子”：你的请求内容、Key 都会经过对方服务器，模型来源、数据留存和计费都以对方为准。主力 Key 不要交给来源不明的中转站，重要代码也别走不可信线路。
- 用 ChatGPT 订阅的 OAuth 凭据给其他客户端使用，可能违反 OpenAI 的服务条款，也存在风控风险，自行权衡。
- 只从官网和 GitHub Releases 下载 CC Switch；用量看板里的金额是本地估算，不等于实际账单。

## 一页速查

1. 微软商店搜“ChatGPT”，安装（先别登录，关掉窗口）。
2. 打开 `https://ccswitch.io/zh/`，按自己的系统下载 CC Switch。
3. 左上角齿轮 → 设置 → 路由：开**路由总开关**、**在主页面显示本地路由开关**、**路由启用里的 Codex**。
4. 回主页面，点图标栏左数第三个（ChatGPT 面板）。
5. 点右上角“+”：选预设或**自定义配置**，填名称、API Key、请求地址、模型；点**获取模型列表**确认模型，再点**添加**。
6. 回列表点**启用**，彻底重开 ChatGPT；配置写入 `~/.codex/auth.json` 与 `config.toml`，路由页请求数上涨即生效。
