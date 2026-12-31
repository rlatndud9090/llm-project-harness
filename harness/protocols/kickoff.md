# Kickoff 프로토콜

`$kickoff`는 확정된 작업 단위의 초기세팅 단계다. 브랜치와 raw path를 1:1로
맞추고 PRD/ADR/notes 템플릿 골격을 생성한다.

이 단계는 독립 진입점이다. 작업 단위를 이미 정했다면 `$next-feature`를 건너뛰고
바로 `$kickoff`로 들어와도 된다. 무엇을 할지 아직 모르면 먼저 `$next-feature`로
후보를 추천받는다.

## 목적

- branch 이름과 raw path를 1:1로 맞춘다.
- 작업 시작 시 PRD/ADR/notes의 위치를 고정한다.
- 이후 wiki ingest, artifact check, commit trailer가 같은 work unit id를 가리키게 만든다.

## 브랜치 규칙

```txt
feature/<kebab-case-purpose>
bugfix/<kebab-case-purpose>
chore/<kebab-case-purpose>
```

좋은 예:

```txt
feature/main-layout
feature/data-contract
feature/share-result
bugfix/session-restore
chore/intake-helper-harness
```

나쁜 예:

```txt
feature/update
feature/misc
bugfix/fix
chore/work
```

## 명령

현재 브랜치가 유효하면 type과 slug를 추론한다.

```sh
npm run harness:kickoff -- --title "데이터 계약"
```

브랜치명으로 유형·slug 추론이 어려우면 명시한다(격리한 워크트리 브랜치가 `<type>/<slug>`와
다른 경우 등).

```sh
npm run harness:kickoff -- --type feature --slug data-contract --title "데이터 계약"
```

### GitHub 이슈로 시작 (이슈 번호 인자)

무엇을 할지 이미 GitHub 이슈로 적어 뒀다면, `$kickoff`에 **이슈 번호만** 붙여서 시작할
수 있다. 사용자가 다른 말 없이 번호(또는 이슈 URL)만 인자로 주면 그건 "이 이슈로
kickoff" 라는 뜻이다. 예: `/kickoff 42`, `/kickoff #42`, `/kickoff https://github.com/o/r/issues/42`.

이때 **이슈를 읽고 유형을 판정하는 일은 스킬(에이전트)의 몫**이고, 스크립트는 골격
생성과 provenance 기록만 한다(구조는 기계가, 의미는 모델이). 에이전트는 이렇게 진행한다:

1. **저장소 파악** — `git remote get-url origin`에서 `owner/repo`를 얻는다.
2. **이슈 조회** — `gh` CLI(`gh issue view <N> --repo <O>/<R> --json title,body,labels`)를
   우선 쓰고, 미가용이면 런타임의 GitHub 통합(GitHub MCP 도구: `issue_read`/`get_issue` 등)으로
   제목·본문·라벨을 읽는다.
3. **유형 판정(feature/bugfix/chore)** — "브랜치 이름"이 아니라 "결정의 성질"로 정한다
   (아래 "bugfix / chore 아티팩트 정책"과 같은 기준). 라벨을 힌트로 쓴다: `bug`→bugfix,
   `enhancement`/`feature`→feature, `chore`/`dependencies`/`documentation`→chore. 라벨이
   모호하면 본문으로 판단하고, **제품 판단(무엇을 만들지·트레이드오프)이 필요하면
   feature로 승격**한다.
4. **slug·제목·영역 도출** — 이슈 제목에서 kebab-case 영어 slug와 한국어 제목을 만든다
   (vague slug 금지). 영역/섹션이 분명하면 `--area`/`--section`으로 함께 시드한다.
5. **kickoff 실행** — 도출한 값으로 부른다. 원본 이슈는 `--issue`로 남긴다:

   ```sh
   npm run harness:kickoff -- --type bugfix --slug session-restore \
     --title "세션 복원 실패" --issue 42
   ```

