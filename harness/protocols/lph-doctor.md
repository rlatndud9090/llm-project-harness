# LPH Doctor 프로토콜

`$lph-doctor`는 소비 프로젝트의 **하네스 정합(reconcile) 상태를 진단·복구**하는 단계다. 각
프로젝트는 마지막으로 정합한 lph 버전을 `.harness.json`의 `version`에 기록해 두는데, 플러그인이
마켓플레이스로 업데이트되면 이 값이 뒤처질 수 있다. doctor는 그 drift를 감지하고, 버전 사이에
쌓인 소비자 조치(`harness/reconcile.md`)를 제시해 프로젝트를 최신 하네스에 다시 맞춘다.

omc의 `omc-doctor`(설치 진단·복구)와 같은 자리다: **진단 → 보고 → 복구(lph-init 재실행)**.

## 언제 쓰나

- 플러그인을 갱신한 뒤(또는 갱신됐는지 모를 때) "이 프로젝트가 최신 하네스에 맞나?" 확인.
- 세션 시작 넛지("플러그인이 vX로 업데이트됐습니다…")를 봤을 때.
- 하네스가 이상하게 동작하거나, 처음 붙이는 프로젝트인지 확실치 않을 때.
- "lph 점검", "하네스 닥터", "정합 확인", "버전 맞나" 등.

