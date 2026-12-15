# 11：Codex 适配

**构建内容：** Codex 的 **Agent** 在 **Chat Mode** 下达到和 Claude 一样的完整体验：逐字流式、工具卡（包括 apply_patch 的 diff）、审批卡、每轮带上的 model 和 effort、模型列表、权限预设、历史、resume、占用检测。桥用 `codex app-server`（JSON-RPC over stdio）驱动它。

规格见 [spec.md](../spec.md)，术语见仓库根目录的 CONTEXT.md。

**阻塞依赖：** 03（工具调用与过程渲染）、04（审批卡、提问卡与权限模式）、05（同家 Model Switch 与 effort）、07（历史与 resume）

**状态：** done

- [ ] 协议以 `codex app-server generate-json-schema` 生成的定义为准，适配器在 Node 下有测试
- [ ] 消息走 `turn/start`，预定的 model 和 effort 每轮随 `turn/start` 带上；中断用 `turn/interrupt`
- [ ] app-server 的审批请求显示为审批卡，回答正确回给 Codex
- [ ] 模型列表来自 `model/list`；权限模式显示 Codex 自己的审批与沙箱预设
- [ ] 历史用 rollout 文件和第 01 单的解码生成；用 `thread/resume` 接管已有会话，并做占用检测
- [ ] 能拿到子代理对话时支持进入 **Subtask**，拿不到时卡片上不显示"进入"按钮；不支持图片输入时，图片按钮置灰
- [ ] 桥用 OSC 7501 报告 `app` 为 codex，Deck 把它认作 Codex Agent
- [ ] 所有用户可见文字有 7 种语言的翻译；`herdr-app check` 通过；`npm run test:herdr` 全绿

## Comments

**结案（2026-12-14）**：已在集成分支 `feat/chat-mode` 实现，合并提交 `b0b7a90`；review-diff 修复合并于 `bd374e8`。实测在 company 上完成。未验证：真实点击；`turn/plan/updated`、MCP、web search、`permissions/requestApproval`、MCP elicitation 只按 schema 实现。
