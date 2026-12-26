# LPH Init 프로토콜 (Claude Code 플러그인)

공용 하네스를 소비 프로젝트에 **Claude Code 플러그인**으로 적용하는 절차다(예전 이름
`harness-init`; 슬래시 진입점은 `/lph-init`, 엔진은 `scripts/harness/init.mjs`). 하네스 엔진
(`scripts/harness/*.mjs`)과 스킬·커맨드·에이전트는 전부 플러그인(이 저장소) 안에만 있고,
소비 저장소에는 **얇은 배선만** 남는다. `.harness` 심볼릭 링크도, devDependency도, 엔진
사본도 없다.

## 원칙

- 하네스 엔진·스킬·커맨드·에이전트는 **플러그인**이 제공한다. 소비 저장소는 엔진을 복사하지
  않는다.
- 소비 저장소의 "하네스 발자국(footprint)"은 다음뿐이다.
  - `.harness.json` — 플러그인이 키로 삼는 **루트 플래그**(적용 표식 + 버전). 이 파일이
    있어야 플러그인의 SessionStart 훅과 consumer-mode 게이트가 발동한다.
  - `.claude/settings.json` — 네이티브 플러그인 활성화(`extraKnownMarketplaces` +
    `enabledPlugins`)와 세션 모델 기본값(`model: "opus"` +
    `modelSettings["claude-opus-5-5"].effortLevel: "high"`). 다른 키는 보존하고, 모델 기본값은
    해당 자리가 비어 있을 때만 넣는다(`--no-model-defaults`로 끔). 근거·우선순위는
    `harness/guides/model-routing.md`.
  - `.github/workflows/harness.yml` — CI 게이트(공용 composite action 호출, local-first 정책).
  - docs 스캐폴드(`AGENTS.md`, `docs/raw/README.md`, `docs/wiki/index.md`).
  - (opt-in) git 훅(`pre-commit`·`commit-msg`)과 `.git/info/exclude`의 로컬 제외 블록 — 둘 다 커밋되지
    않는 로컬 파일이다.
- 소비 프로젝트의 `docs/raw/`, `docs/wiki/`, `AGENTS.md`는 프로젝트 소유다.
- 하네스 공유 규칙·템플릿·프로토콜은 플러그인이 제공한다(소비 저장소에서 직접 수정하지 않는다).

## 왜 플러그인인가

- **엔진 사본 제거.** 소비 저장소에 엔진 파일이 없으므로 각 프로젝트가 제각각 수정하는
  drift가 원천 차단된다. 모든 프로젝트가 같은 플러그인 버전을 참조한다.
- **배포 빌드 오염 없음.** 소비 저장소 워킹트리에 하네스 소스가 없으니 CF·Vercel 등 배포
  빌드가 하네스를 끌어올 일이 없다.
- **네이티브 활성화.** Claude Code가 마켓플레이스에서 플러그인을 설치·업데이트한다 — 별도
  설치 스텝·심볼릭 링크 재생성이 필요 없다.

## 신규 적용

빈 폴더나 커밋이 아직 없는 새 저장소라면 `/lph-new`(`harness/protocols/lph-new.md`)가 git 초기화·기본
설정 파일·스택 스캐폴딩·원격 생성까지 함께 하고 내부에서 같은 배선을 돈다. 이미 코드가 있는 저장소는
아래처럼 `/lph-init`을 쓴다.

Claude Code에서 마켓플레이스를 등록하고 플러그인을 켠 뒤, 소비 프로젝트 루트에서
`/lph-init`을 실행한다.

```text
/plugin marketplace add rlatndud9090/llm-project-harness
/lph-init
```

`/lph-init`(엔진: `scripts/harness/init.mjs`)이 하는 일:

- `.harness.json` 루트 플래그 생성(현재 하네스 버전 기록).
- `.claude/settings.json`에 마켓플레이스 + `enabledPlugins` additive 병합(없으면 생성). 세션 모델
  기본값(Opus + effort high)도 비어 있는 자리에만 넣는다. 이미 고른 `model`·effort는 덮지 않고,
  `--no-model-defaults`면 넣지 않는다. 기본값은 v2.14.0을 처음 넘어오는 실행에서만 채우므로, 한 번
  옵트아웃하면 이후 재실행도 다시 채우지 않는다.
