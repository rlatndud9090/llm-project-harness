# 커밋 프로토콜

이 프로젝트는 `AGENTS.md`의 Lore Commit Protocol을 따른다. 커밋은 단순한
diff 라벨이 아니라 raw PRD/ADR/notes와 연결되는 결정 기록이다.

## 적용 원칙

- 하나의 논리적 작업 단위는 하나의 커밋으로 묶는다.
- 의미 있는 제품, 아키텍처, 구현 변경은 관련 PRD와 ADR을 가진다.
- 하네스 플러그인 업데이트나 프로젝트 어댑터 정리는 제품 기능 변경과 분리한다.
- 커밋 본문에는 `관련 문서:` 블록을 반드시 둔다.
- Lore trailer는 커밋의 제약, 검증, 위험, raw unit 연결을 남기는 데 사용한다.
- 검증하지 않은 내용을 `Tested:`에 쓰지 않는다.

## 커밋 전 조건

1. `git status --short --branch`로 현재 브랜치와 변경 파일을 확인한다.
2. 관련 raw unit이 있는지 확인한다.
3. 필요한 경우 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/wiki-ingest.mjs" docs/raw/<type>/<slug>`를 실행한다.
4. `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`를 실행하고 출력까지 읽는다(로컬 gate 증거는 아래 「로컬 gate 증거(Harness-Gate trailer)와 push 전 base 동기화」).
5. 관련 파일만 명시적으로 stage한다.
6. `git diff --cached --check`를 실행한다.
7. `git diff --cached`로 민감 정보, unrelated file, 범위 초과 변경을 확인한다.

## 관련 문서 블록

모든 커밋 본문에는 아래 블록이 있어야 한다.

```md
관련 문서:
[PRD](docs/raw/<type>/<slug>/prd.md)
[ADR](docs/raw/<type>/<slug>/adr.md)
```

소비 프로젝트에서 `/lph-init`으로 훅을 설치하면 `commit-msg` 훅이 이
`관련 문서:` 블록과 링크의 존재를 기계강제한다. 어떤 문서를 링크할지는 모델
재량이고, 블록·링크의 존재만 강제한다. harness provider 저장소 자신은 제외한다.

기본값은 PRD와 ADR 링크다. 특히 아래 변경은 PRD/ADR 링크가 필수다.

- 사용자 경험, 제품 요구사항, 핵심 규칙 변경
- domain/data/UI 구조 변경
- command, state transition, hint, simulation, workflow 같은 엔진 경계 변경
- 새 dependency, data source, generated data pipeline 결정

아래 변경은 기본적으로 Notes 링크를 사용한다.

- 하네스 플러그인 업데이트 또는 프로젝트 adapter 정리
- ClaudeCode adapter, skill, command, role prompt 변경
- 개발자 workflow만 바꾸고 제품/도메인 동작을 바꾸지 않는 운영 변경

작고 결정이 없는 chore/bugfix는 notes-only로 허용한다. 이 경우에도
`관련 문서:` 블록을 생략하지 않는다.

```md
관련 문서:
[Notes](docs/raw/chore/<slug>/notes.md)
```

예외를 쓰는 커밋은 본문이나 `Constraint:`에 PRD/ADR이 필요 없었던 이유를 적는다.
작업 중 제품/도메인 durable decision이 생기면 notes-only 예외를 중단하고 PRD/ADR
또는 ADR을 추가한다.

## CHANGELOG (하네스 provider 저장소)

하네스 저장소에서 **공용 표면**(`harness/`, `scripts/harness/`, `commands/`, `agents/`,
`skills/`, `hooks/`, `.claude-plugin/`)을 바꾸는 커밋은 루트 `CHANGELOG.md` 맨 위에 항목을
추가한다(newest-first).

```md
## <YYYY-MM-DD> <slug>

**변경**
- 무엇이 바뀌었는가(하네스 관점).

**소비자 조치 (필수)**
- 이 커밋을 플러그인 갱신으로 반영하는 소비 프로젝트가 정합성을 위해 해야 할 일. 없으면 "없음".
```

