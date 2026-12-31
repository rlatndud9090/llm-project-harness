---
name: prd-helper
description: "PRD를 인터뷰·리서치·리뷰로 함께 작성할 때 사용한다."
---

# PRD Helper 어댑터

공용 기준은 `${CLAUDE_PLUGIN_ROOT}/harness/protocols/prd-helper.md`다.

## 실행 순서

1. `${CLAUDE_PLUGIN_ROOT}/harness/protocols/prd-helper.md`를 읽는다.
2. 사용자 의견과 결정 경계를 번들 deep-interview로 수집한다 — 아래 "deep-interview 설정"의 유효 모드(`--deep` 인자 → `state.md` 기록 → 강제 값 순)가 `on`이면 **항상**, `off`면 인터뷰 없이 남은 것만 확인, 판단(강제 꺼짐·오버라이드 없음)이면 프로토콜 Phase 1 판단대로.
3. `${CLAUDE_PLUGIN_ROOT}/harness/roles/researcher.md`로 레퍼런스/선행 사례를 모은다(출처는 notes에). 지식 마커(`lph-knowledge: 1`)가 있으면 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/knowledge.mjs" brief --area <area>`로 기존 불변식과 모순되는 요구가 없는지 점검한다(넛지).
4. `${CLAUDE_PLUGIN_ROOT}/harness/roles/prd-writer.md`로 PRD 초안을 작성한다.
   배치나 흐름이 다투고 화면을 봐야 요구가 정해지면, 언제든 `$design-pick`을 불러 정하고 `notes.md`에 남긴다(화면 배치만으로는 ADR 사유가 아니다).
5. `${CLAUDE_PLUGIN_ROOT}/harness/roles/reviewer.md`로 수용 기준/누락/모순을 지속 검토하고 다듬는다.
6. `## ADR 필요 여부`를 PRD에 판단해 적는다. **이 단계는 `prd.md`만 편집하고 `adr.md`는
   건드리지 않는다.** 필요하면 PRD 사전 승인을 미루고 `$adr-helper`로 넘기고, 불필요하면 PRD
   단독 사전 승인으로 진행한다.

review로 올리기 전에 이 작업이 발전시키는 **영역(area)**을 판단해 `prd.md` frontmatter
`area:`에 적는다(wiki `### 헤딩`과 정확히 일치, broad 금지, 여러 개는 콤마). wiki
그룹핑·타임라인이 이 값에서 파생된다.

PRD는 한국어로 작성하고 `review` 상태로 둔다. **`adr.md`는 절대 편집하지 않는다** —
`adr.md` 작성은 `$adr-helper`에서 `state.md`의 `stage`를 `adr-draft`로 올린 뒤에만
허용된다(런타임 가드와 `harness:check`가 강제). 사용자 명시 사전 승인 전에는 `pre-approved`로
바꾸지 않는다.

**사전 승인 분기.** 이 단계가 받는 것은 **사전 승인**(review→pre-approved, 빌드 진입 게이트)이며
최종 `approved` 확정은 `$make-pr`에서 한다. ADR이 필요하면 여기서 사전 승인을 요청하지 않고 PRD를
`review`로 둔 채 `$adr-helper`로 넘긴다(PRD·ADR 통합 사전 승인은 `$adr-helper`가 담당). ADR이
불필요할 때만 여기서 PRD 단독 사전 승인을 요청한다: 사용자의 명시 사전 승인 뒤
`node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/approve.mjs" --unit docs/raw/<type>/<slug> --quote "<사용자 발화 verbatim>"`로만
전환한다(`--adr` 없이 PRD만; 직접 frontmatter 편집 금지 — 런타임 훅과 `harness:check`가 막는다).
"이렇게 하려고 했어" 같은 의도·아이디어 발화는 사전 승인이 아니다. 모호하면 `review`로 둔 채 다시
확인한다. `review`로 올릴 때 `state.md`의 `stage`/`prd_status`를 갱신한다.

## deep-interview 설정 (개인 옵션 — 로드 시 치환된 값)

