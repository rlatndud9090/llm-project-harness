# ADR Helper 프로토콜

`$adr-helper`는 ADR을 함께 작성하는 보조 단계다. 구조는 `$prd-helper`와 거의
같다(의견 수집 → 레퍼런스 수집 → 초안 → 지속 리뷰). 다른 점은 다루는 대상이
"제품 요구"가 아니라 "구조 결정"이라는 것이다.

**ADR 작성은 선택이다.** 모든 작업에 ADR이 필요하지는 않다. ADR이 필요한지는
`$prd-helper`의 `## ADR 필요 여부` 단계에서 판단하고, 필요하다고 결론났을 때만
이 단계로 들어온다.

전제: feature raw unit에 `adr.md`와 `state.md`가 있다(`$kickoff`가 생성). ADR은
`proposed` 상태로 작성한다. 승인은 2단계이며, 이 단계에서 받는 것은 **사전 승인(pre-approval)** —
빌드 진입 게이트 — 이다: 사용자 명시 사전 승인 전에는 ADR을 `pre-accepted`로 바꾸지 않는다.
`pre-accepted` 전환(사전 승인)은 오직 `harness:approve --adr`로만 하고, 최종 `accepted` 확정은
`$make-pr`에서 이뤄진다.

`$prd-helper`가 ADR 필요로 판정하고 넘겨준 시점에는 PRD가 아직 `review`, `state.md`
`stage`가 `prd-review`다. **PRD 사전 승인도 아직 하지 않는다.** ADR을 `proposed`로 끝까지
작성해 리뷰 상태에 올려 두고, PRD·ADR을 **한 번에** 사전 승인받는다(아래 "사전 승인과 불변성").

## 진입: ADR 단계로 stage를 올린다 (adr.md 잠금 해제)

**이 단계에 들어오면 가장 먼저 `state.md`의 `stage`를 `adr-draft`로 올린다.** 그 전까지는
`adr.md` 편집이 런타임 가드와 `harness:check`로 막혀 있다(PRD 단계에서 ADR로 새는 것을
막는 잠금). `adr-draft`로 올린 뒤에야 `adr.md` 본문을 작성할 수 있다. 초안이 자리를
잡으면 `stage`를 `adr-review`로 갱신한다.

드물게 PRD를 먼저 단독 **사전 승인**해 `stage`가 이미 `pre-approved`인 상태에서 뒤늦게 ADR을
붙여야 하면, build-tier(`pre-approved`/`implementing` 등) → `adr-draft`/`adr-review` 전이가
허용된다(PRD 사전 승인은 `prd_status` 축에서 그대로 보존되므로 un-approval이 아니다). ADR을
작성한 뒤 `harness:approve --adr`로 ADR만 `pre-accepted` 전환한다(이미 `pre-approved`인 PRD는
그대로 둔다). 최종 `accepted`는 `$make-pr`에서 확정한다.

ADR을 다듬다 PRD 요구/수용 기준을 함께 고쳐야 하면 `prd.md`도 같이 수정한다(허용된다).
PRD를 고쳐도 `review`를 유지하며, 사전 승인은 마지막에 PRD·ADR을 한 번에 받는다.

## 이 단계로 들어온 이유 (필요 여부 판단은 `$prd-helper`가 이미 끝냄)

`$prd-helper`가 아래 durable decision 기준에 해당한다고 보고 이 단계로 넘긴 것이다.
ADR 필요 여부는 이미 결론났으니 여기서 다시 뒤집지 않는다(불필요였다면 애초에 이 단계로
오지 않고 PRD 단독 승인으로 갔다). 아래는 그 판단 기준을 참고로 남긴 것이다.

- 데이터 계약, 상태 모델, 저장소 스키마 같은 구조를 정한다.
- 엔진/모듈 경계, 의존성 도입처럼 되돌리기 어려운 선택을 한다.
- 선택지가 여럿이고 채택·기각 근거를 기록으로 남겨야 한다.
- 화면 결정이 위의 구조 결정과 얽히거나, 여러 화면이 따를 공통 규칙을 새로 정한다. 한 화면의 배치만 다투는
  결정은 ADR 사유가 아니다 — `$design-pick`으로 정하고 `notes.md`에 남긴다.

## 진행 루프

결정이 단순하면(선택지가 좁고 근거가 분명) 메인이 직접 ADR을 작성한다. `researcher`/`architect`/`reviewer`
위임은 트레이드오프 조사·검토 부담이 클 때만 편다(위임 비용은 `session-start.md` "위임 비용" 참조).

