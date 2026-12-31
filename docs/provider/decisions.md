# durable 결정·금지사항 레지스트리

하네스 provider 저장소에 대해 **다시 뒤집지 않기로 한 결정**과 **재도입을 금지한 방식**만 모은다. 일회성 작업 기록은 [CHANGELOG](../../CHANGELOG.md)와 [research/](research/)에 있다.

읽는 법:

- 각 항목은 결정, 근거, 시점·버전, 재론 조건 순이다. "재론 조건"이 "없음"이면 재론하지 않는다.
- 시점이나 버전이 기록으로 확인되지 않으면 "미상"이라 적었다. 추측하지 않는다.
- 결정이 폐기되면 항목을 지우지 않고 "폐기됨"으로 표시한다.
- 이 저장소의 사용자는 하네스 소유자 한 사람이다. "사용자 결정"은 그 사람이 직접 내린 결정이다.

목차: 1 배포·플러그인(D-01~11, D-54) / 2 CI(D-12~14, D-52~53) / 3 승인 정책(D-15~23, D-56~57) / 4 격리·PR 가드(D-24~28) / 5 세션 UX(D-29~30, D-51) / 6 지식 계층(D-31~34) / 7 위키(D-35~37) / 8 리뷰·가이드·토큰(D-38~41, D-47, D-55) / 9 작업 방식(D-42~46) / 10 디자인 결정(D-48, D-50) / 11 모델 라우팅(D-49)

---

## 1. 배포·플러그인

<a id="d-01"></a>
### D-01 배포는 Claude Code 전용 플러그인, 엔진은 플러그인 단일 홈

- 결정: 하네스는 Claude Code 플러그인으로만 배포한다. 엔진(`scripts/harness/*.mjs`)은 플러그인 안에만 두고 세션에서는 `${CLAUDE_PLUGIN_ROOT}`로 호출한다. devDependency와 git submodule 방식으로 되돌리지 않는다. "플러그인은 불가능하다"는 논리를 다시 꺼내지 않는다.
- 근거: 옛 반려 사유는 "플러그인은 Claude 전용이라 CI·git 훅의 Node 엔진과 Codex 어댑터를 대체하지 못한다"였다. Codex 지원을 버렸고(D-02), 세션 밖 집행은 `/lph-init`이 소비 레포에 깔아 주는 얇은 배선(CI composite action, 절대경로가 baking된 git 훅)으로 해결했다. 우회 불가 게이트는 그대로 보존된다. 배포 계보는 submodule, devDependency(v1.0.0, 2026-08-05), 플러그인(v2.0.0) 순이다.
- 시점: 2026-08-08, v2.0.0
- 재론: 없음. 사용자가 명시적으로 뒤집을 때만.

<a id="d-02"></a>
### D-02 Codex·타 에이전트 보편 호환을 재도입하지 않는다

- 결정: `.codex/` 어댑터와 Codex 병행 지원을 되살리지 않는다.
- 근거: 사용자가 도구 중립 설계를 버리고 Claude Code 생태계에 완전히 편입하기로 했다. 이로써 어댑터 base 사본 관리 부담이 사라졌다.
- 시점: 2026-08-08, v2.0.0
- 재론: 없음. 참고: `pr-codex-loop`·`pr-codex-once`의 "codex"는 PR에 달리는 Codex 자동 리뷰 봇을 가리키는 이름이지 런타임 호환이 아니다.

<a id="d-03"></a>
### D-03 플러그인 name은 `lph`, 활성화 키와 prefix 상수를 분리한다

- 결정: `.claude-plugin/plugin.json`의 `name`은 `lph`로 유지한다(slash prefix는 `/lph:`). marketplace의 `name`과 `plugins[].name`은 `llm-project-harness`를 유지한다. `init.mjs`는 활성화 키용 `MARKETPLACE_NAME`과 prefix용 `PLUGIN_NAME="lph"`를 분리해 쓴다.
- 근거: 한 상수가 활성화 키와 표시 prefix 두 역할을 겸하던 것이 함정이었다. prefix는 plugin.json의 name만 바꾸면 된다.
- 시점: 2026-08-25, v2.6.0 (6420a04). 이전에 2026-08-13과 08-17 두 번 보류했다.
- 재론: 없음. 주의: plugin name 변경 시 소비자 settings 키가 자동으로 리네이밍된다는 내용은 공식 문서에 없다. 옛 prefix로 뜨면 소비자는 `/plugin`에서 이 플러그인을 비활성화했다가 재활성화한다(CHANGELOG·reconcile에 명시됨).

<a id="d-04"></a>
### D-04 커맨드와 스킬의 동명 금지

- 결정: `commands/<name>.md`와 `skills/<name>/`을 같은 이름으로 두지 않는다. 슬래시 커맨드가 필요하면 스킬과 다른 이름을 쓴다. 유일하게 남은 커맨드는 `artifact-check`(스킬은 `artifact-validation`)다.
- 근거: 같은 이름이 커맨드와 스킬 양쪽에 등록되면 Claude Code가 스킬 호출에 플러그인 prefix를 강제한다. 공식 문서에 없는 관찰된 동작이다. 충돌하던 커맨드 3종(kickoff, wiki-ingest, harness-init)은 스킬과 순수 중복이라 무손실로 제거했다.
- 시점: 2026-08-10, v2.2.1 (f9df42e). `artifact-check`의 `assertNoCommandSkillNameCollision`이 provider 모드에서 기계 강제한다.
- 재론: 없음.

<a id="d-05"></a>
### D-05 개명한 스킬의 옛 이름을 재추가하지 않는다

- 결정: `harness-init`(현 `lph-init`), `pr-review-check-loop`(현 `pr-codex-loop`), `pr-review-check-once`(현 `pr-codex-once`)를 옛 이름으로 다시 만들지 않는다. `pr-self-loop`는 개명 대상이 아니다.
- 근거: 개명이 확정된 사항이다. `lph-init`은 플러그인 전환 후 진입점 정리, `pr-codex-*`는 리뷰 대상(Codex)을 이름에 드러내기 위한 것이다.
- 시점: `lph-init` 2026-08-11 v2.3.0, `pr-codex-*` 2026-08-25 v2.6.0
- 재론: 없음.

<a id="d-06"></a>
### D-06 소비 레포 발자국은 얇은 배선만

- 결정: 소비 레포에는 `.harness.json`, `.claude/settings.json`(마켓플레이스와 enabledPlugins, v2.14.0부터 빈 자리의 세션 모델 기본값 — D-49), CI 워크플로(composite action 호출), docs 스캐폴드만 둔다. 엔진 사본, 심링크, devDependency는 두지 않는다. `.harness.json`의 존재가 플러그인의 SessionStart·PreToolUse 훅을 켜는 키다.
- 근거: `.harness.json`이 없는 무관한 레포를 전역 플러그인이 침범하지 않게 하고, 소비자에게 엔진 버전 결합을 만들지 않기 위해서다.
- 시점: 2026-08-08, v2.0.0
- 재론: 배선을 늘리는 제안은 D-07과 함께 검토한다. 소비자 앱 코드를 수정해야 하는 안(예: 탭 제목 주입)은 이 원칙 때문에 기각한 전례가 있다([session-bottleneck](research/2026-12-16-session-bottleneck.md) P3).

<a id="d-07"></a>
### D-07 소비 레포에 게이트 shim을 커밋하지 않는다

- 결정: 소비자 로컬 전체 게이트 진입점은 문서화로만 안내한다(pre-commit 훅, `git commit`, `/lph:artifact-validation` 스킬, CI). 커밋되는 `npm run gate` 같은 shim을 재도입하지 않는다.
- 근거: 커밋된 스크립트는 세션 밖에서 플러그인 경로를 안정적으로 찾을 수 없다. baked 경로나 탐색 경로는 이식되지 않고, 버전 결합 문제가 재발한다.
- 보충(v2.19.0): 세션 안 진입점은 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`다. 소비 레포에는 `npm run harness:gate`가 없으므로 소비자용 스킬은 그 명령을 지시하지 않는다(리뷰 루프 스킬이 지시하던 것을 바로잡음). commit-msg 훅은 로컬 gate 증거 trailer도 붙인다(D-53).
- 시점: 2026-08-10, v2.2.0 (7a531d2), 안건 C1
- 재론: 플러그인 경로를 세션 밖에서 안정적으로 해석하는 공식 방법이 생기면.

<a id="d-08"></a>
### D-08 `.harness.json` 스키마는 `{harness, version}`만

- 결정: `.harness.json`에 `areas`, `sections` 등 다른 키를 다시 넣지 않는다. 신규 생성에서 제외하고 version bump 시 옛 키를 제거한다.
- 근거: 두 키는 흔적에 불과했다. area의 진실은 wiki index의 `### ` 헤딩이고 게이트는 플래그 배열을 읽지 않는다. 스키마가 커지면 소비자 정합 부담만 늘어난다.
- 시점: 2026-08-10, v2.2.0, 안건 A6
- 재론: 없음. 새 키가 필요하다는 제안(예: tail 위임 키)도 이 결정으로 기각했다.

<a id="d-09"></a>
### D-09 CI의 node 버전을 하드코딩하지 않는다

- 결정: `.nvmrc`가 있으면 `node-version-file: '.nvmrc'`, 없으면 `lts/*`를 쓴다.
- 근거: 옛 `20` 하드코딩이 신 ICU 전용 `Intl.NumberFormat` 옵션을 구 node에서 RangeError로 오탐한 실증 실패가 있었다.
- 시점: 2026-08-10, v2.2.0, 안건 A7
- 재론: 없음.

<a id="d-10"></a>
### D-10 옛 설치 이관 시 `docs/raw/**`는 잔존 참조 스윕에서 제외

- 결정: `lph-init`의 이관 잔존 참조 리포트(`.harness`, `harness:*`)는 `docs/raw/**`를 절대 건드리지 않는다. 이관 시 `package-lock.json`의 `llm-project-harness` 항목은 직접 제거한다(pnpm·yarn은 재생성 경고).
- 근거: `docs/raw/**`는 append-only 불변 이력이라 당시 사실인 `.harness` 언급은 그대로 두는 것이 맞다. lockfile을 정리하지 않으면 `npm ci`가 어긋난다.
- 시점: 2026-08-10, v2.2.0, 안건 A4/A5/A1/A2
- 재론: 없음.

<a id="d-11"></a>
### D-11 소비자 hard-fail sync 게이트는 부활하지 않는다. 버전 정합은 비강제 진단

