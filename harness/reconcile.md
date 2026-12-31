# 소비자 정합 원장 (reconcile ledger) — lph-doctor 소스

이 파일은 **각 버전 범프가 소비 프로젝트에 요구하는 정합 조치**를 버전순(newest-first)으로
적는 기계-판독 원장이다. `$lph-doctor`(엔진 `scripts/harness/doctor.mjs`)가 소비 프로젝트의
마지막 정합 버전(`.harness.json`의 `version`)과 설치된 플러그인 버전을 비교해, **그 사이에 낀
버전의 조치만** 골라 제시한다. CHANGELOG가 전체 서사라면, 이 원장은 그중 **소비자가 실제로
행동해야 하는 부분집합**만 버전 키로 추린 것이다.

## 형식 계약 (도구가 파싱한다 — 어기지 말 것)

- 버전마다 `## <major>.<minor>.<patch>` 헤딩 하나. 순수 dotted-numeric만(프리릴리스 태그 금지).
- 헤딩 아래에 조치 불릿. 각 불릿은 아래 태그 중 하나로 시작한다:
  - `- (배선)` — 소비 레포에 커밋된 배선(git훅 baked 경로·CI 워크플로·`.harness.json`·
    `.claude/settings.json`) 형태 변화. 조치 = **`/lph-init` 재실행**(먼저 `--dry-run`). 멱등이며
    `.harness.json` version이 올라가 drift가 해소된다.
  - `- (산출물)` — 각 프로젝트가 자기 산출물(위키·PRD/ADR frontmatter·docs)에 손으로 반영할 것.
    `/lph-init`이 대신 해 줄 수 없다(프로젝트 판단 필요). doctor가 그 요지를 제시하면 사람이 반영한다.
  - `- (없음)` — 이 버전은 소비자 조치가 없다(마켓플레이스 갱신으로 자동 반영). 원장의 완결성을
    위해 남긴다.

## 작성 규칙 (provider — 매 버전 범프마다)

- **버전을 올리는 커밋은 이 파일 맨 위에 현재 플러그인 버전(`.claude-plugin/plugin.json`)과
  같은 `## <version>` 항목을 추가한다.** 조치가 없어도 `- (없음)`으로 명시한다. provider 모드
  `harness:check`(`assertReconcileLedgerCurrent`)가 현재 버전 항목의 존재를 기계강제한다.
- CHANGELOG의 "소비자 조치"와 정합을 유지한다(같은 사실을 두 곳에서 다르게 적지 않는다):
  CHANGELOG는 서사, 이 원장은 버전-키 액션 목록이다.

---

## 2.21.0

- (없음) — `$prd-helper`·`$adr-helper`에 이번 실행만 전역 deep-interview 강제 여부를 뒤집는 `--deep on|off`와, kickoff·ADR 핸드오프 질문의 "전역 반대 모드" 선택지가 생겼다. 마켓플레이스 갱신으로 자동 반영. 키가 없는 기존 단위는 전역 옵션을 그대로 따른다.

## 2.20.0

- (없음) — prd/adr-helper가 번들 deep-interview를 쓰고 개인 옵션 `deep_interview_force`(기본 켜짐)로 강제한다. 마켓플레이스 갱신으로 자동 반영. 끄려면 각 사용자가 `/config`의 lph "PRD·ADR deep-interview 강제"를 끈다(레포 배선 아님). 업데이트 시점에 PRD가 `review`인 진행 중 단위는 사전 승인 전에 인터뷰가 필요하다.

## 2.19.2

- (없음)

## 2.19.1

- (없음)

## 2.19.0

