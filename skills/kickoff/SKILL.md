---
name: kickoff
description: "확정된 작업 단위의 브랜치와 raw directory, 템플릿을 생성할 때 사용한다."
---

# Kickoff 어댑터

공용 기준은 `${CLAUDE_PLUGIN_ROOT}/harness/protocols/kickoff.md`다.

## 실행

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/kickoff.mjs" --title "<한국어 제목>"
```

현재 브랜치가 `main`이거나 유효한 work branch가 아니면 `--type`, `--slug`를
명시한다. 이 unit이 발전시키는 영역을 알면 `--area "<영역>"`로(여러 개는 콤마),
area 상위의 섹션을 알면 `--section "<섹션>"`로(단일 값) 시드하면
`prd.md`/`bugfix.md` frontmatter의 `area:`/`section:`에 채워진다. `$next-feature`
앵커에 영역·섹션이 있으면 kickoff이 자동으로 시드한다. 섹션은 선택이며, 프로젝트에
섹션이 2개 이상 선언되면 wiki가 섹션별 파일로 분리된다.

무엇을 할지 아직 정하지 못했으면 먼저 `$next-feature`로 후보를 추천받는다.
raw 골격이 생기면 `$prd-helper`로 PRD 작성을 잇는다.

## 워크트리 격리 (필수 · 주 워킹트리는 개발자 몫)

`harness:kickoff`을 부르기 **전에**, 먼저 **이 세션이 이미 전용 워크트리 안(격리됨)인지**
본다. `claude remote-control --spawn worktree`는 on-demand 세션마다 워크트리를 만들어 세션이
시작부터 격리돼 있고, 앞 단계에서 `EnterWorktree`로 격리했을 수도 있다. 판정은 격리 방법이
아니라 git 사실(**linked worktree**)로 한다 — 세션 시작 훅이 이미 격리됐으면 "이미 전용
워크트리 안입니다" 신호를 준다.

- **이미 격리돼 있으면 — `EnterWorktree`를 다시 부르지 않는다**(이미 워크트리 세션이라
  도구가 거부한다 · 재격리는 중복). 브랜치가 이미 `<type>/<slug>`(또는 `worktree-<type>+<slug>`)면
  그 자리서 바로 `harness:kickoff`. 임의 이름(remote-control 자동 이름 등)이면 이 워크트리
  안에서 `harness:kickoff --checkout --type <t> --slug <s>`로 canonical 브랜치를 맞춘다.
- **주 워킹트리(격리 안 됨)이면 — origin/main 기준 전용 워크트리로 격리하고** 그 안에서
  kickoff한다. main-wt는 개발자가 직접 작업·확인하는 자리라 절대 건드리지 않는다(상태 무관):
  1. `git fetch origin`으로 origin/main을 최신화한다.
  2. origin/main을 베이스로 전용 워크트리를 만들고 그 안으로 들어간다.
     - **ClaudeCode**: `EnterWorktree`(이름 `<type>/<slug>`). 기본 `worktree.baseRef=fresh`면
       origin/<기본 브랜치>에서 분기한다(설정이 `head`면 origin/main 기준이 되도록 조정).
     - **Codex**: `git worktree add -b <type>/<slug> <path> origin/main` 후 그 경로로 이동.
  3. 그 워크트리 안에서 `harness:kickoff`을 실행한다. 이미 이 유닛의 작업 브랜치 위라
     스크립트가 브랜치를 건드리지 않고 골격만 만든다.

**브랜치명은 손대지 않는다.** ClaudeCode `EnterWorktree`는 이름 `<type>/<slug>`를 받아 브랜치를
`worktree-<type>+<slug>`로 만든다(`worktree-` 프리픽스 + `/`→`+`). 이 형태를 canonical로 되돌리는
리네이밍을 하지 않는다 — 이름이 이미 유형·의미를 담고, 리네이밍은 불필요 churn이자 나중에
`ExitWorktree` 정리를 깬다. 하네스가 이 형태를 그대로 인정한다(`parseWorkBranch`가 파싱해 raw
`docs/raw/<type>/<slug>`로 정합; branch↔raw 게이트 통과).

**(주 워킹트리에서 격리하려는데) EnterWorktree가 실패하면 그 결과·원인을 사용자에게 그대로
알리고 멈춘다.** `git worktree add`나 main-wt 그 자리 `--checkout` 같은 우회로 워크트리/브랜치를
만들지 않는다 — 우회 생성물은 `ExitWorktree`가 추적하지 못해 merge-and-clean이 깔끔히 못
빠져나온다. `--checkout`은 main-wt에서 **명시적으로** 작업하겠다고 할 때, 또는 **이미 격리된
워크트리 안에서 canonical 브랜치를 맞출 때** 쓰는 명시 옵션이지 (주 워킹트리) 실패 폴백이 아니다.
단, **"이미 워크트리 세션이라 못 만든다"는 실패가 아니라 이미 격리된 정상 상태**다 — 위 분기대로
애초에 EnterWorktree를 부르지 않으면 되고, 이 거부를 보고 재시도하지 않는다.

격리 없이 base(main)에서 부르면 kickoff은 전환하지 않고 "워크트리로 격리하라" 힌트만 낸다.
공용 기준은 `${CLAUDE_PLUGIN_ROOT}/harness/protocols/kickoff.md`의 "브랜치 처리".

## GitHub 이슈로 시작 (이슈 번호 인자)

사용자가 다른 말 없이 **이슈 번호나 GitHub 이슈 URL 하나만** 주면 그 이슈로 kickoff
하라는 뜻이다. 스크립트에 번호를 바로 넘기지 말고 먼저 이슈를 읽어 유형을 판정한다:

1. `git remote get-url origin`으로 `owner/repo`를 얻는다.
2. `gh` CLI(`gh issue view`)로 제목·본문·라벨을 읽는 것을 우선하고, 미설치·미인증이면
   런타임의 GitHub 통합(GitHub MCP 도구)으로 폴백한다.
3. 유형 판정(feature/bugfix/chore) — "결정의 성질"로. 라벨 힌트: `bug`→bugfix,
   `enhancement`/`feature`→feature, `chore`/`dependencies`/`documentation`→chore. 제품
   판단이 필요하면 feature로 승격한다.
4. kebab-case 영어 slug·한국어 제목(·분명하면 `--area`)을 도출한다.
5. 도출한 값으로 실행하고 원본 이슈를 `--issue`로 남긴다:

   ```sh
   node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/kickoff.mjs" --type bugfix --slug session-restore --title "세션 복원 실패" --issue 42
   ```

`--issue`는 provenance를 기록한다(feature/bugfix frontmatter `issue:`, 모든 유형 `state.md`
kickoff 로그 줄). 이슈 번호를 스크립트에 직접 넘기면 실패하며 먼저 조회·분류하라고 알린다.
상세는 `${CLAUDE_PLUGIN_ROOT}/harness/protocols/kickoff.md`의 "GitHub 이슈로 시작".

`$kickoff`는 각 단위에 단계 체크포인트 원장 `state.md`도 만든다(승인 게이트·세션
인수인계용). 새 세션은 이 파일을 가장 먼저 읽어 현재 단계와 승인 여부를 판단한다.

## Claude Code — agents 화면 세션 제목 (필수)

`node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/kickoff.mjs"`으로 브랜치·raw 골격을 만든 직후 **즉시** 현재 세션의 agents
화면(FleetView) 제목을 확정된 `<작업명>`으로 바꾼다(대화형·background 세션 모두 항상).
next-feature 단계에서 붙였던 `next-feature` 제목을 확정된 작업 단위 이름으로 교체하는
것이다. 제목엔 프로젝트 약어 prefix를 붙이지 않는다(작업내역 요약만 남긴다 — agents 화면을
디렉터리별로 정렬하면 프로젝트가 드러난다).

