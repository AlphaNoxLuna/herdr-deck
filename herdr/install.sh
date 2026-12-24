#!/bin/sh
# Copies the Deck layout, its mods and theme into Herdr's folder (saving reloads them live).
set -e
here=$(cd "$(dirname "$0")" && pwd)
app=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
mkdir -p "$app/mods/deck" "$app/layouts" "$app/themes"
# The deck's keys go into the person's keys.json, added only where a key is still free. This comes
# before the mods: Herdr rebuilds its keymap when keys.json changes, and the mods reloading after
# that bind their own keys again (deck-chat's Enter).
if [ -f "$app/keys.json" ]; then
  node -e '
    const fs = require("fs")
    const [mine, theirs] = process.argv.slice(1).map((p) => JSON.parse(fs.readFileSync(p, "utf8")))
    let added = 0
    for (const [section, keys] of Object.entries(mine)) {
      theirs[section] ??= {}
      for (const [key, action] of Object.entries(keys)) {
        if (key in theirs[section]) continue
        if (action === "deck.terminal" && theirs.global?.[key] !== "tab.new") continue
        theirs[section][key] = action
        added++
      }
    }
    if (added) fs.writeFileSync(process.argv[2], JSON.stringify(theirs, null, 2) + "\n")
    console.log(added ? `added ${added} deck keys to ${process.argv[2]}` : "deck keys already in place")
  ' "$here/keys.json" "$app/keys.json"
else
  echo "no keys.json yet: open Herdr once, then run this again for the deck keys"
fi
rsync -a --delete --exclude jsconfig.json --exclude '*.d.ts' "$here/mods/deck/" "$app/mods/deck/"
# The parts that are mods of their own (packages/<name>/mods/<mod>), which the layout uses too.
for mod in "$here"/../packages/*/mods/*/; do
  name=$(basename "$mod")
  mkdir -p "$app/mods/$name"
  rsync -a --delete --exclude jsconfig.json --exclude '*.d.ts' "$mod" "$app/mods/$name/"
done
cp "$here/layouts/deck.json" "$app/layouts/deck.json"
[ -f "$here/layouts/deck.svg" ] && cp "$here/layouts/deck.svg" "$app/layouts/deck.svg"
cp "$here/themes/deck.json" "$app/themes/deck.json"
cp "$here/themes/deck-light.json" "$app/themes/deck-light.json"
echo "installed to $app"