- (배선) `/lph-init` 재실행(먼저 `--dry-run`). commit-msg 훅이 로컬 gate 증거(`Harness-Gate` trailer)를 붙이게 되고, 훅 엔진 경로가 사라지면 막지 않고 재-init을 안내하며, `.git/info/exclude`에 에이전트 산출물 경로(`.claude/worktrees/`·`.playwright-cli/`·`.omc/` 등)가 들어간다. 다시 돌리기 전까지는 trailer가 없어 CI가 예전처럼 full로 돈다(안전하지만 분 절감 없음).
- (배선) 하네스 CI 워크플로가 구버전(`timeout-minutes` 없음·concurrency 없음·push 트리거)이면 `/lph-init`이 경고한다. `/lph-init --refresh-workflow --dry-run`으로 확인한 뒤 교체한다(기존은 `.bak`). 손수 넣은 job이 있으면 직접 병합한다.
- (산출물) CI 기본 정책이 local-first로 바뀌었다. 코드 변경마다 full을 계속 원하면 `harness.yml`의 action 스텝에 `with:` / `policy: full`을 더한다. full을 한 번 강제하려면 PR에 `ci:full` 라벨을 달고 새로 push한다.
- (산출물) `/lph-init` 출력의 "CI 감사"가 커스텀 워크플로의 분 낭비 형태(전 브랜치 push+PR 이중 실행·timeout 없음·macOS 러너 등)를 보고한다. init은 고치지 않으니 필요한 것만 직접 고친다.

## 2.18.0

- (없음)

## 2.17.0

- (없음)

## 2.16.0

- (산출물) `$design-pick`이 템플릿 복사본(완전한 HTML 문서) 대신 짧은 **내용 파일**(`<lph-design kind="options|detail" title="…">` + `<section data-label="…">`)만 받는다. 진행 중인 작업 단위에 아직 확정되지 않은 옛 형식 시안(`docs/raw/**/design-options*.html`·`design-detail*.html` 중 `<!DOCTYPE`로 시작하는 파일)이 있고 다시 띄워야 하면, 서버가 종료 코드 2로 거부하므로 `harness/protocols/design-pick.md` "내용 파일" 형식으로 다시 쓴다. 이미 결정을 기록한 시안은 그대로 둬도 된다(기록이 정본이다).

## 2.15.1

- (없음)

## 2.15.0

- (없음)

## 2.14.0

- (배선) `/lph-init` 재실행으로 `.claude/settings.json`에 세션 모델 기본값(`model: "opus"`, `modelSettings["claude-opus-5-5"].effortLevel: "high"`)이 비어 있는 자리에만 들어간다. 이미 고른 값은 그대로 두며, 팀이 원치 않으면 `/lph-init --no-model-defaults`로 재실행한다. 커밋하면 이 값이 팀원 개인 설정의 `model`보다 우선한다. 개인적으로 바꾸려면 `.claude/settings.local.json`이나 `/model`·`/effort`를 쓴다. 옵트아웃한 뒤의 재실행은 빈 자리를 다시 채우지 않는다.

## 2.13.0

- (없음)

## 2.12.0

- (없음)

## 2.11.0

- (배선) AGENTS.md의 LLM-HARNESS 블록에 지식 조회 안내 줄(`knowledge.mjs brief --paths`)이 추가됐다.
  `/lph-init`을 다시 실행하면(먼저 `--dry-run`) 블록이 갱신되고 `.harness.json` version이 2.11.0으로
  올라간다. 멱등이며 마커 없는 기존 AGENTS.md와 `--retrofit`/기존 docs의 `docs/knowledge`는 건드리지 않는다.
- (산출물) 지식 계층은 옵트인이다. 쓰려면 `/lph-doctor` 안내에 따라 신규 프로젝트는
  `knowledge.mjs seed`, 완료 단위가 쌓인 프로젝트는 `/knowledge-distill --bootstrap`으로 마커
  (`docs/knowledge/index.md`의 `lph-knowledge: 1`)를 연다. 켜지 않으면 동작 변화가 없다.
- (산출물) 새 ADR의 결정은 `### 결정 N.` 번호 헤딩으로 쓰고, 부분 대체는
  `supersedes: "../x/adr.md#결정-N"`로 적는다. 기존 ADR은 그대로 유효하다(레거시 `#d-N` 허용).
