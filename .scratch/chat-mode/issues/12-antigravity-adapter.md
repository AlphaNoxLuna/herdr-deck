# 12：Antigravity 适配

**构建内容：** Antigravity 的 **Agent** 在 **Chat Mode** 下达到和 Claude、Codex 同等程度的体验。桥用 `agy acp`（ACP 协议）驱动它：会话的新建和加载、流式回复、工具卡、审批卡、切换模型、模式切换、命令列表。

规格见 [spec.md](../spec.md)，术语见仓库根目录的 CONTEXT.md。

**阻塞依赖：** 03（工具调用与过程渲染）、04（审批卡、提问卡与权限模式）、05（同家 Model Switch 与 effort）、07（历史与 resume）

**状态：** done

- [ ] 用 `session/new` 和 `session/load` 新建、加载会话，用 `session/prompt` 发消息，用 `session/cancel` 中断；适配器在 Node 下有测试
- [ ] `session/request_permission` 显示为审批卡；模型用 `session/set_model`（或 `session/set_config_option`）切换
- [ ] 权限模式显示 ACP 会话上报的模式；`/` 菜单的命令来自 `available_commands_update`
- [ ] 按会话声明的能力决定是否支持图片，不支持时图片按钮置灰
- [ ] 核实 ACP 模式下是否仍然写 transcript.jsonl，并据此决定历史从哪里来；结论记在本单 `## Comments` 里
- [ ] 占用检测用 presence lock；桥用 OSC 7501 报告 `app` 为 antigravity
- [ ] 所有用户可见文字有 7 种语言的翻译；`herdr-app check` 通过；`npm run test:herdr` 全绿

## Comments

### ACP 模式下的 transcript 与历史来源（12 实现时核实：agy 1.5.30，本机与 mac-mini）

**结论：`agy acp` 仍然写 transcript，历史从 transcript 读，和 Claude 同一套分页机制。**

- `agy acp` 的 session id 就是 `~/.gemini/antigravity-cli/brain/<cid>/` 的 cid。`session/new` 后 brain 目录立即出现；第一次 `session/prompt` 之后 `brain/<cid>/.system_generated/logs/transcript.jsonl` 开始写，格式与 TUI 完全一样（`USER_INPUT` / `PLANNER_RESPONSE` / `GENERIC` / `SYSTEM_MESSAGE`，工具参数的每个值写成 JSON 字符串，结果按顺序跟在调用后面）。本机经桥跑的会话、mac-mini 上的会话都实测写入；没发过消息的会话（例如 `/clear` 后什么都没说）只有 brain 目录、没有 transcript。
- 历史因此走 `lib/history.js` 的 `HISTORY_SH`（新增 antigravity 分支：只留 USER_INPUT/PLANNER_RESPONSE/GENERIC 行；**页首若是结果行就把页起点后移**，让这些结果和它们的调用落在同一页，解决 07 说的"页边界配对会断"），`lib/agytools.js` 的 `agyHistoryItems` 把条目画成和实时一样的卡片。
- 不用 `session/load` 的回放当历史：它不分页（一次全来），而且内容只有本次 ACP 会话能看到的形状；transcript 可分页、远端只传一页。
- 接管已有会话用 `session/resume`（实测：不回放，返回 `models/modes/configOptions`），agy 不支持 resume 时才退回 `session/load`，回放期间的 `session/update` 一律丢弃（按"不是当前打开的 session 就不显示"处理）。
- **resume 和 load 之后模型都回到默认的 `gemini-4-neon-high`**（实测：resume 后的回答由 neon-high 给出）。适配器读 transcript 最后一条 `PLANNER_RESPONSE.model`（如 `gemini-4-carbon-low`），拆成家族 + 档位后用 `session/set_config_option` 切回；本机和 app 内实测接管后芯片显示 Gemini 4 Carbon / low，回答记得上一轮。

### 占用检测

- 按 notes 所说，`agy acp` 不拿 `presence/<cid>.lock`，只开 `conversations/<cid>.db`；TUI 两个都开。`lib/takeover.js` 两个都查。
- **新发现：Antigravity 桌面 app 的 language_server（`--subclient_type hub`）以只读方式打开了每一个 antigravity-cli 会话的 `.db`**（本机 70 个 fd，模式 `r`）。原来"有进程开着 db 就算占用"会让桌面 app 开着时所有会话都无法接管。现在只算**以写方式打开**的进程（lsof `-F pa` 的 `a` 为 `w`/`u`；Linux 无 lsof 时看 `/proc/<pid>/fdinfo` 的 flags）。实测 `agy acp` 是 `u`，hub 是 `r`。Linux 分支没有机器可测。
- 本机 app 内实测：对已在聊天里打开的会话再接管，被拒绝并提示"这个会话正在一个聊天（deck12-test / Antigravity）里打开"。

### 审批（mac-mini，`toolPermission` 临时改成 `strict`，测完已改回 `always-proceed`）

- `strict` 下读文件、命令、编辑都会发 `session/request_permission`，模式（accept-edits、auto）挡不住；options 只有 `{optionId:"allow",kind:"allow_once"}` 和 `{optionId:"deny",kind:"reject_once"}`，没有 allow_always。请求的 id 是字符串（`"1"`），`toolCall` 就是完整的 tool_call（含 `name`、`args`、编辑的 `content` diff）。
- 被拒的编辑：`tool_call_update` 变 `failed`，`rawOutput` 是 "permission check failed for write_file …"，这一轮照常 `end_turn`。
- 所以"总是允许"由桥自己记：同一命令（工具名 + 命令/路径）或任意编辑（卡片显示"本会话允许所有编辑"）在本会话内再来时自动回 allow，不再出卡；`/clear` 后清空。agy 若提供 allow_always 就直接用它。
- 拒绝 = 回 reject_once 再发 `session/cancel`，和 Claude 一样这一轮停下等人。

**结案（2026-12-14）**：已在集成分支 `feat/chat-mode` 实现，合并提交 `0231416`；review-diff 修复合并于 `bd374e8`。Antigravity 的 Subtask 卡在 review 修复里补上（ACP 拿不到子对话，卡片不显示"进入"）。未验证：真实点击；Linux 无 lsof 时的 `/proc` 分支。
