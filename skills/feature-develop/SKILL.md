---
name: feature-develop
description: "PRD/ADR 기반 기능 구현, 재작업, 부분 수정을 진행할 때 사용한다."
---

# Feature Develop 어댑터

각 도구는 독자 규칙을 만들지 않고 공용 하네스를 따른다. 절차·게이트·실행 레일의 정본은
`${CLAUDE_PLUGIN_ROOT}/harness/protocols/feature-develop.md`이며, 이 어댑터는 그 위의 표면 배선만 남긴다.

## 필수 로딩

1. `${CLAUDE_PLUGIN_ROOT}/harness/protocols/feature-develop.md` — 절차·게이트·레일의 정본.
2. 현재 raw unit의 `state.md`(가장 먼저) → 필요한 만큼 PRD/ADR/notes.
3. 디스패치할 role 문서: `${CLAUDE_PLUGIN_ROOT}/harness/roles/`.
4. `AGENTS.md`·`docs/wiki/index.md`는 이 컨텍스트에 아직 로드돼 있지 않을 때만
   (`session-start`에서 이미 읽었으면 재판독하지 않는다).
5. 작업 표면에 해당하는 `${CLAUDE_PLUGIN_ROOT}/harness/guides/code-review-guideline.md` 섹션 —
   §0 코어 원칙 + 표면 인덱스로 선택해 구현 브리핑에 발췌한다(전체 로드 금지).
6. 지식 마커(`docs/knowledge/index.md`의 `lph-knowledge: 1`)가 있으면 설계 브리핑에서
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/knowledge.mjs" brief --paths <계획 파일…>` —
   서브에이전트에는 겹치는 항목만 발췌한다(전체 카탈로그 로드 금지).
7. 주석을 남기는 구현이면 `${CLAUDE_PLUGIN_ROOT}/harness/guides/comment-convention.md`의
   관문·허용목록 — WHY(결정 근거·수치·이력·결정 ID)는 정본에 두고 코드엔 제약만 남긴다.

## 사전 승인 게이트 (구현 전 하드 차단)

`state.md`의 `stage`와 `## 승인 이벤트`가 승인 여부의 단일 진실원이다. `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/artifact-check.mjs"`로
승인 정합성을 확인하고, PRD가 `pre-approved`가 아니거나 사전 승인 이벤트(`PREAPPROVAL`)가 없으면
**구현하지 않는다** — `$prd-helper`/`$adr-helper`로 되돌아가 구조화 질문으로 명시 사전 승인을 받는다.
전환은 오직 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/approve.mjs" --unit docs/raw/feature/<slug> --quote "<사용자 발화 verbatim>" [--adr]`
로만 한다(에이전트가 status를 직접 고치거나 승인을 만들어내지 않는다; "이렇게 하려고 했어" 같은
의도·아이디어 발화는 사전 승인이 아니다). 게이트 통과 후 `stage`를 `implementing`으로 올려 시작한다.
빌드 중 사용자가 확인한 PRD/ADR 개정은 본문만 고쳐 `pre-approved`로 두고 `state.md` 단계 로그에
남긴다(상세는 프로토콜 Phase 0.6). 최종 확정·커밋·PR은 구현이 끝난 뒤 `$make-pr`가 담당한다.

## 실행 원칙 (상세는 프로토콜 Phase 0.5 / 실행 레인)

- 위임은 기본이 아니라 크기가 정당화할 때만 편다(`session-start.md` "위임 비용"). 병렬 분업이
  이득인 변경(구조·데이터·engine·dependency·다중 모듈)만 `architect → domain/ui/test → integrator`
  role 체인으로 펼치고, 단일 관심사(한 모듈·국소 로직·작은 수정)는 메인이 직접 하거나 1~2 역할로
  좁힌다. 그런 변경은 `architect` role로 계획을 먼저 확정한다(`$ralplan`이 있으면 계획 게이트).
- 구현·테스트·검증 자율 실행은 병렬 fan-out 할 수 있다. 단 자율 구간 안에서는 사용자에게 묻거나
  커밋하지 않고, 모든 인간 승인 게이트와 커밋은 오케스트레이터가 처리한다. domain/UI/test 경계를 분리한다.
