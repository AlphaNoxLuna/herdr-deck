# 04：审批卡、提问卡与权限模式

**构建内容：**
- **审批卡**：Claude 请求执行命令或改文件时，聊天流里出现审批卡（允许一次 / 总是允许 / 拒绝），可以点，也可以按 1–3。
- **提问卡**：AskUserQuestion，以及退出计划模式时的方案审批，显示为提问卡：列出选项，另加"其他"可以自己写，按数字键选择。
- **等待期间**：Agent 状态为 blocked，触发 "Needs you"；答过的卡片留下一条记录。
- **权限模式选择器**：在输入框旁，显示 Claude 自己的几种模式，选了立即生效。

规格见 [spec.md](../spec.md)，术语见仓库根目录的 CONTEXT.md。

**阻塞依赖：** 02（曳光弹：本机 Claude 聊天跑通）

**状态：** done

- [ ] `can_use_tool` 显示为审批卡，三种回答都能正确回给 CLI；拒绝后 Agent 停下，等待下一条消息
- [ ] 有待答的卡片时桥报告 `blocked`，左栏和标签状态点显示 Needs you，Herdr 弹出提醒；答完回到 working
- [ ] 数字键只在输入框为空时生效
- [ ] 提问卡支持选项和"其他"自由输入；答过的卡片变为一行记录
- [ ] 权限模式选择器显示 default / acceptEdits / plan / bypassPermissions，切换后立即生效
- [ ] 所有用户可见文字有 7 种语言的翻译；`herdr-app check` 通过；`npm run test:herdr` 全绿

## Comments

**结案（2026-12-14）**：已在集成分支 `feat/chat-mode` 实现，合并提交 `23a2162`；review-diff 修复合并于 `bd374e8`。未验证：数字键、点卡片按钮、打开权限选择器（无 computer-use 授权；三种作答经协议客户端在真实 CLI 上验证）。
