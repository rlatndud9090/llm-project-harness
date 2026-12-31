# Deep Interview 프로토콜 (번들 원본 + 하네스 치환 목록)

`$prd-helper`와 `$adr-helper`의 Phase 1(의견 수집)이 쓰는 인터뷰다. 인터뷰 본문은 하네스가 새로 쓴 것이
아니라 oh-my-claudecode `deep-interview` 스킬 원본을 **바이트 그대로** 번들한 것이다:

- 원본: `${CLAUDE_PLUGIN_ROOT}/harness/vendor/omc-deep-interview/`
  (`SKILL.md`, `reference.md`, `spec-template.md`, `examples.md`, `LICENSE` — MIT, 출처·버전·sha256은
  같은 폴더 `provenance.json`)
- 이 파일: 원본을 하네스 안에서 돌릴 때 **OMC 전용 배관만** 바꾸는 치환 목록.

OMC가 설치돼 있든 없든 같은 번들 원본을 쓴다(경로가 하나라 환경마다 엄격도가 달라지지 않는다).

## 0. 우선순위 규칙 (먼저 읽는다)

1. **번들 원본이 인터뷰의 정본이다.** 질문 생성, 가장 약한 차원 겨냥, Round 0 토폴로지 확인, 모호도
   채점 프롬프트와 가중치·산식, 온톨로지 추출·안정도, 진행 보고 표, 도전 모드(Contrarian/Simplifier/
   Ontologist), 라운드 한도(soft 10 / hard 20 / 조기 종료는 Round 3부터), 스펙 섹션 구성은 원본 문장대로
   따른다. **요약·의역·생략·"개선"을 하지 않는다.** 원본을 읽을 때도 발췌가 아니라 파일 전체를 읽는다.
2. **아래 §2 치환 목록에 있는 지점만** 원본 대신 이 파일을 따른다. 목록에 없는 문장은 원본이 이긴다.
3. 원본과 이 파일이 충돌하는데 §2에 없으면, 원본을 따르고 그 충돌을 사용자에게 알린다(이 파일을
   임의로 확장 해석하지 않는다).

## 1. 진입

호출자(`$prd-helper`/`$adr-helper`)가 넘기는 것:

- **stage**: `prd` 또는 `adr`
- **unit**: 작업 단위 raw 경로 `docs/raw/<type>/<slug>/`
- **threshold**: 개인 옵션 `deep_interview_threshold`의 값(호출자 어댑터가 치환된 값을 알려 준다)

호출자는 이 단계의 **유효 모드**(§4 "실행별 오버라이드")가 강제이거나, 판단 모드에서 진입하기로 했을 때만 이 인터뷰로
들어온다. 유효 모드가 `off`면 들어오지 않는다.

진입하면 `${CLAUDE_PLUGIN_ROOT}/harness/vendor/omc-deep-interview/SKILL.md`를 처음부터 끝까지 읽고
그 Phase 0부터 진행한다. `reference.md`·`spec-template.md`·`examples.md`는 원본이 지시하는 시점(첫 질문 전,
Round 4 전, 스펙 작성 전)에 읽는다.

**재진입.** 같은 stage의 `interview-<stage>.md`가 이미 있고 §4 구조 검사를 통과하면 Round 0부터 다시 시작하지
않는다. `state.md` stage에 맞춰 PRD/ADR 작성·리뷰·승인으로 이어 간다. 사용자가 더 파고들자고 하거나 요구가 크게
바뀌었을 때만 원본의 "Refine further"(Phase 2 복귀)로 이어 간다. 이때 상태 파일(S6)이 남아 있으면 그것으로
재개한다.

**`$one-shot` 무인 구간에서는 진입하지 않는다.** 옵션이 강제여도 같다(물을 사람이 없다 — `one-shot.md` Phase 2).

## 2. 치환 목록 S1~S11 (이 목록만 원본을 덮는다)