- `.github/workflows/harness.yml` 생성(없을 때만). 이미 있으면 CI 감사로 구버전·분 낭비 형태를 알린다.
- 없을 때만 생성하는 프로젝트 소유 항목:

```txt
AGENTS.md
docs/raw/
docs/raw/README.md
docs/wiki/
docs/wiki/index.md
```

- (opt-in) git 훅 설치와 로컬 제외 블록(`--no-git-hooks`로 끔). 아래 "git 훅" 참고.
- CI 감사 요약 출력. 아래 "CI 감사와 설정" 참고.

멱등하다. 다시 실행해도 이미 있는 파일은 덮지 않고, `.harness.json`은 version만 현재
버전으로 갱신하며, settings.json은 필요한 키만 병합한다.

### 마지막 정합 버전 기록 (lph-doctor의 기준점)

`/lph-init`이 `.harness.json`에 쓰는 `version` 필드는 **이 소비 프로젝트가 마지막으로
정합(reconcile)한 lph 버전**이다. init은 항상 이 값을 현재 플러그인 버전
(`.claude-plugin/plugin.json`)으로 확정한다 — 즉 init이 끝나면 이 프로젝트는 그 버전에
정합된 것으로 기록된다. `$lph-doctor`가 이후 세션에서 이 값과 설치된 플러그인 버전을 비교해
버전 범프·배선 drift를 감지하고, 버전 사이에 쌓인 소비자 정합 조치(`harness/reconcile.md`)를
제시한다. 배선을 바꾸는 버전 업데이트 뒤에는 `/lph-init`을 다시 돌리면(먼저 `--dry-run`) 이
값이 올라가 drift가 해소된다. `.harness.json` 자체가 없으면(아직 한 번도 정합 안 됨)
`$lph-doctor`가 곧장 `/lph-init`을 안내한다.

## 지식 계층 배선

- **신규 스캐폴드**(`docs/`가 없던 프로젝트)는 `knowledge.mjs seed`와 같은 결과로 활성화 마커
  `docs/knowledge/index.md`와 빈 `_tombstones.md`를 만든다.
- **retrofit**(이미 `docs/`가 있음)은 `docs/knowledge`에 아무것도 만들지 않는다. 활성화는 프로젝트가
  `/lph-doctor` 안내(`--bootstrap` 또는 `seed`)를 따라 옵트인한다.
- `AGENTS.md`의 `LLM-HARNESS` 마커 블록에 "코드 수정 전 `knowledge.mjs brief --paths <파일…>`" 한 줄을
  넣는다. 마커가 이미 있으면 retrofit이 아니어도 블록만 갱신하고(멱등), 마커가 없는 기존
  `AGENTS.md`는 프로젝트 소유라 건드리지 않는다.

## 기존 프로젝트에 붙이기 (retrofit)

이미 진행 중인 프로젝트에는 `--retrofit`을 쓴다. 기존 `AGENTS.md`·`docs/wiki/index.md`는
덮어쓰지 않고 marker block만 upsert한다. 먼저 dry-run으로 확인한다.

```text
/lph-init --retrofit --dry-run
/lph-init --retrofit --report lph-init-report.md
```

## git 훅 (선택)

커밋 직전에 하네스 아티팩트 검사와 커밋 메시지의 `관련 문서:` 블록을 강제하고, 로컬 gate 증거를 커밋에
남기려면 훅을 설치한다. `/lph-init`이 기본으로 설치하며 `--no-git-hooks`로 끈다.

- `pre-commit` — 하네스 아티팩트 검사(`artifact-check.mjs`).
- `commit-msg` — `관련 문서:` 검증(`verify-commit-msg.mjs`) 다음에 `gate-evidence.mjs trailer`를 부른다.
  커밋될 트리를 로컬 `gate.mjs`가 full로 통과시킨 기록이 있으면 커밋 메시지에 `Harness-Gate: <tree>`
  trailer를 붙이고, 없으면 옛 `Harness-Gate` 줄을 지운다(항상 성공). CI는 이 trailer로 full gate 반복을
  건너뛸지 정한다(아래 "CI 강제"). trailer는 훅이 붙이는 것이다 — 사람·에이전트가 손으로 쓰지 않는다.

