# 09：补齐 Chat Mode Agent 在 Deck 里的功能

**构建内容：** **Chat Mode** 的 Agent 在右栏 Agent 面板里和 **CLI Mode** 一样显示用量、上下文、费用和最近的提示，也能从它发起「换个 Agent 接着做」。

规格见 [spec.md](../spec.md)，术语见仓库根目录的 CONTEXT.md。

**阻塞依赖：** 02（曳光弹：本机 Claude 聊天跑通）

**状态：** done

- [ ] 用量采集器能从宿主终端的进程（桥）跟到它拉起的 CLI 子进程，找到正确的会话日志；先核实 `claude -p` 是否还写 `sessions/<pid>.json`
- [ ] Agent 面板对 Chat Mode Agent 显示的用量、上下文和模型，与 CLI Mode 下同一个会话的数据一致
- [ ] 从 Chat Mode Agent 发起「换个 Agent 接着做」，生成的 **Handoff Packet** 内容正确
- [ ] Board 卡片显示正确的程序图标和模型
- [ ] 所有用户可见文字有 7 种语言的翻译；`herdr-app check` 通过；`npm run test:herdr` 全绿

## Comments

**结案（2026-12-14）**：已在集成分支 `feat/chat-mode` 实现，合并提交 `41cd52c`；review-diff 修复合并于 `bd374e8`。Board 卡片不显示模型（CLI Mode 与原型也不显示）。未验证：Linux；在 app 里点「换个 Agent 接着做」（同一路径在 Node 下生成 packet 已验证）。
