---
name: design-pick
description: "화면 배치나 디자인을 눈으로 보고 정해야 할 때, 단계(PRD·ADR·구현·작업 단위 밖)와 관계없이 목업을 만들어 브라우저로 보여 주고 선택과 의견을 바로 제출받는다. '시안 보여줘', '레이아웃 비교', 'UI 대안 골라볼게', '디자인 확인', 'design pick' 등에 사용한다."
---

# Design Pick 어댑터

공용 기준은 `${CLAUDE_PLUGIN_ROOT}/harness/protocols/design-pick.md`다. 이 스킬은 어느 단계에서든 부를 수
있고, 결정만 돌려준다(`stage`·승인 상태를 바꾸지 않는다).

## 실행 순서

1. `${CLAUDE_PLUGIN_ROOT}/harness/protocols/design-pick.md`를 읽는다.
2. 필요한 단계를 고른다: 배치가 열려 있으면 **골격**(대안 2개 이상), 배치가 정해졌으면 **디자인 각**. 기존
   패턴 그대로면 디자인 각은 이유 1줄과 함께 생략한다.
3. `${CLAUDE_PLUGIN_ROOT}/harness/roles/designer.md`로 **내용 파일**(`<lph-design kind=… title=…>` + `<section
   data-label>`)을 `Write`한다. 셸(`harness/templates/design/shell/`)은 읽지 않는다.
4. 디자인 각이면 `--bundle <임시 html>`로 조립해 프로토콜 "제출받기" 2의 Playwright CLI 명령(플러그인 설정으로
   `file://` 허용, 주소 끝 `#capture`)으로 열고, 화면·변형마다 프레임(`.lph-fit`) 한 장씩 캡처해 확인하고 고친다.
   골격은 생략한다.
5. **메인 대화에서** `Bash`의 `run_in_background: true`로 서버를 띄운다.
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/harness/design-pick.mjs" --file <내용 파일> [--share lan]`
   출력 파일에서 `READY` 줄을 읽어 `url`·`reused`를 얻는다. 종료 코드 2면 이유대로 내용 파일을 고쳐 다시 띄운다.
6. `[디자인 골격 비교 열기](<url>)`로 링크를 주고 턴을 끝낸다(아래 "대기 방식").
7. 서버가 끝나면 `RESULT` JSON을 읽는다. `confirm`이면 다음 단계 또는 기록으로(사용자의 탭은 저절로 닫힌다).
   `revise`면 내용 파일만 `Edit`하고(통째로 다시 쓰지 않는다) 4번부터.
8. 결정을 기록처 하나에 남긴다(ADR을 쓰는 단위는 `adr.md`, 아니면 `notes.md` `## 결정`). 그다음 부른 단계로
   돌아간다.

## Claude Code — 대기 방식 (필수)

제출 대기는 다른 스킬의 "단계 핸드오프 종료"(`AskUserQuestion`으로 끝내기)와 다르다.

- **`AskUserQuestion`을 띄우지 않는다.** 질문이 열려 있으면 백그라운드 명령 종료 알림이 전달되지 않아, 제출해도
  세션이 이어지지 않는다.
- 턴의 마지막 줄을 `needs input: 디자인 페이지에서 <무엇>을 고르고 제출해 주세요`로 끝낸다. 세션이 "입력
  필요"로 표시되고, 제출하면 알림이 세션을 깨운다.
- `PushNotification`이 있으면 링크 준비를 한 줄로 알린다.
- 서버를 서브에이전트에서 띄우거나 `nohup`·`&`로 분리하지 않는다. 폴링하지 않는다.
- 사용자가 대화로 답하면 그 답을 쓰고 `TaskStop`으로 서버를 정지한다.
- **수정 라운드에서 READY의 `reused`가 `true`면 링크를 다시 주지 않는다.** 사용자가 열어 둔 탭이 "다시 작업
  중…"으로 기다리다 새 라운드로 저절로 바뀐다. "열려 있는 탭이 자동으로 바뀝니다"와 바꾼 점만 적고 위처럼
  `needs input:`으로 끝낸다. `false`면 새 링크를 준다. 직전 라운드가 제출 없이 중단됐으면 기다리는 탭이 없으니
  `reused`와 관계없이 링크를 다시 준다.

## Claude Code — 휴대폰

Remote Control로 연결된 휴대폰에서는 `127.0.0.1`이 열리지 않는다. 사용자가 휴대폰이라고 하거나 링크가 안
열린다고 하면 **이 컴퓨터와 같은 와이파이인지** 묻는다. 맞고 사용자가 동의하면 `--share lan`으로 띄운다.
아니면 화면별 스크린샷을 `SendUserFile`로 보내고 대화로 답받는다. 그 밖의 원격 접근은 지원하지 않는다.

## Claude Code — Background 세션 result 형식 (필수)

background 세션에서 `result:` 라인을 출력할 때 **맨 앞에 반드시 `[design-pick]`을 붙인다.**

- 형식: `result: [design-pick] {한 줄 요약}`
- 예: `result: [design-pick] 목록 화면 대안 B 채택 — notes.md에 기록`
- 다른 스킬 안에서 불렸으면 `result:`는 그 스킬이 자기 형식으로 낸다.
