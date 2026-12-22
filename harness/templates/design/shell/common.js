/* exported lphReadContent, lphFrameDoc, lphWireSubmit */
// design-pick 공통부(골격·디자인 각 공용). 단계별 스크립트가 lphReadContent()로 내용을 읽어 화면을 만든 뒤
// lphWireSubmit(collect, missing, count)를 부른다.
//
// design-pick 서버로 열면 meta[name="lph-submit"]·meta[name="lph-round"]가 주입돼 버튼이 바로 제출한다.
// 파일로 열었거나(--bundle) 전송에 실패하면 같은 버튼이 붙여넣을 요약을 만든다.
//   이대로 진행    → 제출 뒤 탭을 닫는다. 브라우저가 막으면 닫아도 된다고 알린다.
//   고쳐서 다시 보기 → "다시 작업 중…"을 띄우고 /status를 폴링하다가, 에이전트가 같은 주소로 다음 라운드를 띄우면
//                    이 탭을 새로 불러온다. 라운드 사이에는 서버가 없으므로 연결 오류는 정상이다.
// 내용 파일을 읽는다. 서버가 JSON 문자열로 넣어 두므로 여기서 따로 파싱한다 — 내용 속 마크업(닫히지 않은 주석,
// <textarea/> 등)이 셸 문서의 파싱에 끼어들어 제출 스크립트를 삼키지 못한다. <lph-design>의 직계 자식 중
// section[data-label]은 화면 재료로, <style>은 목업 프레임에 넣을 스타일로 돌려준다. 나머지(맥락 문단)는 서식 태그만
// 남겨(속성·스크립트·폼·스타일 없이) 제목 아래로 옮긴다 — 셸 문서에서 도는 것은 셸 스크립트뿐이다.
var LPH_KEEP = /^(p|b|strong|em|i|u|s|small|mark|code|kbd|sub|sup|br|span|ul|ol|li|h2|h3|h4|blockquote)$/i;
var LPH_DROP = /^(script|style|template|noscript|iframe|object|embed|svg|math|textarea|select|button|input|form|meta|link|base|title)$/i;
function lphSafeCopy(node){
  if (node.nodeType === 3) return document.createTextNode(node.textContent);
  if (node.nodeType !== 1 || LPH_DROP.test(node.tagName)) return null;
  var copy = LPH_KEEP.test(node.tagName) ? document.createElement(node.tagName.toLowerCase()) : document.createDocumentFragment();
  Array.prototype.forEach.call(node.childNodes, function(child){ var c = lphSafeCopy(child); if (c) copy.appendChild(c); });
  return copy;
}
function lphReadContent(){
  var holder = document.createElement('template');
  try { holder.innerHTML = JSON.parse(document.getElementById('lph-content').textContent); } catch { /* 비면 lphWireSubmit이 알린다 */ }
  var root = holder.content.querySelector('lph-design') || holder.content;
  var context = document.getElementById('lph-context');
  var out = { sections: [], style: '' };
  Array.prototype.slice.call(root.childNodes).forEach(function(node){
    if (node.nodeType === 1 && node.matches('section[data-label]')) { out.sections.push(node); return; }
    if (node.nodeType === 1 && node.matches('style')) { out.style += node.outerHTML; return; }
    var safe = lphSafeCopy(node);
    if (safe && safe.textContent.trim()) context.appendChild(safe);
  });
  return out;
}

// 목업 프레임(sandbox="allow-scripts", allow-same-origin 없음)의 문서. 목업의 CSS·스크립트는 제출 페이지에 닿지 못한다.
// 목업 속 링크를 누르면 프레임이 바깥 주소로 이동하려다 CSP에 막혀 빈 화면이 된다. 이동은 막고 #앵커만 따라간다.
function lphFrameDoc(head, body, viewport){
  var linkGuard = '<script>document.addEventListener("click",function(e){' +
    'var a=e.target.closest&&e.target.closest("a[href]");if(!a)return;e.preventDefault();' +
    'var h=a.getAttribute("href"),t=h.length>1&&h[0]==="#"&&document.getElementById(h.slice(1));if(t)t.scrollIntoView();' +
    '});<' + '/script>';
  return '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8" />' +
    (viewport ? '<meta name="viewport" content="width=' + viewport + '" />' : '') + linkGuard + head +
    '</head><body>' + body + '</body></html>';
}

