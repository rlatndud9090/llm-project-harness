# next-feature 후보를 여러 세션에서 병렬 kickoff하는 구조 (설계 보류)

상태: **설계만 기록, 구현 보류**(2026-12-28 사용자 결정). 병렬 세션이 어디까지 스스로 진행할지(아래 "미결")도 보류.

## 질문

`$next-feature`는 후보 3~5개를 추천하지만 하나만 kickoff되고 나머지는 그 세션 대화에만 남았다가 사라진다. 서로 병렬로 갈 수 있는 후보를 여러 세션에서 동시에 kickoff하려면 어떤 구조가 필요한가.

## 데이터

- 하네스 코드·프로토콜: `harness/protocols/next-feature.md`, `harness/protocols/kickoff.md`, `scripts/harness/kickoff.mjs`, `scripts/harness/lib.mjs`, `scripts/harness/gate-evidence.mjs`, 결정 D-23·D-24~28·D-29·D-30·D-42·D-46·D-52·D-53.
- Claude Code 공식 문서(2026-12-28 확인): CLI reference, agent view(백그라운드 세션), worktrees, sessions, cross-session messaging, agent teams, Remote Control.
- 초안 1개를 독립 비평 2명(하네스 정합 렌즈, 동시성·git·Claude Code 동작 렌즈)이 검토.

## 방법

1. 현재 next-feature→kickoff 인계 경로를 코드로 추적(앵커 쓰기·읽기 위치, kickoff의 워크트리 격리 순서).
2. Claude Code 세션 생성·격리 동작을 공식 문서로만 확인(문서 없는 동작은 "실험 필요"로 분리).
3. 초안을 쓰고, 독립 비평 2명이 레포 근거(file:line)와 결정 레지스트리로 반박하게 한 뒤 둘이 모두 지적한 과설계를 걷어 냈다.

## 결론

병렬화에 필요한 것은 상태 머신이 아니라 "세션·워크트리가 함께 보는 후보 스냅샷"과 "git 사실로 계산하는 상태"다. 클론 공용 git 디렉터리의 한 번 쓰고 바꾸지 않는 후보 파일, kickoff `--unit` 소비(브리핑을 raw `notes.md`로 이관), 런처의 `update-ref` CAS claim, `claude --bg --worktree` 명령 출력으로 충분하다. 세션 안 자동 생성과 첫 프롬프트 스킬 실행은 문서가 없어 실험(E1~E10) 뒤로 미룬다. 조사 중 기존 `.next-unit` 앵커가 기본 흐름에서 동작하지 않는 잠복 결함을 찾았다.

## 현재 구조와 잠복 결함

- next-feature는 확정한 1개만 `docs/raw/.next-unit`에 한 줄(`<type>/<slug> | 제목 | 영역 | 섹션`)로 남긴다. untracked, 커밋 안 됨.
- **잠복 결함(미수정):** 엔진은 `REPO_ROOT = process.cwd()`(`lib.mjs`)이고 앵커를 `repoPath("docs","raw",".next-unit")`로 읽는다(`kickoff.mjs` 앵커 대조 블록). 그런데 kickoff은 v2.8부터 origin/main 기반 새 워크트리 안에서 실행된다(`kickoff.md` 브랜치 처리). 주 워킹트리에 남은 untracked 앵커는 새 워크트리에 없으므로 기본 흐름에서 앵커 대조와 영역·섹션 자동 시드가 동작하지 않는다. 같은 세션이라 kickoff이 대화 맥락으로 `--area`를 넘겨 가려졌을 뿐이다. 테스트(`harness-flows.test.mjs` 앵커 케이스)는 같은 디렉터리 경우만 덮는다. 부수 영향: slug 불일치 무경고, 주 워킹트리에 지난 앵커 잔존, 나중 `--checkout` kickoff에서 거짓 불일치 경고.
- **문서 불일치(미수정):** `next-feature.md` "다음 단계"는 "main이 clean이면 kickoff이 자동으로 브랜치를 만들어 전환한다"고 쓰지만 D-27·`kickoff.md`는 자동 전환을 하지 않는다.

## Claude Code 사실 (공식 문서)