- 결정: 옛 `.harness-sync`, `harness:sync`, `assertHarnessSync`를 되살리지 않는다. 버전 정합은 `harness/reconcile.md`(버전 키 원장)와 `/lph-doctor`(진단 전용, 비강제)로 한다. 버전은 `package.json`, `plugin.json`, `marketplace.json`(`.version`과 `plugins[].version`)과 `reconcile.md` 항목을 함께 올린다. provider 게이트 `assertReconcileLedgerCurrent`가 현재 버전 항목의 존재를 강제한다.
- 근거: 플러그인 모델에서는 모든 소비 레포가 같은 플러그인 버전을 참조하므로 갱신이 마켓플레이스로 일원화된다. 소비자를 hard-fail시키는 게이트는 필요 없고, 마지막 정합 버전(`.harness.json` version)과 설치 버전을 비교해 조치를 제시하는 진단이면 된다.
- 시점: 옛 게이트 폐기는 2026-08-08 v2.0.0, 진단 도구 신설은 2026-08-11 v2.3.0
- 재론: 없음.

<a id="d-54"></a>
### D-54 새 저장소는 `/lph-new`로 세운다. 생성물은 1회 생성 후 프로젝트 소유

- 결정: 빈 폴더나 커밋이 없는 새 저장소를 하네스 표준 저장소로 세우는 스킬 `/lph-new`(엔진 `new-repo.mjs`)를 둔다. 엔진은 결정적인 로컬 작업만 한다: `git init`(main, 커밋 없는 master는 main으로), 없을 때만 `.gitignore`·`.gitattributes`·`.editorconfig`·`.nvmrc`(짝수=LTS major일 때만)·`README.md`·`package.json`, 그다음 `init.mjs`(배선·CI·훅), `--commit`이면 초기 커밋. 이미 커밋이 있는 저장소나 `.harness.json`이 있는 저장소에서는 멈추고 `/lph-init --retrofit`·`/lph-doctor`로 보낸다. 스택을 정하지 않았을 때의 `lint`·`build`·`test:run`은 센티널 `[lph:not-configured]`를 출력하는 자리표시이고, `gate.mjs`가 이를 "not configured" WARNING으로 공시하며 로컬 gate 증거를 남기지 않는다. 원격 생성(`gh repo create`)·push·레포 설정은 바깥에 공개되는 일이라, 프로토콜이 `publish-check` 출력(계정·scope·비밀 의심 파일)을 보여 주고 따로 확인받은 뒤에만 한다. 생성 파일은 이후 프로젝트 소유이며 하네스가 drift를 맞추거나 refresh하지 않는다(D-06 발자국 불변).
- 근거: 사용자 요청(2026-12-26) "우리가 지금 레포를 부트스트랩하는 스킬이 따로 없잖아. 현재 폴더에 git 세팅하고, 기본적인 설정들 넣는거. 그런거 도와주는 스킬이 하나 있고 그 안에 ci관련 세팅도 들어가면 좋을듯." 이름의 "bootstrap"은 지식 소급 부트스트랩(D-32)과 겹쳐 피했다. 자리표시가 "ok"로 보이면 아무것도 검증하지 않은 가짜 green이 되므로 센티널로 구분한다.
- 시점: 2026-12-26, v2.19.0
- 재론: 없음. 생성물을 하네스가 계속 소유·갱신하자는 제안은 D-06과 함께 검토한다.

---

## 2. CI

<a id="d-12"></a>
### D-12 소비자 CI 템플릿에 `push: [main]` 트리거를 재도입하지 않는다

- 결정: 소비자 워크플로는 PR 전용(`pull_request: branches: [main]`)이다. provider 저장소 자신의 워크플로는 main 직행이라 `push: [main]`을 유지한다.
- 근거: merge 후 재실행의 정체는 squash-merge 커밋이 push 게이트를 트립하던 것이었다. 소비자의 모든 코드는 PR을 거치므로 PR 게이트가 커버하고, main 직접 push의 승인·정합 검사는 로컬 pre-commit(`harness:check`)이 맡는다.
- 시점: 2026-08-15, v2.4.0 (d479712)
- 재론: 소비자가 main 직접 push를 정상 흐름으로 쓰게 되면.
- 보충(v2.19.0): "PR 게이트가 커버"는 이제 harness:check에 대해서만 무조건이다. lint·build·test는 D-52 local-first 규칙에 따라 로컬 gate 증거가 없을 때 PR 게이트가 맡는다.

<a id="d-13"></a>
### D-13 docs-only 최적화를 `paths-ignore`로 바꾸지 않는다. `harness:check`는 항상 실행

- 결정: docs-only PR은 `harness:check`만 돌리고 lint·build·test는 건너뛴다. 이 분기는 엔진(`ci-scope.mjs`, `action.yml`)에 둔다. 워크플로 레벨의 `paths-ignore: docs/**`로 대체하지 않는다.
- 근거: `paths-ignore`는 branch↔raw 정합과 승인 원장 정합을 보는 `harness:check`까지 누락시킨다.
- 시점: 2026-08-15, v2.4.0
- 재론: 없음.

<a id="d-14"></a>
### D-14 CI 스코프 판정이 애매하면 항상 full

