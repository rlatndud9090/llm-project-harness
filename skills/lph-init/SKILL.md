---
name: lph-init
description: "소비 프로젝트를 LLM Project Harness 플러그인에 적용하거나 옛 devDependency/submodule 설치에서 이관할 때 사용한다. 완료 시 init한 lph 버전을 .harness.json에 마지막 정합 버전으로 기록한다."
---

# LPH Init 어댑터

공용 기준은 `harness/protocols/lph-init.md`다. 하네스는 이제 **Claude Code 플러그인**으로
배포되고, 엔진·스킬·커맨드·에이전트는 전부 플러그인 안에만 있다. 소비 저장소에는 얇은 배선만
남는다 — `.harness` 심볼릭 링크도, devDependency도, 엔진 사본도 없다.

> 예전 이름은 `harness-init`이었다. 슬래시 진입점은 이제 `/lph-init`이다(엔진 스크립트는
> 그대로 `scripts/harness/init.mjs`).

## 무엇을 하나

소비 저장소의 하네스 발자국을 배선한다.

- `.harness.json` — 플러그인이 키로 삼는 루트 플래그(적용 표식 + **마지막 정합 버전**).
- `.claude/settings.json` — `extraKnownMarketplaces` + `enabledPlugins` additive 병합(다른 키 보존).
  세션 모델 기본값(`model: "opus"`, `modelSettings["claude-opus-5-5"].effortLevel: "high"`)은 비어 있을
  때만 넣는다. 팀이 원치 않으면 `--no-model-defaults`. 정본: `${CLAUDE_PLUGIN_ROOT}/harness/guides/model-routing.md`.
- `.github/workflows/harness.yml` — CI 게이트(공용 composite action 호출, local-first 정책).
- docs 스캐폴드 — `AGENTS.md`, `docs/raw/README.md`, `docs/wiki/index.md`(없을 때만).
- 지식 계층 — 신규 스캐폴드만 `docs/knowledge` 마커를 시드하고(retrofit은 안 만든다), `AGENTS.md`
  마커 블록에 코드 수정 전 `knowledge.mjs brief --paths` 조회 한 줄을 넣는다(멱등).
- (opt-in) git 훅 — `pre-commit`(하네스 검사)·`commit-msg`(`관련 문서:` 검증 + 로컬 gate 증거 trailer).

## 마지막 정합 버전 기록 (lph-doctor 연동)

`/lph-init`은 완료 시 **현재 플러그인 버전을 `.harness.json`의 `version` 필드에 쓴다** — 이 값이
"이 프로젝트가 마지막으로 정합(reconcile)한 lph 버전"이다. `/lph-doctor`가 이후 세션에서 이
값과 설치된 플러그인 버전을 비교해 버전 범프·배선 drift를 감지한다. 그래서 배선을 바꾸는 버전
업데이트 후에는 `/lph-init`을 다시 돌리면(멱등) 훅 경로 재-bake와 함께 이 버전이 올라가
drift가 해소된다. 처음 적용이라 아직 이 값이 없으면 `/lph-doctor`가 `/lph-init`을 안내한다.

## 신규 적용

빈 폴더·커밋 없는 새 저장소는 `/lph-new`가 git 초기화부터 이 배선까지 함께 한다.

Claude Code에서 마켓플레이스를 등록·활성화한 뒤 소비 프로젝트 루트에서 실행한다.

```text
/plugin marketplace add rlatndud9090/llm-project-harness
/lph-init
```

멱등하다. 다시 실행해도 기존 파일은 덮지 않고, `.harness.json`은 version만 현재 플러그인
버전으로 갱신하며, settings.json은 필요한 키만 병합한다.

## retrofit / dry-run

이미 진행 중인 프로젝트는 기존 파일을 보존하는 `--retrofit`을 쓴다.

```text
/lph-init --retrofit --dry-run
/lph-init --retrofit --report lph-init-report.md
```

