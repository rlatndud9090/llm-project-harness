# 모델·effort 라우팅 가이드

하네스를 쓰는 세션과 그 세션이 띄우는 서브에이전트·`Workflow` 에이전트가 어떤 모델과 effort로
도는지의 단일 출처다. 세션 시작 훅, 역할 에이전트 frontmatter, `pr-self-loop` 템플릿, `lph-init`이
쓰는 기본값이 이 문서를 따른다. 값을 바꿀 때는 여기부터 고치고 나머지를 맞춘다.

이 가이드는 "어느 티어로 돌리나"만 정한다. "몇 개를 띄우나"는 `protocols/session-start.md`
"위임 비용"이 정하며 그 규율은 그대로다. 높은 티어가 fan-out을 늘릴 이유가 되지 않는다.

## 1. 세션 기본값: Opus 5.5 + high

- 메인 세션(오케스트레이터)은 Opus 5.5, effort `high`가 기본이다.
- `/lph-init`이 소비 레포 `.claude/settings.json`에 다음 두 키를 additive로 넣는다. 이미 값이
  있으면 건드리지 않는다. 넣고 싶지 않으면 `--no-model-defaults`로 끈다. 기본값은 v2.14.0을 처음
  넘어오는 실행(첫 도입 포함)에서 한 번만 채운다. 그 뒤 재실행은 빈 자리를 옵트아웃 의도로 보고
  다시 채우지 않는다. top-level `effortLevel`이 이미 있으면 effort는 넣지 않고 옮기라고 경고한다.
  ```json
  {
    "model": "opus",
    "modelSettings": { "claude-opus-5-5": { "effortLevel": "high" } }
  }
  ```
- effort를 top-level `effortLevel`이 아니라 `modelSettings`에 넣는 이유: Claude Code 문서상 사용자
  설정의 top-level `effortLevel`은 Opus 5.5 등 5.5 세대 모델에 무시되고, 모델별 값은 `modelSettings`가
  받는다. `modelSettings`의 키는 모델 ID라서 `opus` 별칭이 새 모델로 넘어가면 이 effort 항목은 더
  이상 적용되지 않는다. 그때 이 문서와 `init.mjs`의 모델 ID를 함께 올린다.
- 우선순위: 프로젝트 `.claude/settings.json`은 개인 `~/.claude/settings.json`보다 우선한다. 개인이
  다르게 쓰고 싶으면 `.claude/settings.local.json`, `--model`·`/model`, `/effort`로 덮는다. 환경변수
  `ANTHROPIC_MODEL`과 `CLAUDE_CODE_EFFORT_LEVEL`은 이 설정 전부보다 우선한다. 이 파일을 커밋하면
  팀원 각자의 개인 설정에 있던 `model`보다 이 값이 이긴다.
- 확인하지 못한 것 두 가지: 설정 범위 사이에서 `modelSettings`가 키 단위로 병합되는지 객체째
  대체되는지는 문서에서 찾지 못했다(대체라면 개인 `modelSettings`가 가려진다). Bedrock·Vertex 같은
  제공자에서는 `opus`가 제공자 고유 ID로 풀려 `claude-opus-5-5` 키가 맞지 않을 수 있다. 어느 쪽이든
  effort가 안 걸리면 `.claude/settings.local.json`이나 `/effort`로 직접 맞춘다.
- 플러그인 자체는 세션 모델·effort를 설정할 수 없다(플러그인 manifest와 SessionStart 훅에 그런
  출력이 없다). 그래서 기본값은 소비 레포 설정에, 라우팅 규칙은 세션 시작 안내와 이 문서에 둔다.

## 2. 위임 라우팅: Opus 5.5와 Sonnet 5.5만

`Agent` 위임과 `Workflow`의 `agent()`에는 `model`과 `effort`를 명시한다. 모델은 `opus`와 `sonnet`만
쓰고, `haiku`·`low`·`max`는 쓰지 않는다. 예외로 §4의 lph 역할 에이전트는 frontmatter 고정값을 쓰므로
호출 때 생략하고, 의도적으로 올릴 때만 준다(예: 계획 확정 직전 `reviewer`를 xhigh로).