- (산출물) 프로젝트가 자체적으로 둔 gotchas 파일은 하네스가 수정하지 않는다. 부트스트랩 시 시드
  소스로 흡수할지 사람이 정한다(`/lph-doctor`가 목록을 알려 준다).

## 2.10.0

- (없음) draft PR과 최종 확정 전 무단 PR을 차단하는 PreToolUse 가드(`claude-pr-guard`)가
  추가됐다. 플러그인 `hooks/hooks.json`이 제공하므로 마켓플레이스 갱신만으로 자동 활성화된다 —
  소비 레포에 커밋된 배선 조치는 없다. 이 가드는 하네스 작업 단위 컨텍스트(작업 브랜치 +
  `state.md` 존재)에서만 동작하고 그 밖에서는 통과하므로, 소비 레포의 일반 `gh pr create`는
  막지 않는다.
- (산출물) background 세션 격리를 켜려면(kickoff work-in-place 방지) 소비 레포
  `.claude/settings.json`·`settings.local.json`에 남은 `worktree.bgIsolation: "none"`을 제거해
  기본값(isolate)으로 되돌린다. `/lph-doctor`가 이제 이 키를 **능동 감지**해 경고한다(2.9.0
  산출물 조치의 상시 연장 — 도구가 파일을 직접 읽어 알려 준다).

## 2.9.0

- (배선) `/lph-init`이 더 이상 `.claude/settings.json`에 `worktree.bgIsolation = "none"`을 심지
  않는다. `/lph-init`을 다시 실행하면 새 배선 형태(마켓플레이스 + `enabledPlugins` 두 키만)로
  정렬되고 `.harness.json` version이 2.9.0으로 올라간다. 단, additive 병합이라 이미 심긴
  `worktree.bgIsolation` 키를 **지우지는 않는다**(아래 산출물 조치 참조).
- (산출물) 이전 버전으로 init해 `.claude/settings.json`에 `worktree.bgIsolation: "none"`이 남아
  있는 레포는, kickoff의 워크트리 격리 흐름을 쓰려면 그 키를 **손으로 제거**한다. 이 설정은 bg
  세션 워크트리 격리를 끄므로, 격리를 요구하는 kickoff과 충돌한다.

## 2.8.0

- (없음) kickoff이 이미 격리된 워크트리(`claude remote-control --spawn worktree`의 on-demand
  세션 등)를 git 사실(linked worktree: per-worktree git dir ≠ 공용 common dir)로 인지해,
  `EnterWorktree` 재격리(중복·거부)를 지시하지 않고 그 자리서 kickoff(임의 브랜치면 `--checkout`)
  하도록 한다. 엔진(`lib.mjs`·`kickoff.mjs`·세션 시작 훅)·`kickoff` 스킬·프로토콜 변경이라
  마켓플레이스 갱신만으로 자동 반영되고 소비 레포에 커밋된 배선은 바뀌지 않는다.

## 2.7.0

- (없음) 리뷰 지침(`code-review-guideline.md`)에 allowlist 코어 렌즈·경로 식별자 완전성 detector·
  안티-땜빵 조항을 추가하고, 세 반영 스킬(`pr-codex-once`/`pr-codex-loop`/`pr-self-loop`)의 수정
  단계를 "결함 클래스 전체를 닫는다"로 강화했다. 스킬·지침 변경이라 마켓플레이스 갱신만으로 자동
  반영되고 소비 레포에 커밋된 배선은 바뀌지 않는다.

## 2.6.0

