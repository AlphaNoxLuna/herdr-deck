# 14：模式设置与运行中转换

**构建内容：**
- **设置**：Deck 设置里新增"Chat"一栏，Claude Code、Codex、Antigravity 各自选 **CLI Mode** 或 **Chat Mode**，默认 CLI。
- **启动入口**：所有入口都按设置选模式：左栏新建、Board、「换个 Agent 接着做」。用户自定义的 CLI 条目始终是 CLI Mode。
- **运行中的 Agent**：改设置后，这一种的运行中 Agent 都转过去。空闲的立刻转；正在跑或在等你的，在当前这一轮结束后转，期间在 Agent 列表和窗格头部显示"待切换"标记。转换等于结束进程，在另一种模式里 resume 同一个会话。

规格见 [spec.md](../spec.md)，术语见仓库根目录的 CONTEXT.md。

**阻塞依赖：** 07（历史与 resume）、10（远端机器）、11（Codex 适配）、12（Antigravity 适配）

**状态：** done

- [ ] 设置存在共享键里，所有部件立即生效；设置页的样式与原型一致
- [ ] 所有启动入口按设置选模式，第 02、07 单的临时入口移除或并入正式入口
- [ ] 转换在两个方向上都保留同一个会话：CLI → Chat 接上完整历史，Chat → CLI 用各家的 resume 参数打开
- [ ] 忙碌中的 Agent 等这一轮结束再转换，"待切换"标记在转换完成后消失
- [ ] 没有 Node 的机器上，Agent 保持 CLI Mode 并给出提示
- [ ] 更新布局的 RECIPE 和预览图
- [ ] 所有用户可见文字有 7 种语言的翻译；`herdr-app check` 通过；`npm run test:herdr` 全绿

## Comments

**结案（2026-12-14）**：已在集成分支 `feat/chat-mode` 实现，合并提交 `6b4136a`；review-diff 修复合并于 `bd374e8`。Claude、Antigravity 本机、Codex 在 company 双向转换实测通过。已知缺口：company 上用 shell 函数包装的 `tclaude` 认不出为自定义条目。未验证：真实点击、mac-mini 与 Linux。
