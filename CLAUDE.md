# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Deck: a three-column layout, theme and mod for the **Herdr app** (a desktop app for terminals and coding agents, drawn natively with GPUI). Spaces and agents on the left, the tab's terminals in the middle, Files / Git / Agent panels on the right. The layout lives under `herdr/`; parts that are mods of their own live under `packages/<name>/` (today `packages/deck-git`, the Git page, and `packages/deck-browser`, the browser tab). Nothing does anything until installed into Herdr's config folder.

Herdr's own manual is `~/.config/herdr-app/AGENTS.md` (rewritten by Herdr on every start). Read the relevant sections before changing layouts, keys or mod APIs. The API truth is the generated type files, not memory: `herdr/mods/deck/gpui-kit.d.ts` (elements, `declare module "herdr"` near the end) or `~/.config/herdr-app/herdr.d.ts`. Both `.d.ts` and `jsconfig.json` are generated/untracked; don't edit or commit them.

## Commands

```sh
npm run test:herdr                                   # all tests (node --test, no deps)
node --test herdr/tests/gitparse.test.mjs            # one file
node --test --test-name-pattern 'saved order' herdr/tests/order.test.mjs   # one test

sh herdr/install.sh                                  # copy mod/layout/theme into ~/.config/herdr-app ($HERDR_APP_HOME), merge free keys into keys.json
herdr-app check ~/.config/herdr-app/mods/deck        # load + render the installed mod once; must pass before calling a change done
herdr-app status                                     # layout/mod errors in the running window
herdr-app shot /tmp/x.png                            # screenshot the running window
```

Herdr hot-reloads on save, so after `install.sh` the running window picks up changes. `install.sh` uses `rsync --delete`: the installed `mods/deck`, `mods/deck-git` and `mods/deck-browser` are overwritten from this repo.

## Architecture

**One mod, many parts.** `herdr/layouts/deck.json` places the `deck` mod in many blocks, each with `props.part` (`head`, `spaces`, `agents`, `foot`, `tabs`, `pane`, `board`, `rtabs`, `files`, `agent`, …). `mods/deck/main.js` maps the part name to a class (`PARTS`); `props.menu` instead renders `menu.js` (popups opened via `openOverlay({ mod: 'deck', props: { menu: … } })`). File and browser tabs are the same mod opened with `tab.new { mod, props }` (`file` → `preview.js`, `browser` → `browser.js`). Each part is an independent copy with its own lifetime.