- 강제: `${user_config.deep_interview_force}` (`true` = 강제, `false` = 판단. 비어 있거나 `${…}` 문자열이 그대로 보이면 기본값 = 강제). 모델이 이 값을 바꾸거나 무시하지 않는다.
- 임계값: `${user_config.deep_interview_threshold}` (비었거나 0<값<1이 아니면 `0.2`).
- **이번 실행 오버라이드 `--deep on|off`**: 호출 인자(사용자가 붙였거나 핸드오프 선택지로 붙여 불렀을 때)에 `--deep on`/`--deep off`(`--deep=on`도 같다)가 있으면 이 작업 단위의 PRD 단계에서만 위 강제 값을 뒤집는다. 진입 즉시 `state.md` frontmatter에 `deep_interview_prd: on|off`를 쓰고 `## 단계 로그`에 한 줄 남긴다. 인자가 없으면 `state.md`에 이미 기록된 `deep_interview_prd`를, 그것도 없으면 위 강제 값을 쓴다. `on`은 강제와 같고(전역이 꺼져 있어도 승인 훅이 검사한다), `off`는 deep-interview로 들어가지 않고 남은 몇 가지만 `AskUserQuestion`으로 확인한다. ADR 단계에는 번지지 않고, 전역 설정은 바꾸지 않는다. 사용자의 명시 선택 없이 `off`를 쓰지 않는다(승인 훅을 피하려는 기록은 위조와 같다). 사전 승인이 훅에 막히면 "지금 deep interview 진행 / 이 단계는 deep interview 없이 / 나중에"를 `AskUserQuestion`으로 묻고, "없이"를 고르면 그때 키를 쓰고 다시 승인한다. 정본: `${CLAUDE_PLUGIN_ROOT}/harness/protocols/deep-interview.md` §4 "실행별 오버라이드"·"막혔을 때".
- 정본 `${CLAUDE_PLUGIN_ROOT}/harness/protocols/deep-interview.md`를 읽고, 그것이 가리키는
  `${CLAUDE_PLUGIN_ROOT}/harness/vendor/omc-deep-interview/SKILL.md`를 **처음부터 끝까지** 읽어 stage `prd`로 진행한다.
  원본 문장대로 하고 요약·의역·"개선"을 하지 않는다. OMC의 `/deep-interview` 스킬을 따로 부르지 않는다(같은 원본이 번들돼 있다).
- 유효 모드가 강제일 때 사전 승인 전에 `docs/raw/<type>/<slug>/interview-prd.md`(원본 spec)가 있어야 한다. 없으면 승인 훅이 막는다.
  이미 유효한 스펙이 있으면 처음부터 다시 하지 않는다(재진입 규칙). 사전 승인이 끝나면 `.interview-prd-state.json`을 지운다(커밋하지 않는다).
- **`$one-shot` 무인 구간에서는 옵션과 관계없이 인터뷰를 돌리지 않는다**(`one-shot.md` Phase 2). 남은 모호함은 `## 열린 질문`에 둔다.
- 질문 transport는 원본대로 `AskUserQuestion`을 쓴다.

## Claude Code 실행 (선택)

ClaudeCode에서는 자기 도구로 더 자연스럽게 진행한다(공용 절차는 동일).

- 의견/결정 경계 질문은 `AskUserQuestion`으로 선택지를 제시한다.
- **PRD 단독 사전 승인 요청도 `AskUserQuestion`으로 한다(ADR 불필요일 때만).** 대상 문서와
  전환 상태를 명시한 질문(예: "이 PRD를 pre-approved로 올릴까요? 구현까지 바로 시작할까요?")에 "사전 승인하고
  바로 구현 / 사전 승인만 / 아직" 선택지를 준다. 이건 잠정 승인이며 최종 `approved` 확정은
  `$make-pr`에서 받는다는 점을 알린다. 사전 승인 선택지를 고른 그 응답만 사전 승인이며, 그 발화를
  그대로 `harness:approve --quote`에 넣는다(기본 모드 = 사전 승인). 선택별 다음 동작은 프로토콜
  "PRD 단독 사전 승인" 3번. 사용자의 실제 선택 없이 사전 승인을
  만들어내지 않는다. **ADR이 필요하면 여기서 사전 승인을 요청하지 않고 `$adr-helper`로 넘긴다** —
  PRD·ADR 통합 사전 승인은 `$adr-helper`에서 한 번에 받는다.
- **사전 승인 질문이든 ADR 핸드오프 질문(`$adr-helper`로 넘어갈까요?)이든, 그 `AskUserQuestion` 바로 앞(같은
  응답, 사이에 다른 도구 호출 없이)에 PRD 핵심 요약을 본문 텍스트로 쓴다** — 화면에 요약이 먼저, 그 아래 질문이
  뜬다. "정리 끝났습니다 <링크>"만 쓰고 묻지 않는다. ADR 핸드오프면 ADR에서 정할 것과 아직 사전 승인 전이라는
  점을 더한다. 항목·분량은 프로토콜 "질문 직전 PRD 브리핑"을 따른다.