- (없음) **슬래시 prefix를 `/llm-project-harness:`에서 `/lph:`로 축약**했다(프롬프트 중간에서
  `/` 자동완성이 짧아진다). `plugin.json`의 `name`만 `lph`로 바꿨고(Claude Code는 이 필드를
  커맨드/스킬 prefix로 쓴다), 마켓플레이스·활성화 식별자(`marketplace.json`의 name들,
  소비 레포 `.harness.json`의 `harness` 값, `.claude/settings.json`의
  `extraKnownMarketplaces`/`enabledPlugins` 키)는 `llm-project-harness` 그대로다. 소비 레포에
  **커밋된 배선이 바뀌지 않으므로 `/lph-init` 재실행은 불필요**하고, 마켓플레이스 갱신만으로
  새 prefix가 반영된다. 다만 Claude Code가 plugin name 변경 뒤 활성화 키를 자동 인식하지 못해
  갱신 후에도 스킬이 옛 `/llm-project-harness:` prefix로 보이면, `/plugin`에서 이 플러그인을
  한 번 **비활성화→재활성화**하면 `/lph:`로 잡힌다(설정 파일 수정 불필요).
- (없음) 두 리뷰 스킬을 이름으로 정체가 드러나게 개명했다: `pr-review-check-loop` →
  **`pr-codex-loop`**, `pr-review-check-once` → **`pr-codex-once`**(Codex 자동 리뷰를 다루는
  스킬임을 이름에서 바로 읽게 했다). 플러그인 번들 안의 변경이라 마켓플레이스 갱신으로 자동
  반영된다. 옛 이름으로 부르던 습관만 새 이름(예: `/lph:pr-codex-loop`)으로 바꾸면 된다 —
  배선/산출물 조치 없음.

## 2.5.0

- (없음) 세 가지 인-플러그인 변경으로, 전부 마켓플레이스 갱신으로 자동 반영된다: (1) 스킬 간
  핸드오프·대기 지점을 `AskUserQuestion`으로 끝내 Claude Code가 세션을 Needs input으로 분류
  (FleetView 배지·`agent_needs_input` OS 알림·탭 제목)하게 하는 규약을 6개 세션 스킬에 신설,
  (2) background/agents 세션이 입력 대기·완료로 전환될 때 터미널 벨을 울리는 `Notification` 훅
  (플러그인 `hooks/hooks.json`, `.harness.json` 게이트), (3) 보편 주석 컨벤션 가이드
  `harness/guides/comment-convention.md` 신설 + feature-develop·code-review-guideline 참조 배선.
  훅은 플러그인 번들(`hooks/hooks.json`)이라 소비 레포 배선 변경이 없다 — 배선/산출물 조치 없음.

## 2.4.1

- (없음) pr-review-check-loop watch helper(`skills/pr-review-check-loop/scripts/pr_review_watch.py`)의
  GraphQL 조회가 `owner`/`repo`를 `gh api graphql -F`로 넘겨, 순수 숫자 소유자/저장소 이름(GitHub에서
  합법 — `users/0`·`1`·`123` 실존)에서 `$owner`/`$repo:String!` coerce 에러(`Could not coerce value
  123 to String`)로 watch가 전 예산을 poll-error에 빠뜨려 종료 불능이 되던 버그를, 문자열 변수를
  `-f`(raw string)로 바꿔 교정. helper는 플러그인 안에 있어 마켓플레이스 갱신으로 자동 반영 —
  배선/산출물 조치 없음.

## 2.4.0

- (배선) **CI 워크플로를 PR-only로 개편(서버 push 게이트 제거·concurrency 취소·setup-node
  cache·docs-only 분기).** GitHub Actions 분(minute) 절감이 목적이다. 신규 `/lph-init`은 최신
  워크플로를 심지만, 이미 플러그인 CI를 가진 소비 레포의 `.github/workflows/harness.yml`은
  자동으로 안 바뀐다(손수 넣은 job/matrix 보존). `/lph-init --refresh-workflow`로 최신 PR-only
  워크플로로 교체한다(먼저 `--dry-run`; 기존은 `.bak` 백업). 교체하면 (1) main 직접 push마다 돌던
  서버 게이트가 사라져 squash-merge 재실행 낭비가 없어지고, (2) 연속 커밋의 무효화된 중간 게이트가
  취소되며, (3) 문서 전용 PR은 `harness:check`만 돌아 lint/build/test를 건너뛴다. 교체 안 해도
  게이트는 통과하나 init이 구버전 CI를 감지해 refresh를 넛지한다. main 직접 push의 승인·정합
  검사는 로컬 pre-commit(`harness:check`)이 계속 막는다(서버 push 게이트를 대신).