- `claude --bg [--name <n>] [--worktree <n>] "<prompt>"`로 백그라운드 세션을 시작한다. `claude attach <id|name>`으로 대화형 진입, agent view에 Needs input 표시, peek 패널에서 선택지 질문은 번호로 답할 수 있다. `--bg`와 `-p`는 같이 못 쓴다.
- `--worktree <name>`은 `.claude/worktrees/<name>`에 브랜치 `worktree-<name>`을 만든다. 같은 이름이 이미 있으면 **새로 만들지 않고 연다**. 이름의 `/`는 폴더명에서 `+`로 바뀐다. `worktree.baseRef` 기본 fresh는 origin 기본 브랜치에서 분기하되 24시간 안에 fetch했으면 다시 fetch하지 않는다.
- 백그라운드 세션은 끝날 때 묻지 않고 commit·push하고 필요하면 draft PR을 연다(작업 지시·CLAUDE.md가 git을 직접 하라고 하면 맡긴다). 하네스 PR 가드는 PR 생성만 막는다(D-24).
- **문서 없음(실험 필요):** 세션 안 Bash에서 `claude --bg`를 띄우는 것, 첫 프롬프트로 `/plugin:skill`을 넘기는 것, 자동 격리된 bg 워크트리의 브랜치명, bg 세션에서의 AskUserQuestion 세부.
- 제약: research preview, 감독 프로세스 필요, 워크스페이스 trust 필요(스크립트에서는 `Workspace not trusted`로 실패), 세션마다 쿼터 소모, 1시간 idle이면 정지(attach·답장 시 재개).
- 서브에이전트·agent teams는 PRD 인터뷰(사용자 질문)가 필요한 병렬 작업에 맞지 않는다.

## 설계안 (비평 반영본)

1. **후보 스냅샷.** next-feature가 추천한 후보 **전부**를 `<git-common-dir>/lph/units/<type>+<slug>.json`에 한 번 쓰고 바꾸지 않는다. 필드: 기존 후보 필드(type, slug, title, area, section, why now, scope, non-scope, risk, verification, PRD/ADR) + 인터뷰에서 정한 결정 경계 + `depends_on` + `parallel_ok`와 이유 한 줄 + `touches`(겹침 경고용) + `base_sha` + `created_at`. 같은 클론의 주 워킹트리·모든 linked worktree에서 보이고 커밋되지 않아 소비 레포 발자국이 늘지 않는다(D-06, 선례 D-53 gate-pass). `.next-unit`은 호환 기간 없이 대체한다(위 잠복 결함도 해소).
2. **상태는 저장하지 않고 git 사실로 계산한다.** 착수됨 = 두 형태 브랜치(`<type>/<slug>`, `worktree-<type>+<slug>`) 중 하나가 로컬·원격에 있음, 완료 = `origin/<base>`에 `docs/raw/<type>/<slug>` 존재, 버림 = 스냅샷 삭제, 그 밖 = 미착수. 상태 필드·`claimed_by`·merge-and-clean 연동을 두지 않는다(GitHub 웹 머지·수동 정리에서 썩는다).
3. **병렬 판단은 모델, 선택은 사용자.** 모델이 `depends_on`·`parallel_ok`(이유)를 적고 `touches` 겹침은 경고로만 보인다. 기계 "병렬 가능 묶음" 계산(파동 엔진)은 두지 않는다(추정 glob 위 거짓 정밀도, D-23·D-42). `depends_on`은 선행 단위가 origin 기본 브랜치에 머지됐을 때만 풀린다(fresh baseRef에는 머지 전 코드가 없다). `AskUserQuestion` multiSelect, 동시 실행 기본 상한 3.
4. **`harness:kickoff --unit <type>/<slug>`.** 스냅샷을 읽어 title·area·section을 시드하고 브리핑을 raw `notes.md`로 옮겨 쓴 뒤(새 세션에 next-feature 맥락이 없으므로 커밋되는 곳에 남긴다) 스냅샷을 지운다. 기존 브랜치 검사를 두 형태로 넓힌다. 명시 인자가 스냅샷보다 우선한다.
5. **팬아웃(1차는 명령 출력).** 고른 항목마다:
   1. `git fetch origin`
   2. 두 형태 브랜치가 없을 때만 claim: `git update-ref refs/lph/claims/<type>+<slug> <sha> ""`(기존 값이 비어 있어야 만드는 CAS, 모든 worktree 공유). `rename`은 덮어쓰므로 claim이 될 수 없고, kickoff 안의 락은 같은 `--worktree` 이름 재사용(두 세션이 한 워크트리)을 못 막는다.
   3. `env -u CLAUDE_JOB_DIR -u CLAUDE_CODE_SESSION_ID claude --bg --name <slug> --worktree "<type>/<slug>" "<자연어 프롬프트: lph kickoff --unit … / 커밋·push·PR은 commit-protocol·make-pr로만, 세션 종료 시 자동 commit·push·PR 금지>"` — 부모 job 환경변수가 새 세션 FleetView 제목을 부모로 돌리지 않게 뺀다. 슬래시 커맨드 첫 프롬프트에 기대지 않는다.

   실험 전까지는 명령만 출력하고 사용자가 `!`로 실행한다. 세션 안 자동 생성은 실험 통과 뒤 옵트인.
