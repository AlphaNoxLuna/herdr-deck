# Deck Chat

Claude Code as a chat instead of its terminal UI: your messages on the right, Claude's answers as Markdown streaming in word by word, an input box at the bottom. The agent still runs in a terminal of the tab (its host terminal), so Herdr shows it like any other agent: in the agent list, on the board, as the tab's state dot, with "Needs you" and "finished" notices. Closing the chat ends the agent. It is the Chat Mode of the Deck layout, and works on its own from the command palette.

![Deck Chat](preview.png)

## What you see

A pane zoomed over the agent's host terminal, named "Claude chat". Colors come from the theme (`background` behind the chat, `raised` bubbles, `panel2` input box, `line2` borders); the accent is the theme's, or the one picked in Deck settings when Deck is installed. Mono labels in JetBrains Mono.

- **Messages** (a 780px column, centered): your messages as bubbles on the right (`raised`, 1px `line2`, corners 12/12/4/12), Claude's answers as Markdown at 13.5px, a `▍` at the end of an answer while it streams. A failed turn leaves Claude's own words in `warn`.
- **Below the last message:** a turning ring and "Working · 12s" while Claude works; "Connecting…" or "Reconnecting…" while the pane reaches its bridge; "This agent has ended." with the exit code and Claude's last stderr lines once it's gone; "The chat bridge didn't start." when it never came up.
- **Before the first message:** the Claude Code tile, its name, the model and the folder; "Starting Claude…" until the bridge answers.
- **Input box** (the same 780px column, `panel2`, rounded 12, its border `accent` while focused): a field that grows from one to eight lines, placeholder "Message Claude…", and a send button (↑ on `accent`, dimmed until there's text and Claude is idle).
- **Model and effort chips** (left of the bar under the field, mono 11px): the model (Claude's tile and the model's name, e.g. "Opus 5.5") and "effort xhigh"; the effort chip is left out for a model that takes none. A staged pick turns its chip `accent` with a dashed outline and a NEXT mark. Each opens a panel above it (`popover`, 1px `line2`, rounded 9): the model panel has the agent families on the left (150px; the shown one `selected`, a dot on the next model's family) and the family's models on the right, older ones under "More models", "current" beside the model in use and a check on the next one, "Takes effect from your next message." at the bottom; it is as tall as the tallest family's list (at most 320px, then it scrolls), so it doesn't jump while the pointer moves between families. The effort panel lists the next model's levels the same way.
- **A line over each answer** (mono 10.5px, `dim`): the model and effort the turn runs on, "Haiku 5.5 · low".

## How it behaves

- **Starting:** the palette's "Chat: New Claude chat" starts a chat in the shown tab, in the focused terminal's folder (else the space's). A space on another machine isn't supported yet.
- **Sending:** Enter or ↑ sends; the message shows at once and the answer streams in. While Claude works the box keeps your text but doesn't send.
- **Model and effort:** picking only stages a value for the next message; picking the one in use again takes it back. The next message carries what is staged; before handing it to Claude the bridge runs `set_model` and `apply_flag_settings`, reads `get_settings` back, and the chip drops its NEXT mark once the agent uses it. While Claude works nothing is sent, so a pick waits for the turn to end. Typing `/model` or `/effort` and Enter opens that panel instead of sending it. The models and levels are what the installed `claude` lists (`list_models`); the `default` entry and the model it stands for are one row.
- **Approvals:** a tool that needs approval (editing a file, a command outside the allowed ones) is refused for now, and the host terminal's log says so; Claude carries on without it.
- **Following:** new output scrolls the list to the end if it was at the end.
- **Stopping from outside:** Esc pressed in the host terminal stops the turn, as it does in Claude's own UI. That is what `hc interrupt` presses, so other agents and Deck's "Stop after the handoff" can stop a chat; Ctrl-C there ends the agent.
- **In the rest of Deck:** the agent shows in the agent list, on the board and in the Agent panel like Claude in its terminal UI: Deck's usage collector follows the bridge's session file (below) to the session's log, so usage, context, the last prompts and "Continue in another agent" read the right session, also after `/clear`, and the cost is what Claude reports after each turn.
- **Dropped connection:** the pane tries again after 0.25, 0.5, 1, 2 and 4 seconds, for as long as the host terminal runs, and gets every event it missed. Reloading the mod or restarting Herdr reconnects the same way (a fresh copy asks for everything).
- **Closing the pane** kills the host terminal, which ends the bridge and Claude. Quitting Herdr doesn't: the agent keeps running in herdr-core and the chat comes back next time.
- Text follows the language picked in Deck settings (English, 中文, 日本語, 한국어, Français, Deutsch, Español or Русский). The bridge's log is English.

## Built from

- **Files:** `mods/deck-chat/` only. No layout, no keys. `mod.json`: `"place": "none"`, `"focusable": true`, an `overlay` of kind `popup` sized 2×2 px, and the palette entry `{ "title": "Chat: New Claude chat", "command": "mod.open", "args": { "name": "deck-chat" } }`.
- **Starting a chat** (`launch.js`): the overlay copy waits one tick, then runs `hc run --bg --json --keep --no-parent --label herdr.space=<space> --label herdr.tab=<tab> --cwd <folder> -- <login shell> -lic 'exec node "$0" "$@"' ~/.config/herdr-app/mods/deck-chat/bridge.mjs --kind claude --hand <handshake file>`. The terminal joins the tab as a pane; the overlay zooms it, records `deck.chat.pending` (`{ id, before }`), splits `{ mod: "deck-chat", props: { id, kind, hand, terminal, cwd } }` to its right and closes. The new chat pane finds itself as the `deck-chat` pane that wasn't there before, remembers it in `deck.chat.panes`, renames it, zooms it and focuses its input box.
- **The bridge** (`bridge.mjs`, Node 22 or newer, Node's own modules only): listens on 127.0.0.1 on a free port, writes `{ bridge, port, token, pid, terminal }` to the handshake file `~/.config/herdr-app/data/deck-chat/<id>.json` (mode 0600, removed when it ends), starts `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --replay-user-messages --permission-prompt-tool stdio --session-id <new uuid>`, reports `ESC ] 7501 ; state=<idle|working>:app=claude-code BEL` to its terminal and logs what happens. It reads its terminal's keys raw: Esc sends Claude an `interrupt`, Ctrl-C ends the bridge. While it runs it keeps the session file `~/.cache/herdr-deck/chat/sessions/<its pid>.txt` (mode 0600, removed when it ends; files of bridges that died are cleared when the next one starts): `kind=`, `session=` (the session id, the new one after `/clear`), `cwd=` and, once a turn has ended, `cost=` (Claude's `total_cost_usd`), one a line. Deck's `USAGE_SH` reads it when the agent's terminal runs a bridge, because the terminal's own process is node, not Claude. It ends when the pane says `end`, on SIGHUP/SIGTERM/SIGINT, a second after Claude exits, or after two minutes if no pane ever connected.
- **Pane ↔ bridge** (`lib/protocol.js` says it all): NDJSON over TCP. The pane's first line is the token, then `hello { after, bridge }`; the bridge answers `welcome`, replays every numbered event after `after` (all of them for another bridge's id), then streams new ones. A second pane that says hello takes over; the first is told `replaced`.
- **Modules:** `main.js` (overlay or pane), `launch.js`, `pane.js` (the pane: finding itself, closing), `conn.js` (handshake, connection, reconnecting, the chats kept across reloads on `globalThis`), `messages.js` (the list), `composer.js` (the input box), `models.js` (the model and effort chips and panels), `kit.js` (Deck's palette with the picked accent, the picked language, small elements; the same file in every Deck mod), `ui.js` (this mod's icons), `bridge.mjs`, and `lib/`: `protocol.js` (events and commands, the line reader), `adapters.js` (agent families by kind), `claude.js` (the Claude adapter), `server.js` (the bridge's TCP side), `items.js` (events into the items the pane draws), `models.js` (the staging rule, the families, `/model` and `/effort`), `sessionfile.js` (the session file), `host.js` (the host terminal's command line), `terminal.js` (OSC 7501 and log lines), `format.js`, `theme.js`, `i18n.js`, and one dictionary per language. `lib/` has no Herdr imports and is tested under Node (`tests/`); `server.js` and `bridge.mjs` use Node's own modules and never load in Herdr.
- **`herdr` functions:** `exec`, `hc`, `appHome`, `home`, `focused`, `spaces`, `panes`, `terminals`, `run`, `notify`, `readTextFile`, `shared`, `setShared`, `props`, `closeOverlay`, `nextCommand`, `window`, `theme`, `settings`, `machines`, `checking`; modules `net`, `buffer`.
- **Commands:** `pane.zoom`, `pane.split`, `pane.rename`, `pane.focus`, `terminal.kill`.
- **Shared state:** `deck.chat.pending`, `deck.chat.panes`; reads `deck.lang`, `deck.accent`.
- **Programs it runs (tell the person):** `hc run` for the host terminal, which runs the person's login shell and `node` with the bridge; the bridge runs `claude` (whatever `claude` the login shell finds, so wrappers on PATH apply). `sh -c 'printf %s "$SHELL"'` to learn the login shell.

## Watch out

- The host terminal must start through an interactive login shell: herdr-core's own environment has no `node` from nvm and none of the PATH entries a person adds in their rc file. A shell that isn't sh-like (fish) falls back to `/bin/sh`.
- Props are fixed at the split and a mod pane's props aren't in `panes()`, so the pane learns its own pane id from `deck.chat.pending` once, then from `deck.chat.panes`. `close()` runs on app quit too: only a pane gone from `panes()` a tick later kills the agent.
- The token never goes in argv or the log (`ps` shows argv); only the handshake file (0600) holds it. Herdr makes `data/deck-chat/` itself, readable by others, so the file's own mode is what keeps the token private.
- A pane in a tab nobody has looked at yet doesn't start (Herdr starts a copy when it first shows), so a chat restored after a restart reconnects when its tab is shown.
- `herdr-app check` runs the constructor: the connection, timers and the launch are guarded with `checking()`.
- Deck trusts a session file only while its pid runs a file named `bridge….mjs` (a pid reused after a crash isn't a bridge's): keep `bridge` in the bridge's file name and `.mjs` at its end.
- Renaming the folder means renaming `mods/deck-chat/` in `launch.js` (the bridge path), the `mod: 'deck-chat'` in the split and in `newChatPane`, the `mod.open` name in `mod.json`, and the icon paths in `ui.js`.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/deck-chat` passes; `npm run test:herdr` passes.
- "Chat: New Claude chat" in the palette shows the chat pane zoomed over a new terminal in the tab within a few seconds, and `herdr-app ls` lists that terminal with `app: "claude-code"`.
- A message gets an answer that streams in; the tab's dot shows working, then done.
- Picking Haiku 5.5 and effort low marks both chips NEXT; the next answer opens with "Haiku 5.5 · low" and the marks go.
- Closing the chat pane leaves the terminal `finished` (`hc get <t>`), and no `bridge.mjs` or `claude -p` process for it.
