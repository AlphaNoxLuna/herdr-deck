# 10：远端机器

**构建内容：** 在远端 SSH 机器上的 Space 里新建 Claude 聊天，和本机一样能用。桥脚本按版本缓存到远端机器上，在那台机器的宿主终端里运行；聊天窗格经 `ssh -L` 隧道连接它。那台机器上找不到 Node 时，Agent 退回 **CLI Mode**，并告诉用户原因。

规格见 [spec.md](../spec.md)，术语见仓库根目录的 CONTEXT.md。

**阻塞依赖：** 02（曳光弹：本机 Claude 聊天跑通）

**状态：** done

- [ ] 桥脚本通过 `exec` 写到远端（`writeTextFile` 不支持远端）并按版本缓存；版本没变时不重复传
- [ ] 用登录 shell 的 PATH 查找 node（非登录 shell 里找不到），要求 22 或更新的版本
- [ ] 隧道随聊天窗格建立和关闭；Herdr 重启后重新建隧道、重新连接
- [ ] `@` 文件列表取自远端机器；图片经隧道发出，不需要先把文件复制过去
- [ ] 在 mac-mini 和 company 两台机器上实测：发消息、审批、换模型都正常
- [ ] 所有用户可见文字有 7 种语言的翻译；`herdr-app check` 通过；`npm run test:herdr` 全绿

## Comments

**结案（2026-12-14）**：已在集成分支 `feat/chat-mode` 实现，合并提交 `c4fe048`；review-diff 修复合并于 `bd374e8`。按用户决定，远端实测改用 Codex（company，见 11）与 agy（mac-mini，见 12）：发消息、审批、换模型均在那两单里实测。未验证：Linux 远端；真实重启 Herdr。