- 질문·승인은 현재 런타임의 구조화 질문 도구를 우선 사용한다.
- 하네스 플러그인 업데이트·프로젝트 어댑터 정리는 기능 개발 레일과 분리한다.
- 완료 전 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`, 최종 확정·커밋·PR은 `$make-pr`(`commit-protocol` 사용)로 넘어간다.

하네스 규칙 자체는 이 프로젝트가 아니라 플러그인 저장소에서 바뀐다. 프로젝트 문서는 한국어로 작성한다.

## Claude Code 실행 (선택)

ClaudeCode에서는 role 체인을 자기 도구로 실행한다(공용 절차는 동일). 공유 프로토콜의
"실행 레인 분리" 원칙에 따라 두 레인을 구분한다.

| 레인 | 담당 | 도구 |
| --- | --- | --- |
| 상호작용(오케스트레이터, 메인 루프) | 전제조건·계획 합의·인간 승인 게이트·커밋 검토/실행 | `AskUserQuestion`, `Skill`, `Bash`(git) |
| 자율 fan-out | 구현 ‖ 테스트 ‖ 검증 병렬 실행과 적대적 검증 | `Agent` 서브에이전트 또는 native `Workflow`(ultracode) |

- Phase 0.5에서 fan-out이 정당화된 경우에만, 독립적인 `domain-engineer`/`ui-engineer`/`test-engineer`
  작업을 한 메시지에서 `Agent` 서브에이전트로 동시에 띄운다. 그 밖에는 메인이 role 체인을 순차로
  직접 수행한다.
- 태스크가 많거나 구현→테스트→검증을 태스크별 파이프라인으로 조율하려면 native
  `Workflow`(ultracode)로 동적 fan-out 한다(초기 빌드용 선택 가속기 — 피드백 라운드에는 원칙적으로
  쓰지 않는다. 예외는 프로토콜 Phase 0.6 "빌드 중 피드백 처리").
- `Agent` 위임과 `Workflow`의 `agent()`에는 `model`·`effort`를 명시한다. 기준은
  `${CLAUDE_PLUGIN_ROOT}/harness/guides/model-routing.md` §2다(예: 다파일 구현 opus high, 범위가 정해진
  태스크 구현 opus medium, 테스트 작성 sonnet high, 적대적 검증 opus xhigh). 역할 에이전트는 frontmatter에
  값이 고정돼 있어 따로 주지 않아도 된다.
- 테스트·서버 같은 장시간 명령은 프로토콜 Phase 3 "장시간 명령 규약"을 따른다.
- 사용자의 제품 판단이 필요한 결정은 숨기지 말고 (메인 루프에서) `AskUserQuestion`으로 묻는다.
- 구조가 복잡하거나 교차 조율이 필요하면 `/team`으로도 가속할 수 있다(선택).
- 기본 실행 레일은 위 role 체인(메인이 순차 수행)이고 `Workflow`(ultracode)·`$ralplan`·`$ralph`·`/team`은
  선택적 가속기다. 부재를 이유로 구현을 멈추지 않는다.

### 승인 가드 훅 (선택, 런타임 차단)

승인 상태 직접 편집을 **커밋 이전, 런타임에서** 막고 싶으면 소비 프로젝트의
`.claude/settings.json`에 PreToolUse 훅을 배선한다. `harness:approve`는 fs로 파일을 써서
이 훅에 걸리지 않으므로 정규 경로는 방해받지 않고, 에이전트의 수동 status 플립만 막힌다.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Edit|Write|MultiEdit",
        "hooks": [
          { "type": "command", "command": "node ${CLAUDE_PLUGIN_ROOT}/scripts/harness/claude-approval-guard.mjs" }
        ]
      }
    ]
  }
}
```

훅은 `prd.md`/`adr.md`의 `status`를 `pre-approved`/`approved`/`pre-accepted`/`accepted`로
바꾸거나 `state.md`의 `prd_status`/`adr_status`를 승인축으로 바꾸는(또는 `- PREAPPROVAL`/
`- APPROVAL` 줄을 직접 넣는) 편집을 편집 결과 기준으로 exit 2 차단한다(`bypassPermissions`
모드에서도, 값만 바꾸는 편집·대소문자 변형 파일명 포함). 사전 승인된 문서의 본문 편집(빌드 중
개정)은 막지 않는다. 단 이건 **편의 트립와이어**다 — Bash 직접 쓰기(`sed`/redirect), 파일
rename, MCP/원격 쓰기는 PreToolUse 매처가 못 잡는다. 우회 불가능한 최종 강제는 CI에서
도는 `harness:check`다(lph-init의 "CI 강제" 참고).

### 자율 레인의 제약 (중요)

`Workflow` 스크립트는 백그라운드에서 완결까지 자율 실행되고 내부에서
`agent()/parallel()/pipeline()/log()`만 쓸 수 있다 — 실행 중 사람에게 물을 수단이
없고(`AskUserQuestion` 불가), 그 안에서 `git commit`을 해서는 안 된다. 따라서:

- 전제조건 게이트, 계획 합의, 사용자 제품 판단, 커밋 검토·실행 같은 **모든 인간 게이트와
  커밋은 `Workflow` 바깥(메인 루프)** 에 둔다.
- 5개 role은 `Workflow` 내부에서 `agentType`(`architect`/`domain-engineer`/`ui-engineer`/
  `test-engineer`/`integrator`)으로 디스패치한다.