| # | 원본 지점 | 하네스에서 하는 것 |
|---|---|---|
| S1 | `Native Plugin Invocation Guard (Issue #3030)` | 해당 없음. 번들 원본은 OMC 렌더 셋업 없이 이 프로토콜로만 진입한다. |
| S2 | Phase 0 임계값 해석(`omc.deepInterview.ambiguityThreshold`를 settings에서 읽음) | `<resolvedThreshold>` = 호출자가 넘긴 개인 옵션 `deep_interview_threshold` 값. 값이 비었거나 0.1 이상 1 미만의 수가 아니면 원본 기본값 `0.2`(하한 0.1은 원본의 "모든 차원 0.9+" 빠른 종료가 PASSED로 기록될 수 있게 하는 값이다). `<resolvedThresholdSource>` = 옵션 값을 썼으면 `plugin option deep_interview_threshold`, 아니면 `default`. 첫 줄 표지(`Deep Interview threshold: …`)와 이후 대입·기록 의무는 원본 그대로. |
| S3 | `{{ARGUMENTS}}` / "user's idea" (Phase 1 step 1, 마지막 줄 `Task:`) | stage `prd`: kickoff·next-feature에서 받은 이 작업 단위의 목표와 사용자 발화, `docs/raw/<type>/<slug>/` 의 기존 내용. stage `adr`: 사전 승인 전 `prd.md` 전체, 특히 `## ADR 필요 여부`에 적힌 결정 항목과 `interview-prd.md`(있으면). |
| S4 | brownfield 판정·탐색의 `explore` 에이전트 (`Task(subagent_type="oh-my-claudecode:explore", model="haiku")`, reference.md Frontier의 `explore` subagent) | Claude Code 내장 `Explore` 서브에이전트. 범위가 작으면 직접 읽기. "코드베이스 사실은 사용자에게 묻기 전에 먼저 찾고, 질문에 근거 경로를 인용한다"는 원본 규율은 그대로. |
| S5 | Phase 1 step 3 `.omc/specs/deep-*.md`, `.omc/plans/*.md` 조회 | `.omc/specs`·`.omc/plans`가 실제로 있으면 원본대로 glob해 관련 1-3개를 읽는다(의무 수준 그대로). 그 위에 같은 목적(이미 결정된 사실을 다시 묻지 않기)으로 이 작업 단위의 `notes.md`, 기존 `interview-prd.md`(prd 재진입이나 adr stage), 관련 `docs/wiki/` 영역 계보, 지식 마커가 있으면 `knowledge.mjs brief --area <area>`를 더 읽는다. |
| S6 | `state_write`/`state_read`(mode `deep-interview`), `.omc/state/` | 원본과 **같은 JSON 스키마**의 상태를 `docs/raw/<type>/<slug>/.interview-<stage>-state.json`에 Write로 저장·갱신한다(원본이 `state_write`를 부르는 모든 시점). 재개는 이 파일에서 마지막 완료 라운드부터. 스펙을 쓰면 원본처럼 `active:false`, `current_phase:"pending_approval"`로 표시만 하고(Refine further 재개용), 원본의 실행 핸드오프에 해당하는 사전 승인이 끝나면 지운다. **커밋하지 않는다** — `$make-pr`·커밋 단계에서 남아 있으면 지운다. |
| S7 | Phase 4 / spec-template step 2 스펙 경로 `.omc/specs/deep-interview-{slug}.md` | stage `prd` → `docs/raw/<type>/<slug>/interview-prd.md`, stage `adr` → `docs/raw/<type>/<slug>/interview-adr.md`. 원본의 메타데이터 블록과 스펙 섹션을 헤딩·라벨 그대로(`## Metadata`, `- Rounds:`, `- Final Ambiguity Score:`, `- Threshold:`, `- Status:`, `## Interview Transcript`의 `### Round N` 등) 쓴다. 승인 훅이 이 라벨을 읽는다. `- Rounds:`는 원본 state의 `rounds`처럼 채점한 라운드(Round 1부터)의 수이고, Round 0 토폴로지 확인은 세지 않는다(원본도 topology를 rounds와 따로 저장한다). |
| S8 | Phase 5 Execution Bridge 전체(omc-plan/autopilot/ralph/team 선택지, `Skill()` 호출, reference.md의 Phase 5 Rationale·Autopilot/Ralplan 연동·승인 파이프라인), `--autoresearch` 모드 | 해당 없음. 스펙을 쓰면 실행 선택지를 띄우지 않고 호출자 단계로 돌아간다(§3). 원본의 "Refine further"(Phase 2로 복귀)는 사용자가 더 파고들자고 하면 그대로 쓴다. 원본 Execution_Policy의 "execution 전 명시 승인"은 하네스의 사전 승인 게이트(`harness:approve`)가 맡는다. |
| S9 | `<Do_Not_Use_When>`의 진입 거부 항목(구체적 요청이면 바로 실행 / 브레인스토밍은 omc-plan / 빠른 수정·단일 변경은 executor·ralph / PRD가 있고 실행 요청이면 실행 스킬) | 진입 여부는 호출자가 정한다. 강제 모드(§4)에서는 이 항목들로 진입을 거부하지 않고, 이미 명확한 작업은 원본의 "All dimensions at 0.9+ → 스펙 생성으로 건너뜀" 규칙이 짧게 끝낸다. 꺼짐 모드에서는 호출자의 Phase 1 판단이 이 항목들을 대신한다. "just do it / skip" 항목은 원본대로 두되, 강제 모드에서 Round 3 전에 끝내면 승인 훅이 막는다는 점을 사용자에게 알린다. |
| S10 | 언어 | 질문·진행 보고·스펙 본문은 사용자와 대화하는 언어(기본 한국어)로 쓴다. 단 원본 표지·헤딩·메타데이터 라벨(S2 첫 줄, `Round {n} \| …` 머리, `## Metadata`의 영어 라벨, 스펙 섹션 헤딩)은 원문 그대로 둔다. |
| S11 | 채점·스펙 생성 모델(원본 "use opus model, temperature 0.1") | 원본대로 opus가 한다. 세션 모델이 opus가 아니면 채점과 스펙 생성을 opus 서브에이전트에 원본 프롬프트 그대로 맡긴다. Claude Code에서는 temperature를 지정할 수 없다. |

