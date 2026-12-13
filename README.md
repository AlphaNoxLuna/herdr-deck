# Deck

**English** · [中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Русский](README.ru.md)

A three-column layout for the [Herdr](https://herdr.dev) app, built for running many coding agents at once. Spaces and agents on the left, the tab's terminals in the middle, Files / Git / Agent panels on the right.

<p align="center">
  <img src="docs/media/demo.gif" alt="A tour of Deck: agents by status, the agent board, a Claude Code conversation continued in Codex, a browser running on a remote machine, Git history and accent colors" width="100%">
</p>

## Highlights

### Continue an agent's work in another agent

Hand a running conversation to a different agent, for example from Claude Code to Codex, and let it carry on where the first one stopped.

- Deck reads the conversation from the agent's session log: your prompts, its replies, the files it edited, the commands it ran, and a call still waiting for your approval.
- It picks the newest items that fit a 16k-token budget. You can untick any of them. Older items stay in the log, and the new agent gets the log's path, so it can read them when it needs to.
- The history is marked as context, not as instructions. You write the first message yourself, and you can preview exactly what the new agent receives.
- The new agent starts in a tab beside the old one, in the same folder, on the same machine and branch. Optionally, Deck stops the old agent, so two agents don't edit the same files at once.
- Works between Claude Code, Codex and Antigravity, in any direction, on this machine or a remote one.

Use it when the context window is nearly full, a limit is close, or another model suits the next step.

### A browser that runs on the remote machine

Open a browser tab in a space on another machine, and the browser runs **there**, not on your computer.

- The page sees that machine's network: its `localhost` dev servers and the intranet it can reach work as they do on the machine itself.
- Deck starts an isolated headless Chrome/Chromium on the remote machine, with its own profile and DevTools bound to `127.0.0.1`. It then opens an `ssh -L` tunnel to it, so no port is exposed.
- The page streams into the tab as frames. Clicks, scrolling, keys and the clipboard go back over the same connection. An IME bar sends Chinese and other CJK text.
- It supports several pages per tab, back and forward, and opening the URL in your local browser. A dropped connection reconnects and keeps the pages. Closing the tab stops the browser and the tunnel.
- In a space on this computer, the same tab runs a local headless browser.

## Features

**Every agent at a glance**
- The agents column lists every agent in every space, grouped by status (Needs you / Working / Done / Idle) or by machine. Each agent's helper agents are nested under it.
- Agents waiting for an answer rise to the top. Click any agent to jump to its terminal.
- The agent board shows every agent from every space as cards in four columns. It stays pinned as a tab across all spaces.

**Agent panel: context, cost and limits**
- See tokens, cost, cache hits and a context-window meter with an auto-compact marker for the focused agent.
- See each account's 5-hour and weekly limits.
- All of it is read from the agents' own session logs. The logs are summarized on the machine that holds them, so remote logs never travel whole.
- Works with Claude Code, Codex and Antigravity.
- Continue in another agent (see [above](#continue-an-agents-work-in-another-agent)).

**Files and Git that follow the focused terminal**
- Files: a tree of the focused terminal's folder, on this machine or a remote one. Preview Markdown, HTML, images and code. Insert a path into the terminal, or download files and folders from a remote machine.
- Git: changes with unified or side-by-side diffs, and history with a commit graph. Filter by first parent or by the current branch, open commit details, and double-click to check out.

**Many machines, one window**
- Spaces on other machines appear grouped under each machine.
- The New menu starts a terminal, a browser or any agent installed on the space's machine. It also creates new spaces and worktrees.
- Agent entries are configured per machine: commands, names and icons for the built-in agents, plus your own custom entries. You can copy entries from one machine to another.
- A browser tab runs on the space's machine (see [above](#a-browser-that-runs-on-the-remote-machine)).

**Look and language**
- Deck theme with eight accent colors.
- Interface in English, 中文, 日本語, 한국어, Français, Deutsch, Español and Русский.

## Requirements

- [Herdr](https://herdr.dev), opened at least once (this creates `~/.config/herdr-app`).
- For the manual install only: `rsync` and Node.js.
- Optional: Chrome or Chromium for the browser tab (on the remote machine too, if you browse there). Install the JetBrains Mono and Geist fonts for the intended look.

## Install

### Ask an agent (recommended)

In Herdr, give this to any agent (Claude Code, Codex, …):

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/AlphaNoxLuna/herdr-deck/tree/main/herdr
```

The agent follows Herdr's own steps for shared layouts. It reads [`herdr/RECIPE.md`](herdr/RECIPE.md) and the files, tells you what the mod runs, and copies the layout, theme and mods into `~/.config/herdr-app`. It merges the keys, runs `herdr-app check` and switches to Deck. Your own layout stays as it was, and `ctrl-shift-l` switches back.

### By hand

```sh
git clone https://github.com/AlphaNoxLuna/herdr-deck.git
cd herdr-deck
sh herdr/install.sh
```

The script copies the layout, mods and theme into `~/.config/herdr-app` (or `$HERDR_APP_HOME`). It adds Deck's keys to your `keys.json`, but only keys you don't already use.

Then switch to Deck: press `ctrl-shift-l` to cycle layouts, or run:

```sh
herdr-app do layout.switch --name deck
```

To update, pull and run `sh herdr/install.sh` again. Herdr reloads the files live.

> The installer replaces `~/.config/herdr-app/mods/deck`, `mods/deck-git` and `mods/deck-browser` with this repo's copies, so local edits made there are lost on update.

## Keys

| Key | Action |
| --- | --- |
| `⌘B` | Toggle the agents column |
| `⌘J` | Toggle the right panel |
| `⌘⌥1` / `⌘⌥2` / `⌘⌥3` | Files / Git / Agent panel |

The command palette has a `Deck:` entry for each of these, plus `Deck: Browser`.

## Uninstall

Switch to another layout (`ctrl-shift-l`), then delete these files from `~/.config/herdr-app`:

- `mods/deck/`, `mods/deck-git/` and `mods/deck-browser/`
- `layouts/deck.json` and `layouts/deck.svg`
- `themes/deck.json`
- the `layout:deck` section in `keys.json`

## Development

```
herdr/
  layouts/deck.json   where each part of the deck sits in the window
  mods/deck/          the mod: one view per part (main.js picks it from the layout's props)
  mods/deck/lib/      pure logic (parsers, formatting, shell collectors), tested under Node
  themes/deck.json    the Deck theme
  keys.json           keys merged into Herdr's keys.json
  tests/              node:test suites
packages/
  deck-git/           the Git page, a mod of its own (mods/deck-git/, its RECIPE.md, tests/)
  deck-browser/       the browser tab, a mod of its own (mods/deck-browser/, its RECIPE.md)
```

```sh
npm run test:herdr                              # run the tests
sh herdr/install.sh                             # install your working copy
herdr-app check ~/.config/herdr-app/mods/deck   # load and render the installed mod once
```

Text shown in the UI goes through `tr('English text')`, and every string needs an entry in each of its mod's language dictionaries (`lib/zh.js`, `lib/ja.js`, `lib/ko.js`, `lib/fr.js`, `lib/de.js`, `lib/es.js`, `lib/ru.js`). A test fails if one is missing. See [CLAUDE.md](CLAUDE.md) for the architecture and the rules mods must follow.

## Security

To report a security problem, see [SECURITY.md](SECURITY.md). Please don't open a public issue for it.

## License

MIT. See [LICENSE](LICENSE).
