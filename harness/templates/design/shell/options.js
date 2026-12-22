/* global lphReadContent, lphFrameDoc, lphWireSubmit */
// 골격 단계: 내용 파일의 <section data-label>마다 대안 카드(라디오·목업·의견 칸)를 만든다. 목업은 디자인 각과 같이
// 격리된 iframe(sandbox="allow-scripts", srcdoc)에 렌더한다 — 목업의 자유 CSS(header·main·button 같은 요소 선택자)가
// 제출 페이지를 다시 칠하거나 버튼을 숨기지 못하고, 목업 스크립트가 의견 칸에 닿지 못한다.
(function(){
  var content = lphReadContent();
  var grid = document.getElementById('lph-grid');
  var cards = [];
  var MIN_H = 120, MAX_H = 1600;

  // 셸 색을 프레임에 넘겨 중립 프리미티브(.box·.bar·.row)가 밝은·어두운 테마 모두에서 셸과 같은 톤으로 보이게 한다.
  var cs = getComputedStyle(document.documentElement);
  var tone = ['--lph-fg', '--lph-muted', '--lph-line', '--lph-card'].map(function(v){ return v + ':' + cs.getPropertyValue(v).trim(); }).join(';');
  var frameStyle = '<style>:root{' + tone + '}*{box-sizing:border-box}html,body{margin:0}' +
    'body{padding:14px;background:var(--lph-card);color:var(--lph-fg);' +
    'font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans KR",sans-serif}' +
    '.box{border:1px dashed var(--lph-line);border-radius:8px;padding:10px;margin:6px 0;color:var(--lph-muted)}' +
    '.bar{height:12px;border-radius:6px;background:var(--lph-line);margin:6px 0}' +
    '.row{display:flex;gap:8px}.row>*{flex:1;min-width:0}</style>';
  // 프레임이 자기 내용 높이를 알려 카드가 목업 높이를 따라간다. 100vh 규칙과 맞물려 커지기만 할 수 있어 상한을 둔다.
  var reporter = '<script>(function(){var last=0;function s(){var h=Math.ceil(document.documentElement.scrollHeight);' +
    'if(h!==last){last=h;parent.postMessage({lphHeight:h},"*");}}' +
    'addEventListener("load",s);if(window.ResizeObserver)new ResizeObserver(s).observe(document.documentElement);s();})();<' + '/script>';

  content.sections.forEach(function(section, i){ cards.push(makeCard(section, i)); });

  function makeCard(section, i){
    var label = section.getAttribute('data-label');
    var card = document.createElement('section');
    card.className = 'lph-option';
    card.setAttribute('data-label', label);

    var head = document.createElement('header');
    head.className = 'lph-option-head';
    var pick = document.createElement('label');
    var radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'lph-base';
    radio.value = label;
    pick.appendChild(radio);
    pick.appendChild(document.createTextNode(label));
    head.appendChild(pick);
    card.appendChild(head);

    if (section.getAttribute('data-sum')) {
      var sum = document.createElement('p');
      sum.className = 'lph-sum';
      sum.textContent = section.getAttribute('data-sum');
      card.appendChild(sum);
    }

    var mockup = document.createElement('div');
    mockup.className = 'lph-mockup';
    var frame = document.createElement('iframe');
    frame.title = label + ' 목업';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.style.height = MIN_H + 'px';
    // section 자신의 class·style도 목업이다. 셸이 쓰는 표지 속성만 뗀다.
    var copy = section.cloneNode(true);
    copy.removeAttribute('data-label');
    copy.removeAttribute('data-sum');
    frame.srcdoc = lphFrameDoc(frameStyle + content.style + reporter, copy.outerHTML);
    mockup.appendChild(frame);
    card.appendChild(mockup);

    var notes = document.createElement('div');
    notes.className = 'lph-notes';
    var nl = document.createElement('label');
    var ta = document.createElement('textarea');
    ta.id = 'lph-notes-' + (i + 1);
    ta.className = 'lph-ta';
    ta.setAttribute('autocomplete', 'off');
    ta.placeholder = '예: CTA를 상단으로, 배지는 우측 정렬…';
    nl.htmlFor = ta.id;
    nl.textContent = label + ' 구조 수정 요구사항';
    notes.appendChild(nl);
    notes.appendChild(ta);
    card.appendChild(notes);

    grid.appendChild(card);
    return { el: card, label: label, notes: ta, radio: radio, frame: frame };
  }

  // 높이 알림은 우리가 만든 프레임에서 온 것만 받는다(샌드박스 프레임의 출처는 'null'이라 source로 가린다).
  window.addEventListener('message', function(e){
    var h = e.data && e.data.lphHeight;
    if (typeof h !== 'number') return;
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].frame.contentWindow === e.source) {
        cards[i].frame.style.height = Math.max(MIN_H, Math.min(MAX_H, h)) + 'px';
        return;
      }
    }
  });

  grid.addEventListener('change', function(e){
    if (e.target.name !== 'lph-base') return;
    cards.forEach(function(c){ c.el.classList.toggle('lph-selected', c.radio === e.target); });
  });

  function base(){ for (var i = 0; i < cards.length; i++) if (cards[i].radio.checked) return cards[i].radio; return null; }
  lphWireSubmit(function(verdict){
    return {
      stage: 'options',
      title: document.querySelector('.lph-top h1').textContent.trim(),
      verdict: verdict,
      base: base() ? base().value : '',
      overall: document.getElementById('lph-overall').value.trim(),
      items: cards.map(function(c){ return { label: c.label, choice: null, note: c.notes.value.trim() }; })
    };
  }, function(){ return base() ? '' : '베이스로 삼을 대안을 먼저 골라 주세요.'; }, cards.length);
})();
