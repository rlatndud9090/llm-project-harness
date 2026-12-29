# PR 생성 프로토콜 ($make-pr)

`$make-pr`는 사전 승인(pre-approved)으로 빌드된 작업 단위를 **최종 확정**하고 커밋과 PR
생성까지 마무리하는 공용 오케스트레이션 절차다. 승인 2단계 흐름의 마지막 단계다:
`$prd-helper`/`$adr-helper`가 **사전 승인**(빌드 진입 게이트)을 받고, `feature-develop`가
구현·검증하며, 이 `$make-pr`가 **최종 확정**(진짜 `approved`/`accepted`) 후 커밋·PR을 만든다.

절차와 게이트의 강도는 이 하네스가 유지하고, PR을 실제로 생성하는 수단(런타임의 GitHub
통합)은 도구별 어댑터가 정의한다.

## 왜 최종 확정을 여기서 하는가

사전 승인은 **잠정**이다. 구현 결과를 보고 PRD/ADR을 개정하는 일이 흔하기 때문에, 빌드 진입은
가볍게(pre-approved) 열어 두고 최종 확정은 **PR을 만드는 순간 한 번** 굳힌다. 그리고 그 최종
확정의 방아쇠가 바로 **`$make-pr` 호출 자체**다 — 사용자가 `$make-pr`를 부르는 행위가 "개정
반영된 최종 PRD/ADR을 이대로 확정하고 PR을 올려라"는 명시적 최종 승인 의사표시다. 그래서
`$make-pr`는 승인을 **다시 묻지 않고**, 최종본을 통보한 뒤 그 호출을 근거로 확정한다. 단, 빌드
중 개정이 사전 승인된 요구·결정을 **뒤집는** 수준이면 그건 새 제품 판단이므로 확정 전 정지해
확인받는다(아래 Phase 1).

## 입력과 출력

```txt
입력: 사전 승인 후 구현·검증이 끝난 작업 단위 (state.md stage=implementing, harness:gate green 목표)
출력: PRD/ADR 최종 확정(approved/accepted) + Lore commit + push + PR 생성 + PR 링크 보고
```

## 전제 (하드 차단)

이 게이트를 건너뛰고 커밋·PR로 넘어가지 않는다.

1. 현재 branch와 raw path를 확인한다(`git status --short --branch`). 작업 단위 브랜치 위에 있어야 한다.
2. **`state.md`를 먼저 읽는다.** feature 단위는 PRD가 `pre-approved`, (ADR 필요 시) ADR이
   `pre-accepted`여야 한다 — 아직 사전 승인 전이면 `$prd-helper`/`$adr-helper`로 되돌린다.
   승인 상태의 원장은 `state.md`다. PRD/ADR **전문**은 이 컨텍스트에서 이미 읽었고 이후
   개정이 없으면 재판독하지 않는다(같은 세션에서 빌드까지 마치고 넘어온 경우가 그렇다).
3. 구현과 검증이 실제로 끝났는지 확인한다. 미완이면 `feature-develop`로 되돌린다.

## Phase 0.4: base fetch (확정 전, 비파괴)

`<remote>`는 작업 브랜치가 push될 원격(보통 `origin`), `<base>`는 PR의 base 브랜치다. 여기서는
원격 base를 받아 오기만 한다 — 이 시점엔 구현이 대개 미커밋이라 merge하면 dirty tree와 부딪히므로
합치기는 커밋 뒤 Phase 3.5에서 한다.

```sh
git fetch <remote> <base>
```

## Phase 0.5: 변경 파일 지식 조회 (`knowledge` 마커가 있을 때만)

최종 확정 **전에** diff 파일(`git diff --name-only <remote>/<base>...HEAD`)로
`node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/knowledge.mjs" brief --paths <파일…>`을 실행해 이 변경이 건드리는
기존 gotcha·불변식을 확인한다(위반이 보이면 확정 전에 고친다). `docs/knowledge/index.md`에 `lph-knowledge: 1`이
없으면 건너뛴다. 전체 카탈로그는 로드하지 않는다. 조회는 정보일 뿐 게이트가 아니다.

## Phase 1: 최종 확정 (`$make-pr` 호출 = 명시 최종 승인)