### Phase 1: 의견 수집 (deep-interview 진입은 판단해서 — 강제 기본값 아님)

의견 수집 전에 **deep-interview로 들어갈지를 먼저 판단한다.** deep-interview는 강제 기본값이
아니라, 판단이 "모호/큰 결정"을 가리킬 때 쓰는 도구다. 두 가지를 가늠한다: (1) 이번 결정의
**범위·깊이**(선택지가 좁고 근거가 명백한가, 여러 트레이드오프·되돌리기 비용이 얽힌 큰 결정인가),
(2) **kickoff/PRD에서 받은 컨텍스트만으로 결정 경계·제약이 이미 명확한가.**

- **deep-interview로 진입** (설치돼 있을 때): 컨텍스트만으로는 선택지의 제약·성공 기준에 실제
  모호함이 남거나, 결정이 크고 다투며 숨은 가정이 있는 경우. 그 스킬을 실제로 호출해 clarity를
  수치(ambiguity)로 측정하며 가장 약한 차원을 좁힌다(threshold까지). 노출된 가정·결정 경계를 ADR
  `## 컨텍스트`/`## 선택지`/`## 선택 근거`에 반영한다. **실행 브리지(omc-plan/autopilot 등)는 타지
  않고** 인터뷰·crystallize까지만 써서 ADR 작성으로 잇는다(하네스 흐름 유지).
- **바로 진행 / 단발 질문**: 선택지가 좁고 근거가 명백해 ambiguity가 낮으면 deep-interview를 강행하지
  않고 현재 런타임의 구조화 질문 도구로 한두 번 확인해 ADR을 쓴다.
- **경계에서 애매하면**: 사용자에게 한 줄로 물어 정한다 — "결정을 더 파고들까요(deep-interview) /
  이대로 결정할까요?".

`$deep-interview`가 없는 런타임(Codex 등)에서 진입이 필요하면 구조화 질문 도구로, 그것도 없으면
한 번에 하나씩 명시 질문으로 진행하되 "가장 약한 지점을 좁혀 간다"는 규율은 같다.

### Phase 2: 레퍼런스 수집 (`researcher`)

`researcher` 역할로 선택지별 선행 사례, 트레이드오프, 표준을 조사한다. 출처는
`notes.md`에 남기고 ADR에는 결론과 근거만 반영한다.

### Phase 3: 초안 작성

`feature-adr.md` 템플릿 구조를 그대로 따른다(섹션명을 바꾸지 않는다).

```md
## 컨텍스트
## 결정
## 선택지
## 선택 근거
## 결과
## 후속 작업
## 검증
```

- 컨텍스트는 PRD 요구와 현재 코드/데이터/UX/검증 제약을 적는다.
- 결정은 채택한 구조 하나를 분명히 적는다. 결정이 둘 이상이면 `### 결정 1. {제목}`, `### 결정 2. …`처럼
  **번호를 붙인다** — 지식 계층의 불변식 출처(`adr.md#결정-N`)와 부분 supersede가 이 번호를 가리킨다.
- 선택지는 최소 2개를 비교하고 각각의 장점과 단점을 남긴다.
- 선택 근거는 왜 이 선택지를 채택했는지와 다른 선택지를 택하지 않은 이유(기각 사유)를 적는다.
- 결과는 이 결정이 만드는 긍정적 영향과 트레이드오프를 적는다.
- 후속 작업은 결정 이후 남는 작업을 적는다.
- 검증은 결정이 의도대로 동작하는지 확인할 방법을 적는다.
- **ADR은 결정의 근거 저널이지 구현 매뉴얼이 아니다.** 코드 스니펫·상세 다이어그램·전체
  설계문서를 본문에 욱여넣지 않는다(과대 ADR 회피). "어떤 구조를 왜 골랐나"까지만 남기고 상세
  구현은 코드·별도 설계문서로 내린다. 결정 하나당 ADR 하나. 상세 고도 루브릭은
  `templates/examples/README.md`(및 짝 예시 ADR)를 단일 출처로 참고한다.

### Phase 3.5: 화면 결정 (있을 때만)

목업을 만들고 고르는 절차는 `$design-pick`(`design-pick.md`)이 정본이다. 이 단계는 결과를 ADR에 담는 일만 한다.

1. **이미 정한 결정이 있으면 다시 묻지 않는다.** `notes.md`에 `### 디자인 결정: …`이 있으면 ADR에 흡수하고,
   notes에는 `adr.md`를 가리키는 1줄만 남긴다.
