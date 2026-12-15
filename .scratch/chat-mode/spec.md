# Spec：Chat Mode

术语以 [CONTEXT.md](../../CONTEXT.md) 为准，路线选择见 [ADR 0001](../../docs/adr/0001-chat-mode-bridge-in-terminal.md)。

## 背景

Deck 中间栏现在只显示终端：Claude Code、Codex、Antigravity 都以原生 TUI 运行（**CLI Mode**）。本功能新增 **Chat Mode**：Agent 的对话以消息列表加输入框的聊天窗格呈现，支持逐字流式、审批卡、提问卡，并能在聊天过程中做 **Model Switch**（包括跨家切换）。

参考实现：

- orca（本地 `/Users/noxluna/Project/AI/orca`）：结构化协议适配（Codex `app-server`、ACP）、跨家切换的时机、按 Agent 种类的 Chat | CLI 设置。
- cockpit（`github.com/quaresc/cockpit`，`herdr/tui/agents/src/session.rs`）：不经 Agent SDK、直接收发 `claude -p` stream-json 的 Claude 驱动，包括 control request 的用法。
- herdr-over9k（`github.com/herunan/herdr-over9k`，`over9k/mods/over9k-chat/chat-mode.js`）：在 Herdr 里把 mod 窗格拆分到终端旁并最大化的做法；剪贴板图片读取。

## 目标

- Claude Code、Codex、Antigravity 都能以 **Chat Mode** 运行，本机和远端机器都能用。
- **Chat Mode** 下的 **Agent** 保留 Deck 全部功能：左栏 Agent 列表、Board 卡片、右栏 Agent 面板（用量、上下文）、标签状态点、"Needs you" 提醒、「换个 Agent 接着做」。
- 聊天中可切换模型和推理强度（effort），可跨家切换。
- 会话与 CLI 双向互通：只用 CLI 自己的会话文件，聊天里开的会话能在终端里 `--resume`，反之亦然。
- 登录沿用各家 CLI 自己的订阅登录，不使用 API key。

## 不做

- 单个 Agent 的模式切换按钮。模式只由 Deck 设置按 Agent 种类决定。
- 用户自定义 CLI 条目（`lib/entries.js` 的自定义条目）进入 **Chat Mode**。
- 往正在进行的一轮里插话（steering）、编辑或回退历史消息、从某条消息分叉。
- 改动 **CLI Mode** 下「换个 Agent 接着做」的行为。
- **Helper** 的 **Chat Mode**。

## 用户可见行为

### 模式设置

- Deck 设置里，Claude、Codex、Antigravity 各有一个 **Interaction Mode** 选项：CLI 或 Chat，默认 CLI。
- 所有启动入口都按设置选模式：左栏新建、Board、「换个 Agent 接着做」。
- 改设置后，该种类所有运行中的 **Agent** 都转换到新模式：
  - 空闲的立刻转换。
  - 正在跑或在等审批、等回答的，在当前这一轮结束后转换，期间在 Agent 列表和窗格头部显示"待切换"标记。
  - 转换等于结束当前进程，在新模式里 resume 同一个会话。
- 某台机器上找不到 Node（≥ 22）时，那台机器上的 Agent 留在 **CLI Mode**，并提示原因。

### 聊天窗格

- 聊天窗格从 **Agent** 的宿主终端旁拆分出来并最大化，盖在终端上面；宿主终端里显示桥进程的简单日志。
- 关闭聊天窗格就结束这个 **Agent**，宿主终端一并关闭。
- 打开已有会话（例如从 **CLI Mode** 转过来的）时，显示该会话文件的全部历史：先加载最近 100 条，向上滚动再加载更早的；`/clear` 和上下文压缩处各插一条分隔线（"上下文已清空"、"已压缩"）。

### 消息渲染

- Markdown 正文，逐字流式输出。
- 代码块用只读编辑器做语法高亮（Herdr 的 `TextView.markdown` 不高亮代码）。
- thinking 默认折叠。
- 工具调用显示为可折叠卡片：命令卡显示命令和输出，文件改动卡显示 diff，其余工具显示名称、摘要和结果。
- todo 和 plan 显示为列表。
- 审批卡：允许 / 拒绝 / 总是允许，直接在卡片上作答；答过的卡片保留为记录。
- 提问卡：Agent 主动提问时（Claude 的 AskUserQuestion、退出计划模式时的方案审批，以及 Codex、ACP 里对应的请求）显示，列出选项并另加"其他"可以自己写；按数字键直接选。
- **Subtask** 显示为卡片：上面是任务描述，展开看最终结果。卡片上有"进入"按钮，点击后在当前聊天窗格里显示该 **Subtask** 的完整子对话，顶部出现"← 返回主对话"；子对话只读，**Subtask** 还在跑时实时更新。协议拿不到子对话内容的 Agent，不显示"进入"按钮。

