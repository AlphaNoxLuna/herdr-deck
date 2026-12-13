# Deck

[English](README.md) · [中文](README.zh-CN.md) · **日本語** · [한국어](README.ko.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Русский](README.ru.md)

Deck は [Herdr](https://herdr.dev) アプリ向けの 3 カラムレイアウトで、多数のコーディング Agent を同時に動かすために作られています。左にスペースと Agent、中央に現在のタブのターミナル、右にファイル / Git / Agent パネルを配置します。

<p align="center">
  <img src="docs/media/demo.gif" alt="Deck の紹介：ステータス別の Agent、Agent ボード、Codex に引き継いだ Claude Code の会話、リモートマシン上で動くブラウザ、Git の履歴とアクセントカラー" width="100%">
</p>

## ハイライト

### 別の Agent に作業を引き継ぐ

進行中の会話を別の Agent に渡し（たとえば Claude Code から Codex へ）、前の Agent が止まったところから続けさせます。

- Deck は Agent のセッションログから会話を読み取ります。対象は、あなたのプロンプト、Agent の応答、編集したファイル、実行したコマンド、そしてまだ承認待ちの呼び出しです。
- 16k token の予算に収まる範囲で最新の項目を選びます。どの項目もチェックを外せます。古い項目はログに残り、新しい Agent にはログのパスが渡されるので、必要なときに読み取れます。
- この履歴は指示ではなくコンテキストとして明示されます。最初のメッセージは自分で書き、新しい Agent が実際に受け取る内容をそのままプレビューできます。
- 新しい Agent は元のタブの隣のタブで、同じフォルダ、同じマシン、同じブランチで起動します。オプションで Deck が元の Agent を停止するので、2 つの Agent が同じファイルを同時に編集することはありません。
- Claude Code、Codex、Antigravity の間で、どの方向にも引き継げます。このマシンでもリモートマシンでも使えます。

コンテキストウィンドウが残り少ないとき、利用上限が近いとき、次のステップに別のモデルが向いているときに便利です。

### リモートマシン上で動くブラウザ

別のマシンのスペースでブラウザタブを開くと、ブラウザはあなたのコンピュータではなく**そのマシン上で**動きます。

- ページから見えるのはそのマシンのネットワークです。そのマシンの `localhost` の開発サーバーや、そこから届くイントラネットも、マシン上で直接使うのと同じように動きます。
- Deck はリモートマシン上で、専用のプロファイルを持つ独立したヘッドレス Chrome/Chromium を起動し、DevTools は `127.0.0.1` にのみバインドします。そこへ `ssh -L` トンネルで接続するため、ポートは外部に公開されません。
- ページはフレームとしてタブにストリーミングされます。クリック、スクロール、キー入力、クリップボードは同じ接続で送り返されます。IME 入力バーから日本語などの CJK テキストを送れます。
- 1 つのタブで複数のページを開けるほか、戻る・進む、ローカルのブラウザで URL を開く操作にも対応しています。接続が切れても再接続され、ページはそのまま残ります。タブを閉じると、ブラウザとトンネルも停止します。
- このコンピュータ上のスペースでは、同じタブがローカルのヘッドレスブラウザで動きます。

## 機能

**すべての Agent をひと目で**
- Agent カラムには、すべてのスペースの Agent が一覧表示され、ステータス（要対応 / 作業中 / 完了 / アイドル）別またはマシン別にグループ化されます。各 Agent のサブ Agent はその下に入れ子で表示されます。
- 回答待ちの Agent は一番上に表示されます。Agent をクリックすると、そのターミナルにジャンプします。
- Agent ボードは、すべてのスペースの Agent を 4 列のカードで表示します。タブとして、すべてのスペースに固定されたままになります。

**Agent パネル：コンテキスト、コスト、利用上限**
- フォーカス中の Agent について、token 数、コスト、キャッシュヒット、自動圧縮マーカー付きのコンテキストウィンドウメーターを表示します。
- アカウントごとの 5 時間枠と週間の利用上限を表示します。
- これらはすべて Agent 自身のセッションログから読み取ります。ログはそれを保持するマシン上で集計されるため、リモートのログが丸ごと転送されることはありません。
- Claude Code、Codex、Antigravity に対応しています。
- 別の Agent で続ける（[上記](#別の-agent-に作業を引き継ぐ)を参照）。

**フォーカス中のターミナルに追従するファイルと Git**
- ファイル：フォーカス中のターミナルのフォルダを、このマシンでもリモートマシンでもツリー表示します。Markdown、HTML、画像、コードをプレビューできます。パスをターミナルに挿入したり、リモートマシンからファイルやフォルダをダウンロードしたりできます。
- Git：変更を差分（統合表示または並べて表示）で、履歴をコミットグラフ付きで確認できます。第一親や現在のブランチで絞り込み、コミットの詳細を開き、ダブルクリックでチェックアウトできます。

**複数のマシンを 1 つのウィンドウで**
- 他のマシン上のスペースは、マシンごとにまとめて表示されます。
- + メニューから、ターミナル、ブラウザ、またはスペースのマシンにインストールされている任意の Agent を起動できます。新しいスペースや worktree の作成もここから行えます。
- Agent エントリはマシンごとに設定します。組み込み Agent のコマンド・名前・アイコンを変更できるほか、独自のカスタムエントリも追加できます。エントリは別のマシンにコピーできます。
- ブラウザタブは、スペースのあるマシン上で動きます（[上記](#リモートマシン上で動くブラウザ)を参照）。

**外観と言語**
- 8 色のアクセントカラーを選べる Deck テーマ。
- インターフェースは English、中文、日本語、한국어、Français、Deutsch、Español、Русский に対応しています。

## 動作要件

- [Herdr](https://herdr.dev)。少なくとも一度は起動しておいてください（起動すると `~/.config/herdr-app` が作成されます）。
- 手動インストールの場合のみ：`rsync` と Node.js。
- 任意：ブラウザタブを使う場合は Chrome または Chromium（リモートマシンでブラウズする場合は、そのマシンにも必要です）。想定どおりの見た目にするには、JetBrains Mono と Geist フォントをインストールしてください。

## インストール

### Agent に任せる（推奨）

Herdr で、任意の Agent（Claude Code、Codex など）に次のように伝えます：

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/AlphaNoxLuna/herdr-deck/tree/main/herdr
```

Agent は、共有レイアウトに関する Herdr 自身の手順に従います。[`herdr/RECIPE.md`](herdr/RECIPE.md) と各ファイルを読み、mod が何を実行するかを伝えたうえで、レイアウト、テーマ、mod を `~/.config/herdr-app` にコピーします。続いてキー設定をマージし、`herdr-app check` を実行して Deck に切り替えます。元のレイアウトはそのまま残り、`ctrl-shift-l` で元に戻せます。

### 手動でインストール

```sh
git clone https://github.com/AlphaNoxLuna/herdr-deck.git
cd herdr-deck
sh herdr/install.sh
```

スクリプトはレイアウト、mod、テーマを `~/.config/herdr-app`（または `$HERDR_APP_HOME`）にコピーします。Deck のキー設定を `keys.json` に追加しますが、追加するのはまだ使われていないキーだけです。

その後、Deck に切り替えます。`ctrl-shift-l` でレイアウトを順に切り替えるか、次を実行してください：

```sh
herdr-app do layout.switch --name deck
```

更新するときは、pull してから `sh herdr/install.sh` をもう一度実行します。Herdr はファイルをライブで再読み込みします。

> インストーラは `~/.config/herdr-app/mods/deck`、`mods/deck-git`、`mods/deck-browser` をこのリポジトリのものに置き換えます。そこで加えたローカルの変更は、更新時に失われます。

## キー操作

| キー | 操作 |
| --- | --- |
| `⌘B` | Agent カラムの表示 / 非表示 |
| `⌘J` | 右パネルの表示 / 非表示 |
| `⌘⌥1` / `⌘⌥2` / `⌘⌥3` | ファイル / Git / Agent パネル |

コマンドパレットには、これらそれぞれに対応する `Deck:` エントリと、`Deck: Browser` があります。

## アンインストール

別のレイアウトに切り替えてから（`ctrl-shift-l`）、`~/.config/herdr-app` から次のファイルを削除します：

- `mods/deck/`、`mods/deck-git/`、`mods/deck-browser/`
- `layouts/deck.json` と `layouts/deck.svg`
- `themes/deck.json`
- `keys.json` 内の `layout:deck` セクション

## 開発

```
herdr/
  layouts/deck.json   Deck の各パートをウィンドウのどこに置くか
  mods/deck/          mod 本体：パートごとに 1 つのビュー（main.js がレイアウトの props から選ぶ）
  mods/deck/lib/      純粋なロジック（パーサー、整形、shell コレクター）。Node でテスト
  themes/deck.json    Deck テーマ
  keys.json           Herdr の keys.json にマージするキー設定
  tests/              node:test のテストスイート
packages/
  deck-git/           Git ページ。独立した mod（mods/deck-git/、その RECIPE.md、tests/）
  deck-browser/       ブラウザタブ。独立した mod（mods/deck-browser/、その RECIPE.md）
```

```sh
npm run test:herdr                              # テストを実行
sh herdr/install.sh                             # 作業中のコピーをインストール
herdr-app check ~/.config/herdr-app/mods/deck   # インストール済みの mod を一度読み込んで描画
```

UI に表示するテキストはすべて `tr('English text')` を通します。各文字列には、所属する mod の各言語の辞書（`lib/zh.js`、`lib/ja.js`、`lib/ko.js`、`lib/fr.js`、`lib/de.js`、`lib/es.js`、`lib/ru.js`）にエントリが必要で、1 つでも欠けているとテストが失敗します。アーキテクチャと、mod が守るべきルールについては [CLAUDE.md](CLAUDE.md) を参照してください。

## セキュリティ

セキュリティ上の問題を報告する場合は、[SECURITY.md](SECURITY.md) を参照してください。公開の issue は作成しないでください。

## ライセンス

MIT。[LICENSE](LICENSE) を参照してください。
