# Deck Git

A Git panel that follows the focused terminal's repository, on this computer or a remote machine. Changes are grouped staged, unstaged and untracked, each file opening a unified or side-by-side diff. History is a lane graph with ref badges, a filter, commit details, and double-click to check out. It is the Git page of the Deck layout, and works on its own in any layout's side column.

![Deck Git](preview.png)

## What you see

One column, meant for a side column 340–1000px wide (Deck gives it 480px). Background `chrome`, 1px `border` dividers, JetBrains Mono for labels and numbers. Colors come from the theme: `add` is `ansi2`, `del` is `ansi1`, `warn` is `ansi3`, `line2` is `input` (else `border`), `fg2` is `ansi7` on dark themes. The accent is the theme's, or the one picked in Deck settings when Deck is installed.

| Region | Size | Shows |
| --- | --- | --- |
| Head | 40px | repository folder name (13px semibold), a 22px branch chip (branch icon in `accent`, mono 11px), `↑ahead ↓behind` when the upstream differs, the machine tag for a remote space, the repository path (mono 11px, `dim`), a refresh button |
| Views | 40px | `CHANGES n` and `HISTORY n` (`500+` at the limit); on History, a 170px "Filter commits" field and a filter button, lit in `accent` while a filter is on |
| List | rest, min 80px | the changes or the history |
| Bottom | 380px, drag to resize (min 160px) | a file's diff or a commit's details, under a 5px divider that turns `accent` on hover |

- **Changes:** groups `STAGED`, `CHANGES`, `UNTRACKED` with counts; empty groups hidden. A 26px row: status letter (M `warn`, A `add`, D `del`, R/C `done`, U `del`, untracked shown as U in `add`), file name, its folder in `dim`, then `+a −d` and a five-cell bar (`bin` for binary files). The picked row has `selected` and a 2px `accent` left border. A clean tree shows "Working tree clean" and the branch, with its upstream.
- **History:** 26px rows, lanes 12px apart. Dark lane colors `#c8f25a #5ab0ff #f2a65a #c792ea #4fd1c5 #ff7b72 #e9d35b #7fd6e8`, light `#4d7c0f #1d6fd8 #c96a14 #8238b8 #0d8a7e #cf2d2a #a37b00 #0e7490`; the first lane is `accent`. A commit is a 4px dot, a merge a hollow 3.6px ring, HEAD gets a 7px `accent` ring. With uncommitted changes a dashed row "Uncommitted changes (n)" sits on top. Ref badges: HEAD `● name` filled `accent`, branches `accent` tint, remotes `done` tint, tags `◆ name` `warn` tint, stash `muted`. Then the subject (`muted` for merges), author (64px) and age.
- **Diff:** a 34px bar with back, file name, `staged · path` (or `abc1234 · path`), `SPLIT` and `WRAP` toggles, close. Below, unified or side-by-side rows; added lines tinted `add`, removed `del`.
- **Commit details:** subject, body, ref badges, then `commit` (12-char hash in `accent`, click copies), `author` with email, `date` with how long ago, `parents` (click to open), `changes` (`n files · +a −d`), and the commit's files.

## How it behaves

- Follows the focused terminal: the active space's focused pane's folder, on that space's machine. Changing focus reloads.
- Reloads when files change (folder watch, 800ms settle) on this computer, and every 10s while the window is visible. Remote spaces use the 10s refresh only.
- Click a file: its diff opens below and follows the file as it changes. Untracked files show as all added (first 5,000 lines); binary files say so.
- Click a commit: its details. Click a file in it: that file's diff in the commit (first parent). Back returns to the commit.
- Double-click a commit (or two clicks within 400ms in the graph): `git switch` to its local branch, else a detached checkout. A toast reports success or Git's reason, without its hints. Git refuses anything that would lose changes. Already there: "Already on {branch}".
- Right-click a file: Open in Files (only in the Deck layout), Copy path, Copy relative path, Insert path into terminal (pasted at the prompt, no Enter). Right-click a commit: Copy commit hash, Copy subject. Arrow keys and Enter work in the menu; Esc closes it.
- Filter field: matches subject, author, hash prefix or ref name, as a flat list. Filter menu: "Collapse All Merges (First Parent only)" and "Filter by Active Branch", both remembered.
- The view, split, wrap and bottom height are remembered.
- Text follows the language picked in Deck settings (English, 中文, 日本語, 한국어, Français, Deutsch, Español or Русский).
- States: no focused folder ("No folder"), a machine that can't be reached, loading, and "Not a git repository".

