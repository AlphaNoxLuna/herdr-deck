# 05：同家 Model Switch 与 effort

**构建内容：** 用户在输入框旁的两栏模型浮窗里换模型：左栏是厂商，右栏是该厂商的模型；本单左栏只有 Claude 一家。旁边是 effort 选择器。选了只是预定，模型芯片上显示 NEXT 标记，从下一条消息起生效；Agent 正在跑时，等这一轮结束再生效。在 `/` 菜单里选 `/model` 或 `/effort`，会打开对应的选择器。

规格见 [spec.md](../spec.md)，术语见仓库根目录的 CONTEXT.md。

下面是原型里定下来的预定规则：预定值等于当前值时撤销预定，所以发送前改回原值就等于没切。

```ts
const stage = (c, p) => {
  const next = { ...c.next, ...p }
  const k = next.kind ?? c.kind
  if (next.model === c.model && k === c.kind) delete next.model
  if (next.kind === c.kind) delete next.kind
  if (next.effort === c.effort && !next.kind) delete next.effort
  if (next.effort && !EFFORTS[k].includes(next.effort)) delete next.effort
  return { ...c, next }
}
```

**阻塞依赖：** 02（曳光弹：本机 Claude 聊天跑通）

**状态：** done

- [ ] 模型列表取自已安装的 CLI（`list_models` 或 CLI 的模型目录缓存），effort 档位取自 CLI
- [ ] 预定后芯片显示 NEXT；改回原值后 NEXT 消失
- [ ] 下一条消息发出前，桥先用 `set_model` 和 `apply_flag_settings` 应用预定值；每轮开头显示一行"模型 · effort"
- [ ] `/model`、`/effort` 打开对应的选择器，不会发给 Agent
- [ ] 预定规则在 Node 下有测试
- [ ] 所有用户可见文字有 7 种语言的翻译；`herdr-app check` 通过；`npm run test:herdr` 全绿

## Comments

**结案（2026-12-14）**：已在集成分支 `feat/chat-mode` 实现，合并提交 `af5b016`；review-diff 修复合并于 `bd374e8`。未验证：真实鼠标点击与在家之间悬停。