`--issue <번호|#번호|URL>`는 이 작업 단위가 어느 이슈에서 나왔는지를 **durable
provenance**로 기록한다: feature/bugfix는 `prd.md`/`bugfix.md` frontmatter의 `issue:`에,
모든 유형은 `state.md` 단계 로그의 kickoff 줄에 남는다(chore는 primary artifact가 없어
state 원장에만 남는다). URL을 주면 URL을, 번호를 주면 `#<번호>`를 정규화해 기록한다.
값이 이슈 참조로 해석되지 않으면 kickoff이 실패한다.

이슈 번호를 스크립트에 **직접** 넘기면(`harness:kickoff -- 42`) 스크립트가 실패하며
"먼저 이슈를 조회·분류하라"는 힌트를 낸다 — 유형 판정을 건너뛴 채 골격이 생기는 것을
막기 위해서다.

### 브랜치 처리 (워크트리 우선 · 주 워킹트리는 개발자 몫)

`$kickoff`은 raw 골격을 만들기 **전에** 작업을 전용 워크트리로 격리한다. **주
워킹트리(main-wt)는 개발자가 직접 작업하거나 확인하는 자리로 남겨 두고, kickoff이 그
브랜치를 자동으로 갈아끼우지 않는다.**

**먼저 이 세션이 이미 전용 워크트리 안(격리됨)인지 본다.** `claude remote-control --spawn
worktree`는 on-demand 세션마다 워크트리를 만들어 세션이 **시작부터 이미 격리**돼 있고, 앞
단계에서 `EnterWorktree`로 격리했을 수도 있다. 이 판정은 "누가 어떻게 격리했나"가 아니라
git 사실(**linked worktree**: per-worktree git dir ≠ 공용 common dir)로만 한다 — 그래서
remote-control이든 EnterWorktree든 무관하다. 세션 시작 훅이 이미 격리됐으면 "이미 전용
워크트리 안입니다" 한 줄을 미리 준다.