## Built from

- **Files:** `mods/deck-git/` only. No keys, no layout. `mod.json` is `{ "place": "none" }`: add a block `{ "mod": "deck-git" }` where it should show, such as a right column of about 480px. In Deck it is the `deck-git` child of the `deck-panel` stack.
- **Modules:** `main.js` draws the Git view, or a popup menu when `props.menu` is set. `git.js` (the view), `diffview.js` (diff rows, unified and split), `menu.js` (menus whose items carry serializable actions: copy, insert, run, shared, file, reveal), `kit.js` (Deck's palette with the picked accent, the picked language, small elements; the same file in every Deck mod), `ui.js` (this mod's icons and icon buttons), `nav.js` (the focused folder, Deck hand-offs), and `lib/`: `gitparse.js`, `graph.js` (lane layout), `diff.js`, `format.js`, `theme.js` (Deck's accents), `i18n.js`, and one dictionary per language (`zh.js`, `ja.js`, `ko.js`, `fr.js`, `de.js`, `es.js`, `ru.js`). `lib/` has no Herdr imports and is tested under Node. Icons are in `icons/`.
- **Popups:** `openOverlay({ mod: "deck-git", kind: "popup", width, height, props: { menu: "items", items } })`.
- **`herdr` functions:** `exec`, `readTextFile`, `watchFolder`, `openOverlay`, `closeOverlay`, `notify`, `shared`, `setShared`, `props`, `run`, `layout`, `spaces`, `panes`, `focused`, `machines`, `theme`, `settings`, `home`, `window`, `checking`.
- **Commands:** `pane.focus` and `terminal.paste` (insert path); `layout.select` and `layout.show` (Open in Files, Deck only).
- **Shared state:** reads `deck.lang` and `deck.accent`; reads and writes `deck.git.log` (history filters); writes `deck.files.request` for Deck's Files page.
- **Programs it runs (tell the person):** `git`, through `exec` with `on` for a remote space. Reads use `--no-optional-locks -c core.quotepath=false`: `rev-parse`, `status --porcelain=v1 -z`, `diff --numstat -z`, `rev-list --count`, `log`, `show`, `diff-tree`. The only write is the checkout on double-click.

## Watch out

- The popup is this mod opened again with `props.menu`. Renaming the folder means renaming the `mod` in `openOverlay` and the `mods/deck-git/icons/` paths in `ui.js`.
- The graph is a virtual list: its rows are rebuilt every frame and can't hold handlers. The list's `on_item_click` and `on_item_secondary_click` take the clicks, so a double-click is two clicks on one row within 400ms.
- Parse Git output with `-z` (NUL-separated): paths can hold spaces, quotes and newlines.
- History stops at 500 commits.
- `herdr-app check` runs the constructor: the timer is guarded with `checking()`, and so are the remembered settings.
- A hidden copy keeps running: the 10s refresh skips while the window isn't visible.
- Without Deck, "Open in Files" is left out of the menu and the language is English.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/deck-git` passes.
- In a scratch repository with one staged, one unstaged and one untracked file, Changes lists them under three groups; clicking each shows its diff, and `SPLIT` puts it side by side.
- Saving a file in a terminal updates Changes within about a second.
- History draws the graph with the HEAD ring; clicking a commit shows its details; double-clicking another branch's tip switches to it and a toast says so.
- Right-click a file, Copy path, and the path is on the clipboard.
- On a remote space, the head shows the machine tag and the repository there.
