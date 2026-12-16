# Herdr Deck

Herdr 桌面终端管理器上的三栏布局与扩展模块，用于多机并行监控和交接编码 Agent。

## 领域语言

**Space**：
绑定到本机或某台远端 SSH 机器的目录工作空间，容纳多个终端或预览标签页。
_避免_：Workspace、Project、Window

**Agent**：
运行在某个终端内的编码代理进程（如 Claude Code、Codex、Antigravity 或自定义 CLI），由其宿主终端的地址唯一标识，以某种 **Interaction Mode** 呈现。
_避免_：Bot、Worker、Session

**Interaction Mode**：
**Agent** 呈现给用户、接收用户输入的方式，取值为 **CLI Mode** 或 **Chat Mode**。
_避免_：View Mode、UI Mode

**CLI Mode**：
**Agent** 以自身原生终端界面运行、用户直接在终端窗格里与之交互的 **Interaction Mode**。
_避免_：Terminal Mode、TUI Mode

**Chat Mode**：
**Agent** 的对话以消息列表加输入框的聊天窗格呈现、用户在其中发消息、切模型、答审批的 **Interaction Mode**。
_避免_：Chat View、Native Chat、GUI Mode

**Model Switch**：
在 **Chat Mode** 下为 **Agent** 预定新的模型与推理强度、从下一条消息起生效的操作；目标模型属于另一家时，以一次带 **Handoff Packet** 的交接完成。
_避免_：Model Change、Harness Switch

**Helper**：
由某个父 **Agent** 派生的子代理进程，在列表中归属于父 **Agent** 之下，不单独发起交接。
_避免_：Subagent、Child Agent

**Subtask**：
由 **Agent** 在自身进程内派出、拥有独立子对话的子任务（如 Claude 的 Task 工具），不占终端，区别于 **Helper**。
_避免_：Subagent、Sidechain

**Process Group**：
**Chat Mode** 里同一 **Agent** 连续的思考与工具调用（不含文件改动和 **Subtask**）合成的一行摘要。
_避免_：Tool Group、Activity、Steps Block

### Agent 交接

**Handoff Packet**：
发起「换个 Agent 接着做」或跨家 **Model Switch** 时传给目标 **Agent** 的首条上下文文本，包含固定英文协议外壳、**Workspace Snapshot**、精选 **Handoff Item**、未入选条目的 **Handoff Archive** 索引与用户首条指令。
_避免_：Handoff Prompt、Context Dump

**Handoff Item**：
从源 **Agent** 会话日志净化提取出的一条最小上下文单元（用户输入、助手回复、命令及退出码与尾输出、文件编辑摘要、计划、报错、压缩摘要、等待批准动作或 **Prior Handoff**），不含 `CLAUDE.md`、`AGENTS.md`、hook 或框架注入噪声。
_避免_：Log Entry、Transcript Line、Event

**Context Boundary**：
会话中清屏（`/clear`）或上下文压缩所划出的截断点；交接只采集最新 **Context Boundary** 之后的 **Handoff Item**（压缩场景保留 1 条压缩摘要作为起点）。
_避免_：Reset Point、Cutoff

**Handoff Archive**：
当存在未入选 **Handoff Item** 或正文超长度上限时，写入目标机器临时目录的净化后编号 Markdown 文件（`#01..#NN`），供目标 **Agent** 按 **Handoff Packet** 中的行号索引按需回查，替代读取原始 JSONL 日志。
_避免_：Spill File、Transcript Backup

**Workspace Snapshot**：
交接发起瞬间在目标目录采集的精简实时 Git 状态（`status --short`、`diff --stat` 与最近提交），作为目录当前真相随 **Handoff Packet** 附带。
_避免_：Git Summary、Repo State

**Prior Handoff**：
多跳交接（A → B → C）时，对源日志中已有 `<herdr-handoff>` 协议块折叠出的轻量引用条目，仅保留来源元信息与前序 **Handoff Archive** 路径，防止历史嵌套膨胀。
_避免_：Nested Handoff、Parent Context
