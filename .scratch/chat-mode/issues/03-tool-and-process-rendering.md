# 03：工具调用与过程渲染

**构建内容：** Claude 一轮里的工作过程在聊天里看得清：
- **命令卡**：命令、输出、退出码，可折叠。
- **文件改动卡**：带 diff，默认展开。
- **读文件卡**：点路径会在中间栏打开文件。
- **搜索卡**。
- thinking 默认折叠；todo 列表和 plan 卡。
- Markdown 正文里的代码块有语法高亮。

规格见 [spec.md](../spec.md)，术语见仓库根目录的 CONTEXT.md。

下面是 herdr-spike 原型里定下来的聊天窗格渲染模型（每一项另带 `id`）。桥发来的事件最终归并成这些条目：

```ts
type ToolBody =
  | { kind: 'command'; cmd: string; output: string; exit?: number }
  | { kind: 'edit'; path: string; diff: string; add: number; del: number }
  | { kind: 'read'; path: string; lines: number }
  | { kind: 'search'; pattern: string; hits: string }

type Item =
  | { t: 'user'; text: string; images?: string[] }
  | { t: 'text'; md: string; streaming?: boolean }
  | { t: 'thinking'; text: string; secs: number; live?: boolean }
  | { t: 'tool'; status: 'running' | 'ok' | 'err'; body: ToolBody }
  | { t: 'subtask'; title: string; status: 'running' | 'done'; result?: string; items: Item[] }
  | { t: 'todo'; todos: { text: string; state: 'done' | 'doing' | 'todo' }[] }
  | { t: 'plan'; md: string }
  | { t: 'approval'; tool: string; detail: string; always: string; answer?: 'once' | 'always' | 'deny' }
  | { t: 'question'; q: string; options: { label: string; desc?: string }[]; answer?: string }
  | { t: 'divider'; kind: 'clear' | 'compact' | 'handoff'; label: string }
  | { t: 'meta'; model: string; effort: string }
  | { t: 'status'; text: string }
```

**阻塞依赖：** 02（曳光弹：本机 Claude 聊天跑通）

**状态：** done

- [ ] 上面每种工具卡都能从 Claude 的真实事件里生成；工具运行中显示转圈，结束后显示成功或失败
- [ ] thinking 实时期间显示"Thinking…"，结束后折叠为"Thought for Ns"
- [ ] TodoWrite 显示为 todo 列表并随更新变化；计划显示为 plan 卡
- [ ] 正在流式输出的文字末尾有光标；有新输出时自动滚到底，除非用户已经向上滚动
- [ ] 事件到条目的归并逻辑在 Node 下有测试
- [ ] 所有用户可见文字有 7 种语言的翻译；`herdr-app check` 通过；`npm run test:herdr` 全绿

## Comments

**结案（2026-12-14）**：已在集成分支 `feat/chat-mode` 实现，合并提交 `be70a9a`；review-diff 修复合并于 `bd374e8`。未验证：手动点击折叠/展开，用户上滚后不再跟随。`claude -p` 默认没有 todo 工具，需 `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` 才出现 todo 卡（桥默认未开）。