- 소비 프로젝트는 플러그인을 마켓플레이스에서 갱신한 뒤 이 항목의 소비자 조치를 반영하고,
  `/lph-init`을 다시 실행해 훅·`.harness.json` version을 맞춘다(별도 `.harness-sync` 원장은 없다).
- `/lph-init`이 설치한 pre-commit 훅의 `verify-changelog`가 공용 표면 변경 커밋에
  CHANGELOG 항목을 강제한다(소비 프로젝트에서는 no-op).
- 소비 프로젝트 자신의 제품 커밋은 이 규칙 대상이 아니다(하네스 CHANGELOG는 하네스가 쓴다).

## 품질 게이트

기본 게이트는 아래 명령 하나다(소비 레포엔 `npm run harness:gate` 스크립트가 없다 — 플러그인 엔진을 직접 부른다).

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"
```

이 명령은 다음 단계를 순서대로 실행한다.

1. `harness:check`(하네스 정합성 검사)
2. `npm run lint`
3. `npm run build`
4. `npm run test:run`

gate는 성공한 스텝의 출력을 `<step> ok` 요약으로 줄이고(테스트 스텝은 Tests 요약 라인 표면화),
실패한 스텝만 전문을 출력한다. 전체 로그가 필요하면 `HARNESS_GATE_VERBOSE=1`로 강제한다.

실패한 단계가 있으면 커밋하지 않는다. 실패 원인을 읽고 수정한 뒤 처음부터 다시
게이트를 실행한다.

## 로컬 gate 증거(Harness-Gate trailer)와 push 전 base 동기화

CI 기본 정책(local-first)은 로컬 gate 증거가 맞으면 `harness:check`만 돌리고, 없으면 full gate를 돈다.
재리뷰 push마다 CI가 full로 다시 도는 낭비를 줄이려는 장치다.

- **증거가 붙는 조건**: gate를 커밋할 트리 그대로(무관 파일·산출물 없이) 통과시킨 뒤 다른 편집 없이
  커밋한다. 그러면 `commit-msg` 훅이 `Harness-Gate: <tree>` trailer를 자동으로 붙인다.
- **trailer를 손으로 쓰지 않는다.** CI는 trailer를 그대로 믿는다 — 손으로 쓰면 검증 위조다.
- 무관 파일을 커밋에서 빼면 커밋 트리가 gate 통과 트리와 달라 trailer가 안 붙는다. 그러면 CI가 full로
  돈다 — 실패가 아니라 안전한 쪽이다.
- gate가 `[harness:gate] evidence skipped: <사유>`를 내면 사유를 해소하고 다시 돌린다: gate 도중 트리가
  바뀌었으면(바뀐 경로가 나열된다) 진행 중이던 편집이면 끝낸 뒤 다시 돌리고, gate가 매번 다시 만드는 산출물
  (coverage·tsbuildinfo 등)이면 지우지 말고 `.gitignore`에 넣는다(지우면 다음 gate가 또 만들어 같은 skip이
  반복된다). `not configured` 스텝이 있으면 그
  스크립트를 실제로 구성한다. 해소 못 하면 그대로 커밋해도 된다(CI가 full로 돈다).
- **push 직전 base 동기화**: CI는 브랜치가 최신 PR base를 포함할 때만 증거를 믿는다(아니면 full).

  각 명령을 **따로 실행하고 종료코드를 확인한 뒤** 다음으로 간다(한 블록으로 이어 붙여 돌리지 않는다 — merge
  충돌이나 gate 실패 뒤에도 commit·push까지 흘러가 버린다).

  1. `git status --porcelain`이 비어 있는지 확인한다(아니면 남은 변경부터 커밋).
  2. `git fetch <remote> <base>`
  3. `git merge-base --is-ancestor <remote>/<base> HEAD` — 성공(0)이면 이미 최신이니 6으로 간다.
  4. `git merge --no-commit --no-ff <remote>/<base>` — 충돌이 나면 해결하고 stage한다. 해결하지 못하면
     `git merge --abort` 후 멈추고 보고한다.
  5. `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"` — 실패하면 커밋하지 않는다. merge 상태 그대로
     고치고 다시 돌린다. 통과하면 `git commit --no-edit`(commit-msg 훅이 merge 커밋에 trailer를 붙인다).
     merge가 lockfile을 바꿨으면 gate 전에 의존성을 다시 설치한다(이 경우 CI는 어차피 full이다).
  6. `git push`

  merge를 먼저 커밋하고 gate를 돌리면 그 merge 커밋엔 trailer가 없다 — gate를 통과시킨 뒤 커밋한다.
