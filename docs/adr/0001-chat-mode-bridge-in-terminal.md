# Chat Mode 在 Agent 的宿主终端里运行桥进程

Chat Mode 要为 Claude Code、Codex、Antigravity 提供逐字流式、真正的审批卡和运行中切换模型，本机和远端机器都要能用，并且 Agent 要保留 Deck 的全部功能（Agent 列表、Board、Agent 面板、状态点、"Needs you"）。Herdr 的 mod API 不能流式读写子进程的 stdin/stdout，而 Herdr 只把"程序用 OSC 7501 报告状态"的终端当作 Agent。所以 Chat Mode 下，Agent 的宿主终端里运行 Deck 自带的 Node 桥进程：桥用各家的结构化协议驱动 CLI（`claude -p` stream-json、`codex app-server`、`agy acp`），用 OSC 7501 报告状态和 Agent 的 `app`，并通过本地 socket（远端经 `ssh -L`）为聊天窗格服务。聊天窗格从宿主终端旁拆分出来并最大化，盖在终端上面。

## 考虑过的方案

- **镜像 TUI**（herdr-over9k 的做法）：CLI 留在终端里跑，渲染它的会话文件，往 PTY 敲字。否决，因为没有逐字流式，审批要靠抓屏幕，切模型要靠各家 TUI 的斜杠命令。
- **Agent 脱离终端、无头运行**：否决，因为 Herdr 不会把它当 Agent，Deck 所有基于 `agents()` 的功能都看不到它。
- **桥用 Python 或编译好的二进制**：选了 Node，这样 `mods/deck/lib/` 里的协议解析代码可以共用，并在 Node 下测试。没有 Node 的机器，其上的 Agent 留在 CLI Mode。

## 后续影响

- 切换运行中 Agent 的交互模式需要结束进程并恢复会话。因此，Deck 只在新建 Agent 时读取模式设置。已有 Agent 保持原模式，终端命令始终使用 CLI Mode。
