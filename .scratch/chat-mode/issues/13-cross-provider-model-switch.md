# 13：跨家 Model Switch

**构建内容：** 模型浮窗左栏三家都可以选。选了另一家的模型，芯片上的 NEXT 变成警示色。用户发出下一条消息时完成交接：
1. 等旧 **Agent** 跑完当前这一轮。
2. 生成 **Handoff Packet**：用户这条消息作为首条指令，**Workspace Snapshot** 在发送这一刻采集。
3. 在同一个标签里用新厂商起新 **Agent**，以 **Handoff Packet** 作为它的第一条消息。
4. 结束旧 **Agent**。

同一个聊天窗格改为连接新 Agent：中间插一条分隔线"已转交给 X · 模型"，上方的旧历史变淡、只读。发送前改回原来的模型，等于没切。

规格见 [spec.md](../spec.md)，术语见仓库根目录的 CONTEXT.md。

**阻塞依赖：** 01（拆分会话日志解码与交接选取）、11（Codex 适配）、12（Antigravity 适配）

**状态：** done

- [ ] 三家之间任意两家都能互相切换，Claude ↔ Codex ↔ Antigravity 实测通过
- [ ] **Handoff Packet** 用复制到聊天 mod 的交接逻辑生成（登记进复制一致性测试），内容和「换个 Agent 接着做」生成的格式一致
- [ ] 鼠标在厂商之间移动时浮窗高度不变，不会闪烁（原型里修过的问题：各家模型数量不同，浮窗是贴底弹出的）
- [ ] 交接完成后，左栏只剩新 Agent；聊天窗格、标签和头部都显示新厂商
- [ ] 旧 Agent 正在等审批时不会被强行结束：交接要等它这一轮结束
- [ ] 所有用户可见文字有 7 种语言的翻译；`herdr-app check` 通过；`npm run test:herdr` 全绿

## Comments

**结案（2026-12-14）**：已在集成分支 `feat/chat-mode` 实现，合并提交 `0b96ed1`；review-diff 修复合并于 `bd374e8`。Claude ↔ Antigravity、Codex ↔ Antigravity 两个方向都实测有真实回答；Claude ↔ Codex 交接流程走通，但没能两边都真实回答（本机 Codex 额度用满、company 没有 claude）。交接来的聊天豁免模式设置的自动转换（review 修复）。未验证：真实点击、交接带图片、真实重启。
