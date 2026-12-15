# 02：曳光弹：本机 Claude 聊天跑通

**构建内容：** 用户在命令面板里执行"新建 Claude 聊天"，Deck 在当前标签起一个宿主终端运行桥进程，再从它旁边拆出聊天窗格并最大化，盖在终端上面。用户在输入框里发一条消息，看到 Claude 的回复逐字流出。这个 **Agent** 和 **CLI Mode** 的 Agent 一样，出现在左栏 Agent 列表、Board 和标签状态点里。本单打通整条链路：新的独立 mod 包、Node 桥、最小的 Claude 适配、最小的聊天窗格。

规格见 [spec.md](../spec.md)，术语见仓库根目录的 CONTEXT.md。

**阻塞依赖：** 无，可立即开始。

**状态：** done

- [ ] 新包按现有独立 mod 的惯例建好：RECIPE、预览图、各语言词典，复制来的帮助文件登记进复制一致性测试；安装脚本会装上它
- [ ] 桥只依赖 Node 22 及以上版本的内置模块，用 stream-json 双向驱动 `claude -p`：开启部分消息、用户消息回显，审批走 stdio 通道
- [ ] 桥只监听 127.0.0.1 上的随机端口；连接方第一行必须出示随机 token，否则断开
- [ ] 桥用 OSC 7501 报告 working / idle 和 `app`，Herdr 把宿主终端认作 Claude Agent，状态点随回合变化
- [ ] 发一条消息，回复逐字出现；回复结束后 Agent 回到 idle
- [ ] 关闭聊天窗格会结束 Agent，并关闭宿主终端
- [ ] Herdr 重启后聊天窗格自动重连，桥按事件序号补发，内容不丢
- [ ] 核实后在本单 `## Comments` 里记下：OSC 7501 的确切格式；`claude -p` 的控制请求（`set_model`、`apply_flag_settings`、`set_permission_mode`、`interrupt`、`can_use_tool`）在当前 CLI 版本上的形状
- [ ] 所有用户可见文字有 7 种语言的翻译；`herdr-app check` 通过；`npm run test:herdr` 全绿

## Comments

### OSC 7501 与 `claude -p` 控制请求（02 实现时核实：Claude Code 2.1.346、herdr-app 0.1.21、hc 0.1.23）

详细实测和样本见 `.deck-chat-wt/notes/herdr-claude.md`（A4、B2）与 `notes/samples/claude-*.ndjson`。

**OSC 7501**（实现：`packages/deck-chat/mods/deck-chat/lib/terminal.js` 的 `osc7501()`）

- 格式：`ESC ] 7501 ; state=<state>:app=<app>[:kind=<kind>] BEL`（ST 结尾也行）。键值对用**冒号**分隔，顺序无关；用分号分隔的会被忽略；夹带 core 不认的键（如 `title=`、`progress=` 和 `msg=` 一起）**整条被丢**。只发 `state`、`app`、`kind`。
- `state`：`idle` | `working` | `blocked`。`done` 不用报：报 `idle` 后用户没在看时 Herdr 自己显示成 done。`kind` 只在 `blocked` 时带：`permission` | `question`（core 还认 `auth`）。
- `app=claude-code` 就够：Herdr 显示 Claude Code 的图标和名字，Deck 的 `kindOf` 认成 `claude`。本单在运行中的 app 里实测：宿主终端在 `herdr-app ls` 里是 `app: "claude-code"`；一轮进行中 `hc get` 的 status 是 `working`，结束回 `idle`，Herdr 弹出 "Claude Code finished"，标签和 space 的状态点跟着变。

**控制请求**（桥 → CLI 写 stdin；CLI 的回答在 stdout）