- `Workflow`는 구현·테스트·검증 결과만 반환한다. 메인 루프가 그 결과로
  `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`를 판정하고, 통과 시에만 `commit-protocol`로 커밋한다.

### Workflow 골격 (대표 형태 — plan.md에 맞춰 동적 구성)

```js
export const meta = {
  name: 'feature-develop-impl',
  description: '<feature> 구현·테스트·검증 (커밋 제외)',
  phases: [{ title: '구현' }, { title: '테스트' }, { title: '검증' }],
}

const VERIFY_VERDICT = {
  type: 'object',
  properties: { ok: { type: 'boolean' }, issues: { type: 'array', items: { type: 'string' } } },
  required: ['ok'],
}

// plan.md에서 파싱한 태스크 목록을 args로 받는다: [{id, agentType, prompt}, ...]
// prompt에는 plan.md/notes에서 발췌한 결정·수용 기준·파일 경로·인터페이스를 넣는다(재탐색 금지).
// 부분 재실행이면 변경된 태스크만 넣는다.
const results = await pipeline(
  args.tasks,
  (t) => agent(t.prompt, { agentType: t.agentType, label: `impl:${t.id}`, phase: '구현' }),
  (impl, t) => agent(`${t.id} 산출물의 단위/통합 테스트를 작성·실행하고 결과를 보고하라.`,
                     { agentType: 'test-engineer', label: `test:${t.id}`, phase: '테스트' }),
  (test, t) => agent(`${t.id}의 domain↔UI 경계, 데이터 계약, ADR 결정↔구현 정합을 적대적으로 검증하라.`,
                     { agentType: 'test-engineer', label: `verify:${t.id}`, phase: '검증', schema: VERIFY_VERDICT }),
)
return { results: results.filter(Boolean) }
```

- 각 태스크의 `prompt`에는 plan.md에서 뽑은 **브리핑**(관련 결정·수용 기준·건드릴 파일 경로·
  인터페이스 계약)을 포함시킨다 — 서브에이전트는 격리 컨텍스트라 이걸 안 주면 PRD/코드를 처음부터
  재로드·재탐색한다. 오케스트레이터는 그 컨텍스트를 이미 갖고 있어 브리핑 생성이 싸다.
- 태스크가 N개면 N개 체인이 독립 실행된다(병렬). 중대한 경계면은 적대적 다수결(여러
  검증 에이전트가 "반증 시도")로 굳힐 수 있다.
- 게이트 판정과 커밋은 이 스크립트가 아니라 메인 루프에서 한다(위 "자율 레인의 제약").

하네스 규칙 자체는 이 프로젝트가 아니라 플러그인 저장소에서 바뀐다.

## Claude Code — 단계 핸드오프 종료 (필수)

이 단계를 끝내고 **다음 진행이 사용자 행동(다음 스킬 호출·승인·선택)에 달린** 핸드오프 지점에서는,
턴을 산문 "완료" 보고로 끝내지 말고 **`AskUserQuestion`으로 끝낸다.** Claude Code는 사용자 입력
대기로 끝난 턴만 세션을 **Needs input**으로 분류해 FleetView 배지·`agent_needs_input` 알림·탭
제목을 띄운다 — "완료" 산문으로 끝내면 **Done(Idle)**으로 분류돼 background·다중 세션에서 알림이
안 떠 사용자가 다음 단계를 놓친다.

- 이 스킬의 핸드오프 질문: "구현·게이트 통과 완료 — 지금 `$make-pr`로 최종 확정·PR 생성에 들어갈까요?"처럼 다음 스킬과 효과를 명시하고 "지금 진행 / 나중에" 선택지를 준다.
- **기계 대기는 예외**: 서브에이전트·`Workflow` 결과를 기다리는 중간 상태는 Working이 정답이니 질문으로 끝내지 않는다 — 사람이 행동할 지점만 질문으로 끝낸다.
- **`$design-pick` 제출 대기도 예외**: 질문이 열려 있으면 제출 알림이 막힌다. 그 스킬의 "대기 방식"을 따른다.
- **`$one-shot` 등 무인 오케스트레이터 구간에는 적용하지 않는다**(자동 체이닝; 정지 조건에서만 질문).

## Claude Code — Background 세션 result 형식 (필수)

background 세션에서 `result:` 라인을 출력할 때 — 중간 보고든 완료든 — **맨 앞에 반드시 `[feature-develop]`를 붙인다.**

- 형식: `result: [feature-develop] {한 줄 요약}`
- 예: `result: [feature-develop] 구현+검증 완료 — N개 파일 변경, harness:gate 통과`
- agents 화면(FleetView) result 열에서 어느 단계의 세션인지 한눈에 구분하기 위함이다.
