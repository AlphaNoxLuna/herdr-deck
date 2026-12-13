# Deck

[English](README.md) · [中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Français](README.fr.md) · **Deutsch** · [Español](README.es.md) · [Русский](README.ru.md)

Deck ist ein dreispaltiges Layout für die App [Herdr](https://herdr.dev), gemacht für viele Coding-Agenten gleichzeitig. Links Spaces und Agenten, in der Mitte die Terminals des aktuellen Tabs, rechts die Panels Dateien / Git / Agent.

<p align="center">
  <img src="docs/media/demo.gif" alt="Rundgang durch Deck: Agenten nach Status, das Agent-Board, eine in Codex fortgesetzte Claude-Code-Konversation, ein Browser auf einer entfernten Maschine, Git-Verlauf und Akzentfarben" width="100%">
</p>

## Highlights

### Die Arbeit eines Agenten in einem anderen fortsetzen

Übergib eine laufende Konversation an einen anderen Agenten, etwa von Claude Code an Codex, und lass ihn dort weitermachen, wo der erste aufgehört hat.

- Deck liest die Konversation aus dem Sitzungslog des Agenten: deine Prompts, seine Antworten, die Dateien, die er bearbeitet hat, die Befehle, die er ausgeführt hat, und einen Aufruf, der noch auf deine Freigabe wartet.
- Deck wählt die neuesten Einträge, die in ein Budget von 16k Tokens passen. Jeden davon kannst du abwählen. Ältere Einträge bleiben im Log, und der neue Agent bekommt den Pfad zum Log, damit er sie bei Bedarf selbst lesen kann.
- Der Verlauf wird als Kontext gekennzeichnet, nicht als Anweisung. Die erste Nachricht schreibst du selbst, und du kannst vorab genau sehen, was der neue Agent erhält.
- Der neue Agent startet in einem Tab neben dem alten, im selben Ordner, auf derselben Maschine und demselben Branch. Auf Wunsch stoppt Deck den alten Agenten, damit nicht zwei Agenten gleichzeitig dieselben Dateien bearbeiten.
- Funktioniert zwischen Claude Code, Codex und Antigravity in jede Richtung, auf diesem Computer oder einer entfernten Maschine.

Sinnvoll, wenn das Kontextfenster fast voll ist, ein Limit bald erreicht ist oder ein anderes Modell besser zum nächsten Schritt passt.

### Ein Browser, der auf der entfernten Maschine läuft

Öffne einen Browser-Tab in einem Space auf einer anderen Maschine, und der Browser läuft **dort**, nicht auf deinem Computer.

- Die Seite sieht das Netzwerk dieser Maschine: Dev-Server auf ihrem `localhost` und das Intranet, das sie erreicht, funktionieren wie auf der Maschine selbst.
- Deck startet auf der entfernten Maschine ein isoliertes Headless-Chrome/Chromium mit eigenem Profil und DevTools, die an `127.0.0.1` gebunden sind. Anschließend öffnet Deck einen `ssh -L`-Tunnel dorthin, sodass kein Port nach außen offen ist.
- Die Seite wird als Einzelbilder in den Tab gestreamt. Klicks, Scrollen, Tastendrücke und die Zwischenablage gehen über dieselbe Verbindung zurück. Eine IME-Eingabeleiste sendet chinesischen und anderen CJK-Text.
- Unterstützt werden mehrere Seiten pro Tab, Zurück und Vorwärts sowie das Öffnen der URL in deinem lokalen Browser. Bricht die Verbindung ab, wird sie neu aufgebaut, und die Seiten bleiben erhalten. Schließt du den Tab, werden Browser und Tunnel beendet.
- In einem Space auf diesem Computer nutzt derselbe Tab einen lokalen Headless-Browser.

## Funktionen

**Alle Agenten auf einen Blick**
- Die Agentenspalte listet alle Agenten aus allen Spaces, gruppiert nach Status (Wartet / Aktiv / Fertig / Inaktiv) oder nach Maschine. Die Sub-Agenten eines Agenten erscheinen eingerückt darunter.
- Agenten, die auf eine Antwort warten, rücken nach oben. Ein Klick auf einen Agenten führt direkt zu seinem Terminal.
- Das Agent-Board zeigt alle Agenten aus allen Spaces als Karten in vier Spalten. Es bleibt als Tab in allen Spaces angeheftet.

**Agent-Panel: Kontext, Kosten und Limits**
- Zeigt für den fokussierten Agenten Tokens, Kosten, Cache-Treffer und eine Füllstandsanzeige des Kontextfensters mit Markierung für die Auto-Komprimierung.
- Zeigt die 5-Stunden- und Wochenlimits jedes Kontos.
- Alles stammt aus den eigenen Sitzungslogs der Agenten. Die Logs werden auf der Maschine zusammengefasst, auf der sie liegen, sodass entfernte Logs nie vollständig übertragen werden.
- Funktioniert mit Claude Code, Codex und Antigravity.
- In anderem Agenten fortsetzen (siehe [oben](#die-arbeit-eines-agenten-in-einem-anderen-fortsetzen)).

**Dateien und Git folgen dem fokussierten Terminal**
- Dateien: der Ordner des fokussierten Terminals als Baum, auf diesem Computer oder einer entfernten Maschine. Vorschau für Markdown, HTML, Bilder und Code. Pfade ins Terminal einfügen oder Dateien und Ordner von einer entfernten Maschine herunterladen.
- Git: Änderungen mit Diffs in einheitlicher oder geteilter Ansicht sowie der Verlauf mit Commit-Graph. Nach erstem Eltern-Commit oder aktuellem Branch filtern, Commit-Details öffnen und per Doppelklick auschecken.

**Viele Maschinen, ein Fenster**
- Spaces auf anderen Maschinen erscheinen gruppiert unter der jeweiligen Maschine.
- Das +-Menü startet ein Terminal, einen Browser oder jeden Agenten, der auf der Maschine des Spaces installiert ist. Außerdem legt es neue Spaces und Worktrees an.
- Agent-Einträge werden pro Maschine konfiguriert: Befehle, Namen und Icons der integrierten Agenten sowie deine eigenen Einträge. Du kannst Einträge von einer Maschine auf eine andere kopieren.
- Ein Browser-Tab läuft auf der Maschine des Spaces (siehe [oben](#ein-browser-der-auf-der-entfernten-maschine-läuft)).

**Darstellung und Sprache**
- Deck-Theme mit acht Akzentfarben.
- Oberfläche in English, 中文, 日本語, 한국어, Français, Deutsch, Español und Русский.

## Voraussetzungen

- [Herdr](https://herdr.dev), mindestens einmal geöffnet (dabei wird `~/.config/herdr-app` angelegt).
- Nur für die manuelle Installation: `rsync` und Node.js.
- Optional: Chrome oder Chromium für den Browser-Tab (auch auf der entfernten Maschine, falls du dort browsen willst). Installiere für das vorgesehene Aussehen die Schriften JetBrains Mono und Geist.

## Installation

### Von einem Agenten installieren lassen (empfohlen)

Gib in Herdr einem beliebigen Agenten (Claude Code, Codex, …) diesen Text:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/AlphaNoxLuna/herdr-deck/tree/main/herdr
```

Der Agent folgt Herdrs eigenem Ablauf für geteilte Layouts. Er liest [`herdr/RECIPE.md`](herdr/RECIPE.md) und die Dateien, sagt dir, was die Mod ausführt, und kopiert Layout, Theme und Mods nach `~/.config/herdr-app`. Er führt die Tastenkürzel zusammen, startet `herdr-app check` und wechselt zu Deck. Dein eigenes Layout bleibt, wie es war, und mit `ctrl-shift-l` wechselst du zurück.

### Manuell

```sh
git clone https://github.com/AlphaNoxLuna/herdr-deck.git
cd herdr-deck
sh herdr/install.sh
```

Das Skript kopiert Layout, Mods und Theme nach `~/.config/herdr-app` (oder `$HERDR_APP_HOME`). Es ergänzt deine `keys.json` um die Tastenkürzel von Deck, aber nur um solche, die du noch nicht belegt hast.

Wechsle dann zu Deck: Drücke `ctrl-shift-l`, um durch die Layouts zu blättern, oder führe Folgendes aus:

```sh
herdr-app do layout.switch --name deck
```

Zum Aktualisieren pullst du und führst `sh herdr/install.sh` erneut aus. Herdr lädt die Dateien live neu.

> Das Installationsskript ersetzt `~/.config/herdr-app/mods/deck`, `mods/deck-git` und `mods/deck-browser` durch die Kopien aus diesem Repo; lokale Änderungen dort gehen beim Update verloren.

## Tastenkürzel

| Taste | Aktion |
| --- | --- |
| `⌘B` | Agentenspalte ein-/ausblenden |
| `⌘J` | Rechtes Panel ein-/ausblenden |
| `⌘⌥1` / `⌘⌥2` / `⌘⌥3` | Panel Dateien / Git / Agent |

Die Befehlspalette hat für jedes davon einen `Deck:`-Eintrag, dazu `Deck: Browser`.

## Deinstallation

Wechsle zu einem anderen Layout (`ctrl-shift-l`) und lösche dann diese Dateien aus `~/.config/herdr-app`:

- `mods/deck/`, `mods/deck-git/` und `mods/deck-browser/`
- `layouts/deck.json` und `layouts/deck.svg`
- `themes/deck.json`
- den Abschnitt `layout:deck` in `keys.json`

## Entwicklung

```
herdr/
  layouts/deck.json   wo jeder Teil von Deck im Fenster sitzt
  mods/deck/          die Mod: eine Ansicht pro Teil (main.js wählt sie anhand der props des Layouts)
  mods/deck/lib/      reine Logik (Parser, Formatierung, Shell-Collectors), unter Node getestet
  themes/deck.json    das Deck-Theme
  keys.json           Tastenkürzel, die in Herdrs keys.json übernommen werden
  tests/              node:test-Suites
packages/
  deck-git/           die Git-Seite, eine eigene Mod (mods/deck-git/, ihre RECIPE.md, tests/)
  deck-browser/       der Browser-Tab, eine eigene Mod (mods/deck-browser/, ihre RECIPE.md)
```

```sh
npm run test:herdr                              # Tests ausführen
sh herdr/install.sh                             # deine Arbeitskopie installieren
herdr-app check ~/.config/herdr-app/mods/deck   # installierte Mod einmal laden und rendern
```

Text in der Oberfläche läuft über `tr('English text')`, und jeder String braucht einen Eintrag in jedem Sprachwörterbuch seiner Mod (`lib/zh.js`, `lib/ja.js`, `lib/ko.js`, `lib/fr.js`, `lib/de.js`, `lib/es.js`, `lib/ru.js`). Fehlt einer, schlägt ein Test fehl. Die Architektur und die Regeln, die Mods einhalten müssen, beschreibt [CLAUDE.md](CLAUDE.md).

## Sicherheit

Wie du ein Sicherheitsproblem meldest, steht in [SECURITY.md](SECURITY.md). Bitte eröffne dafür kein öffentliches Issue.

## Lizenz

MIT. Siehe [LICENSE](LICENSE).