### 输入框

- 多行输入，Enter 发送，Shift+Enter 换行。
- Agent 运行中可继续发送，消息进入队列，在当前一轮结束后依次发出；队列中的消息显示在输入框上方。
- 停止按钮中断当前一轮。
- `/` 菜单列出：
  - Agent 自己上报的命令，原样透传。
  - Deck 接管的命令：`/model` 和 `/effort` 打开对应选择器；`/clear` 在同一聊天窗格里开一个新会话，并插一条分隔线。
- `@` 提及文件：列表来自 Agent 所在机器上的 `git ls-files`，不是 git 仓库时改为遍历目录。
- 图片有三种来源：粘贴（macOS 用 osascript 从剪贴板读取图片）、拖拽、点回形针选文件。图片作为图片内容块经桥发出，远端也不需要先复制文件。Agent 不支持图片输入时，回形针按钮置灰，粘贴和拖拽给出提示。
- 输入框旁边有三个选择器：
  - **模型**：三家的模型按家分组列在一起。
  - **effort**：当前这家支持的推理强度。
  - **权限模式**：显示各家自己的模式。Claude 为 default / acceptEdits / plan / bypassPermissions；Codex 用它自己的审批与沙箱预设；Antigravity 用 ACP 会话上报的模式。

### Model Switch

- 在模型或 effort 选择器里选了新值，只是预定，选择器上标"下一条起生效"。发送前改回原来的值，等于没切。
- **同一家内**：从下一条消息起生效；Agent 正在跑时，等当前这一轮结束后再生效。
- **跨家**：在发送下一条消息时触发交接：
  1. 等旧 **Agent** 跑完当前这一轮。
  2. 生成 **Handoff Packet**：用户这条消息填进"用户首条指令"，**Workspace Snapshot** 在发送这一刻采集。
  3. 在同一个标签里用新家启动新 **Agent**，以 **Handoff Packet** 作为它的第一条消息。
  4. 结束旧 **Agent**。
  5. 同一个聊天窗格改为连接新 **Agent**：上方旧历史保留只读，中间插一条分隔线"已转交给 Codex · gpt-5"。

### 会话互通

- **Chat Mode** resume 某个会话前，先检查是否已有别的进程开着它（例如在另一个终端里手动跑了 `claude --resume`）。有就拒绝接管，并指出占用它的终端。

## 架构

### 总体形态

```
宿主终端（Herdr 终端，keep）               聊天窗格（deck-chat mod 窗格，盖在宿主终端上）
└─ node bridge.mjs  ──TCP 127.0.0.1:随机端口，NDJSON，token── net.connect（远端经 ssh -L）
   ├─ 子进程：claude -p … / codex app-server / agy acp（stdio）
   ├─ 向宿主终端输出 OSC 7501 状态（working / blocked / idle）和 app
   └─ 事件缓冲，供聊天窗格重连后补发
```

- 代码放在新包 `packages/deck-chat/`，结构与 `packages/deck-git`、`packages/deck-browser` 一致：`mods/deck-chat/`、`RECIPE.md`、`preview.png`、`tests/`。它需要的 deck 帮助代码按惯例复制一份，并登记进 `herdr/tests/copies.test.mjs`；各语言词典放在 `mods/deck-chat/lib/` 下。
- 桥进程是一个 Node（≥ 22）脚本，只依赖 Node 内置模块，不依赖 npm 包。各家协议的适配代码是纯 JS，放在 `mods/deck-chat/lib/`，在 Node 下测试，并由桥使用。
- Herdr 的 mod API 不能流式读写子进程的 stdio（`exec` 只能一次性跑完），所以 mod 不直接拉起 CLI，而是通过 TCP 连接桥。这与浏览器标签的做法相同（`herdr/mods/deck/browser.js`、`lib/browser.js`：先起独立进程，远端再起 `ssh -N -L` 隧道，然后连接本地端口）。