- (없음) 엔진 `action.yml`의 docs-only 분기는 마켓플레이스 갱신만으로 자동 반영된다 —
  refresh 전이라도 소비 레포의 PR 게이트는 문서 전용 PR을 `harness:check`만으로 처리한다(코드 PR·
  main push는 종전대로 full). 즉 refresh는 서버 push 게이트 제거·concurrency 취소를 위한 것이다.

## 2.3.2

- (없음) adr-helper 디자인 결정 레인이 비교 HTML을 만들 때 템플릿을 `cp` 복사 후 목업 구역만
  `Edit`하도록 바꿔(스캐폴딩 재출력 제거) 출력 토큰을 줄였다. 프로토콜/역할/템플릿 주석 문구 변경과
  `agents/designer.md` 어댑터 drift 정리뿐 — 마켓플레이스 갱신으로 자동 반영, 배선/산출물 조치 없음.

## 2.3.1

- (없음) 사용자에게 로컬 파일 경로·화면 스크린샷을 제시할 때 raw 경로 대신 마크다운 링크
  (`[한국어 설명](절대경로)`)+절대경로로 주도록 하는 규약(session-start 단일 출처 + adr-helper·
  designer·ui-verification 발동 지점). 마켓플레이스 갱신으로 자동 반영 — 배선/산출물 조치 없음.

## 2.3.0

- (배선) 스킬 `harness-init` → `lph-init` 리네이밍. 슬래시 진입점이 `/lph-init`으로 바뀌었다
  (엔진은 그대로 `scripts/harness/init.mjs`). git훅 baked 경로·CI·`.harness.json` 형태는 안
  바뀌지만, `/lph-init`을 한 번 재실행해 `.harness.json` version을 2.3.0으로 올리고 새 진입점을
  반영한다(먼저 `--dry-run`). 재실행 안 해도 게이트는 통과하나 doctor drift 넛지가 계속 뜬다.
- (없음) 새 스킬 `/lph-doctor` 추가·kickoff 워크트리 리네이밍 생략·adr-helper 디자인 비교
  HTML·prd/adr deep-interview 진입 판단 강화·wiki 큰 방향성 갱신·code-review-guideline은 전부 마켓플레이스
  갱신으로 자동 반영(소비 산출물 조치 없음).

## 2.2.0

- (배선) init 이관 견고화. 이미 이관한 소비 레포는 `/lph-init`(당시 `/harness-init`)을 다시
  실행해 CI node 하드코딩 제거(`.nvmrc`/`lts/*`)·lockfile 정합·훅 경로 재-bake를 반영한다.

## 2.1.1

- (배선) 이관 완결성 픽스. 2.1.1 이전에 이관한 소비 레포는 `/lph-init`을 다시 실행해 옛 CI
  워크플로 교체·죽은 `harness:*` npm 스크립트 정리 잔재를 정돈한다.

## 2.0.0

- (배선) **Claude Code 플러그인 전환.** devDependency/submodule 설치를 플러그인으로 이관한다:
  마켓플레이스 등록(`/plugin marketplace add rlatndud9090/llm-project-harness`) 후 소비 레포에서
  `/lph-init` 실행. init이 옛 `.harness` 심볼릭 링크·devDependency·`.harness-sync`·옛 어댑터
  심링크·옛 CI 워크플로를 자동 감지·정리하고 `.harness.json`·settings·CI·docs 배선을 심는다.
- (산출물) 위키에 '작성 규칙' 본문이 복사돼 있던 옛 프로젝트는 위키에서 그 규칙 문구를
  삭제한다(방향성·계보 링크는 유지). `harness:check`의 authoring-guidance leak 게이트가 강제한다.
