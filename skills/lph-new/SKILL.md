---
name: lph-new
description: "빈 폴더·새 저장소 부트스트랩에 사용한다 — git 초기화, 기본 설정 파일, 하네스 배선, CI(분 절약) 세팅, 초기 커밋, 원하면 GitHub 원격 생성까지. 이미 진행 중인 저장소는 lph-init, 쌓인 이력에서 지식을 소급 도입하는 부트스트랩은 knowledge-distill을 쓴다."
---

# LPH New 어댑터

공용 기준은 `${CLAUDE_PLUGIN_ROOT}/harness/protocols/lph-new.md`다. 빈 폴더(또는 커밋이 아직 없는 새
저장소)를 하네스 표준 저장소로 세운다.

## Trigger
- `/lph-new` 명령.
- "새 저장소 만들어", "빈 폴더에 프로젝트 세팅", "레포 부트스트랩", "git 초기화부터 CI까지".

## 대상이 아님
- 이미 커밋이 있는 저장소 → `/lph-init --retrofit`(먼저 `--dry-run`).
- `.harness.json`이 이미 있음 → `/lph-doctor` 또는 `/lph-init`.
- 쌓인 이력에서 gotchas·invariants를 소급 도입 → `$knowledge-distill --bootstrap`.

## 실행

1. 사전 점검(위 대상 판정, git user 설정).
2. `AskUserQuestion` 1회로 스택(미정/스캐폴더)과 GitHub 원격(만들지 않음/private/public)을 묻는다.
   백그라운드 작업이 남아 있으면 질문을 띄우지 않는다.
3. 스택을 골랐으면 공식 스캐폴더를 비대화형으로 먼저 돌린다(충돌하면 임시 하위 디렉터리 후 병합).
4. 엔진:

   ```sh
   node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/new-repo.mjs" --name <name> --description "<설명>" --dry-run
   node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/new-repo.mjs" --name <name> --description "<설명>" --commit
   ```

5. 스택을 골랐으면 `lint`·`build`·`test:run`을 실제 도구로 바꾸고
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/gate.mjs"`가 WARNING 없이 통과해야 완료다. 스택 미정이면
   "미설정"을 공시한다.
6. 원격을 고른 경우에만 `new-repo.mjs publish-check` 출력을 보여 주고 두 번째 확인을 받은 뒤
   `gh repo create … --source . --remote origin` → `git push -u origin main` → squash 머지 설정. 브랜치
   보호는 기본으로 걸지 않는다(Free 개인 private은 불가).
7. 리포트(만든 것·미설정 항목·CI 감사), 다음 단계는 `$next-feature`.

질문은 최대 두 번이다(의도 1회 + 공개 직전 1회). 상세 절차와 실패 모드는 프로토콜을 따른다.
