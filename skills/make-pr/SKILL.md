---
name: make-pr
description: "사전 승인·구현이 끝난 작업 단위를 최종 확정(approved/accepted)하고 커밋·PR을 생성할 때 사용한다."
---

# Make PR 어댑터

각 도구는 독자 규칙을 만들지 않고 공용 하네스를 따른다. 절차의 정본은
`${CLAUDE_PLUGIN_ROOT}/harness/protocols/make-pr.md`이며, 이 어댑터는 그 위의 표면 배선만 남긴다.

## 필수 로딩

1. `${CLAUDE_PLUGIN_ROOT}/harness/protocols/make-pr.md` — 최종 확정·커밋·PR 절차의 정본.
2. `${CLAUDE_PLUGIN_ROOT}/harness/protocols/commit-protocol.md` — 이 컨텍스트에 아직 로드돼 있지 않을 때만
   (이미 읽었으면 재판독하지 않는다).
3. 현재 raw unit의 `state.md`(가장 먼저) — 승인 상태의 원장. PRD/ADR **전문**은 이 컨텍스트에서
   이미 읽었고 이후 개정이 없으면 재판독하지 않는다.

## 흐름 (상세는 프로토콜)

1. **상태 확인**: 브랜치·raw unit·`state.md`. feature 단위면 PRD `pre-approved`,
   (ADR 있으면) `pre-accepted`여야 한다. 이어 `git fetch <remote> <base>`만 한다(merge는 커밋 뒤 —
   프로토콜 Phase 0.4·3.5).