### 桥

- 由宿主终端运行，进程归 Herdr core 保管，所以 Herdr 应用重启后桥仍在，聊天窗格重新连接即可。
- 只监听 127.0.0.1 上的随机端口。启动时生成随机 token，连接方的第一行必须出示 token，否则断开。端口和 token 交给聊天窗格保存在窗格 props 里，随标签一起保存。
- 用 OSC 7501 向宿主终端报告状态：一轮进行中报 `working`；有待答的审批或提问时报 `blocked`；空闲时报 `idle`。`app` 报对应的 Agent 名（如 `claude-code`、`codex`），让 Herdr 和 Deck 按正常 Agent 识别它。
- 给每个事件编序号，缓冲当前会话的事件。聊天窗格（重新）连接时带上已收到的最大序号，桥从下一条开始补发。

### 各家协议

| Agent | 子进程 | 发消息 | 切模型 / effort | 审批与提问 | 中断 | resume |
|---|---|---|---|---|---|---|
| Claude | `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --replay-user-messages --permission-prompt-tool stdio` | stdin 写 user 消息 | control request `set_model`；effort 用 `apply_flag_settings` | `can_use_tool` control request，回 `control_response` | control request `interrupt` | `--resume <id>`；新会话用 `--session-id <uuid>` |
| Codex | `codex app-server`（JSON-RPC） | `turn/start` | 每轮在 `turn/start` 里带上 model 和 effort | app-server 的审批请求 | `turn/interrupt` | `thread/resume` |
| Antigravity | `agy acp` | `session/prompt` | `session/set_model`（或 `session/set_config_option`） | `session/request_permission` | `session/cancel` | `session/load` |

协议细节以已安装 CLI 的实际行为为准（本机现为 Claude Code 2.1.345、codex-cli 0.177.4）。Codex 可用 `codex app-server generate-json-schema` 生成协议定义。

### 桥与聊天窗格之间

传输是 NDJSON over TCP。各家协议由 `lib/` 中的适配器归一成同一套聊天事件，聊天窗格只认这一套。下面是事件和命令的草图，实现时可以调整：

- 桥发给聊天窗格的事件：
  - 会话与轮次：会话开始（session id、家、模型、可选模型、effort 档位、权限模式、命令列表、是否支持图片），一轮开始，一轮结束（用量）。
  - 内容：文本增量与完结、thinking 增量与完结；工具调用开始与结果（类型：命令、文件改动、读取、其他，带 diff 或输出）；todo 与 plan 更新。
  - 待答：审批请求与已答，提问请求与已答。
  - **Subtask**：开始、子事件、结束。
  - 其他：上下文边界（清空、压缩）、状态、错误。
- 聊天窗格发给桥的命令：
  - 发送：文本、图片、本次的 model / effort / 权限模式。桥在把这条消息交给 CLI 之前，先应用预定的设置。
  - 回答审批或提问；中断；`/clear`；结束。

### 聊天窗格

- 复用 deck 现有代码：`TextareaState` 和 `Textarea`（参考 `kit.js` 的 `Field`）；`TextView.markdown` 和只读 `EditorState`（参考 `preview.js`）；`Popup` 做选择器。
- 图片要先复制到 `appHome()` 下才能用 `image()` 显示（参考 `preview.js`）。`Textarea` 的 `paste_other` 事件拿不到图片数据，所以粘贴图片时用 osascript 从剪贴板读取。
- 消息列表：可变高度的 `list` 没有滚动句柄，没法自动滚到底，所以用 `overflow_y_scroll` 配合 `ScrollHandle.scroll_to_item`，或者用 `v_virtual_list`。
- 历史从 CLI 会话文件读取。`lib/handoff.js` 的 `parseSessionLog` 是为交接写的：它只保留最新 **Context Boundary** 之后的内容，也只保留部分工具。聊天窗格需要另写一个保留全部轮次和工具调用、支持分页的解析器，可以借用它对三家日志格式的处理。会话文件的位置沿用 `lib/collect.js` 的查找规则。

### 与 Deck 其余部分的衔接