| 모델 · effort | 쓰는 단계 |
| --- | --- |
| opus · `xhigh` | 적대적 검증, 최종 판정(judge), 원인을 모르는 디버깅, 되돌리기 어려운 설계 결정, 중요한 계획서 확정 |
| opus · `high` | 여러 파일에 걸친 구현, 리뷰 finder, 설계·계획·종합 |
| opus · `medium` | 범위가 정해진 구현, 코드 읽기·구조 파악, 지적별 일반 검증(대량 refute-first 검증 포함) |
| sonnet · `high` | 길거나 판단이 섞인 실행(테스트 작성, 넓은 조사·웹 리서치, schema 출력이 붙은 추론) |
| sonnet · `medium` | 명세가 분명한 기계적 작업(검색·수집, 정형 수정, 검사 실행) |

- 애매하면 한 단계 높은 쪽을 고른다.
- 적대적 검증을 xhigh로 두는 것은 결론을 내리는 판정 한 번이다. 리뷰 지적 하나하나를 반증하는 대량
  검증은 opus medium으로 돌리고, 최종 판정이나 고위험 지적만 xhigh로 올린다.
- `xhigh`는 턴이 길어진다. 품질 이득이 분명한 자리에만 쓴다. Opus 5.5 `medium`은 이전 세대 `high`와
  같거나 낫다.
- Sonnet 5.5는 `medium`에서 긴 작업을 중간에 멈추거나 검증을 건너뛸 수 있고, 검색 없이 학습 지식으로
  답하는 경향이 있다. 그래서:
  - 길거나 여러 부분으로 된 작업은 sonnet `high`로 맡기고 프롬프트에 "끝까지 완료"를 쓴다.
  - 리서치를 맡길 때는 "웹 검색으로 최신 내용을 확인하고 학습 지식에 의존하지 말 것"을 쓴다.

## 3. 중요한 계획에는 xhigh

계획서가 결과를 좌우할 때(되돌리기 어려운 데이터 계약·아키텍처·외부 노출 결정을 담은 PRD/ADR,
`deep-interview`·`ralplan`류 계획 스킬)는 계획을 확정하는 판단에 xhigh를 쓴다.

- 세션 전체를 올리지 않는다. 확정 직전 검토·비평 한 번을 `reviewer`(또는 critic) 위임에
  `effort: xhigh`로 돌리거나, 그 구간만 `/effort xhigh`로 올렸다가 되돌린다.
- 인터뷰 왕복처럼 질문을 주고받는 턴에는 xhigh가 필요 없다.

## 4. 역할 에이전트 고정값

플러그인 `agents/*.md`의 frontmatter에 아래 값을 고정한다. 세션 모델과 무관하게 이 값으로 돈다.
호출할 때 `model`·`effort`를 따로 주면 그 값이 우선한다(예: 계획 확정 검토에 `reviewer`를 xhigh로).

| 에이전트 | model | effort | 근거 |
| --- | --- | --- | --- |
| `architect` | opus | high | 설계·경계 결정 |
| `designer` | opus | high | 레이아웃 대안 설계 |
| `prd-writer` | opus | high | 계획 작성·종합 |
| `reviewer` | opus | high | PRD/ADR 리뷰 finder |
| `domain-engineer` | opus | high | 상태·계약을 건드리는 다파일 구현 |
| `ui-engineer` | opus | high | 화면·상호작용 다파일 구현 |
| `intake-helper` | opus | medium | 아이디어를 후보 단위로 정리하는 일반 종합 |
| `researcher` | sonnet | high | 넓은 조사·웹 리서치 |
| `test-engineer` | sonnet | high | 테스트 작성·검증 실행 |
| `integrator` | sonnet | high | 정합 검사·스테이징·커밋(검증 생략 방지로 high) |
| `unit-planner` | sonnet | high | 브랜치·raw 단위 자르기(판단 섞인 정형 작업) |

## 출처

- Opus 5.5 프롬프팅 가이드: https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5
- Sonnet 5.5 프롬프팅 가이드: https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-sonnet-5-5
- Claude Code 모델 설정(`model`, `modelSettings`, 우선순위, 환경변수): https://code.claude.com/docs/en/model-config
- 서브에이전트·스킬 frontmatter(`model`, `effort`): https://code.claude.com/docs/en/sub-agents
