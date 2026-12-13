# Deck Browser

A browser tab that runs on the space's own machine. On this computer it starts headless Chrome; in a remote space it starts Chrome there and comes back through an SSH tunnel, so `localhost:8080` is that machine's dev server. The page streams into the tab and your pointer, wheel, keys and clipboard go back. It is the browser tab of the Deck layout, and works on its own from the command palette.

![Deck Browser](preview.png)

## What you see

A tab whose content is a 38px toolbar over the page. Colors come from the theme (`chrome` toolbar, `canvas` behind the page, `line2` is `input` else `border`); the accent is the theme's, or the one picked in Deck settings when Deck is installed. Mono labels in JetBrains Mono.

- **Toolbar** (38px, `chrome`, 1px `border` below): back and forward (26px, at 0.35 opacity when there is nowhere to go), reload (an × to stop while loading), the machine tag (a colored dot and `local`, or the machine's name), the URL field (28px, `panel2`, a globe that turns `accent` while loading, mono 11.5px, its border `accent` while focused), an `IME` toggle, new page, copy URL, and open in the local browser (http and https only).
- **Pages** (28px, only with two or more): one chip per page, the active one outlined in `accent`, each with an × to close it.
- **IME bar** (36px, while `IME` is on): a text field, `Insert`, `Insert ↵` in `accent`, and an × that closes the bar, for typing Chinese and other CJK text into the page.
- **Starting:** a box with the stage, "Starting local browser…" or "Starting browser on {machine}…", "Opening SSH tunnel to {machine}…", "Connecting to DevTools…", and below it "Local headless Chrome via CDP" or "Remote browser environment on {machine}".
- **Failed:** "Browser unavailable" with a `warn` globe, the machine tag, the reason, and Retry.
- **Running:** the page, drawn from JPEG frames as they arrive.

## How it behaves

- **Opening:** the palette's "Browser: New tab" opens one in the active space, on that space's machine, named `Browser` (`Browser · {machine}` when remote; `Browser 2` and on when taken). In Deck, New → Browser and `Deck: Browser` open the same tab. It loads Google unless given a URL.
- **Address:** Enter in the URL field goes there. Text that isn't a URL becomes a Google search; `host:port` and `localhost` get `http://`.
- **Input:** clicks, drags, wheel, keys and shortcuts go to the page. Copy and paste go through the clipboard. The page's viewport is the area under the toolbar, divided by Herdr's zoom and held to 320–2560 × 240–1600 px; it follows a resize 180 ms after it settles.
- **Pages:** links that open a new window add a page; the chips switch and close them.
- **Hidden:** the stream pauses when the window isn't visible, when Deck's agent board is in front, when another space is shown, or when the shown tab holds no browser pane (`deck-browser`, or `deck`); showing it again resumes. Another browser tab in front does not pause it (see Watch out).
- **Dropped connection:** it reconnects to the same browser after 1, 2, 4, 8 and 15 seconds, keeping its pages and history; then it offers Retry. Reloading the mod or restarting Herdr reattaches to the browser too.
- **Closing the tab** stops its browser and SSH tunnel and removes its profile and frames.
- Text follows the language picked in Deck settings (English, 中文, 日本語, 한국어, Français, Deutsch, Español or Русский), and the browser's language follows.

## Built from

- **Files:** `mods/deck-browser/` only. No layout, no keys. `mod.json`: `"place": "none"`, an `overlay` of kind `popup` sized 2×2 px (a width or height up to 1 would be a share of the window), and the palette entry `{ "title": "Browser: New tab", "command": "mod.open", "args": { "name": "deck-browser" } }`.
- **Opening a tab:** `mod.open` shows the mod as that tiny overlay; `main.js` sees `props().overlay`, calls `openBrowserTab()` and closes the overlay at once. `openBrowserTab` runs `tab.new { space, name, mod: "deck-browser", props: { id, on, url, space, tabName } }`. Any other copy is a tab: `main.js` draws `BrowserTab` with its props.
- **Modules:** `browser.js` (the tab: launch, tunnel, CDP, screencast, input, toolbar), `kit.js` (Deck's palette with the picked accent, the picked language, small elements; the same file in every Deck mod), `ui.js` (this mod's icons and icon buttons), `nav.js` (Deck's center stack: `showMain`, `boardActive`), and `lib/`: `browser.js` (URL rules, the `sh` scripts, CDP key and mouse mapping, frame slots, input coalescing), `theme.js`, `i18n.js`, and one dictionary per language (`zh.js`, `ja.js`, `ko.js`, `fr.js`, `de.js`, `es.js`, `ru.js`). `lib/` has no Herdr imports and is tested under Node. Icons are in `icons/`.
- **`herdr` functions:** `exec`, `hc`, `appHome`, `settings`, `run`, `notify`, `spaces`, `panes`, `layout`, `shared`, `setShared`, `props`, `closeOverlay`, `machines`, `theme`, `window`, `checking`; modules `fs/promises`, `websocket`, `buffer`.
- **Commands:** `tab.new`; `layout.select` (leaving Deck's board for the tab).
- **Shared state:** `deck.browserTabs` (which tabs are browsers, for Deck's tab strip and pane header), `deck.browserSessions` (each tab's browser PID, profile and tunnel, for reattaching); reads `deck.lang`, `deck.accent`, `deck.board.open`.
- **Programs it runs (tell the person):** POSIX `sh` scripts through `exec` (with `on` for a remote space) that start Chrome or Chromium headless with its own profile under the system temp folder and `--remote-debugging-port`; `hc machine ls --json` and `ssh -N -L` from this computer for a remote space; `ps`, `kill` and `rm` to stop and clean up that tab's processes and files. Frames are written under `~/.config/herdr-app/data/deck/browser/<tab>/`.

## Watch out

- Chrome or Chromium must be installed on the machine the space lives on. A remote machine needs key-based `ssh` from this computer as `hc machine ls` lists it (BatchMode, no password prompt).
- A host call made before the opening click returns never settles once a menu closes: the start waits one tick (`cx.sleep(0)`) before its first call.
- Name every process and file by the tab id (`deck-launch:<id>`, `deck-tunnel:<id>`, profiles `herdr-deck-browser.<id>.*`): a tab closed while starting never learns its browser's PID, so cleanup goes by name.
- Frames alternate between two image slots, with a new file name each time, because the image cache keeps a path's first picture.
- Typing in the URL or IME field must not reach the page: their mouse-downs stop propagation and the page has its own focus handle.
- Renaming the folder means renaming the `mod` in `openBrowserTab`, the `p.mod === 'deck-browser'` check in `isVisible`, the `mod.open` name in `mod.json`, and the `mods/deck-browser/icons/` paths in `ui.js`.
- `isVisible` knows a tab by its name, so a renamed tab still counts as shown while the shown tab holds any browser pane: two browser tabs both keep streaming while either is in front.
- Limits: the viewport is held to 320–2560 × 240–1600 px, and `deck.browserTabs` keeps the last 40 tabs.
- `herdr-app check` runs the constructor: timers and the launch are guarded with `checking()`.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/deck-browser` passes.
- "Browser: New tab" in the palette opens a `Browser` tab showing Google within 10 seconds on this computer, and `herdr-app status` lists no `deck-browser` overlay.
- Typing `localhost:<port>` of a running dev server shows its page; clicking and typing in it work.
- In a remote space, the stages include the SSH tunnel, and `localhost` pages are that machine's.
- Switching to a terminal tab pauses the stream (no new frames); switching back resumes it.
- Closing the tab leaves no `herdr-deck-browser` Chrome process for it (`ps ax | grep herdr-deck-browser`).