2. **최종 확정**(마커가 있으면 그 **전에** diff 파일로 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/knowledge.mjs" brief --paths <파일…>` 조회 — 프로토콜 Phase 0.5): **`$make-pr` 호출 자체가 사용자의 명시적 최종 승인이다** — 승인을 다시 묻지
   않는다. 사전 승인 이후 개정이 있으면 바뀐 점을 통보하고(사전 승인을 뒤집는 수준의 개정만
   확정 전 정지·확인), 호출 발화를 verbatim 인용해 오직 아래 명령으로만 전환한다(직접 status
   편집 금지 — 런타임 훅과 `harness:check`가 막는다. bugfix/chore는 승인 축이 없어 스킵).

   ```sh
   node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/approve.mjs" --unit docs/raw/feature/<slug> --quote "<사용자의 make-pr 호출 발화 verbatim>" --transport make-pr --final [--adr]
   ```

3. **지식 등록**(`docs/knowledge/index.md`에 `lph-knowledge: 1`이 있을 때만, 승인 게이트 아님): `approve --final` 직후 `knowledge.mjs record --unit docs/raw/<type>/<slug> --auto --via make-pr`. `needs-judgment`면 `knowledge-distill --unit`으로 그 단위의 ADR 결정·bugfix 원인·notes `## 지식 후보`에서 증류해 scaffold·채움·ID 기록. 새 ID는 PR 본문 `## 지식 등록`에 `brief --ids <새 ID>` 출력으로 싣는다.
4. **게이트**: `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/wiki-ingest.mjs" docs/raw/<type>/<slug>` → `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`.
   실패하면 커밋하지 않고 원인을 고쳐 처음부터 다시 실행한다.
5. **커밋**: `commit-protocol`로 확정 커밋을 만든다(`관련 문서:` 블록·명시적 stage·HEREDOC) —
   `approved`/`accepted`로 올라간 PRD/ADR과 구현을 함께 담는다. 이어 작업 트리가 깨끗한지
   확인하고, base가 이미 포함돼 있지 않으면 `git merge --no-commit --no-ff <remote>/<base>` →
   (충돌 해결) → gate → `git commit` 순으로 합친다 — gate 뒤에 커밋해야 merge 커밋에
   `Harness-Gate` trailer가 붙는다(생성 산출물 충돌은 생성기 재실행, 본문 충돌은 `--abort` 후
   보고·중단 — 프로토콜 Phase 3.5).
6. **푸시·PR·보고**: 작업 브랜치를 push하고 PR을 생성한다 — `gh` CLI 우선, 미가용 시 런타임의
   GitHub 통합으로 폴백. 본문에 raw unit(PRD/ADR)을 링크하고 PR 템플릿이 있으면 그 구조를
   따른다. 원격이 없으면 PR 단계는 건너뛰고 그 사실을 보고한다. 생성된 PR URL을 보고한다.

전제가 아직 아니면(사전 승인 전, 구현 미완) `$prd-helper`/`$adr-helper`/`$feature-develop`로
되돌린다. 하네스 규칙 자체는 이 프로젝트가 아니라 플러그인 저장소에서 바뀐다. 프로젝트 문서는 한국어로 작성한다.

## Claude Code — agents 화면 세션 제목: 덮어쓰지 않는다 (필수)

make-pr는 단계(phase) 스킬이다 — `kickoff`으로 착수한 작업 단위의 마지막 PR 단계일 뿐이므로
FleetView(agents 화면) 세션 제목을 **절대 덮어쓰지 않는다**: `set-fleet-title.mjs`를 호출하지
않는다(재도입 금지). 제목은 세션-시작 스킬(`next-feature`·`kickoff`·`one-shot`)이 심은 작업명을
그대로 유지해야 목록에서 어느 작업의 PR인지 식별되고, 지금 어느 단계인지는 아래 result 라인의
`[pr]` prefix로만 드러낸다(`feature-develop`·`prd-helper`·`adr-helper`·`commit-protocol`과
동일한 단계-스킬 규약).

## Claude Code — PR 생성과 링크 노출 (필수)

- PR 생성은 `gh pr create --base <기본 브랜치> --head <작업 브랜치> --title "<제목>" --body "<본문>"`
  우선(토큰 효율), `gh` 미설치·미인증이면 GitHub MCP(`mcp__github__create_pull_request`, 필요 시
  `create_branch`/`update_pull_request`)로 폴백한다. **PR은 항상 ready로 만든다 — `--draft` 금지**
  (GitHub MCP는 `draft:false`). 격리 세션이 자동으로 여는 draft 보존 PR에 끌려가지 않는다.
  런타임 훅 `claude-pr-guard`가 draft PR과 최종 확정 전 PR을 차단한다.
- 생성된 **PR URL을 그대로 출력한다** — FleetView는 세션 출력에서 링크를 스캔해 표면화하므로,
  아래 result 라인에 PR URL을 포함시키면 agents 화면에서 PR로 바로 갈 수 있다.

## Claude Code — 단계 핸드오프 종료 (필수)

이 단계를 끝내고 **다음 진행이 사용자 행동(다음 스킬 호출·승인·선택)에 달린** 핸드오프 지점에서는,
턴을 산문 "완료" 보고로 끝내지 말고 **`AskUserQuestion`으로 끝낸다.** Claude Code는 사용자 입력
대기로 끝난 턴만 세션을 **Needs input**으로 분류해 FleetView 배지·`agent_needs_input` 알림·탭
제목을 띄운다 — "완료" 산문으로 끝내면 **Done(Idle)**으로 분류돼 background·다중 세션에서 알림이
안 떠 사용자가 다음 단계를 놓친다.

- 이 스킬의 핸드오프 질문: PR 생성 뒤 "PR 생성 완료 — 리뷰 루프(`$pr-codex-loop`)를 돌릴까요?"처럼 다음 스킬과 효과를 명시하고 "지금 진행 / 나중에" 선택지를 준다. **`$make-pr` 호출 자체가 명시 최종 승인이라 최종 확정은 다시 묻지 않는다** — 여기서 `AskUserQuestion`으로 끝내는 건 오직 PR 생성 뒤 리뷰 루프 핸드오프뿐이다.
- **기계 대기는 예외**: 서브에이전트·`Workflow` 결과를 기다리는 중간 상태는 Working이 정답이니 질문으로 끝내지 않는다 — 사람이 행동할 지점만 질문으로 끝낸다.
- **`$one-shot` 등 무인 오케스트레이터 구간에는 적용하지 않는다**(자동 체이닝; 정지 조건에서만 질문).

## Claude Code — Background 세션 result 형식 (필수)

background 세션에서 `result:` 라인을 출력할 때 — 중간 보고든 완료든 — **맨 앞에 반드시 `[pr]`를 붙인다.**

- 형식: `result: [pr] {한 줄 요약} {PR URL}`
- 예: `result: [pr] data-contract 최종 확정·커밋·PR 생성 완료 — https://github.com/<org>/<repo>/pull/123`