- 기본은 메인이 리서치·작성한다(`session-start.md` "위임 비용"). 외부 조사가 실제로 필요할 때만
  `researcher` 1개를 쓴다. 리뷰 방식·종료 조건은 프로토콜 Phase 4를 따르고, 격리 `reviewer`를 쓸
  때는 1개로 한정해 라운드마다 새로 띄우지 않는다. ultracode가 켜져 있어도 이 단계에서 다단
  `Workflow`는 띄우지 않는다.
- 계획이 되돌리기 어려운 결정(데이터 계약·아키텍처·외부 노출)을 담으면, 사전 승인을 묻기 직전 검토
  한 번만 `reviewer`를 `effort: xhigh`로 돌린다(세션 전체를 올리지 않는다). 인터뷰 왕복에는 필요 없다.
  기준: `${CLAUDE_PLUGIN_ROOT}/harness/guides/model-routing.md` §3.
- 인터뷰는 위 "deep-interview 설정"을 따른다. 인터뷰 밖의 단발 확인만 `AskUserQuestion`으로 한다.

## Claude Code — 단계 핸드오프 종료 (필수)

이 단계를 끝내고 **다음 진행이 사용자 행동(다음 스킬 호출·승인·선택)에 달린** 핸드오프 지점에서는,
턴을 산문 "완료" 보고로 끝내지 말고 **`AskUserQuestion`으로 끝낸다.** Claude Code는 사용자 입력
대기로 끝난 턴만 세션을 **Needs input**으로 분류해 FleetView 배지·`agent_needs_input` 알림·탭
제목을 띄운다 — "완료" 산문으로 끝내면 **Done(Idle)**으로 분류돼 background·다중 세션에서 알림이
안 떠 사용자가 다음 단계를 놓친다.

- 이 스킬의 핸드오프 질문: 분기마다 하나의 질문으로 끝낸다. ADR 불필요면 사전 승인 질문("이 PRD를 pre-approved로 올릴까요? 구현까지 바로 시작할까요?" — 사전 승인하고 바로 구현 / 사전 승인만 / 아직)이 구현 진입 질문을 겸한다 — 승인 뒤 "`$feature-develop`로 들어갈까요?"를 따로 묻지 않는다. ADR 필요면 핸드오프 질문("이 PRD로 `$adr-helper`에 넘어갈까요?" — ADR 작성으로 진행 / ADR 작성으로 진행 (전역 반대 모드) / PRD 먼저 고치기 / 나중에)을 띄운다. 둘째 선택지는 위 강제 값 `${user_config.deep_interview_force}`의 반대 하나만 보인다: 강제(`true`·비었음·치환 안 됨)면 "ADR 작성으로 진행 (deep interview 없이)" → `$adr-helper --deep off`, `false`면 "ADR 작성으로 진행 (deep interview로)" → `$adr-helper --deep on`. 첫째 선택지는 인자 없이 부른다. 선택별 동작은 프로토콜 Phase 5 "필요하면". **두 질문 모두 질문 직전 PRD 브리핑이 적용된다.** **특히 ADR 필요로 `$adr-helper`에 넘길 때 "완료" 산문으로 끝내지 않는다** — 이 핸드오프가 대표적으로 알림을 놓치던 지점이다.
- **기계 대기는 예외**: 서브에이전트·`Workflow` 결과를 기다리는 중간 상태는 Working이 정답이니 질문으로 끝내지 않는다 — 사람이 행동할 지점만 질문으로 끝낸다.
- **`$design-pick` 제출 대기도 예외**: 질문이 열려 있으면 제출 알림이 막힌다. 그 스킬의 "대기 방식"을 따른다.
- **`$one-shot` 등 무인 오케스트레이터 구간에는 적용하지 않는다**(자동 체이닝; 정지 조건에서만 질문).

## Claude Code — Background 세션 result 형식 (필수)

background 세션에서 `result:` 라인을 출력할 때 — 중간 보고든 완료든 — **맨 앞에 반드시 `[prd-helper]`를 붙인다.**

- 형식: `result: [prd-helper] {한 줄 요약}`
- 예: `result: [prd-helper] PRD 초안 review 상태로 작성 완료 — ADR 필요`
- agents 화면(FleetView) result 열에서 어느 단계의 세션인지 한눈에 구분하기 위함이다.