- **이미 격리돼 있으면 — `EnterWorktree`를 다시 부르지 않는다.** 이미 워크트리 세션이라
  `EnterWorktree`로 새 워크트리를 만드는 건 도구가 거부한다("Must not already be in a
  worktree session when creating a new worktree"). 재격리는 중복이다. 대신:
  - 브랜치가 이미 `<type>/<slug>`(또는 EnterWorktree 형태 `worktree-<type>+<slug>`)면 →
    그 자리에서 바로 `harness:kickoff`을 실행한다(branch-first, 골격만 생성).
  - 브랜치가 임의 이름(remote-control 자동 이름 `worktree-<...>` 등)이면 → **이 워크트리
    안에서** `harness:kickoff --checkout --type <t> --slug <s>`로 canonical 작업 브랜치를
    만들어 맞춘다(자동 전환이 아니라 **명시 `--checkout`** — linked worktree엔 main-wt 예약
    우려가 없어 이 자리 브랜치 생성이 안전하다).

- **주 워킹트리(격리 안 됨)이면 — 전용 워크트리로 격리하고 그 안에서 kickoff한다.** main-wt
  상태(clean/dirty·어느 브랜치 위인지)와 무관하게 항상 격리하며, 순서는:
  1. `git fetch origin` — origin/main을 최신으로 맞춘다.
  2. **origin/main을 베이스로 전용 워크트리를 만들고 그 안으로 들어간다.**
     - **ClaudeCode**: `EnterWorktree`(이름 = `<type>/<slug>`, 예 `feature/data-contract`).
       워크트리는 기본 `worktree.baseRef=fresh`로 origin/<기본 브랜치>에서 분기한다.
     - **Codex**: `git worktree add -b <type>/<slug> <path> origin/main` 후 그 경로로 이동.
  3. 격리된 워크트리 안에서 `harness:kickoff`을 실행한다(워크트리 브랜치명은 아래
     "브랜치명은 손대지 않는다"대로 그대로 둔다). 이미 이 유닛의 작업 브랜치 위이므로
     스크립트는 브랜치를 건드리지 않고(branch-first) 골격만 만든다.

> **remote-control 워크트리의 base 주의**: on-demand 워크트리의 base ref는 공식 문서가
> 확정하지 않는다(fresh origin/main일 수도, 현재 HEAD일 수도). 이미 격리된 워크트리에서
> `--checkout`으로 브랜치를 팔 때 base가 origin/main보다 뒤처졌다고 판단되고 그 워크트리에
> 쌓인 변경이 없으면 origin/main으로 맞춘 뒤 진행한다. WIP가 있거나 판단이 서지 않으면
> 강제 리셋하지 말고 사용자에게 base 상태를 알린다(base 판단은 사람 몫).

#### 브랜치명은 손대지 않는다 (EnterWorktree 형태 그대로)

ClaudeCode `EnterWorktree`는 이름 `<type>/<slug>`를 받아 **브랜치를 `worktree-<type>+<slug>`로
만든다**(`worktree-` 프리픽스 + `/`→`+`; 예: `feature/data-contract` →
`worktree-feature+data-contract`). 이 형태를 canonical `<type>/<slug>`로 **되돌리는 리네이밍을
하지 않는다** — 이름이 이미 유형(feature/bugfix/chore)과 작업 의미를 담고 있어 프리픽스
제거·`+`→`/` 치환은 불필요한 churn이고, 리네이밍은 merge-and-clean의 `ExitWorktree` 정리를
깨뜨린다. 하네스는 이 워크트리 형태를 그대로 인정한다: `parseWorkBranch`가
`worktree-<type>+<slug>`도 파싱해 raw 유닛 `docs/raw/<type>/<slug>`로 정합시키므로 branch↔raw
게이트와 `harness:check`가 그대로 통과한다. raw 경로·커밋 트레일러·wiki 링크는 언제나
canonical `<type>/<slug>`을 쓰고, **브랜치명만** 워크트리 형태로 남는다.

#### EnterWorktree가 실패하면 — 보고하고 멈춘다 (우회 생성 금지)

(주 워킹트리에서 격리하려는데) 워크트리 진입에 실패하면(이름 충돌·훅 미설정·비-git 등)
**그 실패 결과와 원인을 사용자에게 그대로 전달하고 멈춘다.** `git worktree add` 수동 생성이나
main-wt 그 자리 `--checkout` 같은 **우회로 워크트리/브랜치를 만들지 않는다** — 우회로 만든
워크트리는 `EnterWorktree`가 추적하지 않아 나중에 merge-and-clean이 `ExitWorktree`로 깔끔히
빠져나올 수 없다. 사용자가 원인을 보고 직접 조치(예: 기존 워크트리 종료 후 재시도)하게 한다.
`--checkout`은 주 워킹트리에서 **명시적으로** 작업하겠다고 할 때, 그리고 **이미 격리된 워크트리
안에서 canonical 브랜치를 맞출 때** 쓰는 명시 옵션이지, (주 워킹트리) EnterWorktree 실패의
자동 폴백이 아니다.

**"이미 워크트리 세션이라 새로 못 만든다"는 실패가 아니라 이미 격리된 정상 상태다.** 위 "이미
격리돼 있으면" 분기대로 애초에 `EnterWorktree`를 부르지 않고 그 자리서 kickoff(임의 브랜치면
`--checkout`)하면 된다. 이 거부 신호를 보고 다시 `EnterWorktree`를 시도하지 말 것.

