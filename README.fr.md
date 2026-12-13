# Deck

[English](README.md) · [中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Français** · [Deutsch](README.de.md) · [Español](README.es.md) · [Русский](README.ru.md)

Une disposition en trois colonnes pour l’application [Herdr](https://herdr.dev), conçue pour faire tourner de nombreux agents de code en même temps. Les espaces et les agents à gauche, les terminaux de l’onglet au centre, les panneaux Fichiers / Git / Agent à droite.

<p align="center">
  <img src="docs/media/demo.gif" alt="Visite guidée de Deck : agents par statut, tableau des agents, conversation Claude Code poursuivie dans Codex, navigateur exécuté sur une machine distante, historique Git et couleurs d’accent" width="100%">
</p>

## Points forts

### Continuer le travail d’un agent dans un autre agent

Confiez une conversation en cours à un autre agent, par exemple de Claude Code à Codex, et laissez-le reprendre là où le premier s’est arrêté.

- Deck lit la conversation dans le journal de session de l’agent : vos prompts, ses réponses, les fichiers qu’il a modifiés, les commandes qu’il a lancées et un appel encore en attente de votre autorisation.
- Il retient les éléments les plus récents qui tiennent dans un budget de 16k tokens. Vous pouvez décocher n’importe lequel. Les éléments plus anciens restent dans le journal, et le nouvel agent reçoit le chemin du journal pour pouvoir les lire au besoin.
- L’historique est présenté comme du contexte, non comme des instructions. Vous écrivez vous-même le premier message, et vous pouvez prévisualiser exactement ce que reçoit le nouvel agent.
- Le nouvel agent démarre dans un onglet à côté de l’ancien, dans le même dossier, sur la même machine et la même branche. En option, Deck arrête l’ancien agent, pour que deux agents ne modifient pas les mêmes fichiers en même temps.
- Fonctionne entre Claude Code, Codex et Antigravity, dans tous les sens, sur cette machine ou sur une machine distante.

Utile quand la fenêtre de contexte est presque pleine, qu’une limite approche ou qu’un autre modèle convient mieux à l’étape suivante.

### Un navigateur qui s’exécute sur la machine distante

Ouvrez un onglet de navigateur dans un espace situé sur une autre machine, et le navigateur s’exécute **là-bas**, pas sur votre ordinateur.

- La page voit le réseau de cette machine : ses serveurs de développement sur `localhost` et l’intranet qu’elle peut joindre fonctionnent comme sur la machine elle-même.
- Deck lance sur la machine distante un Chrome/Chromium headless isolé, avec son propre profil et DevTools lié à `127.0.0.1`. Il ouvre ensuite un tunnel `ssh -L` vers celui-ci, si bien qu’aucun port n’est exposé.
- La page arrive dans l’onglet sous forme d’images. Les clics, le défilement, les touches et le presse-papiers repartent par la même connexion. Une barre IME permet d’envoyer du texte chinois et d’autres textes CJK.
- Il prend en charge plusieurs pages par onglet, la navigation arrière et avant, et l’ouverture de l’URL dans votre navigateur local. Après une coupure, la connexion se rétablit et les pages sont conservées. Fermer l’onglet arrête le navigateur et le tunnel.
- Dans un espace situé sur cet ordinateur, le même onglet exécute un navigateur headless local.

## Fonctionnalités

**Tous les agents d’un coup d’œil**
- La colonne des agents liste tous les agents de tous les espaces, regroupés par statut (À vous / Actif / Terminé / Inactif) ou par machine. Les sous-agents de chaque agent sont imbriqués sous lui.
- Les agents qui attendent une réponse remontent en tête. Cliquez sur n’importe quel agent pour accéder à son terminal.
- Le tableau des agents affiche tous les agents de tous les espaces sous forme de cartes, en quatre colonnes. Il reste épinglé comme onglet dans tous les espaces.

**Panneau Agent : contexte, coût et limites**
- Pour l’agent sélectionné, consultez les tokens, le coût, les succès de cache et une jauge de la fenêtre de contexte avec un repère de compactage auto.
- Consultez les limites sur 5 heures et hebdomadaires de chaque compte.
- Tout est lu dans les journaux de session des agents eux-mêmes. Les journaux sont résumés sur la machine qui les héberge, si bien que les journaux distants ne transitent jamais en entier.
- Fonctionne avec Claude Code, Codex et Antigravity.
- Continuer dans un autre agent (voir [plus haut](#continuer-le-travail-dun-agent-dans-un-autre-agent)).

**Fichiers et Git qui suivent le terminal sélectionné**
- Fichiers : une arborescence du dossier du terminal sélectionné, sur cette machine ou sur une machine distante. Prévisualisez Markdown, HTML, images et code. Insérez un chemin dans le terminal, ou téléchargez des fichiers et des dossiers depuis une machine distante.
- Git : les modifications avec des diffs unifiés ou côte à côte, et l’historique avec un graphe des commits. Filtrez par premier parent ou par branche actuelle, ouvrez le détail d’un commit, et double-cliquez pour faire un checkout.

**Plusieurs machines, une seule fenêtre**
- Les espaces situés sur d’autres machines apparaissent regroupés sous chaque machine.
- Le menu + lance un terminal, un navigateur ou n’importe quel agent installé sur la machine de l’espace. Il crée aussi de nouveaux espaces et worktrees.
- Les entrées d’agent se configurent par machine : commandes, noms et icônes des agents intégrés, plus vos propres entrées personnalisées. Vous pouvez copier des entrées d’une machine à une autre.
- Un onglet de navigateur s’exécute sur la machine de l’espace (voir [plus haut](#un-navigateur-qui-sexécute-sur-la-machine-distante)).

**Apparence et langue**
- Thème Deck avec huit couleurs d’accent.
- Interface en English, 中文, 日本語, 한국어, Français, Deutsch, Español et Русский.

## Prérequis

- [Herdr](https://herdr.dev), ouvert au moins une fois (cela crée `~/.config/herdr-app`).
- Pour l’installation manuelle uniquement : `rsync` et Node.js.
- Facultatif : Chrome ou Chromium pour l’onglet de navigateur (sur la machine distante aussi, si vous y naviguez). Installez les polices JetBrains Mono et Geist pour obtenir le rendu prévu.

## Installation

### Demander à un agent (recommandé)

Dans Herdr, donnez ceci à n’importe quel agent (Claude Code, Codex, …) :

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/AlphaNoxLuna/herdr-deck/tree/main/herdr
```

L’agent suit la procédure de Herdr pour les dispositions partagées. Il lit [`herdr/RECIPE.md`](herdr/RECIPE.md) et les fichiers, vous indique ce que le mod exécute, puis copie la disposition, le thème et les mods dans `~/.config/herdr-app`. Il fusionne les raccourcis, lance `herdr-app check` et bascule sur Deck. Votre propre disposition reste inchangée, et `ctrl-shift-l` permet d’y revenir.

### Manuellement

```sh
git clone https://github.com/AlphaNoxLuna/herdr-deck.git
cd herdr-deck
sh herdr/install.sh
```

Le script copie la disposition, les mods et le thème dans `~/.config/herdr-app` (ou `$HERDR_APP_HOME`). Il ajoute les raccourcis de Deck à votre `keys.json`, mais seulement ceux que vous n’utilisez pas déjà.

Basculez ensuite sur Deck : appuyez sur `ctrl-shift-l` pour passer d’une disposition à l’autre, ou exécutez :

```sh
herdr-app do layout.switch --name deck
```

Pour mettre à jour, faites un pull et relancez `sh herdr/install.sh`. Herdr recharge les fichiers à chaud.

> L’installateur remplace `~/.config/herdr-app/mods/deck`, `mods/deck-git` et `mods/deck-browser` par les copies de ce dépôt, si bien que les modifications locales faites à ces endroits sont perdues à la mise à jour.

## Raccourcis clavier

| Raccourci | Action |
| --- | --- |
| `⌘B` | Afficher ou masquer la colonne des agents |
| `⌘J` | Afficher ou masquer le panneau de droite |
| `⌘⌥1` / `⌘⌥2` / `⌘⌥3` | Panneau Fichiers / Git / Agent |

La palette de commandes propose une entrée `Deck:` pour chacun d’eux, plus `Deck: Browser`.

## Désinstallation

Passez à une autre disposition (`ctrl-shift-l`), puis supprimez ces fichiers de `~/.config/herdr-app` :

- `mods/deck/`, `mods/deck-git/` et `mods/deck-browser/`
- `layouts/deck.json` et `layouts/deck.svg`
- `themes/deck.json`
- la section `layout:deck` de `keys.json`

## Développement

```
herdr/
  layouts/deck.json   emplacement de chaque partie de Deck dans la fenêtre
  mods/deck/          le mod : une vue par partie (main.js la choisit d’après les props de la disposition)
  mods/deck/lib/      logique pure (parseurs, formatage, collecteurs shell), testée sous Node
  themes/deck.json    le thème Deck
  keys.json           raccourcis fusionnés dans le keys.json de Herdr
  tests/              suites node:test
packages/
  deck-git/           la page Git, un mod à part entière (mods/deck-git/, son RECIPE.md, tests/)
  deck-browser/       l’onglet de navigateur, un mod à part entière (mods/deck-browser/, son RECIPE.md)
```

```sh
npm run test:herdr                              # lancer les tests
sh herdr/install.sh                             # installer votre copie de travail
herdr-app check ~/.config/herdr-app/mods/deck   # charger et rendre une fois le mod installé
```

Le texte affiché dans l’interface passe par `tr('English text')`, et chaque chaîne doit avoir une entrée dans chacun des dictionnaires de langue de son mod (`lib/zh.js`, `lib/ja.js`, `lib/ko.js`, `lib/fr.js`, `lib/de.js`, `lib/es.js`, `lib/ru.js`). Un test échoue s’il en manque une. Voir [CLAUDE.md](CLAUDE.md) pour l’architecture et les règles que les mods doivent suivre.

## Sécurité

Pour signaler un problème de sécurité, consultez [SECURITY.md](SECURITY.md). Merci de ne pas ouvrir d’issue publique à ce sujet.

## Licence

MIT. Voir [LICENSE](LICENSE).