`${CLAUDE_PLUGIN_ROOT}`은 Claude Code 세션 밖(git 훅 실행 시)에서는 정의되지 않으므로, 훅 본문에는 init
시점에 해석한 **플러그인 엔진 절대경로**를 `LPH_ENGINE="…"`로 구워 넣는다. 기존 훅은 marker로 식별해
비파괴로 갱신하고, 하네스가 아닌 훅이 이미 있으면 덮지 않고 경고만 남긴다.

- **엔진 경로 소실 시 fail-open.** 플러그인 갱신으로 구운 경로가 사라지면 훅은 재-init 안내만 출력하고
  통과한다(커밋을 막지 않는다). 로컬 편의 계층만 빠지고, CI의 `harness:check`와 증거 없는 full gate는
  그대로 돈다. `$lph-doctor`가 이 상태를 `- 훅:` 줄로 알려 준다.
- **`core.hooksPath`가 git 디렉터리 밖이면 설치하지 않는다.** husky의 `.husky/` 같은 추적 디렉터리나 전역
  훅 디렉터리를 덮지 않으려는 것이다(단, 옛 init이 그 위치에 써 둔 하네스 marker 훅은 가드가 든 본문으로 갱신한다 — 안 그러면 옛 경로가 정리된 뒤 모든 커밋이 막힌다). 대신 훅 매니저에 이어 붙일 가드 블록(pre-commit·commit-msg, 엔진 경로가 없으면 건너뜀)을 경고로
  출력한다. commit-msg 줄을 붙이지 않으면 로컬 gate 증거가 커밋에 안 붙어 CI가 매번 full로 돈다.
- **로컬 제외 블록.** 훅을 설치할 때 `<git-common-dir>/info/exclude`에 marker 블록(`llm-project-harness
  local excludes`)으로 에이전트 산출물 경로(`.claude/worktrees/`, `.claude/settings.local.json`,
  `.playwright-cli/`, `.playwright-mcp/`, `.omc/`, `.omx/`)를 넣는다(멱등). 커밋되지 않는 로컬 파일이라
  소비 레포 발자국을 늘리지 않고, 이 파일들이 작업 트리 해시에 섞여 gate 증거를 깨는 일을 막는다.

**버전 결합 주의(재-init 트리거):** 훅에 구워 넣는 절대경로는 init 시점의 플러그인 설치 경로를 가리킨다.
플러그인이 마켓플레이스로 bump되면 엔진·스킬은 자동 갱신되지만 **이 훅 경로는 재-init 전까지 옛 버전을
가리키거나 사라진다.** 그래서 세션 시작 시 플러그인이 "설치된 플러그인 버전 > 이 레포에 마지막으로 새긴
배선 버전(`.harness.json` version)"을 감지하면 `/lph-init` 재실행을 넛지한다. **플러그인 bump 후에는 소비
레포에서 `/lph-init`을 다시 돌려 훅 경로를 재-bake하라**(먼저 `--dry-run`으로 확인). 재실행하면
`.harness.json` version이 올라가 넛지가 저절로 사라진다. 이 훅(로컬)은 CI(우회 불가 계층)의 편의
미러일 뿐이므로, 경로가 잠깐 뒤처져도 승인 게이트의 durable 강제는 CI가 계속 책임진다.

## 로컬 전체 게이트 실행 (개발자용)

플러그인 모델에선 소비 레포에 하네스 npm 스크립트를 두지 않으므로 **`npm run <gate>` 같은 버전-무관 커밋
스크립트는 없다**(커밋된 스크립트가 세션 밖에서 플러그인 경로를 안정적으로 못 찾기 때문 — 그런 shim은
다시 비이식적 baked/탐색 경로를 낳는다). 대신 다음 경로로 돈다.