feature 단위의 `approved`/`accepted` 전환은 오직 `harness:approve --final`로만 하며, 그
방아쇠는 **사용자가 `$make-pr`를 호출한 행위 자체**다. 이미 `$make-pr`를 부른 사용자에게
승인을 다시 묻지 않는다(재확인 프롬프트는 마찰만 늘린다).

1. **개정 반영 확인·통보**: 빌드 중 PRD/ADR을 개정했다면 개정이 반영된 최종본이 맞는지 정리하고
   (개정 이력은 `state.md` `## 단계 로그`에 있어야 한다), 무엇이 사전 승인 대비 바뀌었는지
   **요약해 통보**한다. 이는 되묻는 게이트가 아니라 확정 직전의 투명성 통보다.
2. **뒤집는 개정이면 정지**: 개정이 사전 승인된 요구·결정을 뒤집는(reverse) 수준이면 확정하지
   않고 정지해 사용자에게 확인받는다 — 그건 새 제품 판단이라 원래 make-pr 호출로 자동 확정할 수
   없다. 뒤집지 않는 통상 개정·정제라면 곧바로 확정으로 간다.
3. **확정**: 사용자가 `$make-pr`를 호출하며 남긴 **실제 발화를 그대로 인용**하고 `--transport
   make-pr`로 자동 부여임을 감사 원장에 드러내 전환한다.

```sh
npm run harness:approve -- --unit docs/raw/feature/<slug> --quote "<사용자의 make-pr 호출 발화 verbatim>" --transport make-pr --final [--adr]
```

`harness:approve --final`은 `pre-approved` PRD를 `approved`로, `pre-accepted` ADR을
`accepted`로 원자적으로 함께 전환하고, 각 status·`approval:` 근거·`state.md` `APPROVAL`
이벤트를 기록하며 `stage`를 `approved`로 올린다. `--transport make-pr`는 이 승인이 "게이트마다
개별로 되물은 답"이 아니라 "사용자가 `$make-pr`를 명시 호출해 부여한 최종 확정"임을 transport
컬럼에 남긴다(one-shot 관용구와 같은 정직성 장치). 에이전트가 직접 frontmatter status를 고치지
않는다(런타임 훅과 `harness:check`가 막는다).

**quote는 실재하는 발화다(합성 금지).** `--quote`에는 사용자가 `$make-pr`를 호출하며 남긴 실제
지시를 verbatim으로 넣는다(슬래시 호출만 했으면 그 호출 지시를 그대로). 확정 발화가 실제로
없으면 확정하지 않는다.

- **bugfix/chore 단위**: PRD/ADR 승인 축이 없으므로 최종 확정 플립을 건너뛴다(bugfix는 `bugfix.md`
  `fixed`, chore는 notes-only). 곧바로 아래 Phase 2로 간다.
- **`$one-shot`이 구동하는 경우**: 최종 확정은 one-shot의 포괄 위임으로 자동 부여되며 transport는
  `one-shot`으로 찍는다(정본은 `harness/protocols/one-shot.md`). 이때는 위 make-pr
  transport 대신 one-shot transport를 쓴다.

## Phase 1.5: 지식 등록 (`knowledge` 마커가 있을 때만)

`docs/knowledge/index.md`에 `lph-knowledge: 1`이 없으면 이 절 전체를 건너뛴다. 정본은
`harness/protocols/knowledge.md`다. **등록은 승인 게이트가 아니다** — 건너뛰거나 실패해도
확정·커밋·PR은 막히지 않는다(미등록은 `harness:check` warning과 `knowledge.mjs pending`으로만 드러난다).

1. **`approve --final` 직후**: `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/knowledge.mjs" record --unit docs/raw/<type>/<slug> --auto --via make-pr`. 엔진이 `none(auto)`를 기록하면 끝이다.
2. **`needs-judgment`가 나오면**: `knowledge-distill --unit docs/raw/<type>/<slug>`로 그 단위의 ADR 결정·bugfix 원인·notes `## 지식 후보`만 발췌해 판정한다. 등록할 항목은 `knowledge.mjs scaffold`로 골격을 만들어 채우고, 새 ID를 `record --invariants <..> --gotchas <..> --via make-pr`로 남긴다. 등록할 게 없으면 `none`으로 기록한다.