- 模式设置存在共享键 `deck.chat.modes`（`{ claude, codex, antigravity }`，取值为 `'cli'` 或 `'chat'`）里，由 Deck 设置页修改。
- 启动入口在 **Chat Mode** 下的做法：用 `hc run --keep --label herdr.space=… --label herdr.tab=…`，或用带 argv 的 `tab.new`，在目标标签里起运行桥的宿主终端；再用 `pane.split {mod: 'deck-chat', props}` 拆出聊天窗格，然后 `pane.zoom`。
- 跨家 **Model Switch** 复用 `lib/handoff.js` 中生成 **Handoff Packet** 的逻辑（deck-chat 里放一份副本，登记进 `copies.test.mjs`）。

## 约束

- 所有用户可见文字都通过 `tr()` 或 `Field()` 输出，`lib/` 下 7 种语言的词典都要有对应条目（`tests/i18n.test.mjs` 会检查）。
- 计时器、`exec`、写文件、写共享键之前，都要用 `checking()` 拦住。
- 不在模块顶层产生副作用。
- 隐藏的窗格副本仍在运行，在 `window()?.visible === false` 时跳过不必要的工作。
- 解析与格式化代码放在 `lib/`，配 Node 测试；GPUI 视图用 `herdr-app check` 和实际运行的 app 验证。
- 颜色一律取自 `palette()`。

## 交付顺序

每一片都能单独跑起来、单独验收。

0. **视觉原型**：在 `../herdr-spike` 里做聊天窗格原型，包括消息流、工具卡、审批卡、提问卡、**Subtask** 卡和进入后的子对话视图、模型 / effort / 权限选择器、输入框（含队列、`/` 菜单、`@` 提及、图片）。用户确认长相后，才开始第 1 片。
1. **Claude，本机**：桥、聊天窗格、上文"用户可见行为"里除跨家切换以外的全部内容。这一片先用一条命令面板命令（例如"新建 Claude 聊天"）作为启动入口。验收：
   - 新 Agent 出现在 Agent 列表、Board、Agent 面板里，状态点和 "Needs you" 都正确。
   - 能用 `claude --resume <id>` 在终端里打开同一个会话。
   - Herdr 重启后，聊天窗格自动重连，内容不丢。
   - token 不对的连接会被拒绝。
   - 会话被别的进程占用时，拒绝接管。
2. **远端机器**：经 `ssh -L` 连接桥；在 mac-mini、company 上跑通；没有 Node 的机器退回 **CLI Mode** 并给出提示。
3. **Codex**：`codex app-server` 适配器。
4. **Antigravity**：`agy acp` 适配器。
5. **跨家 Model Switch**。
6. **设置开关与转换**：Deck 设置页、所有启动入口按设置选模式、运行中 Agent 的转换和"待切换"标记。

## 实现时要先核实的事

1. OSC 7501 的确切格式：状态和 `app` 怎么写；`app` 是否足以让 Deck 的 `kindOf` 和 Herdr 的程序图标认出它。
2. 宿主终端在远端是否能找到 `node`。非登录 shell 的 PATH 里没有 node（mac-mini、company 都是如此），要确认 Herdr 起终端用的环境。
3. 怎么把桥脚本放到远端机器上，以及按版本缓存。`writeTextFile` 不支持 `on`，只能写本机，候选做法是 `exec` 加 base64 分块写入，或经 `exec` 调用 `scp`。
4. Deck 的用量采集器按宿主终端的进程找会话日志：Claude 用 `sessions/<pid>.json`，Codex 用 `lsof`，Antigravity 用 presence lock。宿主终端的程序变成桥以后，CLI 是它的子进程，采集器要能跟到子进程。另外要确认 `claude -p` 是否还写 `sessions/<pid>.json`。
5. `claude -p` stream-json 的 control request（`set_model`、`apply_flag_settings`、`set_permission_mode`、`interrupt`、`can_use_tool`）在 2.1.345 上的确切形状；**Subtask** 消息是否带 `parent_tool_use_id`。
6. Codex app-server 和 `agy acp` 有没有暴露 **Subtask** 的子对话、是否支持图片输入、用什么方式列出模型。
7. `agy acp` 模式下是否仍然写 `brain/<cid>/.system_generated/logs/transcript.jsonl`。历史显示和用量采集都依赖它。
8. 怎么判断会话已被占用：Claude 扫描 `ps` 里的 `--resume <id>`、`--session-id <id>`，并看会话文件最近是否被写过；Codex 判断 thread 归属；Antigravity 看 `presence/<cid>.lock`。