- **세션 내 전체 게이트(표준)** — `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`. check + lint +
  build + test:run을 돌리고, 통과한 작업 트리를 로컬 gate 증거로 기록한다(gate 도중 트리가 바뀌면 기록하지
  않는다). 산출물 검사만이면 `--check-only`(증거는 남지 않는다) 또는 `$artifact-validation`.
- **커밋 시 자동** — `pre-commit` 훅이 하네스 아티팩트 검사를, `commit-msg` 훅이 `관련 문서:` 검증과
  gate 증거 trailer 부착을 맡는다.
- **세션 밖 수동 검사** — `sh .git/hooks/pre-commit`(훅에 구운 엔진 경로로 아티팩트 검사만 돈다).
- **CI** — `.github/workflows/harness.yml`의 composite action이 main-타겟 PR마다 게이트를 판정해 돈다(아래).

증거가 커밋에 붙으려면 gate를 **커밋할 트리 그대로**(무관 파일·빌드 산출물 없이) 통과시킨 뒤 다른 편집
없이 커밋한다. 무관한 파일을 커밋에서 빼면 트리가 달라 trailer가 안 붙고 CI가 full로 돈다(안전한 쪽이지
실패가 아니다). 자리표시 스크립트(`[lph:not-configured]`)가 남은 스텝은 gate가 `WARNING: <step> is not
configured`로 공시하고 증거를 남기지 않는다.

## CI 강제 (승인 게이트의 durable 계층 — 권장)

로컬 pre-commit 훅과 ClaudeCode PreToolUse 가드는 **클라이언트 사이드 편의 장치**다. `git commit
--no-verify`, Bash 직접 쓰기, 파일 rename, MCP/원격 쓰기로 우회할 수 있다. 코드 변경은 전부 PR을 거치므로,
**PR을 막는 서버사이드 CI**가 그 변경의 우회 불가 계층이다. `main`에 **직접** 커밋·push하는 경로는
서버에서 게이트하지 않는다 — 그 경로의 승인·정합 검사는 로컬 pre-commit이 막는다.

`/lph-init`이 스캐폴드하는 `.github/workflows/harness.yml`은 **main-타겟 PR마다** 소비자를 checkout하고
공용 composite action(`rlatndud9090/llm-project-harness@main`)으로 하네스 게이트를 돌린다. `push: [main]`
서버 게이트는 두지 않는다 — squash-merge가 main에 올라올 때마다 이미 PR에서 통과한 게이트를 재실행하던
GitHub Actions 분 낭비를 없앤다.

```yaml
# .github/workflows/harness.yml (init이 생성)
name: harness
on:
  pull_request:
    branches: [main] # main-타겟 PR만. main 직접 push는 로컬 pre-commit이 막는다.
concurrency: # 같은 PR의 이전 실행을 취소하고 최신 커밋만 게이트
  group: harness-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true
jobs:
  gate:
    runs-on: ubuntu-latest
    timeout-minutes: 20 # 멈춘 job이 기본 360분까지 과금되지 않게 상한(무거우면 늘린다)
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # PR base 대비 스코프·로컬 gate 증거(trailer) 판정에 전체 히스토리가 필요
      - uses: actions/setup-node@v4
        with:
          node-version: 'lts/*' # .nvmrc가 있으면 init이 node-version-file로 대신 생성
          # package-lock.json이 있으면 init이 여기에 `cache: npm`을 더한다
      # 기본 policy는 local-first. 코드 변경마다 full을 원하면 `with:` / `policy: full`을 더한다.
      - uses: rlatndud9090/llm-project-harness@main
```

템플릿에는 `with:`가 없다 — 정책 기본값은 action이 중앙에서 정한다.

**local-first 정책(기본값, 증거 기반).** `harness:check`는 항상 돈다. 의존성 설치·lint·build·test는 다음
순서로 판정해 필요할 때만 돈다(판정 불가는 full).

- 비-PR 이벤트, PR 변경 목록을 못 얻음, PR에 `ci:full` 라벨 → full.
- PR 변경이 `docs/` 하위에만 있음 → check만.
- PR 전체(base...head)에 환경 민감 파일 변경 → full. `package.json`·lockfile·`.nvmrc`·`.node-version`·
  `.tool-versions`·`.npmrc`·`.gitmodules`·`.gitattributes` 등(하위 패키지 포함)과 `.github/workflows/`·
  `.github/actions/`·`patches/`·`.yarn/releases|plugins|patches/` 아래 파일이다.