**Parts that are mods of their own** (`packages/<name>/mods/<name>/`, published to herdr.dev/mods with their own `RECIPE.md` and `preview.png`): the layout block names the mod instead of `{ mod: 'deck', props: { part } }`. A mod loads only from its own folder, so each carries copies of the deck helpers it needs (`kit.js` holds the palette, language and small elements; each mod's `ui.js` adds only its own icons, since icon paths name the mod); `herdr/tests/copies.test.mjs` lists them and fails when a copy differs from `mods/deck`'s, so a fix goes into every copy. Each mod has its own dictionary per language (`lib/zh.js`, `lib/ja.js`, `lib/ko.js`, `lib/fr.js`, `lib/de.js`, `lib/es.js`, `lib/ru.js`), checked by `tests/i18n.test.mjs`. `install.sh` installs every package's mods.

**Talking between parts:**
- `shared()` / `setShared()` keys under `deck.*` (language, accent, agent entries, Files requests/roots, the agent the Agent panel shows). Changing one re-renders every part.
- `data.js` keeps one store on `globalThis[Symbol.for('herdr.deck.data')]` for agent usage, accounts and quotas, shared by all copies and surviving reloads. Parts poll `rev()` on a timer and `cx.notify()` when it changes.
- `nav.js` moves between parts by toggling layout nodes (`deck-left`, `deck-right`, `deck-files`/`deck-git`/`deck-agent`).
- Palette commands and keys (`deck.files`, `deck.left`, …, declared in `mod.json` and `herdr/keys.json`) are received only by `tabs.js`'s `nextCommand()` loop, because that strip is always shown.

**Pure vs. UI code.** `mods/deck/lib/*.js` has no `herdr` or `gpui-kit` imports, so it runs under Node; every test imports only from `lib/`. Top-level `mods/deck/*.js` are GPUI views and are not unit-tested (verify with `herdr-app check` and the running app). Put parsing, formatting and logic in `lib/` with a test.

**Remote machines.** Spaces can live on other machines. Work there goes through `exec(cmd, args, { on: machine })` or `hc`. Collectors (`lib/collect.js`, `lib/usage.js`, `lib/download.js`, `lib/browser.js`) are POSIX `sh`/awk scripts that summarize on the remote side so only small output travels; they must run on macOS and Linux. Several tests execute these scripts for real.

**Agents** recognized: Claude Code, Codex, Antigravity (`data.js` `kindOf`, `lib/entries.js` for per-machine overrides and custom entries). Usage/context comes from their session logs. `lib/sessionlog.js` reads a log as the whole conversation (boundaries included, no imports, so other mods can carry a copy); `continue.js` + `lib/handoff.js` hand the part after the last boundary to a new agent.

**Browser tab** (`browser.js`, `lib/browser.js`): headless Chromium on this or a remote machine, CDP over `ssh -L` when remote, JPEG screencast frames, input forwarded back over CDP. An HTML file's `Rendered` preview mounts the same class with `props.embedded` (no toolbar, no browser-tab entry, `shown()` from the host), because GPUI's `TextView.html` runs no CSS or scripts; `Raw` stops it. Tabs are the `deck-browser` mod (`packages/deck-browser`), which ships the same `browser.js`; `openBrowserTab` opens it, and its palette entry opens a 2×2 px overlay (sizes up to 1 are a share of the window) that calls `openBrowserTab` and closes itself. The deck mod's `browser` part only keeps tabs opened before the split.

## Rules that bite

- **i18n:** all user-facing text goes through `tr('English text', vars)` (or `Field('placeholder')`). English is the key; every language dictionary in the mod's `lib/` (`zh.js`, `ja.js`, `ko.js`, `fr.js`, `de.js`, `es.js`, `ru.js`, listed in `lib/i18n.js` `LANGS`) must have an entry with the same `{names}`. `tests/i18n.test.mjs` scans every `tr(`/`Field(` literal and fails on missing translations. Pass literals, not variables, so the scan sees them.
- **`checking()`:** `herdr-app check` runs `init` for real. Guard timers, `exec`, `writeTextFile` and shared/order writes with `if (checking()) return`. `window()` is null during a check.
- **No module-level side effects:** a broken save still runs top-level code but keeps the old build. Set up state lazily (see `store()` in `data.js`).
- **Hidden copies keep running.** Timers fire even when a block is hidden; poll gently and skip work when `window()?.visible === false`.
- No DOM, CSS, Node APIs or `setTimeout`. Use `cx.timer`, `cx.spawn`, and the modules the `.d.ts` declares (`fs/promises`, `websocket`, `buffer`, …).
- UI colors come from `palette()` (in `kit.js`, imported through `ui.js`) (theme + the accent picked in settings, plus derived names like `add`, `del`, `warn`). Fixed hex is kept to categorical sets (machine hues, git graph lanes) and transparent `'#00000000'`.

## Conventions

- Commits: `feat(herdr): …` / `fix(herdr): …`, on a `feat/…` or `fix/…` branch merged into `main` with a merge commit. Review fixes land as `fix(herdr): address review-diff findings`.
- The visual reference is a web prototype in the private sibling repo `../herdr-spike`; "in line with the prototype" refers to it.
- Comments describe what the code is for, in plain sentences; match the existing style.
- `herdr/` is also the folder people hand to a Herdr agent ("add this layout: …/tree/main/herdr"). The agent reads `herdr/RECIPE.md` and copies the files by Herdr's rules, so update the recipe when the layout, parts, keys or what the mod runs change, and keep `herdr/preview.png` current.