6. **병합 시점.** 병렬 단위는 `docs/wiki` ingest·`docs/knowledge`·`package.json`·라우트 인덱스 같은 공유 표면에서 충돌한다. 흡수 경로는 make-pr Phase 3.5 base 동기화와 멱등 ingest. 후속으로 필요한 것: make-pr에 `docs/knowledge` 충돌 처리 규칙(지금은 본문 충돌로 abort), merge-and-clean squash 직전 base 뒤처짐(`mergeStateStatus`) 확인과 재동기화 안내. D-52 잔여 위험(머지 뒤 열린 PR 재검증 없음)의 빈도가 병렬화로 늘어난다. 실세션에서 병렬 단위 충돌 처리에 39분·35분이 걸린 기록이 있다([session-bottleneck](2026-12-16-session-bottleneck.md)).

## 기각한 안

- 상태 머신(open/claimed/kicked-off/done/dropped)과 merge-and-clean의 done 기록: git이 이미 아는 사실의 중복이고 웹 머지·수동 정리에서 썩는다.
- `touches` 쌍별 겹침으로 병렬 묶음을 계산하는 엔진: PRD 전 추정값이고 실제 충돌 지점(공유 표면)을 제외해야 해서 무의미.
- kickoff 안의 O_EXCL/rename claim과 "git worktree list에 없음"으로 stale 회수: 시점이 늦고(워크트리 생성 뒤), 이름 재사용 시 Claude Code가 `worktree-<name>` 브랜치를 미병합 커밋 확인 없이 덮어써 작업이 유실될 수 있다. 생존 판정은 브랜치 ref로 한다.
- 커밋되는 백로그 파일(`docs/raw/backlog.md`): 소비 레포는 PR 흐름이라 main 직접 커밋 불가, claim이 merge 충돌로 변한다.
- GitHub 이슈 백로그 기본화: next-feature마다 외부 게시 부작용. 필요하면 기존 `/kickoff #N`으로 옵트인.
- 서브에이전트·agent teams 병렬: 인터뷰 불가.
- `worktree.baseRef=head` 우회: D-26(워크트리 키 미주입)과 충돌하고 선행 브랜치가 들어오지도 않는다.

## 실험 계획 (자동 생성 옵트인 전 필수)

임시 GitHub 레포 + 플러그인으로.

| ID | 확인할 것 |
| --- | --- |
| E1 | `--worktree feature/exp-a`와 `feature+exp-b`의 폴더명·브랜치명·거부 여부, `parseWorkBranch` 통과 |
| E2 | 대화 세션 Bash에서 `claude --bg` 가능 여부(주 워킹트리·linked worktree 세션, auto mode 분류기, 환경변수 상속, 담당 supervisor/프로필, 워크트리 위치) |
| E3 | `claude --bg "/lph:kickoff …"` vs 자연어 프롬프트(`claude logs`) |
| E4 | git 지시 없는 bg 세션의 종료 시 commit·push·draft PR 여부, PR이 모델 tool 호출로 열려 가드에 걸리는지(D-24 미실증 전제), git 지시가 있으면 멈추는지 |
| E5 | 같은 이름 동시 2회 실행 시 워크트리 공유 여부 |
| E6 | `claude stop` 뒤 state·lock·sweep, unpushed 커밋 상태에서 `git worktree remove` 후 같은 이름 재사용 시 브랜치 덮어쓰기 |
| E7 | GitHub에서 머지만 하고 로컬 fetch 없이 띄웠을 때 base sha |
| E8 | `--worktree` bg 세션에서 ExitWorktree·merge-and-clean 완주 |
| E9 | 1시간 idle 후 `claude agents --json`의 pid·state |
| E10 | 자식 세션 FleetView 제목이 어느 세션에 걸리는지 |

## 미결 (사용자 보류)

- 병렬로 띄운 세션의 진행 범위: kickoff 핸드오프 질문에서 멈춤(D-29 그대로, Needs input으로 사용자가 하나씩 붙음) vs PRD 인터뷰 첫 질문까지 진행.
- 재개 시 함께 고칠 것: 위 잠복 결함(`.next-unit` 워크트리 비가시)과 `next-feature.md` 자동 전환 문구. 구현을 계속 보류하더라도 이 둘은 따로 고칠 수 있다.

## 관련 커밋·버전

보류(구현 없음). 조사 시점 하네스 버전 v2.19.1.