- 대소문자만 바꾼 rename → full(대소문자 무시 파일시스템의 로컬 gate가 놓칠 수 있다).
- 브랜치가 최신 PR base를 포함하지 않음(또는 판정 불가) → full.
- PR 커밋(`base..head`)의 `Harness-Gate` trailer 중 하나가 PR head 트리와 같음 → check만.
- 그 밖(로컬 gate 증거 없음) → full.

아직 `/lph-init`을 다시 돌리지 않은 레포는 commit-msg 훅이 trailer를 붙이지 않으니 자동으로 full이다 —
기본값이 바뀌어도 검증이 빠지지 않는다. 잔여 위험은 trailer를 손으로 위조하는 경우(사람·에이전트는 손으로
쓰지 않는다), 머지 이후 main 변경의 재검증 부재(예전과 같다), `.env`·TZ 같은 로컬·CI 환경 차이다.

**opt-out과 on-demand full.**

- 코드 변경마다 full을 원하면 action 스텝에 `with:` / `policy: full`을 더한다(예전 동작: docs-only만 check,
  그 밖은 full).
- 한 PR만 full로 돌리려면 PR에 `ci:full` 라벨을 달고 **새로 push**한다. 라벨을 단 뒤 Re-run은 옛 이벤트
  payload를 써서 라벨을 못 본다. `workflow_dispatch`는 두지 않는다(PR 체크에 안 보이고 브랜치 tip만 검사한다).

**docs-only 스코프.** PR 변경이 `docs/` 하위에만 있으면 두 정책 모두 `harness:check`만 돈다. 단순
`paths-ignore`로 문서 PR을 통째 스킵하지 않는 이유는 그러면 branch↔raw·승인 원장 정합을 보는
`harness:check`가 함께 누락되기 때문이다 — `harness:check`는 항상 돌리고 lint/build/test만 조건부로 뺀다.

**브랜치 보호 대신 base 포함 조건.** 서버 push 게이트가 없으므로, PR이 green이었다가 main이 앞서간 뒤
squash-merge되면 그 머지 결과는 재검증되지 않는다. 브랜치 보호의 "Require branches to be up to date before
merging"이 이 갭을 닫지만, **GitHub Free 개인 계정의 private 저장소에서는 브랜치 보호를 쓸 수 없다**(Pro
필요). 그래서 하네스는 브랜치 보호에 기대지 않는다. local-first CI는 "브랜치가 최신 base를 포함"을 증거
조건으로 검사하고, 하네스 흐름은 **push 직전에 base를 동기화**한다.

절차(각 명령을 따로 실행하고 종료코드를 확인한다): `git fetch origin main` → `git merge-base --is-ancestor
origin/main HEAD`가 성공이면 이미 최신이라 끝 → 아니면 `git merge --no-commit --no-ff origin/main`(충돌 해결) →
`node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`(실패하면 커밋하지 않음) → `git commit --no-edit`(commit-msg
훅이 trailer를 붙인다). 정본은 `commit-protocol.md` 「로컬 gate 증거(Harness-Gate trailer)와 push 전 base 동기화」.

merge를 먼저 커밋하고 gate를 돌리면 그 merge 커밋에는 trailer가 붙지 않는다 — gate를 통과한 뒤 커밋한다.
브랜치 보호를 쓸 수 있는 저장소(public, 유료 플랜)라면 켜는 것은 여전히 좋은 추가 방어다(권고). 승인 원장
정합 자체는 squash가 PR 트리를 쓰므로 `harness:check`가 이미 보장한다(이 갭은 build/test 커버리지에 한정된다).

**노드 버전은 하드코딩하지 않는다.** init은 `.nvmrc`가 있으면 `node-version-file: '.nvmrc'`를, 없으면
최신 LTS(`node-version: 'lts/*'`)를 쓴다. 옛 버전(예: 20)을 못박으면 CI 노드가 소비 프로젝트 런타임보다
낮아 정상 코드를 오탐할 수 있다. 특정 노드가 필요하면 소비 레포에 `.nvmrc`를 두는 것이 단일 진실 소스다.

