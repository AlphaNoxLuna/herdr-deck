# Deck

A three-column window for running many coding agents at once. The left column lists spaces by machine and every agent grouped by status. The middle shows the tab's terminals, or an agent board across all spaces. The right column holds Files, Git and Agent pages that follow the focused terminal. Claude Code, Codex and Antigravity run in their own terminal UI or as a chat, picked per kind in Deck settings. An agent's conversation can be handed to another agent, and a browser tab runs on the space's own machine. Dark and light themes that follow Herdr's Appearance setting, hairline borders, monospace labels and a lime accent; English, Chinese, Japanese, Korean, French, German, Spanish or Russian.

![Deck](preview.png)

## What you see

The window has no title bar. The macOS traffic lights sit at [14, 13], over the left column's head. The fonts are JetBrains Mono 13 (terminals and labels) and Geist (UI). The background is `canvas` `#0a0b0d`, and terminals are padded [8, 14]. Columns are split by 1px `border` dividers that turn `accent` on hover and drag.

| Region | Size | Surface | Shows |
| --- | --- | --- | --- |
| Left column | 288px | `chrome` `#0f1113` | head, spaces, agents, foot |
| Head | 40px, window drag | | Herdr mark (a 2×2 panel grid whose cells pulse in `accent`, out of phase) and a Search box with the palette's key (⌘P) |
| Spaces | weight 1, min 96 | | spaces grouped by machine: This computer first, then each machine with `ssh` and a `+` |
| Agents | weight 2, min 140 | | `02 AGENTS n`, Status / Machine / BOARD toggles, filter chips (All, Needs you, Working, Idle with counts), the list |
| Foot | 40px | | Herdr Settings (a dot when an update is ready), Deck settings |
| Tab strip | 40px, window drag | `chrome` | Board tab (when pinned), numbered tabs `01 …` with a status dot, `+` |
| Stage | rest | `canvas`, 8px padding | the active tab's panes, or the agent board |
| Right column | 480px, min 340, max 1000 | `chrome` | page tabs `01 FILES`, `02 GIT` (change count badge), `03 AGENT` (red dot when an agent needs you), hide button; then the page |

Panes have the `background` color, a 1px `border` and 8px corners against `canvas`, with 8px gaps. The focus border is 1px, tinted to the active accent (`#3a4a1c` dark lime, `#9ec16a` light lime). A lone pane is framed too, and unfocused panes have a 0.12 veil. Each pane has a 32px header: program tile, name, machine tag, folder, git branch (icon in `accent`), `ctx used/window` (`warn` above 75%), the status pill with its duration, and on hover split right, split down, zoom and close. A chat's pane is headed as its agent, with a `CHAT` tag (mono 9.5px caps, `accent`, 1px `accent` border at 40%). An agent waiting to change Interaction Mode has a "switch pending → Chat" (or "→ CLI") tag after its name: mono 10.5px `warn`, a dashed `warn` border, rounded 4.

Themes `deck` (dark) and `deck-light` (light), paired in the layout as `"theme": { "light": "deck-light", "dark": "deck" }` so Deck follows Herdr's Appearance setting (System, Light or Dark). Dark `deck`: `surface`/`chrome` `#0f1113`, `canvas` `#0a0b0d`, `popover` `#15181c`, `raised` `#181b1f`, `hover` `#1d2025`, `selected` `#22262c`, `border` `#1f2328`, `input` `#2a2f36`, `foreground` `#e8eaed`, `muted` `#8d939c`, `dim` `#5c626b`, `accent` `#c8f25a` on `#0a0b0d`, cursor `#c8f25a`, selection `#2e3b14`. Light `deck-light`: `background`/`surface`/`popover` `#ffffff`, `chrome` `#f6f7f9`, `canvas` `#e9ecf1`, `raised` `#ebeef3`, `hover` `#e5e9f0`, `selected` `#dce2ec`, `border` `#dde1e8`, `input` `#cbd2de`, `foreground` `#14171c`, `muted` `#5a6372`, `dim` `#7c8696`, `accent` `#4d7c0f` on `#ffffff`, cursor `#4d7c0f`, selection `#dcecc4`. Labels are monospace caps with a dim number (`01 SPACES 6`). Machines have fixed hues (this computer `#338ced`; others `#e76624`, `#00a888`, `#d28e05`, `#e24d8b` in machine-list order), shown as small tags with a colored dot.