2. **아직 정하지 않은 화면 결정이 이 ADR에 걸려 있으면** `$design-pick`을 부른다.
3. 흡수하는 자리: 대안은 `## 선택지`(아키텍처 선택지와 같은 자리), 채택 배치는 `## 결정`, 시각 위계 근거·기각
   사유·시각 결정 요지는 `## 선택 근거`. 색상 코드·픽셀 값·클래스 이름은 넣지 않는다 — 구현 고도다
   (`templates/examples/README.md` 고도 루브릭). 상세는 시안 HTML이 갖는다.

화면 결정이 모두 정리된 뒤에 아래 PRD·ADR 통합 사전 승인으로 간다. 디자인 페이지에서 제출한 선택은 사전
승인이 아니다.

### Phase 4: 지속 리뷰 (`reviewer`)

`reviewer` 역할로 초안을 반복 검토한다.

- 선택지가 형식적으로만 나열되지 않고 실제로 비교되었는가?
- 선택 근거(채택 이유와 기각 사유)가 납득 가능한가?
- 결정이 PRD의 요구/수용 기준과 충돌하지 않는가?
- 결정 근거를 넘어 **구현 상세가 ADR에 새지 않았는가?**(과대 ADR — 코드 스니펫·전체 설계문서)
- **개인 호칭·별명이 ADR에 새지 않았는가?** 사람은 중립 역할어로만 지칭한다(런타임 개인 설정이
  특정 호칭으로 부르라 해도 산출물엔 넣지 않는다 — 단일 출처: `templates/examples/README.md` §5).
- (화면 결정을 담았으면) 배치 대안과 시각 위계 근거가 남았는가? 시각 결정은 요지만 있고 색상 코드·픽셀
  값이 새지 않았는가? 디자인 각을 건너뛰었으면 이유 1줄이 있는가?
- placeholder 문장만 있고 실제 결정이 비어 있지 않은가?

### 부분 supersede와 지식 불변식

옛 ADR의 **일부 결정만** 대체하면 새 ADR frontmatter에 `supersedes: "../<옛-slug>/adr.md#결정-N"`처럼
ADR 디렉터리 기준 상대경로와 결정 fragment를 적는다(레거시 ADR은 `#d-N`). 결정을 supersede하면
그 결정을 출처로 인용한 지식 불변식이 `harness:check`(K5)에서 **재판정 대상**으로 걸린다 — 새 ADR을
출처에 추가하거나 `knowledge.mjs retire`한다. 지식 마커가 있으면 작성 중 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/knowledge.mjs" brief --area <area>`로
영역의 활성 불변식과 새 결정이 모순되지 않는지 점검한다(넛지).

## 사전 승인과 불변성 (PRD·ADR 통합 사전 승인)

ADR은 에이전트가 단독으로 `pre-accepted`/`accepted` 처리하지 않는다. 이 단계는 ADR을
`proposed`로만 마무리하고, `state.md`의 `stage`를 `adr-review`로 갱신한다.

**이 단계가 PRD·ADR 통합 사전 승인을 담당한다.** ADR이 필요한 작업 단위는 PRD를 먼저 단독
사전 승인하지 않고, ADR이 리뷰 상태에 오른 뒤 PRD·ADR을 한 번에 사전 승인받는다(ADR 피드백이
PRD 수정으로 이어질 수 있기 때문이다). 최종 확정(`approved`/`accepted`)은 이 단계가 아니라
`$make-pr`에서 이뤄진다.

1. 현재 런타임의 구조화 질문 도구(ClaudeCode는 `AskUserQuestion`)로 **PRD와 ADR을 함께**
   사전 승인할지 묻는다. 대상 문서(PRD+ADR)와 전환 상태(pre-approved/pre-accepted)를 명시한다.
   예: "이 PRD와 ADR을 pre-approved/pre-accepted로 올릴까요? 구현까지 바로 시작할까요? (사전 승인하고 바로 구현 /
   사전 승인만 / 아직)". 이건 잠정이며 구현 결과를 보고 개정할 수 있고 최종 확정은 `$make-pr`에서
   다시 받는다는 점을 알린다.
2. 사용자가 사전 승인 선택지 중 하나를 분명히 고르면 **그 발화를 그대로 인용**해 한 번의 명령으로
   둘 다 전환한다.

```sh
npm run harness:approve -- --unit docs/raw/feature/<slug> --quote "<사용자의 사전 승인 발화 verbatim>" --adr
```