CI가 없으면 승인 게이트는 "모델 규율 + opt-in 로컬 훅"까지로만 보장된다.

## CI 감사와 설정 (기존 저장소)

`/lph-init`은 끝에 `.github/workflows/*.yml|yaml`의 CI 감사 요약을 출력한다(`--report`에는 "## CI audit"
섹션). 감사는 진단 전용이다 — 커스텀 워크플로를 자동으로 고치지 않는다. 출력을 읽고 다음을 오케스트레이션한다.

1. **하네스 CI가 구버전이면**(init이 `--refresh-workflow`를 넛지: `timeout-minutes` 없음·concurrency 없음·
   push 트리거) 먼저 미리 본다.

   ```text
   /lph-init --refresh-workflow --dry-run
   ```

   현재 `harness.yml`과 템플릿(위 YAML)을 비교해 **교체하면 사라질 줄**(템플릿에 없는 job·step·matrix·
   `with:` 등)을 요약해 보여 준 뒤, 구조화 질문 도구(ClaudeCode는 `AskUserQuestion`)로 교체 여부를 묻는다.
   템플릿 밖 job이 있으면 **기본 선택지는 "수동 병합 안내"**다(교체하면 그 job이 사라진다). 교체를 고르면
   `/lph-init --refresh-workflow`(기존은 `.bak` 백업). 하네스로 안 보이는 커스텀 워크플로는 이 옵션으로도
   건드리지 않는다.
2. **커스텀 워크플로 finding**(`push-unfiltered`·`no-timeout`·`no-concurrency`·`duplicate-gate`·`costly-runner`·
   `schedule` 등)은 finding의 `fix`를 바탕으로 제안 패치를 보여 주고, **사용자가 확인한 뒤에만** 편집한다.
   그 워크플로는 프로젝트 소유다.
3. 고친 뒤 감사를 다시 돌려 확인한다.

   ```sh
   node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/ci-audit.mjs"          # --json으로 기계 판독
   ```

`$lph-doctor`도 같은 감사를 상시 점검(`- CI:` 줄)으로 보여 준다.

## 옛 설치에서 이관 (devDependency/submodule → 플러그인, 1회)

이미 옛 방식(devDependency 또는 git submodule)으로 하네스를 붙인 소비 프로젝트를 플러그인
모델로 옮긴다. **레포마다 한 번**이다. `/lph-init`이 아래를 자동으로 감지·정리한다
(`--dry-run`으로 미리 확인).

- `.harness` 심볼릭 링크(옛 마운트) 제거.
- `package.json`에서 `llm-project-harness` devDependency, `link.mjs`를 부르는 `postinstall`,
  그리고 **옛 엔진 마운트를 가리키던 하네스 npm 스크립트**(`harness:check`/`harness:gate`/
  `harness:kickoff` 등 — 값이 `.harness/scripts/` 또는 `node_modules/llm-project-harness`를 참조)
  제거. 플러그인 모델에선 소비자가 하네스 npm 스크립트를 두지 않는다(세션=플러그인 스킬,
  CI=composite action). 그 외 스크립트·의존성은 보존한다.
- **lockfile 정합.** `package-lock.json`에서 `llm-project-harness` 항목을 직접 제거한다
  (manifest만 고치고 lock을 두면 `npm ci`가 "lock file does not satisfy package.json"으로
  실패 — action.yml이 lockfile 있으면 `npm ci`를 쓴다). `pnpm-lock.yaml`·`yarn.lock`은
  포맷이 달라 자동 편집하지 않고 재생성(`pnpm install`/`yarn install`)을 경고로 안내한다.
- `.harness-sync`(옛 동기화 원장) 제거.
- 옛 마운트(`.harness`/`node_modules`)를 가리키던 `.codex/`·`.claude/` 어댑터 심볼릭 링크
  제거(실제 로컬 파일은 건드리지 않는다).
- 옛 CI 워크플로(`npm run harness:gate`/`.harness/scripts` 참조)를 composite action 버전으로
  교체(하네스로 안 보이는 커스텀 워크플로는 보존·경고).