- **작업명 = 브랜치 slug의 하이픈을 공백으로 바꾼 표현**(`feature/do-next-thing` →
  `do next thing`). 아래 호출에 slug을 넣으면 공용 헬퍼가 변환한다.
- slug은 kickoff 명령의 `--slug` 값, 또는 **kickoff 출력의 `- unit: {type}/{slug}` 줄**에서
  가져온다(이 줄은 브랜치가 워크트리 형태 `worktree-{type}+{slug}`여도 언제나 canonical
  slug을 준다). 브랜치 문자열에서 직접 뽑을 땐 `worktree-` 프리픽스와 `+` 치환에 유의한다.
- 제목 세팅·가드는 공용 헬퍼가 담당한다. agents 세션이 아니면 조용히 no-op이고 절대
  실패하지 않으므로 세션 종류를 신경 쓰지 말고 항상 호출한다.

```bash
# 아래 "do-next-thing"을 실제 작업 단위 slug로 바꿔 실행한다(브랜치 {type}/{slug}의 {slug}).
# 헬퍼가 하이픈→공백 변환을 한다.
[ -f "${CLAUDE_PLUGIN_ROOT}/scripts/harness/set-fleet-title.mjs" ] \
  && node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/set-fleet-title.mjs" --slug "do-next-thing" 2>/dev/null || true
```

