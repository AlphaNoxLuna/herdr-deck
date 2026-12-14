# Deck Chat

Claude Code as a chat instead of its terminal UI: your messages on the right, Claude's answers as Markdown streaming in word by word, an input box at the bottom. The agent still runs in a terminal of the tab (its host terminal), so Herdr shows it like any other agent: in the agent list, on the board, as the tab's state dot, with "Needs you" and "finished" notices. Closing the chat ends the agent. It is the Chat Mode of the Deck layout, and works on its own from the command palette.

![Deck Chat](preview.png)

## What you see

A pane zoomed over the agent's host terminal, named "Claude chat". Colors come from the theme (`background` behind the chat, `raised` bubbles, `panel2` input box, `line2` borders); the accent is the theme's, or the one picked in Deck settings when Deck is installed. Mono labels in JetBrains Mono.

- **Messages** (a 780px column, centered): your messages as bubbles on the right (`raised`, 1px `line2`, corners 12/12/4/12), Claude's answers as Markdown at 13.5px, a `▍` at the end of an answer while it streams. A fenced code block in an answer is a read-only editor with the theme's syntax colors (no line numbers, up to 24 lines tall, then it scrolls; plain text until its fence closes). A failed turn leaves Claude's own words in `warn`.
- **Claude's work** between the messages, each a line that folds open (a chevron, mono 12px, `muted`; ✓ in `add`, ✗ in `del`, a turning ring while it runs):
  - **Thinking**: "Thinking…" while it streams, then "Thought for 4s", folded; open, the summary in italics beside a `line2` rule.
  - **Ran** `command` with an `exit 0` / `exit 1` badge; open: `$ command` and its output (the last 200 lines) in a `well` box.
  - **Edited** `path` `+3 −1`, open from the start: the diff with old and new line numbers, added lines on `add`, removed on `del`.
  - **Read** `path` · 22 lines: clicking the path opens the file in a tab of the work area, as Deck's Files does.
  - **Searched** `pattern` · 3 hits (Grep, Glob, WebSearch, or a plain `rg`/`grep` run); open: the hits.
  - Any other tool: its name and the gist of its input; open: its result.
  - **Todo** card (`panel2`, rounded 10): the agent's list with done (struck through, a checked `accent` box), doing (a turning ring) and to do; one card, moved down to where the list last changed.
  - **Plan** card: the plan Claude asks to carry out, as Markdown.