- 发：`{"type":"control_request","request_id":"<桥自编>","request":{…}}`
- 回：`{"type":"control_response","response":{"subtype":"success"|"error","request_id":"<同一个>","response"?:{…},"error"?:"…","error_code"?:"…"}}`。桥里的配对见 `lib/claude.js` 的 `control()`（返回 Promise，error 时 reject）。
- `{"subtype":"interrupt"}` → `{"still_queued":[]}`（空闲时发也成功）。工具运行中中断：随后一条 `tool_result`、一条内容为 `[Request interrupted by user for tool use]` 的 `user` 消息（不是回显，不是用户发言）、`result` 为 `subtype:"error_during_execution"`、`terminal_reason:"aborted_tools"`。有审批在等时先来 `{"type":"control_cancel_request","request_id":"<那个审批的 id>"}`。
- `{"subtype":"set_model","model":"haiku"}` → `{"model":"claude-haiku-5-5"}`；别名或完整 id 都行；**不带 `model` = 恢复默认模型**。会话开始后它会在 stdout 回显一条 `type:"user"`、`isReplay:true`、带 `local_command_run:{command:"model",…}` 的 `<local-command-stdout>…` 消息，要过滤（`lib/claude.js` 已按 `local_command_run` 过滤）；2.1.346 上第一条消息之前发则没见到回显。只影响本会话。
- `{"subtype":"apply_flag_settings","settings":{"effortLevel":"low"}}` → `success`，没有 `response`。要确认用 `{"subtype":"get_settings"}` → `response.applied.effort`（同处 `applied.model` 是当前模型）。
- `{"subtype":"set_permission_mode","mode":"acceptEdits"}` → `{"mode":"acceptEdits"}`，随后一条 `{"type":"system","subtype":"status","status":null,"permissionMode":"acceptEdits"}`。`default`、`acceptEdits`、`plan`、`auto`、`dontAsk` 可用；`bypassPermissions` 要求启动时带 `--allow-dangerously-skip-permissions`，否则 `{"subtype":"error","error":"Cannot set permission mode to bypassPermissions because the session was not launched with --dangerously-skip-permissions","error_code":"bypass_not_launched"}`。
- `{"subtype":"list_models"}` → `{"models":[{value, resolvedModel, displayName, description, supportsEffort, supportedEffortLevels, supportsAdaptiveThinking, supportsAutoMode, supportsThinkingOff, overflow?}…]}`（本机 14 个）。
- 不认识的 subtype → `{"subtype":"error","error":"Unsupported control request subtype: <x>","error_code":"unsupported_request"}`。

**`can_use_tool`**（CLI → 桥，审批走 stdio，`--permission-prompt-tool stdio`）

```json
{"type":"control_request","request_id":"<CLI 的 uuid>","request":{"subtype":"can_use_tool","tool_name":"Bash","display_name":"Bash",
 "input":{"command":"…","description":"…"},"description":"…",
 "permission_suggestions":[{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"…"}],"behavior":"allow","destination":"localSettings"},
                           {"type":"addDirectories",…},{"type":"setMode","mode":"acceptEdits","destination":"session"}],
 "blocked_path":"…","tool_use_id":"toolu_…"}}
```

- 回答：允许一次 `{"behavior":"allow","updatedInput":<原 input>}`；拒绝 `{"behavior":"deny","message":"…"}`；总是允许 `{"behavior":"allow","updatedInput":<原 input>,"updatedPermissions":[<只挑 type:"addRules" 的建议，要只在本会话生效就把 destination 改成 "session">]}`（原样送回全部建议会写 `.claude/settings.local.json` **并**切到 acceptEdits）。都包在 `{"type":"control_response","response":{"subtype":"success","request_id":"<同上>","response":<回答>}}` 里。
- `AskUserQuestion`（`input.questions[]`，回答在 `updatedInput.answers`，键是问题文字）和 `ExitPlanMode`（`input.plan`、`input.planFilePath`，没写方案文件时只有 `allowedPrompts`）也走 `can_use_tool`，带 `requires_user_interaction:true`。
- 本单的处理：桥一律回 `deny`（message 说明聊天还不能请求审批），宿主终端日志写一行 `refused <tool>: this chat can't ask for approval yet`；CLI 发来的其他控制请求回 error，免得 CLI 干等。2.1.346 实测：让 haiku 跑 `date > when.txt`，被拒、文件没写、模型回 "refused"。审批卡是 04 的事，替换 `lib/claude.js` 里的 `requested()` 即可。

**结案（2026-12-14）**：已在集成分支 `feat/chat-mode` 实现，合并提交 `999a273`；review-diff 修复合并于 `bd374e8`。未验证：在 app 输入框里真实打字（computer-use 授权未批准，改用同协议的临时客户端）；真实重启 Herdr 后的重连（热重载补发、新窗格从 #1 补发已验证）。
