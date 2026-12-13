# Deck

[English](README.md) · [中文](README.zh-CN.md) · [日本語](README.ja.md) · **한국어** · [Français](README.fr.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Русский](README.ru.md)

Deck은 [Herdr](https://herdr.dev) 앱용 3열 레이아웃으로, 여러 코딩 에이전트를 동시에 실행하기 위해 만들었습니다. 왼쪽에는 스페이스와 에이전트, 가운데에는 현재 탭의 터미널, 오른쪽에는 파일 / Git / Agent 패널이 있습니다.

<p align="center">
  <img src="docs/media/demo.gif" alt="Deck 둘러보기: 상태별로 묶인 에이전트, Agent 보드, Codex에서 이어지는 Claude Code 대화, 원격 머신에서 실행되는 브라우저, Git 기록과 강조 색상" width="100%">
</p>

## 주요 특징

### 에이전트가 하던 작업을 다른 에이전트에서 이어서 하기

진행 중인 대화를 다른 에이전트(예: Claude Code에서 Codex로)에 넘겨, 앞의 에이전트가 멈춘 지점부터 이어서 작업하게 할 수 있습니다.

- Deck은 에이전트의 세션 로그에서 대화를 읽어 옵니다. 사용자의 프롬프트, 에이전트의 응답, 에이전트가 수정한 파일과 실행한 명령, 그리고 아직 사용자의 승인을 기다리는 호출까지 포함됩니다.
- 16k token 예산 안에 들어가는 가장 최근 항목을 고르며, 어느 항목이든 체크를 해제할 수 있습니다. 더 오래된 항목은 로그에 남고, 새 에이전트가 로그 경로를 전달받으므로 필요할 때 직접 읽을 수 있습니다.
- 이 기록은 지시가 아니라 컨텍스트로 표시됩니다. 첫 메시지는 사용자가 직접 작성하며, 새 에이전트가 받을 내용을 그대로 미리 볼 수 있습니다.
- 새 에이전트는 기존 탭 바로 옆 탭에서 같은 폴더, 같은 머신, 같은 브랜치로 시작합니다. 원하면 Deck이 기존 에이전트를 중지하므로, 두 에이전트가 같은 파일을 동시에 수정하지 않습니다.
- Claude Code, Codex, Antigravity 사이에서 방향에 관계없이 동작하며, 이 컴퓨터와 원격 머신 모두에서 사용할 수 있습니다.

컨텍스트 윈도우가 거의 찼거나, 한도가 가까워졌거나, 다음 단계에 다른 모델이 더 적합할 때 사용하세요.

### 원격 머신에서 실행되는 브라우저

다른 머신의 스페이스에서 브라우저 탭을 열면, 브라우저는 내 컴퓨터가 아니라 **그 머신에서** 실행됩니다.

- 페이지는 그 머신의 네트워크를 사용합니다. 그 머신의 `localhost` 개발 서버와 그 머신에서 접근할 수 있는 인트라넷이 머신에서 직접 쓸 때와 똑같이 동작합니다.
- Deck은 원격 머신에서 격리된 헤드리스 Chrome/Chromium을 시작합니다. 전용 프로필을 사용하며 DevTools는 `127.0.0.1`에만 바인딩됩니다. 그런 다음 `ssh -L` 터널로 연결하므로 외부에 노출되는 포트가 없습니다.
- 페이지는 프레임 단위로 탭에 스트리밍됩니다. 클릭, 스크롤, 키 입력, 클립보드는 같은 연결을 통해 되돌아갑니다. IME 입력 바로 한국어를 비롯한 CJK 텍스트를 보낼 수 있습니다.
- 탭 하나에 여러 페이지를 열 수 있고, 뒤로/앞으로 이동과 로컬 브라우저에서 URL 열기를 지원합니다. 연결이 끊기면 페이지를 유지한 채 다시 연결합니다. 탭을 닫으면 브라우저와 터널도 함께 종료됩니다.
- 이 컴퓨터의 스페이스에서는 같은 탭이 로컬 헤드리스 브라우저를 실행합니다.

## 기능

**모든 에이전트를 한눈에**
- 에이전트 열에는 모든 스페이스의 모든 에이전트가 상태별(응답 필요 / 작업 중 / 완료 / 유휴) 또는 머신별로 묶여 표시됩니다. 각 에이전트의 하위 에이전트는 그 아래에 중첩됩니다.
- 답변을 기다리는 에이전트는 맨 위로 올라옵니다. 에이전트를 클릭하면 해당 터미널로 바로 이동합니다.
- Agent 보드는 모든 스페이스의 모든 에이전트를 네 열의 카드로 보여 줍니다. 모든 스페이스에 탭으로 고정되어 있습니다.

**Agent 패널: 컨텍스트, 비용, 한도**
- 현재 선택된 에이전트의 token, 비용, 캐시 적중과 함께 자동 압축 지점이 표시된 컨텍스트 윈도우 미터를 볼 수 있습니다.
- 계정별 5시간 한도와 주간 한도를 볼 수 있습니다.
- 모든 정보는 에이전트 자체의 세션 로그에서 읽어 옵니다. 로그는 해당 로그가 있는 머신에서 요약되므로, 원격 로그가 통째로 전송되지 않습니다.
- Claude Code, Codex, Antigravity를 지원합니다.
- 다른 Agent에서 이어서 하기([위](#에이전트가-하던-작업을-다른-에이전트에서-이어서-하기) 참고).

**선택한 터미널을 따라가는 파일과 Git**
- 파일: 선택한 터미널의 폴더를 트리로 보여 주며, 이 컴퓨터와 원격 머신 모두 지원합니다. Markdown, HTML, 이미지, 코드를 미리 볼 수 있습니다. 경로를 터미널에 삽입하거나, 원격 머신의 파일과 폴더를 다운로드할 수 있습니다.
- Git: 변경 사항은 통합 diff 또는 나란히 비교로, 기록은 커밋 그래프와 함께 보여 줍니다. 첫 번째 부모나 현재 브랜치로 필터링하고, 커밋 상세 정보를 열고, 더블클릭으로 체크아웃할 수 있습니다.

**여러 머신, 하나의 창**
- 다른 머신의 스페이스는 머신별로 묶여 표시됩니다.
- 터미널, 브라우저, 또는 스페이스가 있는 머신에 설치된 에이전트를 + 메뉴에서 시작할 수 있습니다. 새 스페이스와 Worktree도 이 메뉴에서 만듭니다.
- Agent 항목은 머신별로 설정합니다. 기본 제공 에이전트의 명령, 이름, 아이콘을 지정하고, 사용자 지정 항목을 직접 추가할 수 있습니다. 항목은 다른 머신으로 복사할 수 있습니다.
- 브라우저 탭은 스페이스가 있는 머신에서 실행됩니다([위](#원격-머신에서-실행되는-브라우저) 참고).

**모양과 언어**
- 8가지 강조 색상을 제공하는 Deck 테마.
- 인터페이스 지원 언어: English, 中文, 日本語, 한국어, Français, Deutsch, Español, Русский.

## 요구 사항

- [Herdr](https://herdr.dev). 한 번 이상 실행해야 합니다(실행하면 `~/.config/herdr-app`이 생성됩니다).
- 수동 설치에만 필요: `rsync`와 Node.js.
- 선택 사항: 브라우저 탭을 쓰려면 Chrome 또는 Chromium이 필요합니다(원격 머신에서 브라우징한다면 그 머신에도 필요). 의도한 디자인대로 보려면 JetBrains Mono와 Geist 글꼴을 설치하세요.

## 설치

### 에이전트에게 맡기기(권장)

Herdr에서 아무 에이전트(Claude Code, Codex, …)에게 다음 내용을 보내세요.

```text
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/AlphaNoxLuna/herdr-deck/tree/main/herdr
```

에이전트는 Herdr가 정한 공유 레이아웃 설치 절차를 따릅니다. [`herdr/RECIPE.md`](herdr/RECIPE.md)와 파일들을 읽고, mod가 무엇을 실행하는지 알려 준 다음, 레이아웃, 테마, mod를 `~/.config/herdr-app`에 복사합니다. 이어서 단축키를 병합하고 `herdr-app check`를 실행한 뒤 Deck으로 전환합니다. 기존 레이아웃은 그대로 남아 있으며, `ctrl-shift-l`로 다시 전환할 수 있습니다.

### 수동 설치

```sh
git clone https://github.com/AlphaNoxLuna/herdr-deck.git
cd herdr-deck
sh herdr/install.sh
```

스크립트는 레이아웃, mod, 테마를 `~/.config/herdr-app`(또는 `$HERDR_APP_HOME`)에 복사합니다. Deck의 단축키도 `keys.json`에 추가하지만, 아직 사용하지 않는 키만 추가합니다.

그런 다음 Deck으로 전환합니다. `ctrl-shift-l`을 눌러 레이아웃을 순서대로 바꾸거나, 다음 명령을 실행하세요.

```sh
herdr-app do layout.switch --name deck
```

업데이트하려면 pull한 뒤 `sh herdr/install.sh`를 다시 실행하세요. Herdr가 파일을 실시간으로 다시 불러옵니다.

> 설치 스크립트는 `~/.config/herdr-app/mods/deck`, `mods/deck-git`, `mods/deck-browser`를 이 저장소의 사본으로 교체하므로, 그곳에서 직접 수정한 내용은 업데이트할 때 사라집니다.

## 단축키

| 키 | 동작 |
| --- | --- |
| `⌘B` | 에이전트 열 표시/숨기기 |
| `⌘J` | 오른쪽 패널 표시/숨기기 |
| `⌘⌥1` / `⌘⌥2` / `⌘⌥3` | 파일 / Git / Agent 패널 |

명령 팔레트에도 각 동작에 해당하는 `Deck:` 항목이 있으며, `Deck: Browser`도 있습니다.

## 제거

다른 레이아웃으로 전환한 다음(`ctrl-shift-l`), `~/.config/herdr-app`에서 다음 파일을 삭제하세요.

- `mods/deck/`, `mods/deck-git/`, `mods/deck-browser/`
- `layouts/deck.json`, `layouts/deck.svg`
- `themes/deck.json`
- `keys.json`의 `layout:deck` 섹션

## 개발

```
herdr/
  layouts/deck.json   Deck의 각 부분이 창에서 놓이는 위치
  mods/deck/          mod 본체: 부분마다 뷰 하나 (main.js가 레이아웃의 props를 보고 선택)
  mods/deck/lib/      순수 로직(파서, 포맷팅, shell 수집 스크립트), Node에서 테스트
  themes/deck.json    Deck 테마
  keys.json           Herdr의 keys.json에 병합되는 단축키
  tests/              node:test 테스트 모음
packages/
  deck-git/           Git 페이지, 별도의 mod (mods/deck-git/, 자체 RECIPE.md, tests/)
  deck-browser/       브라우저 탭, 별도의 mod (mods/deck-browser/, 자체 RECIPE.md)
```

```sh
npm run test:herdr                              # 테스트 실행
sh herdr/install.sh                             # 현재 작업 사본 설치
herdr-app check ~/.config/herdr-app/mods/deck   # 설치된 mod를 한 번 불러와 렌더링
```

UI에 표시되는 텍스트는 모두 `tr('English text')`를 거치며, 모든 문자열은 해당 mod의 각 언어 사전(`lib/zh.js`, `lib/ja.js`, `lib/ko.js`, `lib/fr.js`, `lib/de.js`, `lib/es.js`, `lib/ru.js`)에 항목이 있어야 합니다. 하나라도 빠지면 테스트가 실패합니다. 아키텍처와 mod가 따라야 할 규칙은 [CLAUDE.md](CLAUDE.md)를 참고하세요.

## 보안

보안 문제를 제보하려면 [SECURITY.md](SECURITY.md)를 참고하세요. 공개 이슈로 올리지 말아 주세요.

## 라이선스

MIT. [LICENSE](LICENSE)를 참고하세요.