## Claude Code — 단계 핸드오프 종료 (필수)

이 단계를 끝내고 **다음 진행이 사용자 행동(다음 스킬 호출·승인·선택)에 달린** 핸드오프 지점에서는,
턴을 산문 "완료" 보고로 끝내지 말고 **`AskUserQuestion`으로 끝낸다.** Claude Code는 사용자 입력
대기로 끝난 턴만 세션을 **Needs input**으로 분류해 FleetView 배지·`agent_needs_input` 알림·탭
제목을 띄운다 — "완료" 산문으로 끝내면 **Done(Idle)**으로 분류돼 background·다중 세션에서 알림이
안 떠 사용자가 다음 단계를 놓친다.

- 이 스킬의 핸드오프 질문: "골격 생성 완료 — 지금 `$prd-helper`로 PRD 작성에 들어갈까요?"처럼 다음 스킬과 효과를 명시하고 "PRD 작성 진행 / PRD 작성 진행 (전역 반대 모드) / 나중에" 선택지를 준다(feature 단위 — PRD가 없는 bugfix·chore는 "지금 진행 / 나중에"). 둘째 선택지는 개인 옵션 deep-interview 강제 값 `${user_config.deep_interview_force}`의 반대 하나만 보인다: `true`(또는 비었거나 `${…}`가 그대로 보이면 기본값 = 강제)면 "PRD 작성 진행 (deep interview 없이)" → `$prd-helper --deep off`, `false`면 "PRD 작성 진행 (deep interview로)" → `$prd-helper --deep on`. 첫째 선택지는 인자 없이 부른다. 정본: `${CLAUDE_PLUGIN_ROOT}/harness/protocols/deep-interview.md` §4 "핸드오프 선택지".
- **기계 대기는 예외**: 서브에이전트·`Workflow` 결과를 기다리는 중간 상태는 Working이 정답이니 질문으로 끝내지 않는다 — 사람이 행동할 지점만 질문으로 끝낸다.
- **`$one-shot` 등 무인 오케스트레이터 구간에는 적용하지 않는다**(자동 체이닝; 정지 조건에서만 질문).

## Claude Code — Background 세션 result 형식 (필수)

background 세션에서 `result:` 라인을 출력할 때 — 중간 보고든 완료든 — **맨 앞에 반드시 `[kickoff]`를 붙인다.**

- 형식: `result: [kickoff] {한 줄 요약}`
- 예: `result: [kickoff] feature/main-layout 브랜치·raw 골격 생성 완료`
- agents 화면(FleetView) result 열에서 어느 단계의 세션인지 한눈에 구분하기 위함이다.
