# Deck

**English** · [中文](README.zh-CN.md)

A three-column layout for the [Herdr](https://herdr.dev) app, built for running many coding agents at once. Spaces and agents on the left, the tab's terminals in the middle, Files / Git / Agent panels on the right.

<p align="center">
  <img src="docs/media/demo.gif" alt="A tour of Deck: agents grouped by status, the agent board, the Agent, Files and Git panels, the New menu and accent colors" width="100%">
</p>

The demo is recorded from Deck's interactive design prototype with sample data. A [full-resolution MP4](docs/media/demo.mp4) (21 MB) is also available.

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
- **Continue in another agent:** hand the conversation to a new agent in the same folder. This helps when the context is nearly full or another model suits the next step.

**Files and Git that follow the focused terminal**
- Files: a tree of the focused terminal's folder, on this machine or a remote one. Preview Markdown, HTML, images and code. Insert a path into the terminal, or download files and folders from a remote machine.
- Git: changes with unified or side-by-side diffs, and history with a commit graph. Filter by first parent or by the current branch, open commit details, and double-click to check out.

**Many machines, one window**
- Spaces on other machines appear grouped under each machine.
- The New menu starts a terminal, a browser or any agent installed on the space's machine. It also creates new spaces and worktrees.
- Agent entries are configured per machine: commands, names and icons for the built-in agents, plus your own custom entries. You can copy entries from one machine to another.
- The browser tab runs headless Chrome/Chromium on this machine, or on a remote one through an SSH tunnel, and streams the page into a tab.

**Look and language**
- Deck theme with eight accent colors.
- English and Chinese (中文) interface.

## Requirements

- [Herdr](https://herdr.dev), opened at least once (this creates `~/.config/herdr-app`).
- `rsync` and Node.js, used by the install script.
- Optional: Chrome or Chromium for the browser tab (on the remote machine too, if you browse there). Install the JetBrains Mono and Geist fonts for the intended look.

## Install

```sh
git clone https://github.com/AlphaNoxLuna/herdr-deck.git
cd herdr-deck
sh herdr/install.sh
```

The script copies the layout, mod and theme into `~/.config/herdr-app` (or `$HERDR_APP_HOME`). It adds Deck's keys to your `keys.json`, but only keys you don't already use.

Then switch to Deck: press `ctrl-shift-l` to cycle layouts, or run:

```sh
herdr-app do layout.switch --name deck
```

To update, pull and run `sh herdr/install.sh` again. Herdr reloads the files live.

> The installer replaces `~/.config/herdr-app/mods/deck` with this repo's copy, so local edits made there are lost on update.

## Keys

| Key | Action |
| --- | --- |
| `⌘B` | Toggle the agents column |
| `⌘J` | Toggle the right panel |
| `⌘⌥1` / `⌘⌥2` / `⌘⌥3` | Files / Git / Agent panel |

The command palette has a `Deck:` entry for each of these, plus `Deck: Browser`.

## Uninstall

Switch to another layout (`ctrl-shift-l`), then delete these files from `~/.config/herdr-app`:

- `mods/deck/`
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
```

```sh
npm run test:herdr                              # run the tests
sh herdr/install.sh                             # install your working copy
herdr-app check ~/.config/herdr-app/mods/deck   # load and render the installed mod once
```

Text shown in the UI goes through `tr('English text')`, and every string needs an entry in `herdr/mods/deck/lib/zh.js`. A test fails if one is missing. See [CLAUDE.md](CLAUDE.md) for the architecture and the rules mods must follow.

## Security

To report a security problem, see [SECURITY.md](SECURITY.md). Please don't open a public issue for it.

## License

MIT. See [LICENSE](LICENSE).