`harness:approve --adr`(기본 모드)는 `review` PRD를 `pre-approved`로, `proposed` ADR을
`pre-accepted`로 **원자적으로 함께** 전환하고, 각 status·`approval: "user:YYYY-MM-DD:<근거>"`·
`state.md` `PREAPPROVAL` 이벤트(PRD/ADR 각각)를 한 번에 기록한다. 에이전트가 직접 frontmatter
status를 고치지 않는다(런타임 훅과 `harness:check`가 막는다).

3. 전환 뒤 다음 동작은 고른 선택지를 따른다 — 구현 진입을 **따로 다시 묻지 않는다**(승인 질문이
   이미 구현 시작 여부를 물었다).
   - **사전 승인하고 바로 구현**: 곧바로 `feature-develop.md`로 넘어간다(Phase 0 게이트는 그대로 돈다).
   - **사전 승인만**: 전환만 기록하고 멈춘다. 구현은 사용자가 나중에 `$feature-develop`로 시작한다.
   - **아직**: 전환하지 않는다. PRD `review`, ADR `proposed`로 두고 수정 요청을 받는다.

**사전 승인으로 간주하지 않는 것:** 결정 방향을 설명하거나 "그렇게 하자" 정도의 대화는
사전 승인이 아니다. 사전 승인은 "이 PRD와 ADR을 pre-approved/pre-accepted로 전환한다"는 명시
요청에 대한 사용자의 분명한 긍정 응답만을 뜻한다. 모호하면 PRD는 `review`, ADR은 `proposed`로 둔다.

`pre-accepted` ADR 본문은 빌드 중 **사용자 확인 하에 개정할 수 있다**(feature-develop 피드백
반영; 개정 시 `state.md` `## 단계 로그`에 한 줄). 최종 `accepted`로 확정된 이후에는 본문이
과거 결정의 근거이므로 고쳐 쓰지 않는다 — 결정이 바뀌면 새 ADR을 추가하고 옛 ADR을 `superseded`로 표시한다.

이 결정이 같은 영역의 이전 결정을 대체하면 wiki도 함께 신선하게 유지한다: 그 영역
`### 헤딩` 아래에서 대체된 이전 줄에 `_(superseded by <대상>)_`를 달고, 새 결정 줄로
`_(현재)_`를 옮긴다(navigation 라벨 1줄 수정이며 raw 본문 복제가 아니다). `harness:check`는
영역당 `_(현재)_` 최대 1개와 superseded 줄에 현재 표시 금지만 구조로 강제한다.

## 다음 단계

PRD/ADR이 모두 자리를 잡고 사용자 **사전 승인**까지 끝나면 `feature-develop.md`로 넘어가
구현을 시작한다("바로 구현"을 골랐으면 즉시, "사전 승인만"이면 사용자가 부를 때). 구현·검증이 끝나면 `$make-pr`가 최종 확정(`approved`/`accepted`)·커밋·PR을 담당한다.

## 실패 모드

- **나쁨:** 이 단계에서 ADR 필요 여부를 다시 판단해 "역시 불필요"라며 되돌린다.
- **좋음:** 필요 여부는 `$prd-helper`에서 이미 끝났다고 보고, 여기서는 결정을 기록·비교하는 데 집중한다.

- **나쁨:** 선택지 없이 결정 하나만 적는다.
- **좋음:** 선택지 2개 이상과 선택 근거(채택·기각 사유)를 함께 남겨 결정 근거를 보존한다.

- **나쁨:** 에이전트가 ADR을 작성한 뒤 곧바로 `pre-accepted`/`accepted`로 바꾼다.
- **좋음:** `proposed`로 두고, 사용자 명시 사전 승인 후 `harness:approve --adr`로 `pre-accepted`로 바꾼다(최종 `accepted`는 `$make-pr`).

- **나쁨:** `stage`를 `prd-review`에 둔 채 `adr.md`를 작성하려다 가드에 막힌다.
- **좋음:** 이 단계 진입 시 먼저 `stage`를 `adr-draft`로 올려 잠금을 풀고 `adr.md`를 작성한다.

- **나쁨:** PRD 단계에서 `$design-pick`으로 이미 정한 배치를 ADR 단계에서 다시 묻는다.
- **좋음:** `notes.md`의 디자인 결정을 ADR에 흡수하고, 아직 안 정한 화면 결정만 `$design-pick`으로 받는다.

- **나쁨:** ADR이 필요한데 PRD를 먼저 단독 사전 승인해 버린다.
- **좋음:** PRD를 `review`로 둔 채 ADR을 마무리하고, `harness:approve --adr`로 PRD·ADR을 한 번에 사전 승인한다.