### 잔존 참조 리포트 + 수동 후속 (init이 자동 수정하지 않는 것)

위 자동 정리로도 남는 것이 있다 — 라이브 문서·설정·프로즈에 박힌 옛 참조는 **무엇을 어떻게
고칠지 문맥 판단이 필요**해 기계가 함부로 못 고친다. `/lph-init`은 마지막에 tracked 파일을
스캔해 **"Residual references (manual followup)"** 섹션으로 `file:line`을 나열한다(`--report`에
기록되고, `--dry-run`에서도 적용 전 미리 나온다). 전형적으로 손봐야 하는 것:

- `AGENTS.md`·`README.md`·`DEPLOY.md`의 stale 서술("mounted at `.harness`", "서브모듈…",
  `.harness/harness/protocols/…` 경로) → 플러그인 모델 문구로 정정.
- `docs/wiki/index.md` front-matter `authoring_rules`의 `.harness/…` 경로 → 플러그인 경로로.
- 설정 파일(`.gitignore`·`.gitattributes`·`eslint.config.js`·`vite.config.ts`·`vercel.json`)의
  죽은 `.harness` 경로 항목(무해하지만 정리 권장).
- **라이브 프로젝트 스킬**(`.claude/skills/<local>/SKILL.md`)이 `npm run harness:*`를 에이전트가
  실행할 리터럴 명령으로 지시하는 곳 → 소비자 스텝으로 교정(안 고치면 **실행 파손**).

**불변 이력 보존 규칙(가장 틀리기 쉬운 지점):** `docs/raw/**/*.md`(PRD/ADR/notes/state)는
append-only 이력이라 **당시 사실인 `.harness`/`harness:sync` 언급을 그대로 두는 게 정답**이다.
특히 `docs/raw/chore/harness-*/notes.md`는 이전 마이그레이션 기록 그 자체이고, 거기로 향하는
`docs/wiki/index.md` 링크도 의도된 navigation이다. 그래서 잔존 참조 스윕은 `docs/raw/**`를
**의도적으로 제외**한다 — 이 트리는 청소 대상이 아니다.

git submodule로 붙어 있던 경우엔 이관 전에 서브모듈을 먼저 제거한다.

```sh
git submodule deinit -f .harness
git rm -f .harness
rm -rf .git/modules/.harness
```

그 뒤 마켓플레이스 등록 → `/lph-init` 순으로 진행하면 위 정리가 함께 수행된다.

## 실패 모드

- **나쁨:** 하네스 파일을 복사해 각 프로젝트에서 제각각 수정한다.
- **좋음:** 모든 프로젝트가 같은 플러그인 버전을 참조한다.

- **나쁨:** 소비 프로젝트의 `docs/raw/`나 `docs/wiki/`를 하네스에서 공유한다.
- **좋음:** raw/wiki는 프로젝트별로 소유하고, 플러그인은 템플릿과 절차만 공유한다.

- **나쁨:** `.harness.json` 없이 게이트만 돌린다(플러그인이 이 프로젝트를 하네스 대상으로 인식하지 못한다).
- **좋음:** `/lph-init`으로 플래그·활성화·CI를 함께 배선한다.

- **나쁨:** 커스텀 job이 든 구버전 `harness.yml`을 미리 보기 없이 `--refresh-workflow`로 교체해 job을 날린다.
- **좋음:** `--dry-run`으로 사라질 줄을 요약해 보여 주고, 템플릿 밖 job이 있으면 수동 병합을 기본으로 묻는다.

- **나쁨:** push 직전에 base를 merge로 먼저 커밋한 뒤 gate를 돌린다(그 merge 커밋엔 trailer가 없어 CI가 full).
- **좋음:** `git merge --no-commit`으로 base를 들인 상태에서 gate를 통과시키고 그다음 커밋한다.

- **나쁨:** CI를 check-only로 돌리려고 `Harness-Gate` trailer를 커밋 메시지에 손으로 쓴다.
- **좋음:** trailer는 commit-msg 훅만 붙인다. 증거가 없으면 CI가 full로 도는 것이 정상이다.
