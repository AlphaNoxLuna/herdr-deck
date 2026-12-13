# Deck

[English](README.md) · **中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Русский](README.ru.md)

Deck 是 [Herdr](https://herdr.dev) 的一套三栏布局，为同时运行多个编程智能体而设计。左栏是空间和智能体，中间是当前标签页的终端，右栏是 文件 / Git / 智能体 面板。

<p align="center">
  <img src="docs/media/demo.gif" alt="Deck：按状态分组的智能体、智能体看板、Claude Code 的对话交给 Codex 接着做、在远程机器上运行的浏览器、Git 历史与主题色" width="100%">
</p>

## 亮点

### 智能体接力：在另一个智能体里接着做

把正在进行的对话交给另一个智能体，比如从 Claude Code 交给 Codex，让它从上一个停下的地方继续。

- Deck 从智能体的会话日志里读出对话：你的提示词、它的回复、它改过的文件、它跑过的命令，以及还在等你批准的那一步。
- 在 16k token 的预算内挑出最新的若干条，每条都可以取消勾选。更早的内容留在日志里，新智能体会拿到日志路径，需要时自己去读。
- 这段历史会被标明是背景信息，而不是指令。第一条消息由你来写，还能预览新智能体实际收到的完整内容。
- 新智能体在原标签页旁边的新标签页里启动，文件夹、机器和分支都一样。可以选择接力后停掉原来的智能体，避免两个智能体同时改同一批文件。
- 支持 Claude Code、Codex、Antigravity 之间任意方向接力，本机或远程机器都行。

适合上下文快满、额度快用完，或下一步换个模型更合适的时候。

### 运行在远程机器上的浏览器

在远程机器的空间里打开浏览器标签页，浏览器就**运行在那台机器上**，而不是你的电脑上。

- 页面看到的是那台机器的网络：它的 `localhost` 开发服务、它能访问的内网，都和在那台机器上直接用一样。
- Deck 在远程机器上启动一个独立的无头 Chrome/Chromium，有自己的 profile，DevTools 只监听 `127.0.0.1`，再通过 `ssh -L` 隧道连过去，不对外暴露端口。
- 页面以画面帧的形式传进标签页；点击、滚动、按键和剪贴板沿同一条连接传回去。有输入法栏，可以输入中文等 CJK 文字。
- 支持一个标签页里开多个页面、前进后退、在本地浏览器打开当前网址。连接断开会自动重连，页面还在；关掉标签页时，浏览器和隧道一并结束。
- 在本机的空间里，同一个标签页会改用本地的无头浏览器。

## 核心特色

**所有智能体，一眼看全**
- 智能体栏列出所有空间里的智能体，可按状态分组（需要你 / 工作中 / 已完成 / 空闲），也可按机器分组。每个智能体派出的子智能体嵌在它下面。
- 等你回答的智能体排在最前。点击任意智能体，直接跳到它的终端。
- 智能体看板把所有空间的智能体排成四列卡片，并作为标签页固定在每个空间里。

**智能体面板：上下文、费用与额度**
- 查看当前智能体的 token 用量、费用、缓存命中率，以及带自动压缩标记的上下文窗口用量条。
- 查看每个账号的 5 小时额度和每周额度。
- 这些数据都读自智能体自己的会话日志，并在日志所在的机器上先汇总，远程日志不会整份传回来。
- 支持 Claude Code、Codex 和 Antigravity。
- 智能体接力（见[上文](#智能体接力在另一个智能体里接着做)）。

**文件和 Git 跟随当前终端**
- 文件：显示当前终端所在文件夹的文件树，本机或远程机器都行。可预览 Markdown、HTML、图片和代码；可把路径插入终端，也可从远程机器下载文件和文件夹。
- Git：查看改动，差异可用统一视图或左右对照；查看带提交图的历史。可只看第一父提交或只看当前分支，可打开提交详情，双击检出。

**多台机器，一个窗口**
- 其他机器上的空间按机器分组显示。
- 新建菜单可以启动终端、浏览器，或这台机器上装好的任意智能体，也能新建空间和 worktree。
- 智能体入口按机器分别配置：可改内置智能体的命令、名称和图标，也可添加自定义入口，还能把入口复制到另一台机器。
- 浏览器标签页运行在空间所在的机器上（见[上文](#运行在远程机器上的浏览器)）。

**外观与语言**
- Deck 主题，八种主题色可选。
- 界面支持 English、中文、日本語、한국어、Français、Deutsch、Español 和 Русский。

## 环境要求

- [Herdr](https://herdr.dev)，并且至少打开过一次（这样才会生成 `~/.config/herdr-app`）。
- 仅手动安装需要：`rsync` 和 Node.js。
- 可选：浏览器标签页需要 Chrome 或 Chromium（要在远程机器上浏览，那台机器也要装）。装上 JetBrains Mono 和 Geist 字体，观感最接近设计。

## 安装

### 交给智能体安装（推荐）

在 Herdr 里，把下面这段话发给任意一个智能体（Claude Code、Codex 等）：

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/AlphaNoxLuna/herdr-deck/tree/main/herdr
```

智能体会按 Herdr 自己的共享布局流程来做。它会先读 [`herdr/RECIPE.md`](herdr/RECIPE.md) 和各个文件，告诉你这个 mod 会运行哪些程序，再把布局、主题和各个 mod 复制到 `~/.config/herdr-app`。之后它会合并快捷键、运行 `herdr-app check`，并切换到 Deck。你原来的布局保持不变，按 `ctrl-shift-l` 就能切回去。

### 手动安装

```sh
git clone https://github.com/AlphaNoxLuna/herdr-deck.git
cd herdr-deck
sh herdr/install.sh
```

脚本会把布局、各个 mod 和主题复制到 `~/.config/herdr-app`（或 `$HERDR_APP_HOME`），并把 Deck 的快捷键加进你的 `keys.json`。已经被你占用的按键不会被覆盖。

然后切换到 Deck：按 `ctrl-shift-l` 轮换布局，或运行：

```sh
herdr-app do layout.switch --name deck
```

更新时，拉取最新代码后再运行一次 `sh herdr/install.sh`，Herdr 会实时重新加载。

> 安装脚本会用仓库里的版本整个替换 `~/.config/herdr-app/mods/deck`、`mods/deck-git` 和 `mods/deck-browser`，你在那里做的本地修改，更新时会丢失。

## 快捷键

| 按键 | 作用 |
| --- | --- |
| `⌘B` | 显示 / 隐藏智能体栏 |
| `⌘J` | 显示 / 隐藏右侧面板 |
| `⌘⌥1` / `⌘⌥2` / `⌘⌥3` | 文件 / Git / 智能体 面板 |

命令面板里也有对应的 `Deck:` 命令，另外还有 `Deck: Browser`。

## 卸载

先切换到其他布局（`ctrl-shift-l`），再从 `~/.config/herdr-app` 删除：

- `mods/deck/`、`mods/deck-git/` 和 `mods/deck-browser/`
- `layouts/deck.json` 和 `layouts/deck.svg`
- `themes/deck.json`
- `keys.json` 里的 `layout:deck` 一节

## 开发

```
herdr/
  layouts/deck.json   Deck 各部分在窗口里的位置
  mods/deck/          mod 本体：每个部分一个视图（main.js 按布局的 props 选用）
  mods/deck/lib/      纯逻辑（解析、格式化、shell 采集脚本），可在 Node 下测试
  themes/deck.json    Deck 主题
  keys.json           合并进 Herdr keys.json 的快捷键
  tests/              node:test 测试
packages/
  deck-git/           Git 页，一个独立的 mod（mods/deck-git/、它的 RECIPE.md、tests/）
  deck-browser/       浏览器标签页，一个独立的 mod（mods/deck-browser/、它的 RECIPE.md）
```

```sh
npm run test:herdr                              # 运行测试
sh herdr/install.sh                             # 安装当前工作副本
herdr-app check ~/.config/herdr-app/mods/deck   # 加载并渲染已安装的 mod 一次
```

界面上显示的文字都要经过 `tr('English text')`，并且每条都要在所属 mod 的各语言词典（`lib/zh.js`、`lib/ja.js`、`lib/ko.js`、`lib/fr.js`、`lib/de.js`、`lib/es.js`、`lib/ru.js`）里有对应译文，缺了测试会失败。架构说明和编写 mod 要遵守的规则见 [CLAUDE.md](CLAUDE.md)。

## 安全

发现安全问题，请按 [SECURITY.md](SECURITY.md) 私下报告，不要开公开 issue。

## 许可证

MIT，见 [LICENSE](LICENSE)。
