# LPH New 프로토콜

`$lph-new`는 **빈 폴더(또는 커밋이 아직 없는 새 저장소)를 하네스 표준 저장소로 세우는** 단계다. 슬래시
진입점은 `/lph-new`, 엔진은 `scripts/harness/new-repo.mjs`다. git 초기화, 기본 설정 파일, 하네스 배선
(`/lph-init`과 같은 엔진), CI(분 절약 형태), git 훅, 초기 커밋까지 한 번에 만들고, 사용자가 고르면 GitHub
원격 저장소까지 만든다.

이 단계는 하네스 작업 단위 흐름 밖이다. 작업 단위(`$next-feature` → `$kickoff` → …)는 저장소가 선 뒤에
시작한다.

## 대상이 아닌 경우 (먼저 가른다)

- **이미 커밋이 있는 저장소** — 진행 중인 저장소다. `/lph-init --retrofit`(먼저 `--dry-run`)으로 안내하고
  멈춘다.
- **`.harness.json`이 이미 있음** — 이미 하네스가 적용됐다. 상태 점검은 `/lph-doctor`, 배선 갱신은
  `/lph-init`으로 안내하고 멈춘다.
- **다른 git 저장소의 하위 폴더** — 그 바깥의 빈 폴더에서 다시 시작하라고 안내하고 멈춘다.
- **쌓인 이력에서 지식(gotchas·invariants)을 소급 도입하는 일** — 이름이 비슷해도 이 단계가 아니다.
  `$knowledge-distill --bootstrap`이 맡는다.

엔진도 같은 조건에서 exit 1로 멈추지만, 질문을 띄우기 전에 프로토콜이 먼저 걸러 사용자를 헛되이 묻지
않는다.

## 절차

### 1. 사전 점검

- `git rev-parse --is-inside-work-tree`, `git rev-parse --verify --quiet HEAD`, `.harness.json` 존재로 위
  "대상이 아닌 경우"를 가른다.
- `git config user.name`·`git config user.email`을 본다. 비어 있으면 초기 커밋이 실패하므로, 값을 대신
  지어내지 말고 사용자에게 설정을 부탁한 뒤(`git config --global user.name "…"`) 진행한다.
- 폴더에 이미 있는 파일을 확인한다. 엔진은 없는 파일만 만들고 있는 파일은 보존한다.

### 2. 의도 수집 (질문 1회)

구조화 질문 도구(ClaudeCode는 `AskUserQuestion`)로 **한 번에** 묻는다.

- **스택** — 미정(나중에 정함) / Node·TypeScript 스캐폴더(Vite, Next.js 등 사용자가 이름을 댄 것) / 그 밖.
- **GitHub 원격** — 만들지 않음 / private / public.

이름·설명은 폴더 이름과 사용자 요청에서 정한다. 요청에 이미 답이 있는 항목은 다시 묻지 않는다.

**백그라운드 작업이 남아 있으면 질문을 띄우지 않는다.** 열린 질문은 백그라운드 완료 알림을 막아, 작업이
끝나도 답할 때까지 멈춘다. 먼저 백그라운드 작업이 끝나기를 기다리거나, 질문 대신 턴 마지막 줄을
`needs input: <무엇>을 골라 주세요`로 끝낸다.

### 3. 스택 스캐폴딩 (스택을 고른 경우에만, 엔진보다 먼저)

- 그 스택의 **공식 스캐폴더**를 비대화형으로 먼저 실행한다. 가능하면 git 초기화를 끄고 의존성 설치를
  건너뛰는 플래그를 쓴다(git과 초기 커밋은 엔진이 맡는다). 플래그는 학습 지식으로 짐작하지 말고 그
  스캐폴더의 현재 문서·`--help`로 확인한다.
- 스캐폴더가 비어 있지 않은 폴더를 거부하거나 파일이 충돌하면, 임시 하위 디렉터리에 만든 뒤 루트로
  옮기고 그 하위 디렉터리를 지운다. 덮어쓸 파일이 생기면 어느 쪽을 둘지 사용자에게 보여 준다.