- **full을 강제하려면** PR에 `ci:full` 라벨을 달고 새로 push한다(라벨 후 Re-run은 옛 payload라 무효).

## 스테이징 규칙

관련 파일만 명시적으로 stage한다.

```sh
git add docs/raw/feature/data-contract/prd.md
git add docs/raw/feature/data-contract/adr.md
git add docs/raw/feature/data-contract/interview-prd.md   # deep-interview 스펙(있으면). .interview-*-state.json은 커밋하지 않고 지운다
git add src/domain/dataTypes.ts
git add src/domain/dataTypes.test.ts
```

금지:

```sh
git add -A
git add .
git add *
git commit --no-verify
```

스테이징 제외 대상:

- `.env`, `.env.*`
- credential, token, secret이 포함된 파일
- local config와 runtime log
- 임시 workspace 산출물
- 관련 없는 사용자 변경

## 메시지 형식

커밋 메시지는 HEREDOC으로 전달한다. 짧은 `-m "..."` 한 줄 커밋은 본문과 trailer가
깨지기 쉬우므로 사용하지 않는다. 단, 메시지에 제어문자가 섞일 수 있으면(리뷰 코멘트
인용 등) HEREDOC 대신 메시지를 파일로 쓰고 `git commit -F <file>`로 전달한다 — raw
NUL 등은 `InputValidationError`를 일으키며, 그 파일 자체도 raw 제어문자 스캔을 한다
(`guides/code-review-guideline.md` §10 문서 위생 참고).

```sh
git commit -m "$(cat <<'EOF'
<왜 이 변경을 했는지>

<맥락과 접근 이유. 무엇을 바꿨는지가 아니라 왜 이 접근을 택했는지 설명한다.>

관련 문서:
[PRD](docs/raw/<type>/<slug>/prd.md)
[ADR](docs/raw/<type>/<slug>/adr.md)

Constraint: <제약>
Rejected: <기각한 대안> | <기각 이유>
Confidence: <low|medium|high>
Scope-risk: <narrow|moderate|broad>
Directive: <미래 수정자를 위한 지시>
Tested: <실제로 실행한 검증>
Not-tested: <알려진 검증 공백>
Related: docs/raw/<type>/<slug>/
Co-authored-by: <커밋을 만든 에이전트 정체성>
EOF
)"
```

## 필수 trailer

- `Tested:`는 반드시 실제 실행한 검증을 적는다.
- `Not-tested:`는 알려진 공백을 적는다. 공백이 없으면 `None` 대신 구체적 맥락을
  짧게 쓴다.
- `Related:`에는 raw unit 경로를 적는다.
- `Co-authored-by:`는 커밋을 만든 ClaudeCode 도구의 co-author identity로 채운다. 이는 커밋
  규약이며, 하네스가 hook으로 강제하지 않는다.

권장 trailer:

- `Constraint:` 외부 제약이나 프로젝트 정책
- `Rejected:` 재검토하면 안 되는 대안과 이유
- `Directive:` 미래 수정자가 지켜야 할 경계
- `Scope-risk:` 변경의 영향 범위
- `Confidence:` 판단 확신도

## 원자적 커밋

- PRD/ADR 작성만 한 커밋과 구현 커밋은 분리할 수 있다.
- PRD/ADR을 `approved`/`accepted`로 **최종 확정**하는 커밋은 `$make-pr`가 최종 확정·PR과 함께
  만든다(빌드 중에는 PRD/ADR이 `pre-approved`/`pre-accepted`인 채로 구현 커밋을 쌓을 수 있다).