목록에 없는 원본 항목 — 예: spec-template step 0(company-context, 설정이 없으면 건너뜀)과 step 3(quality
gates, 설정 항목이 없으면 섹션째 생략), `--frontier`(사용자가 명시로 원할 때만) — 은 원본 조건 그대로 동작한다.

## 3. 호출자로 돌아간 뒤 (스펙 → PRD/ADR)

- stage `prd`: 항목별로 옮긴다. 고유명사·구현 누수는 PRD 고도 루브릭대로 소거한다(스펙은 원문 기록으로 남는다).
  - Goal → `## 목표`
  - Non-Goals → `## 비목표`
  - Constraints → `## 요구사항`(제약·비기능 항목), 범위 제외라면 `## 비목표`
  - Acceptance Criteria → `## 수용 기준`
  - Assumptions Exposed & Resolved 중 미결 항목 → `## 열린 질문`
  - Topology의 deferred 컴포넌트 → `## 비목표` 또는 `## 열린 질문`
- stage `adr`: 노출된 가정·결정 경계·Constraints를 ADR `## 컨텍스트` / `## 선택지` / `## 선택 근거`에
  반영한다.
- 스펙 파일(`interview-<stage>.md`)은 작업 단위의 원문 기록으로 남기고 PRD/ADR과 함께 커밋한다.

## 4. 강제 모드와 개인 옵션

플러그인 `userConfig`(사용자별, `/config`의 lph 항목에서 바꾼다):

| 옵션 | 기본값 | 뜻 |
|---|---|---|
| `deep_interview_force` | `true` | 켜짐: `$prd-helper`·`$adr-helper` Phase 1은 **항상** 이 인터뷰로 진행한다(진입 판단 생략). 꺼짐: 예전처럼 범위·명확도를 보고 진입할지 판단하고, 진입하면 이 인터뷰를 쓴다. |
| `deep_interview_threshold` | `0.2` | 원본의 모호도 임계값(S2). |

### 실행별 오버라이드 (`--deep on|off`)

전역 옵션을 바꾸지 않고, **이 작업 단위의 한 단계**에서만 강제 여부를 뒤집는다.

- **인자**: `$prd-helper --deep on|off`, `$adr-helper --deep on|off`(`--deep=on`도 같다). 사용자가 직접 붙이거나,
  핸드오프 질문에서 "현재 전역 옵션의 반대" 선택지를 고르면 호출자가 붙여 부른다(아래 "핸드오프 선택지").
- **유효 모드** (단계마다 하나):
  - `on` → 강제와 같다. 판단 없이 이 인터뷰를 진행하고, 승인 훅이 `interview-<stage>.md`를 검사한다(전역이 꺼져 있어도).
  - `off` → 이 인터뷰로 들어가지 않는다. 호출자 Phase 1의 "좁고 명확" 경로처럼 남은 몇 가지만 구조화 질문으로
    확인하고 문서를 쓴다. 승인 훅은 이 단계의 스펙을 요구하지 않는다.
  - 인자도 기록도 없음 → 전역 옵션(`deep_interview_force`)대로다.
- **기록**: 인자를 받으면 진입 즉시 `state.md` frontmatter에 그 단계의 키 하나만 쓴다 — stage `prd`는
  `deep_interview_prd: on|off`, stage `adr`은 `deep_interview_adr: on|off`. 같은 때 `## 단계 로그`에
  `- YYYY-MM-DD <stage>: deep-interview <on|off> (이번 실행 오버라이드, 전역 <true|false>)` 한 줄을 남긴다.
  승인 훅은 승인 명령만 보므로 이 기록으로 사용자의 선택을 안다.
- **범위**: 그 작업 단위의 그 단계 하나다. 전역 옵션, 다른 단계(PRD의 `off`는 ADR에 번지지 않는다), 다른 작업 단위에는
  영향이 없다. 같은 단계를 다시 이어 갈 때(재진입·새 세션) 인자가 없으면 기록된 선택을 그대로 쓴다. 바꾸려면 인자를
  다시 준다(새 값으로 덮어쓰고 로그를 한 줄 더 남긴다).