- 결정: PR base 대비 three-dot diff가 `docs/` 아래에만 있을 때만 check-only이고, 판정 실패·애매·비PR은 full로 떨어진다(fail-safe). 한글 파일명을 위해 `core.quotePath=false`를 쓴다.
- 근거: 검사를 건너뛰는 쪽의 오판은 되돌릴 수 없는 누락이다. 소비자 stale-base 갭은 브랜치 보호의 "require branches up to date"로 닫도록 `lph-init`에서 권고한다.
- 시점: 2026-08-15, v2.4.0
- 재론: 없음.
- 개정(2026-12-26, v2.19.0, [D-52](#d-52)): 코드 변경 PR의 기본 스코프는 local-first다. "판정 불가면 full" 원칙은 그대로이고, **로컬 gate 증거가 없거나 head 트리와 맞지 않으면 판정 불가로 본다.** 그래서 증거 없는 코드 PR은 지금도 full이다. stale-base 갭의 완화책인 브랜치 보호는 Free 개인 private 레포에서 쓸 수 없다는 점이 확인되어, local-first는 "브랜치가 PR base를 포함"을 증거 인정 조건으로 직접 검사한다.

<a id="d-52"></a>
### D-52 소비자 CI 기본 정책은 local-first(증거 기반). full은 증거가 없을 때

- 결정: composite action의 `policy` 기본값을 `local-first`로 한다(대안 `full` = 예전 동작). `harness:check`는 항상 돈다. 의존성 설치·lint·build·test는 다음을 **모두** 만족할 때만 건너뛴다: PR에 `ci:full` 라벨이 없다, PR 전체(base...head)에 환경 민감 파일(package.json·lockfile·런타임 버전 파일·`.npmrc`·`.gitmodules`·`.gitattributes`·`.github/workflows|actions/`·`patches/` 등)이 없다, base 동기화 merge가 끌어온 변경에도 환경 파일이 없다, 대소문자만 다른 경로 쌍이 없다(rename 감지를 끈 diff 기준이라 내용까지 바꾼 대소문자 rename도 잡는다), fork가 아닌 같은 저장소의 PR이다, 브랜치가 PR base를 포함하고 CI가 checkout한 머지 트리가 head 트리와 같다, PR 커밋에 head 트리와 같은 값의 `Harness-Gate` trailer가 있다. 변경 목록은 rename 감지를 끄고 뽑는다(기본 rename 감지는 원래 경로를 숨겨 `src/`→`docs/` 이동을 docs 전용으로 오판한다). docs/ 전용 PR은 증거 없이도 check-only다(D-13 유지). 하나라도 어긋나거나 판정할 수 없으면 full이다. 템플릿은 `with: policy`를 쓰지 않아 중앙 기본값을 따르고, job에 `timeout-minutes: 20`을 둔다. full 강제는 `ci:full` 라벨 + 새 push다. `workflow_dispatch`와 draft skip은 두지 않는다.
- 근거: 사용자 요청(2026-12-26) "하네스 기반으로 개발하면 개발단계와 커밋전 단계에서 충분히 테스트같은거 로컬에서 돌리고 들어가는데, 굳이 ci에서 계속 돌고, pr loop 스킬에 의해서 계속 pr올린 브랜치에 푸쉬할때마다 ci가 또돌고 그런게 너무 많았어. 레포마다 개별적으로 개선하기 힘드니까, 니가 세팅해주면 좋겠어." GitHub는 job마다 분을 올림해 과금하고(10초 job도 1분) 기본 timeout은 360분이다. "로컬에서 이미 돌았다"를 신뢰가 아니라 **트리 해시 증거**로 확인하므로 D-14의 fail-safe와 양립한다. 증거는 `/lph-init`을 다시 돌려 commit-msg 훅이 깔린 저장소에서만 생기므로, 기본값을 중앙에서 바꿔도 아직 갱신하지 않은 저장소는 그대로 full이다. 환경 파일은 증분이 아니라 PR 전체로 본다 — 증분만 보면 앞선 full이 취소·실패된 뒤 코드만 고친 push가 green을 내 환경 변경이 한 번도 full을 통과하지 않은 채 묻힌다. `workflow_dispatch` 체크는 PR 체크에 나타나지 않고 브랜치 tip만 검사하며, draft skip은 harness:check까지 건너뛰어 D-13에 어긋난다.
- 잔여 위험: trailer는 손으로 쓸 수 있다(사람·에이전트는 쓰지 않는다 — D-17과 같은 종류의 인용 진위 잔여). 외부 기여자는 이 전제 밖이라 fork PR은 무조건 full이다. 머지 뒤 main이 움직여도 열린 PR을 다시 검증하지 않는 것은 예전과 같다. `.env` 의존·TZ 같은 로컬 전용 환경 차이는 목록으로 잡을 수 없다. 대소문자 import 오류는 rename만 잡는다.
- 시점: 2026-12-26, v2.19.0
- 재론: 증거 조건을 줄이는(신뢰로 대체하는) 제안은 D-14와 함께 재론 금지. 조건 추가(새 환경 파일 등)는 가능.

<a id="d-53"></a>
### D-53 로컬 gate 증거는 commit-msg trailer로 남긴다. pre-push 차단 훅은 두지 않는다

- 결정: `gate.mjs`가 full로 통과하고, 시작 전과 끝난 뒤 작업 트리(미추적·비무시 파일 포함) 해시가 같으면 그 해시를 `<git-common-dir>/lph/gate-pass`에 남긴다(CI 러너에서는 남기지 않음). commit-msg 훅은 커밋될 index 트리가 스탬프에 있으면 `Harness-Gate: <tree>` trailer를 붙이고, 없으면 옛 trailer를 지운다. 훅은 구운 엔진 경로가 사라지면 재-init 안내를 남기고 통과한다(fail-open). `core.hooksPath`가 git 디렉터리 밖이면 훅을 쓰지 않고 이어 붙일 줄을 안내한다. 에이전트 런타임 산출물(`.claude/worktrees/`, `.playwright-cli/`, `.omc/` 등)은 커밋되지 않는 `info/exclude`에 넣는다. CI가 증거를 못 받으면 full로 돌 뿐 막지 않는다.
- 근거: 처음 설계한 pre-push 차단 훅(스탬프가 없으면 훅 안에서 gate를 돌리거나 push를 막음)은 적대 검토에서 기각했다. linked worktree에서 git이 export한 `GIT_DIR`이 훅 안 gate의 테스트로 새어 임시 저장소 커밋이 실제 작업 브랜치에 들어갔고(실측), 훅 안 full gate는 에이전트 Bash 기본 타임아웃(120초)과 SSH 유휴 끊김에 걸려 무인 흐름을 멈춘다. husky(추적 디렉터리 훅)와 commit-protocol(무관 파일을 빼고 커밋)과도 충돌한다. trailer 방식은 실패해도 CI 분이 조금 더 들 뿐 검증 누락이나 wedge가 없다. 작업 트리 전체를 키로 잡아, 새 파일을 git add 하지 않고 커밋한 경우에도 트리가 달라 CI가 full로 잡는다. index 복사본은 원본보다 과거 mtime으로 맞춰 git의 racy 보호를 지킨다(지금 시각이면 같은 초·같은 크기로 바뀐 파일을 옛 내용으로 해싱해 검사하지 않은 트리를 스탬프한다 — 간헐 실패로 발견). submodule 작업 트리에 미커밋 변경이 있으면 gitlink만으로는 내용을 대표하지 못해 증거를 남기지 않는다.
- 시점: 2026-12-26, v2.19.0
- 재론: pre-push에서 gate를 돌리거나 push를 막는 안은 위 근거가 해소되기 전에는 재론 금지.

---

## 3. 승인 정책

<a id="d-15"></a>
### D-15 승인 게이트는 구조를 기계 강제하고 의미는 모델 재량

- 결정: PRD `approved`와 ADR `accepted`는 네 겹으로 강제한다. unit별 `state.md` 승인 원장, 유일한 정규 경로인 `harness:approve` CLI, PreToolUse 가드(편집 결과를 재구성해 승인 status 플립을 차단), CI다. CI가 유일한 우회 불가 계층이고 로컬 훅은 `--no-verify`·Bash·MCP로 우회될 수 있다.
- 근거: 사용자의 실제 실패는 애매한 발화를 승인으로 오인해 구현으로 돌진하는 비악의적 drift였고, 이 구조가 이를 막는다.
- 시점: 2026-07-02 대폭 강화. 버전 미상(v1 이전).
- 재론: 구조 약화 제안(가드 완화, transport 가드 제거 등)은 재론 금지. 강화는 가능.
- 보충(v2.19.0): "CI가 유일한 우회 불가 계층"은 harness:check(승인 원장·정합)에 대한 말이다. lint·build·test는 D-52에 따라 로컬 gate 증거가 맞으면 CI에서 건너뛴다.

<a id="d-16"></a>
### D-16 별도 사람 승인 커밋, git-author 대조는 기각

- 결정: "승인은 사람이 직접 한 커밋이어야 한다", "git author로 승인자를 대조한다"는 방식을 채택하지 않는다. 설정 파일이나 커밋 sha를 승인 근거로 쓰는 변형도 같은 계열로 본다.
- 근거: 사용자가 번거로워 한다. 이 방식의 변형들이 반복해서 제안되어 같은 계열로 일괄 기각했다.
- 시점: 2026-07-02
- 재론: 없음.

<a id="d-17"></a>
### D-17 인용 진위 위조는 잔여 위험으로 수용

- 결정: 작정한 에이전트가 `harness:approve`에 가짜 `--quote`를 넣는 위조는 기계로 100% 막지 못하며, 이를 잔여 위험으로 수용한다. 감사 기록(원장)에는 남는다.
- 근거: 단일 에이전트 텍스트 환경에는 사용자 의도의 oracle이 없다. 2026-07-02 적대적 레드팀(5각도와 비평)이 이 잔여가 최종 천장임을 확인했다.
- 시점: 2026-07-02
- 재론: **인용 출처 대조 훅(레이더 후보 T7)은 이 수용 결정을 다시 여는 것이다.** 착수 전에 사용자 확인이 필요하며, 마찰 없이 출처만 강제한다는 점과 slash 커맨드·subagent의 transcript 형태 실측 결과를 근거로 제시한다. [radar-triage](research/2026-11-27-radar-triage.md) 참조.

<a id="d-18"></a>
### D-18 승인은 2단계: 사전 승인과 최종 확정

- 결정: 사전 승인(PRD `review`→`pre-approved`, ADR `proposed`→`pre-accepted`)이 feature-develop 진입 게이트이고, 최종 확정(`approved`/`accepted`)은 PR 직전이다. 사전 승인된 동안 사용자 확인 하에 본문 개정을 허용하며 status는 유지하고 단계 로그에 남긴다. 최종 단계에서 ADR이 `pre-accepted`로 남는 것은 차단한다.
- 근거: 구현 중 개정을 허용하면서도 shipped 결정이 잠정·가변 상태로 남는 비대칭을 막는다. 가드는 본문 편집을 막지 않고 4개 승인 status 플립만 차단한다.
- 시점: 2026-07-29
- 재론: 없음.

<a id="d-19"></a>
### D-19 one-shot의 포괄 위임은 transport로 정직하게 기록하고, 머지는 수동

- 결정: `one-shot` 호출 자체를 사용자의 명시적 포괄 사전위임으로 본다. 각 게이트에서 사용자의 실제 위임 발화를 `--quote`로 쓰고 transport를 `one-shot`으로 기록해, 개별 승인이 아니라 포괄 위임임을 감사자에게 드러낸다. 무인 범위는 리뷰 수렴까지이고 머지는 수동이다. 게이트 red, 제품 판단, 요구를 뒤집는 개정에서는 멈추고 보고한다. PR 리뷰·머지 정리 스킬은 이름을 박지 않고 역할로 조건부 참조한다.
- 근거: 승인 게이트를 없애지 않고 D-17의 잔여를 정직하게 활용한다. 머지는 되돌리기 어려운 외부 노출이라 무인 범위 밖이다.
- 시점: 2026-07-30
- 재론: 없음. 사용자가 두 결정(위임으로 기록, 리뷰 수렴까지 무인)을 직접 골랐다.

<a id="d-20"></a>
### D-20 `make-pr` 호출 자체가 명시적 최종 승인

- 결정: `make-pr` 호출을 "최종 PRD/ADR을 이대로 확정하고 PR을 올려라"는 최종 승인으로 규정하고 되묻지 않는다. 최종본은 통보한다. transport `make-pr`은 `--final`과만 쓸 수 있다(코드 가드). 빌드 중 개정이 사전 승인된 요구·결정을 뒤집는 수준이면 확정 전에 멈추고 확인한다.
- 근거: 호출해도 최종 승인을 다시 묻는 마찰이 잦았다. 되묻기를 없애되 감사 컬럼 오라벨(사전 승인 티어에 make-pr 라벨)을 코드로 막는다.
- 시점: 2026-07-31
- 재론: `--quote`는 계속 사용자의 실제 호출 발화여야 하며, 합성 인용이나 transport 가드 제거는 재론 금지. P4(통합 질문)의 후속 안으로 제안된 "무인 머지"도 이 결정과 충돌해 기각했다.

<a id="d-21"></a>
### D-21 prd-helper와 adr-helper의 단계를 `state.md` stage로 분리

- 결정: pre-ADR stage(`kickoff`, `prd-draft`, `prd-review`, `awaiting-approval`)에서는 `adr.md` 작성을 차단한다. `adr-helper` 진입이 stage를 `adr-draft`로 올리는 명시 행위다. ADR이 필요하면 PRD 승인을 보류하고 `harness:approve --adr` 한 번으로 PRD와 ADR을 원자적으로 통합 승인한다. ADR 필요 여부와 이유는 PRD의 `## ADR 필요 여부`에 쓴다.
- 근거: prd-helper가 같은 흐름으로 ADR까지 건드리던 누수를 구조로 막는다. ADR 피드백이 PRD 수정으로 이어지므로 통합 승인이 맞다. "미작성" 판별은 `{…}` 토큰 존재가 아니라 템플릿 스켈레톤 본문과의 정규화 대조로 한다(토큰 방식은 부분 작성으로 우회되는 blocker였다).
- 시점: 2026-07-05
- 재론: `state.md`가 없으면 가드와 백스톱이 모두 fail-open이 되는 트레이드오프는 사용자가 알고 열어 두었다(정상 흐름에서는 kickoff이 항상 생성). 닫으려면 feature 단위의 `state.md` 필수화와 legacy 처리가 필요하다.

<a id="d-22"></a>
### D-22 PRD 고도는 루브릭과 짝 예시로 잡고, 하드 게이트를 재도입하지 않는다

- 결정: PRD의 코드 수준 디테일 누수는 `harness/templates/examples/README.md` 한 곳에 정의한 3층 고도표, 누수 부검 대조표, 3문항 self-check(고유명사 소거 판정 포함)와 도메인 중립 짝 예시로 대응한다. 다른 문서는 이를 얇게 참조만 한다. 수용 기준 체크박스 강제와 `examples/` 존재 강제 같은 하드 게이트는 재도입하지 않는다. 학술·회사 인용은 공용 문서에 박지 않는다.
- 근거: 경계가 fuzzy한 의미 판정을 리터럴 게이트로 강제하면 오탐이 나고 Goodhart가 된다. 교육 자료를 소비자 게이트로 미는 것은 층위 혼동이다. 인용은 공용성이 없고 오귀속 위험이 있다(초안에서 5건 오귀속). 루브릭을 복제하면 drift한다.
- 시점: 2026-07-23 (9807823)
- 재론: 없음. 레이더 후보 T8의 "수용 기준 대조로 BLOCKER 승격"도 같은 이유로 잘라냈다.

<a id="d-23"></a>
### D-23 하네스는 구조만 기계 강제하고 의미는 모델 재량

- 결정: `harness:check`와 `gate`는 구조(파일 존재, frontmatter 모양, branch↔raw 일치, 링크 해결, 후진 상태 전이 차단)만 강제한다. 내용이 실제로 채워졌는지, 승인이 진짜인지, 한국어인지, 단계 순서는 서술형 프로토콜과 모델의 재량이다. 이 원칙이 새 게이트 제안의 1차 심사 기준이다.
- 근거: 2026-06-16 전문 리뷰(5차원 적대적 검증)에서 이 갭을 평가했고, 의미를 기계로 판정하려는 안은 오탐과 Goodhart 문제로 번번이 기각됐다. 보강은 placeholder sentinel 검사, next-feature→kickoff anchor, 어댑터 drift 검사 등 구조 쪽으로만 했다. 생성기(단일 출처화)는 검토했으나 사용자가 drift 검사만 두기로 결정했다.
- 시점: 2026-06 (전문 리뷰 2026-06-16)
- 재론: 없음.

<a id="d-56"></a>
### D-56 prd·adr 인터뷰는 번들한 deep-interview 원본을 쓰고, 강제 여부는 개인 옵션(기본 켜짐)

- 결정:
  - ① `$prd-helper`·`$adr-helper` Phase 1은 oh-my-claudecode `deep-interview`(5.26.0) 원본을 `harness/vendor/omc-deep-interview/`에 **바이트 그대로** 번들해 쓴다(MIT, `provenance.json`에 sha256 고정, 테스트가 대조). 하네스 조정은 `harness/protocols/deep-interview.md`의 치환 목록(S1~S11: 임계값 출처, explore 에이전트, state 저장 위치, 스펙 경로 `interview-<stage>.md`, 실행 브리지 제거, 언어 등)에만 두고, 목록에 없는 문장은 원본이 이긴다. OMC 설치 여부와 상관없이 이 경로 하나만 쓴다.
  - ② 강제 여부는 플러그인 `userConfig` `deep_interview_force`(boolean, **기본 true**)로 사용자마다 `/config`에서 정한다. 임계값은 `deep_interview_threshold`(기본 0.2 = 원본 기본값). `.harness.json`에는 키를 넣지 않는다(D-08).
  - ③ 강제면 PreToolUse 훅 `claude-interview-guard.mjs`가 사전 승인(`harness:approve`, `--final` 아님)을 가로채 `interview-prd.md`(`--adr`면 `interview-adr.md`도)의 원본 `## Metadata`를 구조 검사한다(Rounds·transcript 라운드 수, Threshold ≤ 설정값, PASSED면 모호도 ≤ 임계값, 조기 종료는 Round 3부터, 자리표시자 없음). `--transport one-shot`과 옵션 꺼짐은 면제. CI `harness:check`는 개인 옵션을 모르므로 강제하지 않는다.
- 근거: 진입을 모델 판단에 맡기자(v2.3.0 "강제 기본값 아님") 질문이 얕고 PRD·ADR이 대충 쓰인다는 피드백이 많았다(사용자 보고). 흡수는 하되 원본의 모호도 측정·질문 선택 품질을 떨어뜨리거나 임의로 "개선"하는 것을 사용자가 금지했다 — 그래서 재작성·번역이 아니라 바이트 사본 + 치환 목록으로 했다. 개인 옵션은 Claude Code 공식 `userConfig`(사용자 settings `pluginConfigs`에 저장, 스킬 본문 `${user_config.KEY}` 치환, 훅에 `CLAUDE_PLUGIN_OPTION_<KEY>`)가 정확히 맞는다. 훅은 구조만 보고 인터뷰의 질은 모델 몫이다(D-15/D-23). 스펙 위조는 D-17과 같은 잔여 위험이다.
- 시점: 2026-12-29, v2.20.0
- 재론: 번들 원본을 고쳐 쓰거나 번역·요약본으로 바꾸는 안, 치환 목록 밖에서 원본 절차를 "개선"하는 안은 재론하지 않는다. 원본이 올라가면 사본을 통째로 다시 복사하고 sha256·버전을 갱신한 뒤 치환 목록을 새 문장에 대조한다. 강제 기본값을 끄는 것은 사용자 결정으로만 한다. 같은 이름의 하네스 스킬(`lph:deep-interview`)은 OMC 스킬·키워드 훅과 이름이 겹쳐 만들지 않았다 — 독립 호출이 필요해지면 다른 이름으로 검토한다.


<a id="d-57"></a>
### D-57 deep-interview 강제 여부는 `--deep on|off`로 한 단계만 뒤집고, 그 선택은 `state.md`에 남겨 훅이 읽는다

- 결정:
  - ① `$prd-helper`·`$adr-helper`는 `--deep on|off` 인자로 전역 `deep_interview_force`를 **그 작업 단위의 그 단계 하나**에서만
    뒤집는다. `on`은 강제와 같고, `off`는 deep-interview로 들어가지 않는다(판단 모드가 아니라 인터뷰 생략). 전역 옵션은 바꾸지 않는다.
  - ② 선택은 진입 즉시 `state.md` frontmatter `deep_interview_prd`/`deep_interview_adr`(`on|off`)와 단계 로그 한 줄로 남긴다.
    승인 훅은 승인 명령만 보므로 이 기록으로 단계별 강제 여부를 정한다(오버라이드 → 전역 순). 재진입 때 인자가 없으면 기록을 이어 쓴다.
  - ③ kickoff→PRD, PRD→ADR 핸드오프 질문에는 전역 값의 반대 모드 선택지 **하나**를 더 두고, 그 선택지는 `--deep`을 붙여 부른다.
- 근거: 사용자 요청(편의성). 오버라이드를 대화 맥락에만 두면 `off`로 쓴 PRD가 사전 승인에서 훅에 막히므로 훅이 읽을 수 있는
  기록이 필요하다. 승인 명령 인자(`approve.mjs --deep off` 같은)로 두는 안은 사용자가 고른 시점(스킬 진입)과 기록 시점(승인)이
  떨어지고 승인 명령마다 모델이 붙이게 되어 기각했다. `state.md`는 이미 단위별 단계 원장이라 재진입·새 세션에서도 선택이
  보이고 PR에 함께 커밋돼 감사된다. 모델이 사용자 선택 없이 `off`를 쓰는 것은 D-17과 같은 잔여 위험으로 둔다(훅은 구조만, D-23).
- 시점: 2026-12-31, v2.21.0
- 재론: 오버라이드를 전역 옵션 변경으로 구현하는 안, PRD 단계 오버라이드를 ADR 단계까지 번지게 하는 안은 사용자의 "이번
  실행만" 요구와 어긋나 재론하지 않는다. CI `harness:check`는 개인 옵션을 모르므로 이 키를 강제하지 않는다(D-56 ③과 같다).
---

## 4. 격리·PR 가드

<a id="d-24"></a>
### D-24 bgIsolation 딜레마: 격리는 Claude Code 기본값에, draft·무단 PR은 하네스 훅에

- 결정: 하네스는 `worktree.bgIsolation`을 건드리지 않는다(미설정이면 기본 isolate). 격리는 Claude Code에 맡기고, draft PR과 최종 승인 없는 PR은 `claude-pr-guard.mjs` PreToolUse 훅(matcher `Bash|create_pull_request`)이 막는다. 훅은 작업 단위 컨텍스트에서만 동작하고 그 밖은 fail-open이다. `make-pr`은 항상 ready PR을 만든다.
- 근거: `bgIsolation`은 두 모드를 패키지로 준다. `none`이면 격리 없이 작업하고, 미설정이면 격리되지만 종료 시 보존용 draft PR이 자동 생성된다. 격리만 켜고 draft 주입만 끄는 설정은 없다. 격리와 PR을 자연어 자문으로만 다루면 세션 주입 지침이 이기므로, 각 부작용을 강제 가능한 주체에게 배치했다. 보존 PR은 항상 draft이고 `make-pr`은 항상 ready라서 draft 차단 하나로 두 증상을 닫는다.
- 시점: 2026-09-08, v2.10.0 (c711f02)
- 재론: 없음. 미실증 전제가 하나 있다. 보존 draft PR이 모델 tool 호출로 열린다는 것이다. Claude Code 런타임이 직접 만든다면 훅 밖이고, 그때는 `make-pr` ready 불변식이 병렬 방어다.

<a id="d-25"></a>
### D-25 PR 가드의 durable 제약

- 결정: ① `make-pr`에 "사용자가 요청하면 draft 허용" 카브아웃을 다시 넣지 않는다. ② MCP PR 감지에 `mcp__github__` 프리픽스를 하드코딩하지 않는다(`create_pull_request`로 끝나는 tool 전부). ③ 플래그 감지는 따옴표를 제거한 뒤에 한다(`--title`/`--body` 속 `--draft` 리터럴 오탐 방지). ④ 훅은 `lib.mjs`의 순수 함수만 import하고 git·파일 접근은 `payload.cwd`로 명시한다(`REPO_ROOT=cwd` 바인딩 함정).
- 근거: ①은 훅이 의도를 못 봐 문서와 기계가 어긋나서 리뷰 지적으로 제거했다. 하네스에는 draft 흐름이 없다.
- 시점: 2026-09-08, v2.10.0 (c711f02)
- 재론: 없음. 알려진 우회: `--head`로 다른 브랜치를 지정하면 현재 브랜치 기준이라 우회된다(의도된 fail-open 스코프). draft에는 git 시점 백스톱이 없어 이 훅이 유일한 강제점이다.

<a id="d-26"></a>
### D-26 `lph-init`은 소비 레포에 `worktree.bgIsolation`을 심지 않는다

- 결정: init은 `.claude/settings.json`에 마켓플레이스와 `enabledPlugins`를 additive로 쓰고 워크트리 키는 건드리지 않는다. 회귀 테스트가 재주입을 봉인한다. v2.14.0부터 세션 모델 기본값(`model`, `modelSettings`)도 비어 있는 자리에만 쓴다(D-49). 워크트리 키 금지는 그대로다.
- 근거: kickoff이 "세션은 워크트리로 격리돼 있어야 한다"로 못 박힌 뒤(D-27), 그 격리를 무력화하는 `bgIsolation: none`을 같은 하네스가 심는 것은 정면 충돌이다. 옛 주입은 additive라 이미 심긴 레포에서는 자동 제거되지 않으므로 수동 삭제가 필요하다(reconcile 2.9.0 산출물 조치, doctor가 잔존을 감지).
- 시점: 2026-09-03, v2.9.0
- 재론: 없음. 이전의 "init이 `none`을 심는다"(2026-07-05)는 폐기됨.

<a id="d-27"></a>
### D-27 kickoff의 격리 판정은 git 사실만, 자동 브랜치 전환은 하지 않는다

- 결정: 이미 격리된 워크트리인지는 `git rev-parse --git-dir`과 `--git-common-dir`이 다른지로만 판정한다(`isLinkedWorktree`). 격리된 세션이면 `EnterWorktree`를 다시 호출하지 않고, 같은 워크트리 안에서 `--checkout`으로 canonical 브랜치를 맞추도록 안내한다. 어떤 경우에도 자동 브랜치 전환을 만들지 않는다(주 워킹트리는 예약 영역).
- 근거: `EnterWorktree`는 이미 워크트리 세션이면 새 워크트리 생성을 거부한다. remote-control on-demand 세션의 브랜치명과 baseRef는 공식 문서가 확정하지 않으므로 내부 동작에 의존하지 않는다. 격리 주체(remote-control, EnterWorktree, 수동 `git worktree add`)와 무관하게 동작한다.
- 시점: 2026-08-26, v2.8.0 (6dd8f70)
- 재론: 없음.

<a id="d-28"></a>
### D-28 kickoff은 EnterWorktree 브랜치를 리네이밍하지 않는다

- 결정: `parseWorkBranch`가 `worktree-<type>+<slug>` 형태(EnterWorktree 실측)를 직접 파싱한다. kickoff은 canonical `<type>/<slug>`로 리네이밍하지 않는다. `EnterWorktree` 실패는 보고하고 멈추며 우회 생성을 하지 않는다. raw 경로는 계속 `docs/raw/<type>/<slug>`로 파생된다.
- 근거: 실측 결과 `EnterWorktree({name:"feature/foo-bar"})`가 만드는 브랜치는 `worktree-feature+foo-bar`다(`worktree-` prefix, `/`→`+`). 리네이밍은 불필요한 churn이다.
- 시점: 2026-08-11, v2.3.0
- 재론: Claude Code의 EnterWorktree 브랜치 명명 규칙이 바뀌면.

---

## 5. 세션 UX

<a id="d-29"></a>
### D-29 단계 핸드오프와 대기는 AskUserQuestion으로 턴을 끝낸다

- 결정: next-feature, kickoff, prd-helper, adr-helper, feature-develop, make-pr 여섯 스킬은 핸드오프·대기를 산문 "완료" 보고가 아니라 `AskUserQuestion`으로 끝낸다. carve-out은 셋이다(셋째는 v2.15.0에 추가). 서브에이전트 결과 대기 같은 기계 대기는 Working으로 둔다. one-shot 등 무인 구간은 제외하고, one-shot SKILL에 "하위 핸드오프 질문을 정지로 오인하지 말라"는 방어선을 둔다(wedge 방지). `$design-pick` 제출 대기는 질문 대신 턴의 마지막 줄 `needs input: …`으로 끝낸다 — 질문이 열려 있으면 제출 알림이 전달되지 않기 때문이다(D-50). v2.12.0부터 prd/adr의 통합 사전 승인 질문이 구현 진입 질문을 겸하므로, 사용자가 "사전 승인만"을 고르면 전환만 기록하고 산문으로 끝내는 것이 정답이다(방금 멈춤을 골랐으니 다시 묻지 않는다).
- 근거: FleetView의 상태(`working`/`done`/`blocked`)는 Claude Code가 턴 마지막 메시지를 자동 분류하며 하네스는 쓸 수 없다. Needs input을 만드는 지원 레버로 확인된 것은 턴을 AskUserQuestion으로 끝내는 것이다(백그라운드 세션에서는 마지막 줄 `needs input:`도 같은 표시를 만든다는 것을 2026-12-21에 실측했다. 문서화된 동작은 아니다). 산문 완료로 끝내면 Done으로 분류되어 알림이 안 온다. 알림 보완으로 `Notification` 훅이 터미널 벨을 울린다(`notify.mjs`, `.harness.json` 게이트, fail-open). 벨 문자는 소스에 raw로 박히지 않게 이스케이프하고 테스트가 소스의 제어바이트 부재를 봉인한다.
- 시점: 2026-08-24, v2.5.0
- 재론: 핸드오프를 텍스트로 끝내자는 안은 이 규약과 충돌해 기각했다(session-bottleneck P3). Claude Code가 상태 신호를 지원하는 공식 API를 열면.

<a id="d-30"></a>
### D-30 세션 제목은 세션 시작 스킬만 설정하고 단계 스킬은 건드리지 않는다

- 결정: `next-feature`, `kickoff`(작업명 slug), `one-shot`만 FleetView 세션 제목을 설정한다. `prd-helper`, `adr-helper`, `feature-develop`, `commit-protocol`, `make-pr`은 제목을 바꾸지 않고 결과에 `[스킬명]` prefix만 붙인다. 제목에는 프로젝트 약어 prefix를 붙이지 않는다. `make-pr`의 제목 덮어쓰기를 다시 넣지 않는다.
- 근거: `make-pr`만 혼자 제목을 덮어써 kickoff이 심은 작업명을 마지막 단계에서 지웠다. 워크트리에서는 git 루트가 워크트리 폴더라 약어가 엉뚱하게 계산되었고 agents 디렉터리 정렬과도 중복이었다.
- 시점: 약어 prefix 제거 2026-07-31, `make-pr` 덮어쓰기 제거 2026-08-04. 버전 미상.
- 재론: 없음. Claude 어댑터 전용이라 다른 표면과의 parity 문제는 없다.

<a id="d-51"></a>
### D-51 사전 승인·ADR 핸드오프 질문 직전, 같은 응답에서 PRD·ADR 핵심을 요약해 보여 준다

- 결정: prd-helper의 PRD 단독 사전 승인과 adr-helper의 PRD·ADR 통합 사전 승인은 `AskUserQuestion`을 호출하는 바로 그 응답에서, 호출 앞에 승인 브리핑을 본문 텍스트로 쓴다. 사용자 화면에는 요약이 먼저 보이고 그 아래 승인 질문이 뜬다. 항목은 프로토콜 브리핑 절이 정한다(prd-helper "질문 직전 PRD 브리핑" — v2.17.0 당시 이름은 "질문 직전 승인 브리핑", adr-helper "질문 직전 승인 브리핑"; PRD: 목표·범위·핵심 요구·정한 것과 남은 위험·ADR 불필요 근거·링크 / 통합: 여기에 채택 결정과 근거·기각 대안·트레이드오프·화면 결정·PRD 변경점). 한 화면 분량의 불릿이며 문서 전문을 붙이지 않는다. "아직" 뒤 다시 물을 때는 바뀐 점을 맨 앞에 둔다. 앞 턴에만 출력하거나 서브에이전트 결과에만 남기는 것, 브리핑과 질문 사이에 다른 도구 호출을 끼우는 것, 요약을 질문 필드에 몰아넣는 것은 브리핑이 아니다.
- 근거: 사용자가 "정리 끝났습니다 <링크>" 한 줄 뒤 바로 승인을 묻는 경우가 많아 문서를 열어야만 판단할 수 있다고 지적했다. 턴을 질문으로 끝내는 D-29 규약은 그대로 두고 질문 앞에 내용을 붙이는 보강이라 D-29의 기각안(핸드오프를 텍스트로 끝내기)과 다르다. 요약의 품질은 의미 판단이라 게이트로 강제하지 않고 프로토콜 규칙과 좋음/나쁨 예시로 둔다(D-23: 구조는 기계, 의미는 모델 재량).
- 확장(v2.18.0): prd-helper가 ADR 필요로 판정하고 `$adr-helper`로 넘어갈지 묻는 핸드오프 질문에도 같은 브리핑을 쓴다. 항목은 PRD 공통 항목(무엇을·왜·범위·핵심 요구·정한 것과 남은 것·링크)에 "ADR에서 정할 것"(필요 근거·결정 질문)과 "아직 사전 승인 전이며 PRD·ADR을 한 번에 사전 승인받는다"는 한 줄을 더한다. 사용자가 ADR 단계로 넘어가기 전에도 PRD 요약을 보고 싶다고 요청했다. ADR은 PRD를 전제로 쓰이므로, 핸드오프에서 PRD 방향을 확인하지 못하면 어긋난 PRD 위에 ADR을 쌓게 된다. adr-helper 통합 브리핑은 핸드오프 때 PRD 요약을 이미 봤더라도 PRD 항목을 빼지 않는다(짧게 줄일 수는 있다). 핸드오프 질문의 선택지(ADR 작성으로 진행 / PRD 먼저 고치기 / 나중에)와 선택별 동작은 prd-helper Phase 5에 정의한다. 질문이 없는 무인 구간(`$one-shot`)에는 적용하지 않는다. 두 질문에 함께 걸리도록 prd-helper 쪽 절 이름을 "질문 직전 PRD 브리핑"으로 바꿨다(adr-helper는 "질문 직전 승인 브리핑" 그대로).
- 시점: 2026-12-24 v2.17.0, 2026-12-25 v2.18.0 확장
- 재론: 브리핑 유무를 훅이나 게이트로 검사하자는 안은 응답 텍스트를 기계가 볼 수단이 없고 의미 판단이라 하지 않는다. make-pr 최종 확정은 호출 자체가 승인이라 질문이 없으므로 대상이 아니다.

---

## 6. 지식 계층

네 결정은 v2.11.0(2026-10-22, c0f9335) 설계에서 사용자가 직접 골랐다. 설계 계약은 구현 때 쓴 비공개 명세에 있다. 후속 작업에서 이 결정들을 다시 묻지 않는다.

<a id="d-31"></a>
### D-31 지식 항목 ID는 날짜+slug

- 결정: `G-YYMMDD-slug`, `INV-YYMMDD-slug` 형식을 쓰고 renumber 장치를 두지 않는다.
- 근거: 번호 체계는 병렬 브랜치에서 충돌하고 재번호 장치가 따라붙는다. 날짜+slug는 충돌이 없다.
- 시점: 2026-10-22, v2.11.0
- 재론: 없음.

<a id="d-32"></a>
### D-32 소급 부트스트랩은 전체판

- 결정: 기존 소비 프로젝트의 소급 도입은 plan→배치→finalize 전체 흐름(base_commit, plan_hash, 재개, 커버리지)으로 제공한다. 경량판으로 줄이지 않는다.
- 근거: 이미 진행된 소비 프로젝트도 지식 계층을 쓸 수 있어야 하고, 중단과 재개가 안전해야 한다.
- 시점: 2026-10-22, v2.11.0
- 재론: 없음.

<a id="d-33"></a>
### D-33 작업 단위의 KNOWLEDGE 기록 누락은 warning이지 하드 게이트가 아니다

- 결정: 단위 종료 시 KNOWLEDGE 기록이 빠져도 warning과 `make-pr` 단계의 확인으로 다룬다. 하드 게이트로 올리지 않는다. 지식 계층은 `docs/knowledge/index.md`의 `lph-knowledge: 1` 마커로 옵트인한다(버전 범프만으로 소비자가 깨지지 않는다).
- 근거: D-23(의미 판정은 모델 재량)과 D-22(체크박스형 게이트 금지)의 연장이다.
- 시점: 2026-10-22, v2.11.0
- 재론: 없음.

<a id="d-34"></a>
### D-34 v2.11.0 범위는 gotchas, invariants, 부트스트랩. AGENTS drift 검사는 제외

- 결정: AGENTS 문서와 지식 항목 간의 drift 검사는 이번 범위에 넣지 않았고 다음 버전(v2.12 후보)으로 미뤘다. 지식 brief는 경로 기준으로 소량만 주입하고 코드 수정 직전에 쓴다.
- 근거: 한 번에 키우지 않기 위한 범위 확정이다. 불변식은 "주기 추출"이 아니라 1회 일괄 증류 뒤 PR마다 갱신하는 외부 사례를 참고하되, 주기 추출은 새로 설계한 부분이다.
- 시점: 2026-10-22, v2.11.0
- 재론: drift 검사는 후속 버전에서 별도 결정으로. 반복 gotcha의 승격 사다리(T5)는 소비자 데이터가 쌓인 뒤.

---

## 7. 위키

<a id="d-35"></a>
### D-35 위키는 area 시간순 계보와 현재 포인터

- 결정: 위키를 기능 평면 나열에서 area별 시간순 계보로 설계한다. 용어는 `area`다(`surface`는 UI·어댑터·질문 transport·`requiredSurfaces`에서 이미 쓰여 충돌하므로 배제). area는 `prd.md`/`bugfix.md` frontmatter에 콤마 구분 리스트로 둔다(`state.md`와 `adr.md`에는 미러링하지 않는다). 다중 area를 허용한다. 위키 줄의 날짜는 raw frontmatter date에서 파생하고 date-parity를 hard로 강제한다. 첫 링크는 prd-helper(PRD review 시), `_(현재)_`·`_(superseded by …)_` 큐레이션은 통합·커밋 시점이다(2-touch). area 게이트는 소비자 모드에서만 동작하며 선언된 줄만 대상이라 레거시를 깨지 않는다.
- 근거: 한 기능의 구축→변경→고도화→현재를 위키 한 장에서 파악하기 위해서다. 미러링은 원장 순수성을 해치고 PRD 단계 편집 가드와 데드락을 일으킨다.
- 시점: 2026-07-06 (28cddeb), 2-touch 정본화 후속 ab0f339
- 재론: 없음.

<a id="d-36"></a>
### D-36 위키 section 축은 옵트인, 두 번째 섹션부터 파일 분리

- 결정: 계층은 `## 섹션 > ### 영역 > 시간순 bullet`이다. 섹션은 `prd.md`/`bugfix.md` frontmatter `section:`의 단일 값이며 옵트인이다. 선언된 섹션이 1개 이하면 `index.md` 한 장이고, 2개 이상이면 각 섹션이 `docs/wiki/<섹션>.md`로 자동 분리되고 `index.md`는 링크 허브가 된다. 분리는 `harness:ingest`가 원자적이고 멱등으로 수행하며 라벨(`_(현재)_` 등)을 보존한다. 운영 버킷(area·section 없는 bugfix·chore)은 `index.md`에 남는다.
- 근거: 웹앱이 여러 페이지로 커지면 한 장이 부족하다. 결정적 파일 분리는 도구가, "어느 섹션인가"는 모델 재량이다.
- 시점: 2026-07-07
- 재론: 없음.

<a id="d-37"></a>
### D-37 area rename·merge·재분류 도구는 비대해질 때까지 유보

- 결정: ingest는 기존 area 링크, 새 area 생성, 날짜 reconcile만 한다. area rename·merge·split·재분류는 아직 만들지 않는다.
- 근거: area가 적은 지금은 조기 최적화다. 재분류는 수작업이지만 `assertAreaGrouping`이 잔존을 사후 강제한다.
- 시점: 2026-07-07
- 재론: 비대 신호(한 area에 unit 누적, 오타 fork 목격)가 오면 경량한 순서로 대응한다. ① `harness:check`의 area health nudge WARNING → ② 읽기 전용 `area-review` 제안 스킬 → ③ `harness:ingest --rename/--merge` 1급 연산. 3은 위키 파괴적 재작성이라 신중히.

---

## 8. 리뷰·가이드·토큰

<a id="d-38"></a>
### D-38 `code-review-guideline.md`는 탐지 렌즈 중심, 단일 출처, 발췌 로딩

- 결정: 가이드(`harness/guides/code-review-guideline.md`)는 "구현 때 어떻게 짓나"가 아니라 "리뷰어가 diff에서 무엇을 잡아야 하나"를 탐지 렌즈(§0 코어 원칙과 R1–R7 근본 실패 계층, 표면별 섹션)로 정리한다. 전체를 로드하지 않고 architect가 해당 섹션만 골라 브리핑에 발췌한다. 코퍼스 갱신 때는 파일 안에 기록한 high-water mark(pokequiz-hub #127, cross-wars #75) 이후 PR만 확인한다. Codex 리뷰 봇 로그인명은 `[bot]` 접미사를 포함해야 조회된다. 제어문자 예시가 든 파일은 쓴 뒤 raw NUL 바이트를 스캔한다(Write 도구가 `\u0000` 이스케이프를 실제 NUL로 쓰는 함정이 재현됨).
- 근거: 264건(최초), 391건(재클러스터), 444건(v2.7.0)의 Codex 리뷰 코멘트를 클러스터링해 얻은 결과다. 비평 단계가 미커버 P1을 잡아냈다.
- 시점: 2026-08-04 최초(5cd158c), 2026-08-11 v2.3.0 재정립, 2026-08-26 v2.7.0 갱신(0969714)
- 재론: 없음.

<a id="d-39"></a>
### D-39 리뷰 지적은 결함 클래스로 사고하고 allowlist로 닫는다

- 결정: 리뷰나 버그 지적을 받으면 지적된 값·줄만 고치지 않고, 그 지적이 드러낸 결함 클래스의 입력 공간 전체를 닫는다. "이 문자도 막으세요"류 열거형 지적은 관문이 blocklist라는 신호이므로 allowlist(안전집합만 허용)나 최종 산출물 기준 완전성으로 뒤집는다. 봉인 테스트는 지적된 입력만이 아니라 같은 클래스의 경계와 조합까지 덮는다. "지적 1건에 전 파일 grep" 같은 기계 매칭을 처방으로 삼지 않는다. 클래스를 논리적으로 사고하는 것이 처방이다.
- 근거: 한 PR에서 같은 클래스로 10~15건이 반복 지적되며 땜빵이 재리뷰를 N연속 재발시켰다(경로 식별자 blocklist 15건 이상, 라벨 문자열 합성 9건). 재리뷰마다 리뷰어 토큰이 소모된다. 사용자가 "grep은 토큰만 먹는 헛짓"이라고 명확히 교정했다.
- 시점: 2026-08-26, v2.7.0. code-review-guideline §0 렌즈 3·§10과 3개 반영 스킬의 "클래스 전체 닫기"가 정본이다.
- 재론: 없음.

<a id="d-40"></a>
### D-40 원본 참고 프로젝트에서는 보편 가치만 추출하고 도메인·스택 이름을 누수시키지 않는다

- 결정: 하네스 본문에 원본 프로젝트의 도메인·스택 이름을 쓰지 않는다. 다만 Claude Code 런타임 기능명(`Agent`, `Workflow`, ultracode, `AskUserQuestion`, `/team`)은 누수가 아니다.
- 근거: 하네스는 한 에디터 프로젝트의 하네스에서 보편 요소만 떼어 일반화한 것이다. 2026-06에 `feature-develop.md`의 원본 프로젝트 직접 언급을 누수로 제거한 전례가 있다. 런타임 기능은 `## Claude Code` 섹션에 쓰는 것이 본분이다.
- 시점: 2026-06
- 재론: 없음.

<a id="d-41"></a>
### D-41 토큰 효율 편집의 경계선과 gate 출력 압축

- 결정: ① 포인터로 줄여도 안전한 것은 같은 컨텍스트의 중복뿐이다. 역할 서브에이전트(별도 컨텍스트), 독립 진입점(next-feature는 prd-helper를 로드하지 않는다), background 스킬 실행(session-start 미로드), curation actor는 인라인 최소치를 유지한다. ② 역할 정의와 프로토콜의 중복은 의도된 자기 완결이므로 제거하지 않고, 대신 `harness:check`에서 필드 parity·drift를 린트한다. ③ `gate.mjs`는 성공한 단계를 `<step> ok` 한 줄로 압축하고 실패한 단계만 전문을 출력한다(`HARNESS_GATE_VERBOSE=1`로 해제). 프로세스는 `process.exit` 대신 `process.exitCode`로 자연 종료한다.
- 근거: 감사 결과 `make-pr`이 스킬별 토큰 1위였고 원인은 지침 로딩과 gate 전체 출력 판정이었다. `process.exit`는 stdio가 flush되지 않아 실패 덤프가 잘릴 수 있다.
- 시점: 2026-07-25 감사(1차 반영), 2026-08-04 gate 압축 (0675179)
- 재론: 없음. 당시 함께 정한 "Claude 어댑터 base와 Codex 어댑터 일치" parity 규약은 `.codex/` 대칭용이었고 `.codex/` 제거(D-02)로 대상이 사라졌다.

<a id="d-47"></a>
### D-47 주석 컨벤션은 보편 가이드만 플러그인에 두고 레포 특화는 위임

- 결정: `harness/guides/comment-convention.md`는 보편 규칙만 담는다. 이슈 표기법, 정본 경로, 베이스 스타일 가이드는 레포 규칙에 위임하고 레포 규칙이 없으면 최다 관례를 따른다. feature-develop Phase 2·3.7과 code-review-guideline이 이 가이드를 참조한다.
- 근거: 레포 특화 규칙을 플러그인에 넣으면 소비 레포마다 충돌한다. 출처 문서에서 고유명사를 제거해 보편화했다.
- 시점: 2026-08-24, v2.5.0
- 재론: 없음.

<a id="d-55"></a>
### D-55 Codex 상태 요약 코멘트는 리뷰 루프의 활동·응답·판정이 아니다

- 결정: Codex 봇이 리뷰 트리거 직후 만들고 리뷰가 끝나면 제자리 수정하는 상태 요약 코멘트(`<!-- codex-pull-request-review-summary -->`, `<!-- codex-review-state:v1 {json} -->`)는 `pr-codex-loop` watch helper가 숨은 마커로 식별해 새 활동, 실제 응답(`has_actual_response`), 무이슈 판정 어디에도 세지 않는다. 그 상태 JSON은 진단 필드 `codex_review_status`로만 verdict와 timeout 출력에 싣는다. 스킬 문서(`pr-codex-loop`·`pr-codex-once`·protocol)는 issue 코멘트 수집 jq에서 이 코멘트를 빼고, receipt 코멘트(`<!-- codex-review-receipt:v1 -->`)는 처리 항목이 아니라 무이슈 판정이라고 명시한다. 판별은 문구가 아니라 마커로 한다. 루프 진입 시에는 상태 요약을 상태만 투영해 읽어, `status == "running"`(실측 진행 값 allowlist)이고 `commit_sha`가 현재 head면 새 트리거 없이 상태 코멘트 `updated_at`을 기준 시각으로 watch에 들어간다. 진입 시점의 "이미 clean"은 현재 head 대상 receipt(`Reviewed commit` 접두사 일치)만 인정하고, helper `ci`(watch와 같은 `classify_ci`)로 CI가 `SUCCESS`/`NONE`일 때만 끝낸다. PR 본문 `+1`은 커밋을 특정하지 못해 진입 시점의 clean 근거가 아니다. 같은 이유로 helper는 receipt의 `Reviewed commit`이 현재 head의 접두사일 때만 무이슈로 센다(겹친 옛 리뷰의 receipt로 거짓 완료 방지).
- 근거: 이 코멘트는 트리거 뒤 몇 초 만에(실측 +14초, 리뷰 진행 중) 생겨서, Codex 봇 + `created_at > trigger_ts`만 보던 helper가 첫 폴에서 거짓 `new_activity`를 냈다. 에이전트가 본문을 읽고 "상태 표시"라고 분석한 뒤 watch를 다시 거는 왕복이 매 사이클 토큰을 썼고, 같은 트리거로 재시작하면 seen-id가 초기화돼 같은 코멘트로 다시 깨어났다(사용자 보고, 실측 PR은 개인 레포 한 곳). 상태 JSON의 `completed`·`has_any_findings:false`를 완료 근거로 올리지 않은 것은, 완료를 "Codex의 명시적 무이슈 응답"으로만 묶는 리뷰 루프 불변식을 그대로 두기 위해서다.
- 시점: 2026-12-28, v2.19.1
- 개정(2026-12-28, v2.19.2, 사용자 결정): 상태 JSON이 현재 head(`commit_sha`)에 대해 `status == "completed"` + `has_any_findings: false`(리터럴 false)면 receipt·`+1`과 **나란히(OR)** 무이슈 판정으로 인정한다. 트리거 이후 수정돼 `since` 조회에 걸린 상태 코멘트만 보므로 옛 상태가 섞이지 않고, 진입 시점 clean 근거로도 같은 조건을 쓴다. 활동으로는 여전히 세지 않는다. 근거: receipt와 달리 커밋이 박혀 있고 영어 문구 매칭에 기대지 않는다. 토큰 이득은 없다(폴링은 백그라운드 `gh` 호출이고 거짓 깨움은 이미 막았다). receipt·`+1` 경로를 지우지 않는 이유는 형식이 문서화되지 않은 내부 형식(`v1`)이고 표본이 4건(전부 무지적·트리거 1회, 상태·커밋·판정이 receipt와 일치)뿐이기 때문이다. `running`·`completed` 외의 상태 값(실패·취소)은 관측되지 않아 즉시 재트리거에 쓰지 않는다.
- 재론: 지적이 있는 리뷰·여러 사이클·실패 상태의 표본이 쌓이면 (a) `has_any_findings: true`의 실제 모양과 상태 코멘트가 트리거마다 재사용되는지 확인하고, (b) 실패 값이 관측되면 2시간 timeout 대신 즉시 재트리거하는 분기를 넣는다. receipt·`+1` 경로를 지우는 완전 교체는 형식이 문서화되기 전에는 하지 않는다. 마커 형식이나 진행 상태 값(`running` 외)이 바뀌면 helper 상수·문서 jq·진입 분기를 함께 고친다. 상태 요약을 다시 활동으로 세거나 문구 매칭으로 판별하는 안은 재론하지 않는다.

---

## 9. 작업 방식

<a id="d-42"></a>
### D-42 토큰은 유한하다. 위임 fan-out은 크기가 정당화할 때만

- 결정: 작업 착수 전에 서브에이전트와 Workflow를 줄줄이 띄울 크기인지 먼저 판정한다. 명백히 작으면 메인이 직접, 명백히 크면 fan-out, 모호하면 사용자에게 확인한다. 사소한 bugfix·chore·국소 수정·단순 문서는 메인이 직접 한다. ultracode가 켜져 있어도 이 규율은 유지한다(철저함은 fan-out 폭이 아니라 판단의 깊이로). 하네스 설계에도 같은 "위임 비용 게이트"를 단계별 산문 규율로 심는다(하드 게이트 아님). 위임 프롬프트에는 결정·수용 기준·파일 경로·계약을 담은 브리핑을 주입해 재탐색을 줄인다.
- 근거: 서브에이전트 fan-out이 토큰 사용량의 몸통이다. 각자 격리 컨텍스트에서 파일과 코드를 다시 읽는다. 과잉 절약도 실패이므로 명백한 경우까지 묻는 질문 폭탄은 피한다. 컨텍스트 공유는 런타임 기능이라 하네스는 재탐색 최소화 규율까지만 할 수 있다.
- 시점: 2026-07-25. 실세션 분석(2026-12-16)이 같은 방향을 재확인해 fan-out 기본 레일 문구를 원칙에 맞췄다(v2.12.0).
- 재론: fan-out을 기계로 강제하는 훅·grant는 사용자가 고른 ultracode 모드를 덮어쓰고 승인 원장의 의미를 흐려 기각했다.

<a id="d-43"></a>
### D-43 이 저장소를 고칠 때는 main 직행, 하네스 스킬을 소비하지 않는다

- 결정: 이 저장소 자체를 수정할 때는 main에서 바로 작업하고 직접 push한다. 사용자가 명시적으로 요청하지 않는 한 브랜치와 PR을 만들지 않는다. next-feature, kickoff, prd-helper, adr-helper, feature-develop, make-pr, commit-protocol, wiki-ingest 같은 스킬은 실행 대상이 아니라 편집 대상인 정의다. 자기 수정을 위해 `docs/raw`, `docs/wiki`, PRD, ADR, 승인 frontmatter, `state.md`를 만들지 않는다. provider 모드 검증(`harness:check`, `lint`, `build`, `test:run`)은 돌린다.
- 근거: 이 저장소는 하네스를 정의하는 provider이지 소비 프로젝트가 아니다. 세션마다 PR을 만들거나 스킬을 쓰려는 일이 반복되어 지침을 반복해서 줘야 했다. `AGENTS.md`의 Project Boundary와 루트 `CLAUDE.md` 최상단에 명문화했다.
- 시점: 2026-07-30 (38d5cff)
- 재론: 사용자가 명시적으로 PR을 요청할 때만 예외. 이 `docs/provider/` 문서도 같은 규칙으로 갱신한다.

<a id="d-44"></a>
### D-44 공용 표면을 바꾸는 커밋은 CHANGELOG 항목이 필수

- 결정: 공용 하네스 표면(`harness/`, `scripts/harness/`, `commands/`, `agents/`, `skills/`, `hooks/`, `.claude-plugin/`)을 바꾸는 커밋은 `CHANGELOG.md` 맨 위에 항목(변경과 소비자 조치)을 추가한다. provider pre-commit의 `verify-changelog`가 이를 강제한다. 소비자 조치는 `(없음)`, `(배선)`(`lph-init` 재실행), `(산출물)`(수동) 중 하나로 `harness/reconcile.md`에 기록한다.
- 근거: 소비 프로젝트가 업데이트 때 정책 변화를 놓치지 않도록 하는 단계 강제다. 소비자용 sync 게이트는 폐기되었지만(D-11) provider 쪽 검증은 남겼다.
- 시점: 2026-07-06 (28cddeb) 도입. 대상 표면 목록은 플러그인 전환(v2.0.0) 이후 현재 구조로 바뀌었다.
- 재론: 없음.

<a id="d-45"></a>
### D-45 하네스 어댑터의 GitHub 접근은 gh CLI 우선, MCP 폴백

- 결정: 하네스 스킬과 프로토콜은 GitHub 조회·쓰기를 `gh` CLI 우선으로 정의하고 MCP를 폴백으로 둔다. 어댑터에는 특정 계정 확인이나 환경변수 우회(`env -u GITHUB_TOKEN`)를 하드코딩하지 않는다. 정본(`harness/protocols/*`)은 런타임 불가지론으로 유지한다.
- 근거: MCP는 필드 투영이 안 돼 대량 조회에서 토큰이 과다 소모된다. gh는 `--jq`/`--json`으로 서버 측 투영을 한다. 어댑터는 이식성을 위해 계정 가드 없이 쓴다.
- 시점: 2026-08-01
- 재론: 없음.

<a id="d-46"></a>
### D-46 번들한 PR 워크플로 스킬은 중립화한다

- 결정: 개인 프로필에서 이관한 PR 워크플로 스킬(merge-and-clean, pr-codex-once/loop, pr-self-loop)에는 계정 하드코딩, 개인 호칭, 환경변수 우회를 두지 않는다.
- 근거: 플러그인으로 배포되는 공용 스킬이기 때문이다.
- 시점: 2026-08-08, v2.1.0 (c93a15d)
- 재론: 없음.

---

## 10. 디자인 레인

<a id="d-48"></a>
### D-48 디자인 결정은 골격과 디자인 각 두 단계로 나눈다

- 개정(2026-12-21, v2.15.0): 두 단계 구분, 실제 디자인 재료로 그리는 원칙, 아티팩트 금지는 유효하다. 레인의 위치(adr-helper Phase 3.5 → 독립 스킬), 기록처, 요약 복사로 루프를 닫는 방식은 D-50으로 바뀌었다. 아래 본문의 3.5a는 "골격", 3.5b는 "디자인 각"이다.
- 결정: Phase 3.5를 두 단계로 나눈다. 3.5a 골격은 배치·UX 흐름을 러프 와이어프레임 대안 2개 이상으로 나란히 비교해 고른다(`design-options.html`, 결과는 ADR `## 결정`). 3.5b 디자인 각은 고른 골격 하나를 화면별 실제 뷰포트 폭 프레임에 "구현될 모양"으로 그린다(`design-detail.html`). 3.5b 목업은 중립 톤이 아니라 소비 프로젝트에서 추출한 디자인 토큰·실제 컴포넌트 마크업 관례와 PRD·fixture 기반 현실 데이터로 그리고, 사용자에게 보이기 전에 스크린샷으로 기존 화면 톤과 맞는지 자체 확인한다. ADR에는 시각 결정 요지만 `## 선택 근거`에 남기고 색상 코드·픽셀 값은 넣지 않는다(D-22 고도 루브릭). 두 단계가 모두 끝난 뒤 통합 사전 승인으로 간다. 기존 화면 패턴·디자인 시스템을 그대로 따르는 단위는 3.5b를 건너뛰고 이유 1줄을 남긴다. feature-develop Phase 2의 실데이터 첫 화면 확인은 유지하되, 정적 목업이 못 잡는 값 분포·밀도 확인으로 역할을 좁힌다.
- 근거: 러프 시안 하나로 배치와 시각 디테일을 한꺼번에 승인하면 승인된 시안과 실제 구현 모양이 크게 어긋나 구현 뒤 재수정이 반복됐다. 배치는 싸고 빠르게 먼저 굳히고, 고른 골격만 실제 디자인 재료로 다시 그려 구현 전에 각을 맞춘다. 두 단계 모두 기존 원칙(템플릿 `cp` 후 채우기 구역만 편집, 자기완결, Claude 아티팩트 금지, 요약 복사로 루프 닫기)을 따른다.
- 시점: 2026-12-17, v2.13.0
- 재론: 단계를 다시 하나로 합치거나 3.5b 목업을 중립 톤으로 되돌리는 안은 같은 재수정 반복을 부르므로 재론하지 않는다. 보류했던 design-pick 로컬 제출 서버는 대기 방식을 실측한 뒤 D-50으로 채택했다.

<a id="d-50"></a>
### D-50 디자인 결정은 단계와 무관한 독립 스킬 `design-pick`이 맡고, 1회용 로컬 서버로 제출받는다

- 결정:
  - ① 화면을 보고 정하는 결정은 `$design-pick`(정본 `harness/protocols/design-pick.md`)이 맡는다. PRD, ADR, 구현, 작업 단위 밖 어디서든 부르며 `stage`와 승인 축을 건드리지 않는다. 디자인 페이지의 제출은 승인이 아니다.
  - ② **화면 배치만 다투는 결정은 ADR 사유가 아니다.** 기록처는 하나다. ADR을 쓰는 단위면 `adr.md`, 아니면 `notes.md` `## 결정`. 구조·데이터·의존성과 얽히거나 여러 화면의 공통 규칙이 되면 ADR로 간다.
  - ③ 템플릿 HTML을 `scripts/harness/design-pick.mjs`가 렌더하고, 제출되면 결과를 출력하고 종료한다. 메인 대화가 백그라운드 명령으로 띄워 그 종료 알림으로 이어받는다. 대기 중에는 `AskUserQuestion`을 띄우지 않고 `needs input:` 줄로 턴을 끝낸다.
  - ④ 도달 범위는 `local`(기본, 이 컴퓨터)과 `lan`(같은 와이파이) 둘뿐이다. `lan`은 사용자가 고른 경우에만 쓰고, 물리 어댑터 주소에만 연다. 개인 기본값은 환경변수 `LPH_DESIGN_SHARE`다. v2.15.0에 넣었던 Tailscale(`tailnet`, `auto`)과 `cloudflared` 모드는 v2.15.1에서 제거했다(사용자 결정: 당장 쓰지 않으니 지원하지 않는다). 같은 와이파이가 아닌 휴대폰은 스크린샷과 대화 답변으로 받는다.
  - ⑤ 서버가 안 되면 같은 HTML을 파일로 열어 요약을 복사하는 옛 경로가 폴백으로 남는다(v2.16.0부터 `--bundle`로 조립한 파일).
  - ⑥ (v2.16.0 개정) 에이전트는 **내용 파일**(`<lph-design kind title>` + `<section data-label>` 조각)만 쓴다. 고정 셸(CSS·제출 패널·모든 스크립트)은 `harness/templates/design/shell/` 한 벌이고 서버가 요청마다 조립한다. 템플릿을 `cp`해 `Read`·`Edit`하던 방식과 완전한 HTML 문서 입력은 받지 않는다(종료 코드 2로 다시 쓰라고 안내, 호환 유지 안 함). 내용은 셸 문서에 마크업이 아니라 JSON 데이터 블록으로 들어가고, 골격·디자인 각 목업 모두 격리된 iframe(`sandbox="allow-scripts"`)에 그린다 — 내용의 마크업·CSS·스크립트가 제출 화면을 깨거나 건드리지 못한다. 서버는 셸과 같은 구조 규칙(브라우저 파싱 기준 표지의 직계 자식 section)으로 시작 시 검사한다.
  - ⑦ (v2.16.0 개정) "고쳐서 다시 보기" 뒤에는 같은 탭이 "다시 작업 중…"으로 기다리다 다음 라운드로 저절로 바뀐다. 같은 `--file`의 다음 실행이 직전 라운드의 포트·토큰을 이어 쓰고(세션 상태 `os.tmpdir()/lph-design-pick-<경로 해시>/session.json`, 0700/0600), 탭은 `/<token>/status`를 폴링한다. "이대로 진행"은 제출 뒤 탭을 닫는다(막히면 닫아도 된다는 문구). **이것은 상주 데몬이 아니다** — 라운드마다 프로세스는 제출 1건을 받고 끝나며 라운드 사이에는 아무 프로세스도 없다. 깨우는 수단(메인 대화가 띄운 백그라운드 명령의 종료)과 1회용 프로세스 구조는 그대로이고, 이어 쓰는 것은 다음 프로세스가 바인드할 주소뿐이다. 상태가 시간 제한보다 오래됐거나 도달 범위·주소가 바뀌었거나 포트가 쓰이고 있으면 새 포트·토큰으로 시작하고 READY에 `reused:false`를 준다(포트 사용은 연결로 확인한다 — macOS에서는 다른 프로그램의 와일드카드 포트 위에도 127.0.0.1 bind가 성공해 `EADDRINUSE`로 못 잡는다). 지난 라운드 탭의 제출은 409로 거부하되 그 탭의 입력은 지우지 않는다.
- 근거: 디자인 결정이 adr-helper에 묶여 있어 PRD 단계에서 화면을 봐야 요구가 정해지는 경우를 다루지 못했고, 화면 하나를 정하려고 ADR 단계까지 가야 했다. 파일을 열고, 고르고, 복사하고, 붙여넣는 단계가 많았고 휴대폰에서는 파일을 열 수 없었다(사용자 요청). 대기 방식 실측과 원격 조사, 기각안은 [design-pick 연구](research/2026-12-21-design-pick.md)에 있다.
- 시점: 2026-12-21, v2.15.0 (④ 축소는 v2.15.1, ⑥·⑦은 2026-12-22 v2.16.0 — 토큰 측정과 근거는 연구 기록 "v2.16.0" 절)
- 재론: Tailscale·터널 지원은 사용자가 밖에서 휴대폰으로 볼 필요가 생겼다고 할 때만 다시 넣는다. 그때는 v2.15.0 구현(커밋 e293dd9)과 연구 기록의 함정(cloudflared의 SIGTERM 유예 30초, CGNAT 대역 오판)을 출발점으로 삼는다. 디자인 결정을 다시 특정 단계에 묶거나, 대기 중 `AskUserQuestion`을 띄우거나, 공개 터널을 자동으로 켜는 안은 재론하지 않는다. ②의 완화가 근거 소실로 이어지는 사례가 쌓이면 기록처 규칙을 다시 본다. ⑥의 템플릿 복사·`Edit` 방식으로 되돌리거나 옛 완전 문서 입력을 다시 받는 안, ⑦을 이유로 고정 포트·상주 프로세스(라운드 사이에도 떠 있는 서버)를 두는 안, 목업을 셸 문서에 직접 그리거나 내용을 마크업으로 셸에 끼우는 안은 재론하지 않는다. Claude Code가 휴대폰에서 로컬 페이지를 여는 공식 수단이나 폼 결과를 세션에 되돌리는 공식 수단을 내면 ③·④를 다시 검토한다.

---

## 11. 모델 라우팅

<a id="d-49"></a>
### D-49 세션 기본은 Opus 5.5 + high, 위임은 opus·sonnet 라우팅표, 정본은 `model-routing.md`

- 결정: 하네스를 쓰는 세션의 기본은 Opus 5.5 + effort `high`다. 위임(`Agent`, `Workflow` `agent()`)은 opus·sonnet만 쓰고 단계 성격에 따라 effort를 고른다(xhigh=적대 검증·최종 판정·원인 불명 디버깅·되돌리기 어려운 설계·중요한 계획 확정, high=다파일 구현·리뷰 finder·계획·종합, medium=범위가 정해진 구현·코드 읽기, sonnet high=테스트 작성·넓은 조사·긴 실행, sonnet medium=기계적 작업). haiku·`low`·`max`는 쓰지 않는다. 정본은 `harness/guides/model-routing.md`이고, 세 곳이 이를 따른다. ① `lph-init`이 소비 `.claude/settings.json`에 `model: "opus"`와 `modelSettings["claude-opus-5-5"].effortLevel: "high"`를 비어 있는 자리에만 넣는다(`--no-model-defaults`로 끔, 기존 값은 덮지 않음). ② 역할 에이전트 11종의 frontmatter에 `model`·`effort`를 고정한다. ③ SessionStart 훅이 라우팅표 요지를 상시 주입한다. 계획 스킬(prd-helper·adr-helper)에는 frontmatter effort를 걸지 않고, 중요한 계획일 때 사전 승인 직전 검토 한 번만 `reviewer`를 xhigh로 돌린다.
- 근거: 사용자가 공유한 권장안(세션 Opus 5.5 high, ultracode 워크플로는 opus·sonnet 혼합, 중요한 계획은 xhigh)을 소비 프로젝트의 기본 동작으로 만들기 위해서다. 플러그인은 세션 모델·effort를 설정할 수 없다(manifest에 그런 필드가 없고 SessionStart 훅은 컨텍스트 주입만 한다). 그래서 기본값은 소비 레포 설정에, 위임 티어는 에이전트 frontmatter와 훅 안내에 둔다. 설정 키를 더할 뿐 엔진 사본·shim이 아니므로 D-06·D-07과 충돌하지 않는다. 기본값은 v2.14.0을 처음 넘어올 때 한 번만 채워 옵트아웃을 유지한다(플래그에 새 키를 두지 않는다, D-08). effort를 top-level `effortLevel`이 아니라 `modelSettings`에 넣는 것은 문서상 5.5 세대에서 top-level 값이 무시될 수 있어서다. 프로젝트 설정 기입(①)과 에이전트 고정(②)은 사용자가 직접 골랐다. 계획 스킬 frontmatter `effort: xhigh`는 인터뷰 왕복 턴까지 xhigh가 걸려 비용·지연이 커서 고르지 않았다.
- 시점: 2026-12-21, v2.14.0
- 재론: 모델 세대가 바뀌면 `model-routing.md`와 `init.mjs`의 모델 ID(`claude-opus-5-5`)를 함께 올린다. 플러그인이 세션 기본값을 직접 설정하는 공식 수단이 생기면 ① 이전을 검토한다. 라우팅을 훅이나 게이트로 기계 강제하는 안은 D-23·D-42에 따라 하지 않는다.

---

## 연구 기록으로 기각한 안

결정 레지스트리는 아니지만, 다시 제안될 가능성이 높은 안은 기각 사유를 연구 기록에 모아 두었다.

- 레이더 후보 9건(전부 보류)과 탈락 T6: [radar-triage](research/2026-11-27-radar-triage.md)
- 실세션 병목 분석의 채택안 7건(v2.12.0)과 탈락 P3 및 잘라낸 하위 항목: [session-bottleneck](research/2026-12-16-session-bottleneck.md)
- 병렬 kickoff 설계(보류)와 기각한 상태 머신·파동 엔진·kickoff 내 claim 락·커밋 백로그·이슈 백로그 기본화: [parallel-kickoff](research/2026-12-28-parallel-kickoff.md)