- 하나의 테스트가 보호하는 구현과 해당 테스트는 같은 커밋에 둘 수 있다.
- 하네스 정책 변경과 제품 기능 구현은 가능하면 분리한다.
- 같은 커밋에 섞어야 한다면 raw notes에 이유를 남긴다.

## 하네스 정비 ride-along (브랜치 규율 예외)

작업 단위는 원칙적으로 자기 브랜치에서 커밋한다(branch-per-unit). **딱 하나의 예외**로,
**하네스 플러그인 갱신과 그에 부수되는 정합화**(`/lph-init` 재실행이 갱신하는 `.harness.json`
version·`.claude/settings.json`·`.github/workflows/harness.yml`, 위키 규칙-잔재 제거, frontmatter
마이그레이션 등)는 **전용 브랜치나 워크트리를 새로 파지 않고 지금 작업 중인 아무 브랜치에 chore
커밋 하나로 태워** 반영해도 된다.

- 정비용 raw unit은 `$kickoff --type chore --slug harness-update --no-branch`로 만든다.
  `--no-branch`는 브랜치 로직을 끄므로 현재 브랜치를 그대로 둔다(main이든 진행 중인
  feature 브랜치든 무관). kickoff이 이 chore를 위키 운영 버킷에 **자동 링크**하므로 `harness:check`가
  바로 green이다(수동 ingest 불필요). raw unit을 kickoff 없이 손으로 만들면 링크가 없어
  `harness:check`가 막으니, kickoff 경로를 쓴다.
- 커밋 본문은 notes-only 형식으로 `[Notes](docs/raw/chore/harness-update/notes.md)`를 링크한다.
- 이 예외는 오직 하네스 정비에만 적용한다. 제품/도메인 변경은 종전대로 자기 작업 단위·브랜치를
  따른다. 한 커밋에 하네스 정비와 제품 변경을 섞지 않는다.
- 기계 게이트(브랜치↔raw unit 정합성 등)는 이 ride-along을 막지 않는다. 그래서 별도 우회
  플래그 없이 그대로 커밋하면 된다.

## 훅 실패 처리

훅 실패는 우회하지 않는다.

1. 실패 로그를 읽는다.
2. 원인을 수정한다.
3. 수정된 파일만 다시 stage한다.
4. `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`를 다시 실행한다.
5. HEREDOC으로 새 커밋을 만든다.

`--amend`는 사용자가 명시적으로 요청하거나 아직 push하지 않은 방금 전 커밋을
수정하는 상황이 아니면 사용하지 않는다.

## 최종 체크리스트

- [ ] 관련 raw unit이 있는가?
- [ ] `관련 문서:` 블록에 PRD/ADR 또는 허용된 Notes 링크가 있는가?
- [ ] `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"` fresh output을 확인했는가?
- [ ] `Harness-Gate:` trailer를 손으로 쓰지 않았는가?
- [ ] `git add -A`, `git add .`, `git add *`를 사용하지 않았는가?
- [ ] staged diff에 의도한 파일만 있는가?
- [ ] `git diff --cached --check`가 통과했는가?
- [ ] 민감 정보와 local-only 파일이 없는가?
- [ ] `Related:` raw path가 있는가?
- [ ] `Co-authored-by:`에 커밋 에이전트 정체성이 있는가?

## 실패 모드

- **나쁨:** "update docs" 같은 제목으로 맥락 없이 커밋한다.
- **좋음:** 왜 하네스나 기능 방향이 바뀌었는지 제목과 본문에 남긴다.

- **나쁨:** 관련 문서 블록 없이 trailer만 둔다.
- **좋음:** 본문에는 PRD/ADR 링크를, trailer에는 `Related:` raw path를 둔다.

- **나쁨:** 검증하지 않았는데 `Tested: all`이라고 쓴다.
- **좋음:** `Tested: gate.mjs (check+lint+build+test:run)`, `Not-tested: browser smoke not needed for docs-only change`처럼 정직하게 쓴다.