- 스캐폴더가 만든 `package.json`·`.gitignore`·`AGENTS.md`는 엔진이 보존한다(`AGENTS.md`가 있으면 엔진이
  `/lph-init --retrofit`으로 불러 마커 블록만 넣는다).
- 오래 걸리는 명령(스캐폴더, 의존성 설치)은 foreground `timeout` 600000으로 돌리거나, 백그라운드로 돌리고
  완료 알림을 기다린다. 기본 타임아웃에 반복해 걸리게 두지 않는다.

### 4. 엔진 실행

먼저 `--dry-run`으로 만들 것을 확인할 수 있다(dry-run은 `git init`도 하지 않으므로 훅 설치 경고가 함께
나온다 — 실제 실행에서는 사라진다).

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/new-repo.mjs" --name <name> --description "<한 줄 설명>" --dry-run
node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/new-repo.mjs" --name <name> --description "<한 줄 설명>" --commit
```

엔진이 하는 일(없을 때만 만들고, 만든 뒤에는 프로젝트 소유다 — 하네스 drift·refresh 대상이 아니다):

- `git init`(브랜치 `main`). 커밋 없는 저장소가 `main`이 아니면 HEAD를 `main`으로 옮긴다.
- `.gitignore`(의존성·빌드 산출물·`.env*`·로그·OS/에디터 파일·`.claude/settings.local.json`),
  `.gitattributes`(`* text=auto eol=lf`), `.editorconfig`, `.nvmrc`(현재 node major가 짝수=LTS 계열일 때만),
  `README.md`.
- `package.json` — 스캐폴더 산출물이 없을 때만. `lint`·`build`·`test:run`은 `[lph:not-configured]`를
  출력하는 자리표시다.
- `/lph-init`과 같은 배선: `.harness.json`, `.claude/settings.json`, `.github/workflows/harness.yml`(local-first
  CI), docs 스캐폴드, 지식 계층 마커, git 훅(`pre-commit`·`commit-msg`).
- `--commit`이면 `git add -A` 후 초기 커밋(`관련 문서:` 블록 포함, 훅 통과). 끝에 CI 감사 요약을 낸다.

옵션: `--no-package-json`(Node가 아닌 스택), `--no-git-hooks`, `--no-model-defaults`.

초기 커밋이 훅에서 실패해도 배선은 이미 끝난 상태다. 훅 출력의 원인을 고친 뒤 같은 명령(`--commit`)을
다시 실행하면, 엔진이 "`.harness.json` 있음 + 커밋 없음"을 알아보고 초기 커밋만 이어서 한다.

### 5. 게이트를 실제 도구로 맞춘다

- **스택을 골랐으면** `package.json`의 `lint`·`build`·`test:run`이 실제 도구를 부르게 바꾸고(스캐폴더가 이미
  만든 스크립트가 있으면 그것을 쓴다, `test:run`은 감시 모드가 아닌 1회 실행), 의존성을 설치한 뒤 게이트를
  돌린다.

  ```sh
  node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"
  ```

  `[harness:gate] ok`가 **WARNING 없이** 나와야 완료다. `WARNING: <step> is not configured`가 남아 있으면
  자리표시가 남은 것이다 — 자리표시는 완료 근거가 아니다. 바꾼 내용은 별도 커밋으로 남긴다(게이트 통과 직후
  다른 편집 없이 커밋하면 commit-msg 훅이 로컬 gate 증거 trailer를 붙인다).
- **스택이 미정이면** 자리표시를 그대로 두고, 리포트에 "lint·build·test:run 미설정(gate가 WARNING으로 공시,
  CI는 full)"을 공시한다. 미설정을 완료로 포장하지 않는다.

### 6. 원격 생성 (원격을 고른 경우에만 — 바깥에 공개되는 일)

원격 생성과 push는 되돌리기 어렵다(public이면 특히). 그래서 실행 직전에 한 번 더 확인한다.

1. 점검 출력을 그대로 보여 준다.

   ```sh
   node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/new-repo.mjs" publish-check
   ```

   gh 계정, git 프로토콜·token scope, origin, 브랜치, 추적 파일 수, 비밀로 보이는 추적 파일이 나온다. 비밀
   의심 파일이 있으면 먼저 추적에서 빼고 `.gitignore`에 넣는다(공개 후에는 이력에 남는다). https인데
   `workflow` scope가 없으면 `.github/workflows`가 든 push가 거부되니 `gh auth refresh -h github.com -s
   workflow`를 안내한다.
2. 구조화 질문 도구로 **두 번째 확인**을 받는다: `<owner>/<name>`, 공개범위, 계정을 보여 주고 진행 / 중단.
3. 저장소를 만들고 origin을 건다(`--push` 없이 — push는 따로 해서 실패 원인을 가른다).

   ```sh
   gh repo create <owner>/<name> --private --source . --remote origin   # public이면 --public
   git push -u origin main
   ```

   push가 실패하면 원인(scope·인증·원격 이름 충돌)을 보고한다. 원격은 이미 만들어졌으니 다시 만들지 않는다.
4. 하네스의 squash 머지 흐름에 맞춰 머지 설정을 정한다.

   ```sh
   gh api -X PATCH repos/<owner>/<name> -F delete_branch_on_merge=true -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false
   ```

5. **브랜치 보호는 기본으로 걸지 않는다.** GitHub Free 개인 계정의 private 저장소에서는 브랜치 보호를 쓸 수
   없다(Pro 필요). public이면 사용자가 명시적으로 고를 때만 적용하고, 기본은 권고만 한다. 하네스는 브랜치
   보호 대신 CI가 "브랜치가 최신 base를 포함"을 증거 조건으로 검사한다(`lph-init.md`의 "CI 강제").

### 7. 리포트

다음을 짧게 보고한다.

- 만든 것(엔진 출력의 `create …` 요지, 스캐폴더 산출물, 원격 URL).
- **미설정 항목** — 자리표시 스크립트, `.nvmrc`를 만들지 않은 이유, 건너뛴 원격, 브랜치 보호 미적용.
- CI 감사 요약(엔진 출력의 `CI 감사:` 줄).
- 다음 단계: 첫 작업 단위는 `$next-feature`로 고른다.

## 질문 예산

질문은 **최대 두 번**이다 — 의도 수집 1회, 원격 공개 직전 확인 1회(원격을 고른 경우만). 그 사이 판단은
기본값으로 진행하고 리포트에 적는다.

## 실패 모드

- **나쁨:** 이미 커밋이 있는 저장소에서 `/lph-new`를 밀어붙인다.
- **좋음:** 사전 점검에서 `/lph-init --retrofit`(또는 `.harness.json`이 있으면 `/lph-doctor`)으로 안내하고 멈춘다.

- **나쁨:** 엔진을 먼저 돌린 뒤 스캐폴더를 돌려 스캐폴더가 "비어 있지 않은 폴더"로 거부하거나 하네스 파일과 충돌한다.
- **좋음:** 스캐폴더를 먼저(필요하면 임시 하위 디렉터리에서) 돌리고 엔진은 그 뒤에 돌린다.

- **나쁨:** 자리표시 스크립트가 echo로 통과한 gate를 "게이트 green"이라고 보고한다.
- **좋음:** WARNING 없이 통과할 때만 완료라고 하고, 스택 미정이면 "미설정"을 공시한다.

- **나쁨:** 원격 생성을 고르자마자 `gh repo create --public --push`를 바로 실행한다.
- **좋음:** `publish-check`를 보여 주고 두 번째 확인을 받은 뒤 만들고, push는 따로 해서 실패 원인을 가른다.

- **나쁨:** Free 개인 private 저장소에 브랜치 보호를 걸려다 실패하고 멈춘다.
- **좋음:** 브랜치 보호는 권고로만 남기고, CI의 base 포함 조건이 그 갭을 맡는다고 알린다.

- **나쁨:** 백그라운드 스캐폴더가 도는 중에 질문을 띄워 완료 알림이 막힌다.
- **좋음:** 질문은 백그라운드 작업이 없을 때 띄우고, 있으면 기다리거나 `needs input:` 줄로 턴을 끝낸다.