| 상황 | 동작 |
| --- | --- |
| 격리된 워크트리에서 이 유닛의 작업 브랜치 위 — `worktree-<type>+<slug>`(EnterWorktree 형태) 또는 canonical `<type>/<slug>` (정상 경로) | 브랜치 그대로 두고 골격 생성 (branch-first, 리네이밍 없음) |
| **이미 linked worktree(격리됨)인데 임의 브랜치**(work branch 아님) — remote-control --spawn worktree 등 | 재격리 안 함. "이미 격리됨 · 이 워크트리 안에서 `--checkout`으로 `<type>/<slug>`를 맞추라"는 힌트(EnterWorktree 재호출 금지) |
| 주 워킹트리(격리 안 됨)의 `main`/`master` 등 base 위에서 격리 없이 실행 | 전환하지 않고 "전용 워크트리로 격리하라" 힌트만 |
| 목표 브랜치가 이미 존재 | 전환하지 않고 힌트만 (그 브랜치의 워크트리로 진입) |
| 주 워킹트리의 다른 브랜치 / detached HEAD / 비-git | 브랜치를 건드리지 않고 힌트만 |

자동 전환은 **어느 경우에도 하지 않는다** — main-wt를 침범하지 않기 위해서다. 주
워킹트리에서 **의도적으로** 격리 없이 그 자리에 브랜치를 파야 하면 `--checkout`으로
현재 위치에서 강제 생성한다(탈출구). 브랜치 로직을 완전히 끄려면 `--no-branch`(둘이
겹치면 `--no-branch`가 우선). 어느 경우든 raw 골격 생성과 `.next-unit` 소비는 브랜치
결정과 무관하게 그대로 진행된다.

- `--checkout`: 현재 위치에서 `<type>/<slug>` 브랜치를 강제로 생성·전환한다(주 워킹트리를 의도적으로 쓸 때만).
- `--no-branch`: 브랜치 로직을 완전히 끈다(둘이 겹치면 `--no-branch`가 우선).

### `--area` / `--section` (선택): 영역·섹션 시드

이 unit이 발전시키는 기능/구조 영역을 이미 알면 `--area "<영역>"`로 시드한다(여러
영역은 콤마). kickoff이 `prd.md`(feature)/`bugfix.md`(bugfix) frontmatter의 `area:`에
값을 채운다. `$next-feature`가 `docs/raw/.next-unit` 앵커에 영역을 남겼다면 kickoff이
그 3번째 필드를 자동으로 읽어 시드한다. 미지정 시 `area:`는 비어 있고 `$prd-helper`가
채운다.

area보다 큰 **섹션**(웹앱의 최상위 라우팅/제품 영역 단위)을 이미 알면 `--section
"<섹션>"`로 함께 시드한다(단일 값). frontmatter `section:`에 채워지며, 앵커의 4번째
필드에서도 자동으로 읽는다. 섹션은 선택이다 — 안 쓰면 모든 area가 index.md 한 장에
남고, 프로젝트에 섹션이 2개 이상 선언되는 순간 `harness:ingest`가 `docs/wiki/<섹션>.md`로
자동 분리한다. 상세는 `wiki-ingest.md`의 "섹션(section)과 분리" 참고.

```sh
npm run harness:kickoff -- --title "위젯 그리드" --section "대시보드" --area "위젯 그리드"
```

## 생성 파일

| type | 생성 파일 |
| --- | --- |
| `feature` | `prd.md`, `adr.md`, `notes.md`, `state.md` |
| `bugfix` | `bugfix.md`, `notes.md`, `state.md` |
| `chore` | `notes.md`, `state.md` |

`state.md`는 이 작업 단위의 **단계 체크포인트이자 승인 증거 원장**이다. 새 세션이나
새 에이전트가 작업을 이어받을 때 가장 먼저 읽어 지금 어느 단계인지, 승인을 받았는지
판단한다. feature 단위의 `state.md`는 PRD/ADR 승인 게이트를 포함하며, 승인 전환은
오직 `harness:approve`로만 기록된다.

이 대화에서 `$design-pick`으로 이미 정한 디자인 결정이 있으면, 골격을 만든 직후 `notes.md` `## 결정`에
`### 디자인 결정: <주제>`로 옮기고 임시 폴더의 시안 HTML을 raw 폴더로 옮긴다(`design-pick.md` "기록" — `<link href>`는
새 위치 기준 상대경로로 고치고 `--bundle`로 한 번 열리는지 확인한다). 옮기지 않으면 다음 단계에서 같은 배치를 다시
묻게 된다.