## 실행

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/doctor.mjs"
```

엔진은 소비 프로젝트 루트(cwd)에서 돌며 `.harness.json`의 마지막 정합 버전과 설치된 플러그인
버전(`.claude-plugin/plugin.json`)을 비교하고, `harness/reconcile.md`에서 그 사이 구간의 조치만
골라 낸다. **항상 exit 0**이다(진단 도구지 게이트가 아니다). 첫 줄 `[lph-doctor] status=<상태>`로
결과를 준다.

## 진단 상태와 대응 (에이전트 오케스트레이션)

| status | 뜻 | 대응 |
| --- | --- | --- |
| `uninitialized` | `.harness.json` 없음/버전 없음/깨짐 — 아직 정합된 적 없음 | **`/lph-init` 실행**(먼저 `--dry-run`). 마켓플레이스 미등록이면 등록 먼저. 이게 "이전에 정합된 버전이 없으면 lph-init" 경로다. |
| `fresh` | 마지막 정합 == 설치 플러그인 | 정합됨. (선택) `/artifact-validation`으로 산출물 게이트만 재확인. |
| `behind` | 설치 플러그인이 더 최신(버전 범프) | doctor가 낸 `(배선)`/`(산출물)` 조치를 수행: **배선**은 `/lph-init` 재실행(훅 재-bake·`.harness.json` version 갱신), **산출물**은 프로젝트가 손으로 반영. 그 뒤 `/lph-doctor` 재실행이 `fresh`면 완료. |
| `ahead` | 마지막 정합 > 설치 플러그인 | 플러그인이 뒤처짐 → `/plugin marketplace update llm-project-harness` 후 재진단. |
| `undecidable` | 버전 비교 불가(플러그인 버전 못 읽음·비-numeric 태그) | 수동 확인(플러그인 설치·버전 태그). |
| `provider` | 하네스 provider 저장소에서 실행됨 | doctor는 소비 프로젝트용이다. provider는 자기 자신을 정합하지 않는다. |

**핵심 규율:** doctor는 진단만 하고, 실제 복구(특히 `/lph-init` 재실행)는 에이전트가
사용자에게 상태를 보고한 뒤 오케스트레이션한다. `(배선)` 조치는 `/lph-init`이 자동 처리하지만,
`(산출물)` 조치는 프로젝트 판단이 필요하므로 doctor가 요지만 제시하고 사람이 반영한다. 임의로
소비 프로젝트 산출물을 고치지 않는다.

## 능동 점검 — background 격리 (버전과 무관)

버전 drift와 별개로, doctor는 모든 소비자 경로에서 소비 레포 `.claude/settings.json`·
`settings.local.json`을 실제로 읽어 `worktree.bgIsolation` 값을 점검한다. `"none"`이면
background 세션 워크트리 격리가 꺼져 있다는 뜻이라 경고를 낸다(status 라인 아래 `- ⚠ …`):
그 상태에서는 Claude Code가 세션에 "work in place / EnterWorktree 건너뛰기" 지침을 주입해
kickoff이 워크트리로 격리하지 않고 주 워킹트리에서 브랜치를 만든다. 기본값(키 없음)이 `isolate`
이므로 **이 키를 제거하면** 격리가 켜진다. v2.9.0부터 `/lph-init`은 이 키를 심지 않지만, 이전에
심긴 키는 additive 병합으로 남으므로 doctor가 파일을 직접 읽어 알려 준다(reconcile v2.9.0
`(산출물)` 조치의 상시 연장).

## 능동 점검 — 지식 계층 (버전과 무관)

doctor는 모든 소비자 경로에서 `knowledgeStatus()`로 지식 계층(`docs/knowledge`) 상태를 점검해
`- 지식:` 줄로 보고한다(진단만, exit 0). 상태별 안내:

| 상태 | 안내 |
| --- | --- |
| 마커 없음 · final 단위 > 5 | `/knowledge-distill --bootstrap` — 쌓인 이력에서 소급 활성화 |
| 마커 없음 · final 단위 ≤ 5 | `knowledge.mjs seed` — 이력이 적으니 바로 시작 |
| 소급 부트스트랩 진행 중 | `knowledge.mjs bootstrap status` 확인 후 `/knowledge-distill --bootstrap`으로 재개 |
| 마커 없음 · 다른 형식 gotchas 파일(`docs/**/gotchas*.md`) | 부트스트랩 시드 소스로 흡수 가능(파일은 건드리지 않는다) |
| 마커 있음 · 기록 대기 ≥ 1 | `/knowledge-distill --consolidate` (대기 N건) |

활성화(seed·bootstrap)는 프로젝트의 옵트인이다. doctor가 임의로 `docs/knowledge`를 만들지 않는다.

## 능동 점검 — git 훅 (버전과 무관)

doctor는 모든 소비자 경로에서 git 훅이 로컬 gate 증거를 붙일 수 있는 상태인지 보고, 아니면 `- 훅:` 줄을
낸다(정상이면 줄이 없다). 이 줄이 뜨면 commit-msg 훅이 `Harness-Gate` trailer를 붙이지 못해 local-first
CI가 **매번 full로 돈다** — 검증이 빠지는 것은 아니지만 분 절감이 없다.

| 상태 | 조치 |
| --- | --- |
| `core.hooksPath`가 git 디렉터리 밖(husky·전역 훅)이고 commit-msg에 증거 단계가 없음 | `/lph-init` 출력이 알려 준 가드 블록(엔진 경로가 없으면 건너뜀)을 훅 매니저의 commit-msg에 이어 붙인다. 추적 파일이면 머신 경로가 커밋되니 가능하면 로컬 전용 설정에 둔다 |
| commit-msg 훅 없음 | `/lph-init` 재실행(`--no-git-hooks`로 뺐다면 의도된 상태) |
| commit-msg 훅이 하네스 것이 아니고 증거 단계도 없음 | `/lph-init` 출력의 가드 블록을 이어 붙인다(doctor는 훅 본문에 `gate-evidence.mjs`가 있으면 위치·marker와 무관하게 정상으로 본다) |
| 옛 버전 훅(gate-evidence 줄 없음) | `/lph-init` 재실행 |
| 훅에 구운 엔진 경로 소실(플러그인 갱신으로 옛 버전 정리) | `/lph-init` 재실행으로 훅을 다시 굽는다(그동안 훅은 fail-open으로 통과한다) |

## 능동 점검 — CI 분 낭비 (버전과 무관)

doctor는 `ci-audit.mjs`와 같은 판정으로 `.github/workflows/*.yml|yaml`를 감사해, high·medium finding이
있으면 `- CI:` 줄과 항목(최대 8개)을 낸다. 전형적인 형태는 구버전 하네스 CI(`timeout-minutes`·concurrency
없음, push 트리거), 브랜치 필터 없는 `push` 트리거, `timeout-minutes` 없는 job, 하네스 CI와 겹치는 lint·test
job, macOS·Windows 러너, 잦은 `schedule`이다.

- 구버전 하네스 CI → `/lph-init --refresh-workflow`(먼저 `--dry-run`, 절차는 `lph-init.md`의 "CI 감사와 설정").
- 커스텀 워크플로 → 제안 패치를 보여 주고 사용자 확인 후에만 편집한다(프로젝트 소유).
- 전체 목록·기계 판독: `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/ci-audit.mjs" [--json]`.

## reconcile 원장과의 관계

`harness/reconcile.md`가 버전별 소비자 조치의 단일 출처다. provider는 **매 버전 범프마다** 그
원장에 현재 버전 항목을 추가하고(조치 없으면 `- (없음)`), `harness:check`가 현재 버전 항목의
존재를 기계강제한다. doctor는 이 원장을 파싱해 `(마지막 정합, 설치 버전]` 구간만 보여 준다.

## 마지막 정합 버전은 어떻게 기록되나

`/lph-init`이 완료 시 `.harness.json`의 `version`을 현재 플러그인 버전으로 확정한다(상세는
`lph-init.md`의 "마지막 정합 버전 기록"). 즉 정합의 기록·갱신은 `/lph-init`이, 그 기록을 읽어
drift를 판정·제시하는 것은 `/lph-doctor`가 맡는다.

## 실패 모드

- **나쁨:** 버전이 뒤처졌는데 `/lph-init` 재실행 없이 배선(훅 baked 경로·CI)이 옛 버전을 가리킨 채 둔다.
- **좋음:** `behind`면 `(배선)` 조치대로 `/lph-init`을 재실행해 배선과 `.harness.json` version을 함께 올린다.

- **나쁨:** `.harness.json`이 없는 프로젝트에서 doctor 없이 배선만 손으로 만들어 정합 기록이 비게 둔다.
- **좋음:** `uninitialized`면 `/lph-init`으로 배선과 마지막 정합 버전을 함께 심는다.

- **나쁨:** `(산출물)` 조치를 에이전트가 임의로 소비 산출물에 반영해 버린다.
- **좋음:** `(산출물)`은 요지만 제시하고 프로젝트가 판단해 반영한다.

- **나쁨:** `- 훅:`·`- CI:` 줄을 무시해 CI가 PR마다 full로 돌고 분이 계속 샌다.
- **좋음:** 훅은 `/lph-init` 재실행으로, 커스텀 워크플로는 사용자 확인을 받은 패치로 고치고 `ci-audit.mjs`로 재확인한다.
