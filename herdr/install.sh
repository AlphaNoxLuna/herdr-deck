#!/bin/sh
# Copies the Deck layout, its mod and theme into Herdr's folder (saving reloads them live).
set -e
here=$(cd "$(dirname "$0")" && pwd)
app=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
mkdir -p "$app/mods/deck" "$app/layouts" "$app/themes"
rsync -a --delete --exclude jsconfig.json --exclude '*.d.ts' "$here/mods/deck/" "$app/mods/deck/"
cp "$here/layouts/deck.json" "$app/layouts/deck.json"
[ -f "$here/layouts/deck.svg" ] && cp "$here/layouts/deck.svg" "$app/layouts/deck.svg"
cp "$here/themes/deck.json" "$app/themes/deck.json"
echo "installed to $app"
