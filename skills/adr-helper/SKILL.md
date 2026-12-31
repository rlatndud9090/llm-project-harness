---
name: adr-helper
description: "PRD에서 ADR이 필요하다고 결론났을 때 아키텍처 결정을 기록한다."
---

# ADR Helper 어댑터

공용 기준은 `${CLAUDE_PLUGIN_ROOT}/harness/protocols/adr-helper.md`다. ADR 작성은 선택이며,
`$prd-helper`의 ADR 필요 여부 판단에서 필요하다고 결론났을 때만 사용한다.

## 실행 순서

1. `${CLAUDE_PLUGIN_ROOT}/harness/protocols/adr-helper.md`를 읽는다.
2. **진입 즉시 `state.md`의 `stage`를 `adr-draft`로 올린다** — 그래야 `adr.md` 편집 잠금이 풀린다(그 전에는 런타임 가드와 `harness:check`가 막는다).
3. 결정 선택지와 제약을 번들 deep-interview(stage `adr`)로 끌어낸다 — 아래 "deep-interview 설정"의 유효 모드(`--deep` 인자 → `state.md` 기록 → 강제 값 순)가 `on`이면 **항상**, `off`면 인터뷰 없이 한두 번 확인, 판단(강제 꺼짐·오버라이드 없음)이면 프로토콜 Phase 1 판단대로.
4. `${CLAUDE_PLUGIN_ROOT}/harness/roles/researcher.md`로 선택지별 트레이드오프를 조사한다.
5. `${CLAUDE_PLUGIN_ROOT}/harness/roles/architect.md`로 결정/선택지/선택 근거/결과/검증을 `adr.md`에 작성하고(결정이 여럿이면 `### 결정 N.` 번호를 붙이고, 일부만 대체하면 `supersedes: "../<slug>/adr.md#결정-N"`; 결정을 supersede하면 그 결정을 인용한 지식 불변식이 K5로 재판정 대상이 된다. 지식 마커가 있으면 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/knowledge.mjs" brief --area <area>`로 기존 불변식과 모순 점검), 초안이 서면 `stage`를 `adr-review`로 갱신한다.
   화면 결정이 걸려 있으면 `notes.md`에 이미 정한 디자인 결정을 흡수하고, 안 정한 것만 `$design-pick`으로 받은 뒤 통합 사전 승인으로 간다(프로토콜 Phase 3.5).
6. `${CLAUDE_PLUGIN_ROOT}/harness/roles/reviewer.md`로 선택지 비교와 placeholder를 검토한다. ADR 피드백으로 PRD 수정이 필요하면 `prd.md`도 함께 고친다(PRD는 `review` 유지).

ADR은 `proposed` 상태로 작성하고, 사용자 명시 사전 승인 전에는 `pre-accepted`로 바꾸지
않는다. `pre-accepted` ADR 본문은 빌드 중 사용자 확인 하에 개정할 수 있고, 최종 `accepted`로
확정된 뒤에는 고쳐 쓰지 않는다.

**PRD·ADR 통합 사전 승인.** 이 단계가 받는 것은 **사전 승인**(빌드 진입 게이트)이며 최종
확정(`approved`/`accepted`)은 `$make-pr`에서 한다. ADR이 필요한 단위는 PRD를 먼저 단독 사전
승인하지 않는다. ADR을 `proposed`로 마무리한 뒤 사용자에게 PRD·ADR을 **한 번에** 사전 승인할지
묻고(대상 문서와 전환 상태 명시), 명시 사전 승인 발화를 그대로 인용해 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/approve.mjs"
--unit docs/raw/feature/<slug> --quote "<사용자 발화 verbatim>" --adr`로만 둘 다 전환한다(직접
frontmatter 편집 금지 — `harness:approve --adr`가 PRD `review`→`pre-approved`, ADR
`proposed`→`pre-accepted`를 원자적으로 함께 기록). 결정 방향을 논의한 대화는 사전 승인이 아니다.
모호하면 PRD `review`, ADR `proposed`로 둔다.

## deep-interview 설정 (개인 옵션 — 로드 시 치환된 값)

- 강제: `${user_config.deep_interview_force}` (`true` = 강제, `false` = 판단. 비어 있거나 `${…}` 문자열이 그대로 보이면 기본값 = 강제). 모델이 이 값을 바꾸거나 무시하지 않는다.
- 임계값: `${user_config.deep_interview_threshold}` (비었거나 0<값<1이 아니면 `0.2`).
- **이번 실행 오버라이드 `--deep on|off`**: 호출 인자(사용자가 붙였거나 핸드오프 선택지로 붙여 불렀을 때)에 `--deep on`/`--deep off`(`--deep=on`도 같다)가 있으면 이 작업 단위의 ADR 단계에서만 위 강제 값을 뒤집는다. 진입 즉시 `state.md` frontmatter에 `deep_interview_adr: on|off`를 쓰고 `## 단계 로그`에 한 줄 남긴다. 인자가 없으면 `state.md`에 이미 기록된 `deep_interview_adr`를, 그것도 없으면 위 강제 값을 쓴다. `on`은 강제와 같고(전역이 꺼져 있어도 승인 훅이 검사한다), `off`는 deep-interview로 들어가지 않고 남은 몇 가지만 `AskUserQuestion`으로 확인한다. PRD 단계의 `deep_interview_prd`와는 따로이고, 전역 설정은 바꾸지 않는다. 사용자의 명시 선택 없이 `off`를 쓰지 않는다(승인 훅을 피하려는 기록은 위조와 같다). 통합 사전 승인이 훅에 막히면 막힌 단계(PRD·ADR)마다 "지금 deep interview 진행 / 이 단계는 deep interview 없이 / 나중에"를 `AskUserQuestion`으로 묻고, "없이"를 고르면 이 스킬이 그 단계의 키를 쓰고 다시 승인한다 — PRD 단계가 막혔으면 여기서 `deep_interview_prd: off`를 쓴다(`$prd-helper`로 되돌아가 stage를 되감지 않는다). 정본: `${CLAUDE_PLUGIN_ROOT}/harness/protocols/deep-interview.md` §4 "실행별 오버라이드"·"막혔을 때".
- 정본 `${CLAUDE_PLUGIN_ROOT}/harness/protocols/deep-interview.md`를 읽고, 그것이 가리키는
  `${CLAUDE_PLUGIN_ROOT}/harness/vendor/omc-deep-interview/SKILL.md`를 **처음부터 끝까지** 읽어 stage `adr`로 진행한다.
  원본 문장대로 하고 요약·의역·"개선"을 하지 않는다. OMC의 `/deep-interview` 스킬을 따로 부르지 않는다(같은 원본이 번들돼 있다).
- 유효 모드가 강제일 때 사전 승인 전에 `docs/raw/<type>/<slug>/interview-adr.md`(원본 spec)가 있어야 한다. 없으면 승인 훅이 막는다.
  이미 유효한 스펙이 있으면 처음부터 다시 하지 않는다(재진입 규칙). 사전 승인이 끝나면 `.interview-adr-state.json`을 지운다(커밋하지 않는다).
- **`$one-shot` 무인 구간에서는 옵션과 관계없이 인터뷰를 돌리지 않는다**(`one-shot.md` Phase 2). 남은 모호함은 `## 열린 질문`에 둔다.
- 질문 transport는 원본대로 `AskUserQuestion`을 쓴다.

## Claude Code 실행 (선택)

ClaudeCode에서는 자기 도구로 더 자연스럽게 진행한다(공용 절차는 동일).

- 결정 선택지/제약 질문은 `AskUserQuestion`으로 제시한다.
- **PRD·ADR 통합 사전 승인 요청도 `AskUserQuestion`으로 한다.** "이 PRD와 ADR을 pre-approved/
  pre-accepted로 올릴까요? 구현까지 바로 시작할까요?"처럼 대상 문서(PRD+ADR)와 전환 상태를 명시한 질문에
  "사전 승인하고 바로 구현 / 사전 승인만 / 아직" 선택지를 준다(잠정 승인이며 최종 확정은 `$make-pr`).
  사전 승인 선택지를 고른 발화만 사전 승인이며, 그 발화를 그대로 `harness:approve --quote ... --adr`에
  넣어 PRD·ADR을 한 번에 전환한다. 선택별 다음 동작은 프로토콜 "사전 승인과 불변성" 3번.
- **통합 사전 승인 `AskUserQuestion` 바로 앞(같은 응답, 사이에 다른 도구 호출 없이)에 PRD·ADR 핵심 요약을
  본문 텍스트로 쓴다** — 화면에 요약이 먼저, 그 아래 질문이 뜬다. "정리 끝났습니다 <링크>"만 쓰고 묻지 않는다.
  항목·분량은 프로토콜 "질문 직전 승인 브리핑"을 따른다.
- 기본은 메인이 조사·작성한다(`session-start.md` "위임 비용"). 외부 조사가 실제로 필요할 때만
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

- 이 스킬의 핸드오프 질문은 **통합 사전 승인 질문이 겸한다**("사전 승인하고 바로 구현 / 사전 승인만 / 아직"). 승인 뒤 "지금 `$feature-develop`로 들어갈까요?"를 따로 묻지 않는다 — "바로 구현"이면 전환 직후 `$feature-develop`로 넘어가고, "사전 승인만"이면 전환을 기록하고 멈춘다(사용자가 방금 멈춤을 골랐으니 다시 묻지 않는다).
- **기계 대기는 예외**: 서브에이전트·`Workflow` 결과를 기다리는 중간 상태는 Working이 정답이니 질문으로 끝내지 않는다 — 사람이 행동할 지점만 질문으로 끝낸다.
- **`$design-pick` 제출 대기도 예외**: 질문이 열려 있으면 제출 알림이 막힌다. 그 스킬의 "대기 방식"을 따른다.
- **`$one-shot` 등 무인 오케스트레이터 구간에는 적용하지 않는다**(자동 체이닝; 정지 조건에서만 질문).

## Claude Code — Background 세션 result 형식 (필수)

background 세션에서 `result:` 라인을 출력할 때 — 중간 보고든 완료든 — **맨 앞에 반드시 `[adr-helper]`를 붙인다.**

- 형식: `result: [adr-helper] {한 줄 요약}`
- 예: `result: [adr-helper] ADR proposed 작성 — 선택지 3개 비교`
- agents 화면(FleetView) result 열에서 어느 단계의 세션인지 한눈에 구분하기 위함이다.