- **Below the last message:** a turning ring and "Working · 12s" while Claude works; "Connecting…" or "Reconnecting…" while the pane reaches its bridge; "This agent has ended." with the exit code and Claude's last stderr lines once it's gone; "The chat bridge didn't start." when it never came up.
- **Before the first message:** the Claude Code tile, its name, the model and the folder; "Starting Claude…" until the bridge answers.
- **Input box** (the same 780px column, `panel2`, rounded 12, its border `accent` while focused): a field that grows from one to eight lines, placeholder "Message Claude…", and a send button (↑ on `accent`, dimmed until there's text and Claude is idle).

## How it behaves

- **Starting:** the palette's "Chat: New Claude chat" starts a chat in the shown tab, in the focused terminal's folder (else the space's). A space on another machine isn't supported yet.
- **Sending:** Enter or ↑ sends; the message shows at once and the answer streams in. While Claude works the box keeps your text but doesn't send.
- **Approvals:** a tool that needs approval (editing a file, a command outside the allowed ones) is refused for now, and the host terminal's log says so; Claude carries on without it.
- **Following:** new output scrolls the list to the end if it was at the end; scroll up and it stays put until you scroll back down.
- **Tool calls** show from their first streamed byte and fill in as their input and result arrive. A subagent's own steps stay out of the main conversation. The todo list comes from TodoWrite, or from TaskCreate/TaskUpdate (Claude Code 2.1.34x offers those only with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`).
- **Dropped connection:** the pane tries again after 0.25, 0.5, 1, 2 and 4 seconds, for as long as the host terminal runs, and gets every event it missed. Reloading the mod or restarting Herdr reconnects the same way (a fresh copy asks for everything).
- **Closing the pane** kills the host terminal, which ends the bridge and Claude. Quitting Herdr doesn't: the agent keeps running in herdr-core and the chat comes back next time.
- Text follows the language picked in Deck settings (English, 中文, 日本語, 한국어, Français, Deutsch, Español or Русский). The bridge's log is English.

## Built from

- **Files:** `mods/deck-chat/` only. No layout, no keys. `mod.json`: `"place": "none"`, `"focusable": true`, an `overlay` of kind `popup` sized 2×2 px, and the palette entry `{ "title": "Chat: New Claude chat", "command": "mod.open", "args": { "name": "deck-chat" } }`.
- **Starting a chat** (`launch.js`): the overlay copy waits one tick, then runs `hc run --bg --json --keep --no-parent --label herdr.space=<space> --label herdr.tab=<tab> --cwd <folder> -- <login shell> -lic 'exec node "$0" "$@"' ~/.config/herdr-app/mods/deck-chat/bridge.mjs --kind claude --hand <handshake file>`. The terminal joins the tab as a pane; the overlay zooms it, records `deck.chat.pending` (`{ id, before }`), splits `{ mod: "deck-chat", props: { id, kind, hand, terminal, cwd } }` to its right and closes. The new chat pane finds itself as the `deck-chat` pane that wasn't there before, remembers it in `deck.chat.panes`, renames it, zooms it and focuses its input box.
- **The bridge** (`bridge.mjs`, Node 22 or newer, Node's own modules only): listens on 127.0.0.1 on a free port, writes `{ bridge, port, token, pid, terminal }` to the handshake file `~/.config/herdr-app/data/deck-chat/<id>.json` (mode 0600, removed when it ends), starts `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --replay-user-messages --permission-prompt-tool stdio --thinking-display summarized --session-id <new uuid>` (without `--thinking-display summarized`, `-p` streams thinking blocks empty), reports `ESC ] 7501 ; state=<idle|working>:app=claude-code BEL` to its terminal and logs what happens. It ends when the pane says `end`, on SIGHUP/SIGTERM/SIGINT, a second after Claude exits, or after two minutes if no pane ever connected.
- **Pane ↔ bridge** (`lib/protocol.js` says it all): NDJSON over TCP. The pane's first line is the token, then `hello { after, bridge }`; the bridge answers `welcome`, replays every numbered event after `after` (all of them for another bridge's id), then streams new ones. A second pane that says hello takes over; the first is told `replaced`.
- **Modules:** `main.js` (overlay or pane), `launch.js`, `pane.js` (the pane: finding itself, closing), `conn.js` (handshake, connection, reconnecting, the chats kept across reloads on `globalThis`), `messages.js` (the list), `cards.js` (answers with their code, thinking, tool calls, todo and plan), `filetab.js` (opening a file in a tab, as Deck's Files does), `composer.js` (the input box), `kit.js` (Deck's palette with the picked accent, the picked language, small elements; the same file in every Deck mod), `ui.js` (this mod's icons), `bridge.mjs`, and `lib/`: `protocol.js` (events and commands, the line reader), `adapters.js` (agent families by kind), `claude.js` (the Claude adapter), `claudetools.js` (Claude's tools as cards, its todo list), `tools.js` (the cards: output kept short, diffs), `markdown.js` (an answer cut into prose and code blocks), `server.js` (the bridge's TCP side), `items.js` (events into the items the pane draws), `host.js` (the host terminal's command line), `terminal.js` (OSC 7501 and log lines), `format.js`, `theme.js`, `i18n.js`, and one dictionary per language. `lib/` has no Herdr imports and is tested under Node (`tests/`); `server.js` and `bridge.mjs` use Node's own modules and never load in Herdr.
- **`herdr` functions:** `exec`, `hc`, `appHome`, `home`, `focused`, `spaces`, `panes`, `terminals`, `run`, `notify`, `readTextFile`, `shared`, `setShared`, `props`, `closeOverlay`, `nextCommand`, `window`, `theme`, `settings`, `machines`, `checking`; modules `net`, `buffer`.
- **Commands:** `pane.zoom`, `pane.split`, `pane.rename`, `pane.focus`, `terminal.kill`, `tab.new` and `tab.select` (a file from a Read card: `tab.new { name, mod: "deck", props: { part: "file", path, on, root, space, tabName } }`, the tab Deck's Files opens).
- **Shared state:** `deck.chat.pending`, `deck.chat.panes`, `deck.fileTabs` (the file tabs Deck knows, so a file already open gets its tab shown); reads `deck.lang`, `deck.accent`.
- **Programs it runs (tell the person):** `hc run` for the host terminal, which runs the person's login shell and `node` with the bridge; the bridge runs `claude` (whatever `claude` the login shell finds, so wrappers on PATH apply). `sh -c 'printf %s "$SHELL"'` to learn the login shell.

## Watch out

- The host terminal must start through an interactive login shell: herdr-core's own environment has no `node` from nvm and none of the PATH entries a person adds in their rc file. A shell that isn't sh-like (fish) falls back to `/bin/sh`.
- Props are fixed at the split and a mod pane's props aren't in `panes()`, so the pane learns its own pane id from `deck.chat.pending` once, then from `deck.chat.panes`. `close()` runs on app quit too: only a pane gone from `panes()` a tick later kills the agent.
- The token never goes in argv or the log (`ps` shows argv); only the handshake file (0600) holds it. Herdr makes `data/deck-chat/` itself, readable by others, so the file's own mode is what keeps the token private.
- A pane in a tab nobody has looked at yet doesn't start (Herdr starts a copy when it first shows), so a chat restored after a restart reconnects when its tab is shown.
- `herdr-app check` runs the constructor: the connection, timers and the launch are guarded with `checking()`.
- Renaming the folder means renaming `mods/deck-chat/` in `launch.js` (the bridge path), the `mod: 'deck-chat'` in the split and in `newChatPane`, the `mod.open` name in `mod.json`, and the icon paths in `ui.js`.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/deck-chat` passes; `npm run test:herdr` passes.
- "Chat: New Claude chat" in the palette shows the chat pane zoomed over a new terminal in the tab within a few seconds, and `herdr-app ls` lists that terminal with `app: "claude-code"`.
- A message gets an answer that streams in; the tab's dot shows working, then done.
- Asking Claude to read a file, run `ls`, edit a line and answer with a code block shows "Thinking…" then "Thought for Ns", a Read, Ran and Edited line each turning then ✓, the edit's diff open, and the code block colored.
- Closing the chat pane leaves the terminal `finished` (`hc get <t>`), and no `bridge.mjs` or `claude -p` process for it.