- **누가 쓰나**: 사용자의 명시 선택(호출 인자, 핸드오프 선택지, 아래 "막혔을 때" 질문의 답)이 있을 때만 쓴다. 승인
  훅에 막혔다고 모델이 묻지 않고 `off`를 써 넣는 것은 승인 인용 위조(D-17)와 같다.
- **막혔을 때**: 사전 승인이 훅에 막히면 막힌 단계마다 사용자에게 구조화 질문으로 묻는다 — "지금 deep interview
  진행 / 이 단계는 deep interview 없이 / 나중에". "없이"를 고르면 그 답이 명시 선택이다. **지금 실행 중인 스킬이** 막힌
  단계의 키(`deep_interview_<막힌 stage>: off`)와 단계 로그 한 줄을 쓰고 같은 승인 발화로 다시 승인을 시도한다. 그래서
  `$adr-helper`의 통합 사전 승인(`--adr`)에서 PRD 단계가 막히면 `$adr-helper`가 `deep_interview_prd`를 쓴다 —
  `$prd-helper`로 되돌아가 `stage`를 되감지 않는다. 이 경우만이 다른 단계의 키를 쓰는 예외다.
- **`$one-shot`**: 무인 구간은 원래 인터뷰를 돌리지 않으므로 인자를 무시하고 키도 쓰지 않는다.

**핸드오프 선택지.** 다음 단계로 `$prd-helper`(kickoff 뒤)나 `$adr-helper`(PRD에서 ADR 필요 판정 뒤)를 부를지 묻는
질문에는, 기본 진행 선택지 바로 아래에 **전역 옵션의 반대 모드로 진행**하는 선택지를 함께 둔다. 기본 선택지는 인자
없이 부르고, 반대 선택지는 `--deep`을 붙여 부른다.

| 전역 `deep_interview_force` | 반대 선택지 라벨(예) | 부르는 방법 |
|---|---|---|
| 켜짐(`true`, 기본) | "PRD 작성 진행 (deep interview 없이)" | `$prd-helper --deep off` |
| 꺼짐(`false`) | "PRD 작성 진행 (deep interview로)" | `$prd-helper --deep on` |

ADR 핸드오프도 같다(`$adr-helper --deep off|on`). 반대 선택지는 **현재 전역 값의 반대 하나만** 둔다(같은 모드를
두 번 보이지 않는다).

강제 모드의 기계 장치 — PreToolUse 훅 `scripts/harness/claude-interview-guard.mjs`:

- 사전 승인 명령(`harness:approve`/`approve.mjs`를 실제로 실행하는 명령, `--final` 아님)을 가로챈다. 이 명령이
  실제로 전환하는 문서 가운데 **유효 모드가 강제인 단계**(그 단계의 `state.md` 오버라이드, 없으면 전역 옵션)의 스펙만
  검사한다 — PRD가 아직 `review`면 `interview-prd.md`, `--adr`이고 ADR이 아직
  `proposed`면 `interview-adr.md`(이미 사전 승인된 PRD에 나중에 ADR만 붙이는 경우는 `interview-adr.md`만).
  스펙이 없거나 그 `## Metadata`가 아래를 만족하지 않으면 막는다:
  - `Rounds`가 1 이상의 정수이고, `## Interview Transcript`의 `### Round N` 헤딩 수가 그 이상이다.
  - `Threshold`가 설정 임계값 이하다(임계값을 느슨하게 적어 통과시키지 못한다).
  - `Status: PASSED`면 `Final Ambiguity Score` ≤ `Threshold`.
  - `Status: BELOW_THRESHOLD_EARLY_EXIT`면 `Rounds` ≥ 3(원본의 조기 종료 하한).
  - 채워지지 않은 템플릿 자리표시자(`{…}`)가 없다.
- 면제: `--transport one-shot`(사용자가 전 과정을 무인 위임한 `$one-shot` — 물을 사람이 없다). 이 transport는
  실제 `$one-shot` 호출 안에서만 쓴다. 훅을 넘기려고 붙이는 것은 승인 위조(D-17)와 같다. 그 밖의 면제: `--final`
  (사전 승인 때 이미 검사했다), 유효 모드가 강제가 아닌 단계(옵션이 꺼진 사용자, 또는 그 단계에 `off` 오버라이드),
  작업 단위 맥락이 아닌 곳(fail-open).
- 훅이 보는 것은 **구조**뿐이다. 질문의 질·채점의 정직성은 모델 몫이다(D-15/D-23). 스펙을 손으로 지어내는
  위조는 승인 인용 위조(D-17)와 같은 잔여 위험으로 둔다.
- 옵션은 개인 설정이라 CI의 `harness:check`는 이 기록을 강제하지 않는다.