var lphWireSubmit = (function(){
  // 스크립트가 DOM을 바꾸기 전의 본문(내용 template 포함). 시안이 바뀌면 옛 의견이 엉뚱한 칸에 들어가지 않게 초안을 버린다.
  var source = document.body.innerHTML;
  var POLL_FAST_MS = 1500, POLL_SLOW_MS = 5000, SLOW_AFTER_MS = 120000, LATE_AFTER_MS = 600000, CLOSE_GRACE_MS = 300;

  return function(collect, missing, count){
    var meta = document.querySelector('meta[name="lph-submit"]');
    var roundMeta = document.querySelector('meta[name="lph-round"]');
    var round = roundMeta ? parseInt(roundMeta.content, 10) : null;
    var buttons = [document.getElementById('lph-confirm'), document.getElementById('lph-revise')];
    var status = document.getElementById('lph-status');
    var hash = 5381;
    for (var i = 0; i < source.length; i++) hash = (hash * 33 ^ source.charCodeAt(i)) >>> 0;
    var draftKey = 'lph-draft:' + location.pathname + ':' + hash;
    // 지난 라운드 탭에서 적은 전체 의견을 새 라운드 화면으로 옮겨 주는 칸(라운드와 무관한 키).
    var carryKey = 'lph-carry:' + location.pathname;
    var fields = Array.prototype.slice.call(document.querySelectorAll('textarea[id], input[type="radio"]'))
      .filter(function(el){ return !el.readOnly && !el.closest('.lph-mockup'); });

    function say(text, kind){ status.textContent = text; status.className = 'lph-status' + (kind ? ' lph-' + kind : ''); }

    // 휴대폰 브라우저는 뒤로 간 탭을 자주 버린다. 적던 내용을 탭 단위로 보관해 새로고침에도 되살린다.
    function saveDraft(){
      try { sessionStorage.setItem(draftKey, JSON.stringify(fields.map(function(el){ return el.type === 'radio' ? el.checked : el.value; }))); } catch { /* 저장 불가 환경 */ }
    }
    try {
      var saved = JSON.parse(sessionStorage.getItem(draftKey) || 'null');
      if (saved && saved.length === fields.length) fields.forEach(function(el, i){
        if (el.type !== 'radio') { el.value = saved[i]; return; }
        if (saved[i]) { el.checked = true; el.dispatchEvent(new Event('change', { bubbles: true })); }
      });
    } catch { /* 저장 불가 환경 */ }
    try {
      var carry = JSON.parse(sessionStorage.getItem(carryKey) || 'null');
      if (carry && round !== null && round > carry.round) {
        var overall = document.getElementById('lph-overall');
        if (!overall.value) overall.value = carry.overall;
        sessionStorage.removeItem(carryKey);
        saveDraft();
      }
    } catch { /* 저장 불가 환경 */ }
    document.addEventListener('input', saveDraft);
    document.addEventListener('change', saveDraft);

    function summary(r){
      var lines = ['=== 디자인 결정 요약 (에이전트에게 붙여넣기) ===', '대상: ' + r.title,
        '판정: ' + (r.verdict === 'confirm' ? '이대로 진행' : '고쳐서 다시 보기')];
      if (r.base !== null) lines.push('베이스: ' + (r.base || '(아직 선택 안 함)'));
      lines.push('전체 의견: ' + (r.overall || '(없음)'), '항목별:');
      r.items.forEach(function(it){
        lines.push('- ' + it.label + (it.choice === null ? '' : ' (선택: ' + (it.choice || '아직 선택 안 함') + ')') + ': ' + (it.note || '(없음)'));
      });
      return lines.join('\n');
    }
    function showSummary(r){
      document.getElementById('lph-fallback').hidden = false;
      document.getElementById('lph-summary').value = summary(r);
    }

    function closeTab(){
      say('제출했습니다. 탭을 닫습니다…', 'ok');
      try { window.close(); } catch { /* 닫기 불가 */ }
      // 사용자가 직접 연 탭(히스토리가 여럿 등)은 브라우저가 닫기를 막는다. 닫혔으면 이 타이머는 돌지 않는다.
      setTimeout(function(){ say('제출했습니다. 에이전트가 이어서 작업합니다. 이 탭은 닫아도 됩니다.', 'ok'); }, CLOSE_GRACE_MS);
    }

    function waitForNextRound(){
      document.getElementById('lph-overlay').hidden = false;
      say('제출했습니다. 에이전트가 화면을 고치는 중입니다.', 'ok');
      var started = Date.now();
      function schedule(){ setTimeout(tick, Date.now() - started < SLOW_AFTER_MS ? POLL_FAST_MS : POLL_SLOW_MS); }
      function tick(){
        if (Date.now() - started >= LATE_AFTER_MS) document.getElementById('lph-overlay-late').hidden = false;
        var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        var guard = ctrl ? setTimeout(function(){ ctrl.abort(); }, 4000) : null;
        fetch('status', { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
          .then(function(res){ return res.ok ? res.json() : null; })
          .then(function(data){
            clearTimeout(guard);
            if (data && typeof data.round === 'number' && data.round > round) {
              document.getElementById('lph-overall').value = '';
              location.reload();
              return;
            }
            schedule();
          }, function(){ clearTimeout(guard); schedule(); });
      }
      schedule();
    }

    function act(verdict){
      var problem = verdict === 'confirm' ? missing() : '';
      if (problem) { say(problem, 'error'); return; }
      var result;
      try { result = collect(verdict); }
      catch (err) { say('선택을 읽지 못했습니다(' + err.message + '). 이 문구를 에이전트에게 알려 주세요.', 'error'); return; }
      if (!meta) { showSummary(result); say('요약을 만들었습니다. 복사해서 에이전트 대화창에 붙여넣어 주세요.', 'ok'); return; }
      result.round = round;
      buttons.forEach(function(b){ b.disabled = true; });
      say('제출하는 중입니다…');
      fetch(meta.content, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) })
        .then(function(res){ return res.json().then(function(data){
          if (res.status === 409) return data.reason === 'round' ? 'stale' : 'taken';
          if (!data.ok) throw new Error(data.error);
          return 'ok';
        }); })
        .then(function(outcome){
          // 지난 라운드의 화면이다(다른 탭·기기가 먼저 다음 라운드로 넘어갔다). 적은 내용은 지우지 않는다 — 칸과 초안을
          // 그대로 두고, 복사할 요약을 보이고, 전체 의견은 새 라운드 화면으로 옮겨 둔다.
          if (outcome === 'stale') {
            showSummary(result);
            try { sessionStorage.setItem(carryKey, JSON.stringify({ round: round, overall: result.overall })); } catch { /* 저장 불가 환경 */ }
            document.getElementById('lph-reload').hidden = false;
            say('이 화면은 지난 라운드라 제출되지 않았습니다. 적은 내용은 그대로 있습니다 — 아래 요약을 복사해 두고 ' +
              '"최신 화면 열기"를 눌러 주세요. 전체 의견은 새 화면에 옮겨 둡니다.', 'error');
            return;
          }
          fields.forEach(function(el){ el.disabled = true; });
          document.getElementById('lph-fallback').hidden = true;
          try { sessionStorage.removeItem(draftKey); } catch { /* 저장 불가 환경 */ }
          if (outcome === 'taken') {
            showSummary(result);
            say('이미 제출된 페이지라 이번 내용은 전달되지 않았습니다. 에이전트는 처음 제출된 내용으로 작업합니다. ' +
              '바꿀 점은 아래 요약을 복사해 대화창에 붙여넣어 주세요.', 'error');
          } else if (verdict === 'confirm') {
            closeTab();
          } else {
            waitForNextRound();
          }
        })
        .catch(function(err){
          buttons.forEach(function(b){ b.disabled = b === buttons[0] && !count; });
          showSummary(result);
          say('제출하지 못했습니다(' + err.message + '). 다시 누르거나, 아래 요약을 복사해 대화창에 붙여넣어 주세요.', 'error');
        });
    }
    buttons[0].addEventListener('click', function(){ act('confirm'); });
    buttons[1].addEventListener('click', function(){ act('revise'); });
    document.getElementById('lph-reload').addEventListener('click', function(){ location.reload(); });
    if (!meta) {
      // 탭 닫기·같은 탭 다시 보기는 서버로 열었을 때만 일어난다. 파일로 열면 두 버튼 모두 요약만 만든다.
      document.getElementById('lph-hint').hidden = true;
      say('파일로 열려 있어 바로 제출되지 않습니다. 버튼을 누르면 붙여넣을 요약을 만듭니다.');
    }
    // 내용에서 화면을 하나도 못 만들었으면 빈 결정이 "이대로 진행"으로 넘어가지 않게 막는다.
    if (!count) {
      buttons[0].disabled = true;
      say('내용 파일에서 고를 대안·화면을 찾지 못했습니다. "고쳐서 다시 보기"를 눌러 에이전트에게 알려 주세요.', 'error');
    }

    document.getElementById('lph-copy').addEventListener('click', function(){
      var out = document.getElementById('lph-summary');
      out.select();
      var ok;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(out.value).then(function(){}, function(){});
      }
      this.textContent = ok ? '복사됨 ✓' : '직접 선택해 복사(Ctrl/Cmd+C)';
      var b = this; setTimeout(function(){ b.textContent = '복사'; }, 1800);
    });
  };
})();