## bugfix / chore 아티팩트 정책

작업 유형은 "브랜치 이름"이 아니라 "결정의 성질"로 정한다.

- **bugfix**: 알려진 의도 동작을 복원하는 일이다. `bugfix.md` 하나면 충분하다(증상 →
  원인 → 수정 → 회귀 방지). **PRD는 만들지 않는다** — 왜/무엇이 완료인가는 기존 스펙에
  이미 정해져 있기 때문이다. `bugfix.md`는 `review`/`fixed` 상태에서 증상·원인·수정·회귀
  방지 섹션을 갖춰야 한다(`harness:check`가 강제).
- **chore**: 의존성 bump, 설정, 무동작 리팩터, 툴링 같은 운영성 작업이다. `notes.md`
  하나로 처리하며 status 라이프사이클도 승인 게이트도 없다.
- **durable decision을 건드리면 유형과 무관하게 ADR을 추가한다.** durable decision은:
  의존성 추가/변경, 데이터 스키마나 영속 포맷 변경, export된 인터페이스나 엔진/모듈 경계
  변경, 되돌리기 어렵고 대안 기록이 필요한 선택. 한 화면의 배치만 고르는 일은 durable decision이 아니다 —
  `$design-pick`으로 정하고 `notes.md` `## 결정`에 남긴다.
- **제품 판단이 필요하면**(무엇을 해야 하나, 사용자가 골라야 할 트레이드오프, 새 수용
  기준/비목표) 그건 bugfix/chore가 아니다. **feature로 승격**해 PRD를 쓴다.

## 완료 조건

```sh
npm run harness:check
```

`harness:check`는 현재 브랜치와 raw path가 맞는지 확인하며, **kickoff 직후에도 green이어야
한다.** feature/bugfix 골격은 아직 review 전이라 wiki에 링크되지 않는데(첫 ingest는
`$prd-helper`가 PRD를 review로 올릴 때 — 2-touch), 링크/영역 게이트가 **review 전 unit을
면제**하므로 미링크가 에러가 아니다. chore는 area·section이 없어 `$kickoff`가 생성 직후
운영 버킷에 바로 링크한다. 즉 kickoff이 끝나면 어떤 유형이든 check가 통과한다.

## 다음 단계

raw 골격이 생기면 `$prd-helper`로 **PRD만** 작성한다. feature 단위에서 PRD 작성으로 넘어갈지 묻는 핸드오프
질문에는 "PRD 작성 진행 / PRD 작성 진행 (전역 deep-interview 옵션의 반대 모드) / 나중에"를 준다 — 전역 `deep_interview_force`가
켜져 있으면 둘째 선택지는 "(deep interview 없이)"로 `$prd-helper --deep off`를, 꺼져 있으면 "(deep interview로)"로
`$prd-helper --deep on`을 부른다(`deep-interview.md` §4 "핸드오프 선택지"). `$kickoff`가 만든 `adr.md`
스켈레톤은 이 시점에 건드리지 않는다 — ADR 작성은 별도 단계(`$adr-helper`)의 몫이고,
`state.md`의 `stage`가 `adr-draft`로 올라간 뒤에만 허용된다(그 전에는 런타임 가드와
`harness:check`가 막는다). `$prd-helper`는 ADR 필요 여부만 판단해 PRD `## ADR 필요 여부`에
남기고, 필요하면 `$adr-helper`로 넘긴다. wiki ingest는 `$prd-helper`가 PRD를 review로
올릴 때 처음 실행하고(첫 touch), 통합/커밋 직전에 계보를 큐레이션하며 다시 실행한다
(둘째 touch). 상세는 `wiki-ingest.md`의 "실행 시점(2-touch)" 참고.