PR 본문(Phase 4)에 새로 등록한 ID가 있으면 `## 지식 등록` 섹션을 둔다.

## Phase 2: 통합 게이트

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/wiki-ingest.mjs" docs/raw/<type>/<slug>
node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"
```

최종 확정으로 status가 바뀐 뒤 `harness:gate`(= `harness:check` + lint + build + test:run)를
신선한 출력으로 판정한다. `harness:check`는 이제 `approved`/`accepted`와 `APPROVAL` 이벤트의
정합성까지 교차검증한다. 실패하면 커밋하지 않고 원인을 수정한 뒤 처음부터 다시 실행한다.
gate는 성공한 스텝의 출력을 `<step> ok` 요약으로 줄이고 실패한 스텝만 전문을 낸다 — 그 요약
성공 라인이 곧 신선한 판정 근거이며, 전체 로그가 필요하면 `HARNESS_GATE_VERBOSE=1`로 강제한다.

## Phase 3: 커밋

`commit-protocol`을 그대로 따른다(명시적 스테이징, `관련 문서:` 블록에 PRD/ADR 링크, Lore
trailer, HEREDOC). 정본 `commit-protocol.md`는 이 컨텍스트에 아직 로드돼 있지 않을 때만
읽는다 — 이미 읽었으면 재판독하지 않는다. 이 커밋이 작업 단위를 마무리하는 커밋이며, 최종 확정된 PRD/ADR status
변경을 함께 담는다. 구현 중 브랜치에 남긴 중간 커밋이 있어도 무방하다. deep-interview 스펙
(`interview-prd.md`·`interview-adr.md`)은 PRD/ADR과 함께 커밋하고, 남아 있는 `.interview-*-state.json`은 커밋하지
않고 지운다(`deep-interview.md` S6). 3.5의 "작업 트리가 깨끗해야 한다"에도 이 파일을 남기지 않는다.

## Phase 3.5: base 동기화 (커밋 뒤, push 전)

병렬 단위가 먼저 머지됐을 수 있으니 push 전에 base를 작업 브랜치에 합친다(PR은 squash 머지라
merge 커밋이 남아도 된다; rebase·force-push는 하지 않는다). Phase 3 커밋 직후라 작업 트리가 깨끗해야
한다 — `git status --porcelain`이 비어 있지 않으면 merge하지 않고 남은 변경부터 `commit-protocol`로
커밋한다(merge 충돌 뒤 `--abort`가 미커밋 변경을 복원하지 못할 수 있어서다).

절차는 `commit-protocol.md` 「로컬 gate 증거(Harness-Gate trailer)와 push 전 base 동기화」의 1–5단계를 그대로
따른다(각 명령을 따로 실행하고 종료코드를 확인한다 — 이어 붙인 블록은 충돌·gate 실패 뒤에도 커밋까지 흘러간다):
작업 트리 확인 → `git fetch <remote> <base>` → `git merge-base --is-ancestor <remote>/<base> HEAD`(성공이면 끝) →
`git merge --no-commit --no-ff <remote>/<base>` → 충돌 해결 → `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`
(실패하면 커밋하지 않고 merge 상태에서 고쳐 재판정) → `git commit --no-edit`.

- 이미 최신이면(`merge-base --is-ancestor`가 성공) merge 없이 그대로 Phase 4로 간다.
- 순서는 merge(커밋 안 함) → 충돌 해결 → gate → commit이다. gate를 통과시킨 뒤 커밋해야 commit-msg
  훅이 merge 커밋에 `Harness-Gate` trailer를 붙이고, CI(local-first)가 그 증거로 `harness:check`만
  돈다(정본: `commit-protocol.md` 「로컬 gate 증거(Harness-Gate trailer)와 push 전 base 동기화」).
- 충돌이 생성 산출물(`docs/wiki/**` 등 하네스 생성기가 쓰는 파일)뿐이면 손으로 병합하지 않는다 —
  base 쪽을 받은 뒤 생성기(`wiki-ingest.mjs docs/raw/<type>/<slug>`)를 다시 돌려 해소하고 gate로 간다.
- 코드·문서 본문 충돌이 있으면 `git merge --abort`로 되돌리고(커밋된 상태라 안전하다) 충돌 파일
  목록을 보고한 뒤 멈춘다.
- gate가 실패하면 merge 상태에서 고친 뒤 다시 판정하고, 통과하면 그 수정까지 포함해 merge 커밋을 만든다.

## Phase 4: Push와 PR 생성

1. 작업 단위 브랜치를 원격에 push한다.
2. PR을 실제로 만드는 수단은 도구별 어댑터가 정의한다 — `gh` CLI를 우선 쓰고(토큰 효율),
   미설치·미인증이면 런타임의 GitHub 통합(GitHub MCP 등)으로 폴백한다. **PR은 항상
   ready-for-review(non-draft)로 만든다** — `gh pr create`에 `--draft`를 붙이지 않고, GitHub MCP
   폴백 시 `draft:false`로 만든다. 하네스엔 draft PR을 만드는 흐름이 없다. 격리 background
   세션에서 Claude Code는 세션 종료 시 "작업 보존"으로 draft PR을 자동으로 열도록 지시하는데,
   그 지침에 끌려가 draft로 만들지 않는다(런타임 훅 `claude-pr-guard`가 draft PR과 최종 확정 전
   PR을 차단한다 — 이 불변식의 기계 강제다). 하네스 흐름엔 draft PR 예외가 없다 — 초기 리뷰가
   필요하면 ready PR로 올린 뒤 리뷰 루프(`$pr-codex-loop`)를 돌린다.
3. PR 제목·본문:
   - 제목은 작업 단위를 한 줄로 설명한다(소비 프로젝트에 커밋/PR 제목 규약이 있으면 그것을 따른다).
   - 본문에는 무엇을·왜 바꿨는지 요약과 함께 PRD/ADR 경로를 링크한다. Phase 1.5에서 새로 등록한
     지식이 있으면 `## 지식 등록` 섹션에 `knowledge.mjs brief --ids <새 ID,…>` 출력을 그대로 넣는다
     (리뷰어가 같이 볼 수 있게 하는 정보 섹션이지 승인 게이트가 아니다). 저장소에 PR 템플릿
     (`.github/PULL_REQUEST_TEMPLATE` 등)이 있으면 그 구조를 따른다.
4. 생성된 PR의 URL을 사용자에게 보고한다.

## 실패 모드

- **나쁨:** 사용자가 이미 `$make-pr`를 호출했는데 승인을 또 되물어(재확인 프롬프트) 마찰을 만든다.
- **좋음:** `$make-pr` 호출을 최종 승인으로 받아, 최종본을 통보하고 `--transport make-pr --final`로 확정한다.

- **나쁨:** 빌드 중 사전 승인된 결정을 뒤집는 개정을 조용히 최종 확정에 실어 보낸다.
- **좋음:** 뒤집는 개정은 확정 전 정지해 사용자에게 확인받고, 뒤집지 않는 통상 개정은 통보 후 곧바로 확정한다.

- **나쁨:** 최종 확정 없이(`pre-approved`인 채로) 커밋·PR을 만든다.
- **좋음:** feature 단위는 `$make-pr`에서 `approved`/`accepted`로 확정한 뒤 커밋·PR을 만든다.

- **나쁨:** PR을 draft로 만들어 리뷰 루프(`$pr-codex-loop`)가 자동 리뷰를 못 받거나, 격리 세션의 자동 "작업 보존" 지침에 PR 생성 자체를 맡겨 `$make-pr` 밖에서 PR이 생긴다.
- **좋음:** PR은 `$make-pr`의 최종 확정 뒤에만, 항상 ready-for-review로 만든다(`claude-pr-guard`가 두 경우를 기계로 차단한다).

- **나쁨:** `harness:gate`를 확정 전에 한 번 돌리고 확정 후에는 생략한다.
- **좋음:** 최종 확정으로 status가 바뀐 뒤 `harness:gate`를 다시 신선하게 판정하고 커밋한다.

- **나쁨:** PR 본문에 PRD/ADR 링크 없이 diff 요약만 남긴다.
- **좋음:** 무엇을·왜와 함께 PRD/ADR을 링크해 결정 추적성을 유지한다.