기존 `AGENTS.md`·`docs/wiki/index.md`는 덮지 않고 marker block만 upsert한다.

## CI (local-first, 증거 기반)

`.github/workflows/harness.yml`은 main-타겟 PR만 게이트한다(`push` 트리거 없음, concurrency 취소,
`timeout-minutes: 20`, `with:` 없음 — 정책 기본값은 action이 정한다). 기본 정책 local-first는
`harness:check`를 항상 돌리고, lint·build·test는 다음일 때만 건너뛴다: `docs/` 전용 PR, 또는 PR 커밋의
`Harness-Gate` trailer가 PR head 트리와 같고 브랜치가 최신 base를 포함하며 의존성·lockfile·런타임 버전·CI
설정 변경이 없을 때. 그 밖(증거 없음·판정 불가·`ci:full` 라벨)은 full이다.

- 코드 변경마다 full: action 스텝에 `with:` / `policy: full`.
- 한 PR만 full: `ci:full` 라벨 + 새 push(라벨 후 Re-run은 무효).
- 브랜치 보호는 전제하지 않는다(Free 개인 private 레포는 불가). 대신 push 직전 base를 동기화한다:
  `git merge --no-commit --no-ff origin/main` → gate → `git commit`.

세션 내 전체 게이트는 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`다. 커밋할 트리 그대로 통과시킨
뒤 다른 편집 없이 커밋하면 commit-msg 훅이 trailer를 붙인다. trailer를 손으로 쓰지 않는다.

## CI 감사와 설정 (기존 저장소)

init은 끝에 CI 감사 요약을 낸다(진단 전용, 커스텀 워크플로는 자동 수정 안 함).

1. 하네스 CI가 구버전이면 `/lph-init --refresh-workflow --dry-run`을 먼저 돌리고, 교체하면 사라질 줄
   (템플릿에 없는 job·step)을 요약해 보여 준 뒤 `AskUserQuestion`으로 교체 여부를 묻는다. 템플릿 밖 job이
   있으면 기본 선택지는 수동 병합 안내다. 교체하면 기존은 `.bak`로 백업된다.
2. 커스텀 워크플로 finding은 제안 패치를 보여 주고 사용자 확인 후에만 편집한다.
3. 고친 뒤 `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/ci-audit.mjs"`로 다시 확인한다.

## git 훅

`pre-commit`은 하네스 아티팩트 검사, `commit-msg`는 `관련 문서:` 검증 뒤 `gate-evidence.mjs trailer`로
`Harness-Gate` trailer를 붙인다. 훅에는 init 시점 엔진 절대경로가 구워지고, 플러그인 갱신으로 그 경로가
사라지면 재-init 안내만 내고 통과한다(fail-open). `core.hooksPath`가 git 디렉터리 밖(husky·전역 훅)이면
설치하지 않고 이어 붙일 줄을 경고한다. 훅을 설치할 때 `.git/info/exclude`에 에이전트 산출물 경로의 로컬
제외 블록을 멱등하게 넣는다.

## 옛 설치에서 이관

옛 devDependency/submodule 설치는 `/lph-init`이 자동 감지·정리한다: `.harness` 심볼릭
링크 제거, `package.json`의 `llm-project-harness` devDependency와 `link.mjs` postinstall
제거, `.harness-sync` 제거, 옛 마운트를 가리키던 어댑터 심볼릭 링크 제거. 실제 로컬 파일은
건드리지 않는다. git submodule였다면 이관 전에 서브모듈을 먼저 제거한다(자세한 절차는
`harness/protocols/lph-init.md`의 "옛 설치에서 이관" 참고).

소비 프로젝트의 `docs/raw/`, `docs/wiki/`, `AGENTS.md`는 프로젝트 소유다. 플러그인이 제공하는
스킬(`/next-feature`, `/kickoff` 등)은 소비 저장소에서 직접 수정하지 않는다.