## How it behaves

- **Statuses:** working is a `#c8f25a` dot that pulses (opacity 0.35–1 over 1.4s), with elapsed time. Blocked reads "Needs you" in `#ff6b4a`, with a red "Waiting for your answer" note, and sorts first. Done is a `#5ab0ff` dot; idle is a `#5c626b` ring. Groups go Needs you, Working, Done, Idle; empty groups are hidden. Groups fold. Helper agents nest under their parent, shown until "− hide n helpers" folds them; a helper that needs you always shows.
- **Agents:** clicking an agent focuses its pane, switching space and tab. An agent waiting to change Interaction Mode shows the "switch pending" tag under its row. A helper opens as a peek over its parent. Rows can be dragged to reorder. Machine grouping shows one group per machine. The filter, grouping and folds persist.
- **Board:** BOARD pins an "Agent board" tab first in every space's strip. It shows four columns (Needs you, Working, Done, Idle) of cards with program, machine tag, title, space and time, as 4 columns wide, 2×2 medium or 1 column narrow. Clicking a card goes to that agent's tab.
- **Spaces:** machine groups fold, and machines reorder by drag. `+` starts a space on that machine, and an offline machine offers Reconnect. A space's menu is Herdr's own.
- **New menu** (`+` in the strip): Terminal, Browser, the agents installed on the space's machine (keys 1–9, ↑↓, Enter), New space, New worktree…, Open worktree…, and Configure for that machine's agent entries. A built-in agent whose kind is set to Chat starts as a chat (the `deck-chat` mod); custom entries always start in their terminal. Newly opened tabs of any kind (terminal, browser, agent, file preview or handoff) are moved to the end of their space's tab strip.
- **Files:** a tree of the focused terminal's folder, local or remote, with git marks. It has a filter, toolbar buttons for new file / new folder, drag-and-drop moving with a cursor bubble and hover-expand, a dotfiles toggle, an editable preview below (code with save button and `⌘S`, Markdown rendered or raw, HTML drawn by an embedded headless Chromium or raw, images) or in a tab of its own, and a menu (new file, new folder, rename, delete, copy path, open terminal here, reveal, download from a remote machine).
- **Git:** follows the focused tab's repository. Changes are grouped staged, unstaged and untracked, with unified or side-by-side diffs and wrap. History is a lane graph with ref chips, filters (first parent, current branch), commit details with files, and double-click to check out.
- **Agent:** the focused tab's agent: terminal, machine, account, space, folder, session, log. Tokens, cost, cache read and write. A context-window bar (system/tools, conversation, free) with the auto-compact mark. Continue in another agent. Account and limits (5-hour and weekly, per login across machines).
- **Continue in another agent:** pick a target (Claude Code, Codex, Antigravity, or a custom entry) to get a form. It parses and purifies the session log after the latest `/clear` or compaction boundary (stripping `CLAUDE.md`/`AGENTS.md`, hooks, reminders and skill bodies, and folding prior `<herdr-handoff>` packets), keeps the earliest user goal pinned, selects items by priority within 16k tokens (conversation, plan, summary, error, failed commands before routine tools) with command exit codes/tail output and edit line deltas, optionally includes a live Git workspace snapshot, and writes a line-indexed Markdown archive under `/tmp/herdr-handoffs/` (72h TTL) when items are omitted or the packet exceeds 48KB. Below are the first message, "Stop tN after the handoff" (on when the agent is busy), a preview of what the new agent receives, and Start. The new agent opens in a new tab in the same space, folder and machine; a built-in target set to Chat opens as a chat whose first message is the handoff.
- **Browser tab:** the toolbar has back, forward, reload, the machine tag, the URL field, IME, new page, copy URL and open in local browser. While it starts it shows the stage: "Starting browser on {machine}…", "Opening SSH tunnel to {machine}…", "Connecting to DevTools…". Then it streams the page; pointer, wheel, keys and clipboard go back. Pages beyond the first show as sub-tabs. It reconnects after drops, and closing the tab stops its browser and tunnel.
- **Deck settings:** Appearance offers a Theme mode toggle (`System`, `Light`, `Dark`, synced with Herdr's `settings.json` `appearance`) and eight accents calibrated for dark and light modes: Lime `#c8f25a`/`#4d7c0f` (default), Sage `#8fb996`/`#3b7a52`, Mist `#7fb5b5`/`#2c7375`, Fjord `#89a8c9`/`#34618f`, Iris `#a99fd1`/`#5f5299`, Sand `#d4b483`/`#926728`, Clay `#cf928a`/`#9e4c44`, Stone `#c4c8ce`/`#4b5360`. Agent entries are per machine. Chat sets each of Claude Code, Codex and Antigravity to `CLI` or `CHAT` (CLI by default): a card with a row per kind (its tile, name, "How new and running agents of this kind are shown…", the toggle) and a note on when agents switch. Language is English, 中文, 日本語, 한국어, Français, Deutsch, Español or Русский, picked from a 4×2 grid. Changes apply to every part at once.
- **Interaction Mode:** changing a kind's setting switches its running agents. One at rest switches at once; one working, or waiting on an approval or an answer, switches when its turn ends, with the "switch pending" tag meanwhile. Switching ends the agent's process and resumes the same session in the other mode, in the same tab: a terminal UI's session is taken over by a chat (with its history above), and a chat's goes on with the CLI's resume flag (`claude --resume`, `codex resume`, `agy --resume`). Custom entries and helpers stay in CLI; a machine without Node 22 keeps its agents in CLI with a notice, until the setting is picked again.
- **Keys:** `cmd-b` toggles the left column and `cmd-j` the right one; `cmd-alt-1/2/3` show Files, Git, Agent. The palette has `Deck: Files`, `Deck: Git`, `Deck: Agent`, `Deck: Browser`, `Deck: Toggle agents column` and `Deck: Toggle panel`.

## Built from

- **Files:** `layouts/deck.json` (with `layouts/deck.svg` as its preview), `themes/deck.json`, `themes/deck-light.json`, `mods/deck/`, `keys.json` (section `layout:deck`), and three parts that are mods of their own, each described by its recipe: the Git page, `mods/deck-git/` from [`packages/deck-git`](../packages/deck-git), the browser tab, `mods/deck-browser/` from [`packages/deck-browser`](../packages/deck-browser), and the chat (Chat Mode), `mods/deck-chat/` from [`packages/deck-chat`](../packages/deck-chat).
- **Layout tree:** `root` column, then `deck-body` row with three children:
  - `deck-left` column: `deck-head`, a `deck-lists` column (`deck-spaces`, `deck-agents`), and `deck-foot`.
  - `deck-center` column: `deck-tabs`, then the `deck-stage` stack of `main` (`{ "tab": "active" }` with the pane frame above and the header `{ mod: deck, props: { part: pane } }`) and `deck-board`.
  - `deck-right` column: `deck-rtabs`, then the `deck-panel` stack of `deck-files`, `deck-git` (`{ "mod": "deck-git" }`) and `deck-agent`.
- **One mod, many parts:** every block is `{ "mod": "deck", "props": { "part": … } }`, with parts `head`, `spaces`, `agents`, `foot`, `tabs`, `pane`, `board`, `rtabs`, `files` and `agent` (plus modal overlay parts `settings`, `newmenu` and `confirm`). The Git page is the `deck-git` mod instead: it reads the same `deck.lang` and `deck.accent`, and its menu's Open in Files hands the file to the `files` part through `deck.files.request`. `main.js` maps the part to a class. `props.menu` draws a popup menu instead. File previews open as tabs with `tab.new { mod: "deck", props: { part: "file", … } }`. Browsers open as `deck-browser` tabs (`tab.new { mod: "deck-browser", props }`); the deck mod keeps the same `browser.js`, because an HTML file's Rendered preview draws that browser inside the Files page, and its `browser` part still draws tabs opened as `{ "mod": "deck", "props": { "part": "browser" } }`, which earlier versions of Deck made. `mod.json` has `"place": "none"` and the palette entries.
- **Shared state:** `deck.lang`, `deck.accent`, `deck.agentEntries`, `deck.files.*` and `deck.agent` hold the language, accent, agent entries, Files requests and the Agent page's pick. `deck.chat.modes` (`{ claude, codex, antigravity }`, each `cli` or `chat`) is the Interaction Mode; `deck.chat.stay` holds the machines and sessions kept in CLI, and the chats handed to another family kept in Chat, until the setting changes, and `deck.chat.converting` the switch under way. `deck.chat.panes` (written by `deck-chat`) tells a chat's pane header which chat it shows. `lib/modes.js` (copied into `deck-chat`) holds the keys and the switching rule. Usage data lives in one store on `globalThis[Symbol.for('herdr.deck.data')]`, refreshed by timers.
- **`herdr` functions:** `spaces`, `panes`, `agents`, `terminals`, `machines`, `layout`, `focused`, `props`, `run`, `shared`, `setShared`, `theme`, `settings`, `keys`, `updates`, `window`, `nextCommand` (only in the `tabs` part), `openOverlay`, `closeOverlay`, `notify`, `exec`, `hc`, `knownAgents`, `readTextFile`, `writeTextFile`, `watchFolder`, `pickFiles`, `setAgentOrder`, `home`, `appHome` and `checking`.
- **Commands it runs:**
  - `layout.select` (the `deck-stage` and `deck-panel` stacks), `layout.show`, `layout.toggle`, and `layout.set` (writes the accent into the layout's colors and focus border)
  - `tab.new` (also `{ mod: "deck-chat", props: { start, kind, cwd, model?, first? } }` for a chat), `tab.close`, `tab.select`, `tab.rename`, `tab.move`
  - `space.new`, `space.move`
  - `pane.focus`, `pane.split`, `pane.zoom`, `pane.close`
  - `terminal.peek`, `terminal.paste`
  - `app.settings`, `app.palette`, `window.*`
  - `openOverlay { mod: "deck-chat", kind: "window", frame: "none", width: 2, height: 2, props: { convert } }` to switch an agent at rest to a chat (`modes.js`, from the agents column's timer, one at a time)
- **Programs it runs (tell the person):**
  - `git` (`exec` with `on` for remote spaces).
  - POSIX `sh`/`sed`/`grep`/`awk` scripts on local and remote machines: they summarize agents' session logs, read accounts and limits, copy downloads, and create, rename, delete or atomically save files (`mkdir`, `mv`, `rm`, `mktemp`, `cp`).
  - `tail`, `head`, `wc`, `find`, `lsof`, `uname`, `open`, `agy models`.
  - `hc get/read/interrupt/machine ls`.
  - The `deck-chat` mod's own: the chat bridge (`node`), and to switch modes `kill` of the agent's process and `hc run` of its CLI with `--resume` (see its recipe).
  - Headless Chrome/Chromium with its own profile, and `ssh -N -L` tunnels to remote DevTools.
- **Network:** the browser tab loads whatever page is opened (default `https://www.google.com`).
- **Files outside its folder:**
  - It reads the agents' session logs (`~/.claude`, `~/.codex`, Antigravity's), and for an agent in Deck Chat the session file its bridge keeps in `~/.cache/herdr-deck/chat/sessions/`, and reads, edits, creates, renames or deletes files inside the folders shown in Files (local or remote).
  - When the person enables Claude Code or Antigravity quota capture on a machine, it installs `deck-statusline.sh` inside `~/.claude/` or `~/.gemini/antigravity-cli/` (wrapping any existing `statusLine` command in `deck-statusline-prev.sh`) and updates `statusLine` in that folder's `settings.json` to cache telemetry in `deck-heartbeat.json`.
  - It reads and updates `appearance` in `settings.json` when Theme mode is changed in Deck settings.
  - It writes downloads to `~/Downloads`, and handoff text and browser profiles to temp folders.
- **Art:** 16px stroke SVG icons in `mods/deck/icons/` (`svg()`, tinted by text color), program icons for agents.

## Watch out

- Copy `packages/deck-git/mods/deck-git/` to `mods/deck-git/` as well: the `deck-git` block shows it, and without it the Git page stays empty.
- Copy `packages/deck-browser/mods/deck-browser/` to `mods/deck-browser/` too: New → Browser and `Deck: Browser` open that mod, and without it a browser tab stays empty.
- Copy `packages/deck-chat/mods/deck-chat/` to `mods/deck-chat/` as well: Chat Mode is that mod, and without it a kind set to Chat starts nothing. Chat needs Node 22 or newer on the agent's machine, found through the login shell.
- Copy `themes/deck.json` and `themes/deck-light.json` to `themes/`, and `layouts/deck.svg` with the layout. The layout pairs `{ "light": "deck-light", "dark": "deck" }`; without either theme file that appearance falls back to another theme.
- Keep the node ids. The mod finds `deck-left`, `deck-right`, `deck-stage`, `deck-board`, `deck-panel`, `deck-files`, `deck-git` and `deck-agent` by id.
- Picking an accent rewrites the shown layout's `colors` (accent, working, cursor, selection) and pane focus border with `layout.set`. The default accent removes them again.
- Only the `tabs` part listens to `nextCommand()`, because it is always shown. Keep it in the layout, or the palette commands and keys do nothing.
- Guard side effects with `checking()`: `herdr-app check` runs constructors for real.
- Remote machines need POSIX `sh` and `awk`. A remote browser, and an HTML preview on that machine, need Chrome or Chromium there, and key-based `ssh` from this computer to the machine as `hc machine ls` lists it (BatchMode, no password prompt).
- Usage, context and handoff read the logs of Claude Code, Codex and Antigravity only. Other programs show as terminals.
- Every UI text goes through `tr('English')`, with one dictionary per language in `mods/deck/lib/` (`zh.js`, `ja.js`, `ko.js`, `fr.js`, `de.js`, `es.js`, `ru.js`; the Git page's and browser tab's in their own mods' `lib/`). A missing entry shows English.

## Done when

- `herdr-app check` passes for `~/.config/herdr-app/mods/deck`, `mods/deck-git`, `mods/deck-browser` and `mods/deck-chat`.
- After `layout.switch {name: "deck"}`, the window shows three columns with the Herdr mark and Search at top left, and `herdr-app status` reports no errors.
- `cmd-b` and `cmd-j` hide and show the side columns, and `cmd-alt-1/2/3` switch Files, Git, Agent.
- An agent that asks for permission moves to Needs you with the red note, and `03 AGENT` gets a red dot.
- BOARD pins the board tab, and clicking a card focuses that agent's pane.
- Files lists the focused terminal's folder; Git shows its repository's branch and changes.
- The Agent page shows tokens and the context bar for a Claude Code or Codex agent, and Continue → Codex starts Codex in a new tab with the handoff.
- New → Browser in a remote space walks through the stages and shows a page served on that machine.
- Deck settings › Chat › Claude Code: CHAT turns an idle Claude Code into a chat in its tab, with the session's history; CLI turns it back into `claude --resume <id>`. A working one shows "switch pending → Chat" until its turn ends.
- Picking Iris in Deck settings recolors the accent everywhere, including the pane focus border. Picking 中文 translates the panels.
