/* global lphReadContent, lphFrameDoc, lphWireSubmit */
// 디자인 각: 내용 파일의 <section data-label data-frame>마다 화면 섹션을 만들고, 목업을 실제 뷰포트 크기의
// 격리된 iframe(sandbox="allow-scripts", srcdoc)에 프로젝트 스타일과 함께 렌더한다.
(function(){
  var content = lphReadContent();
  var host = document.getElementById('lph-screens');
  var tabs = document.getElementById('lph-tabs');
  var fitBox = document.getElementById('lph-fit');
  var projectStyle = content.style;
  var sources = content.sections;
  // 자체 확인 캡처(주소 끝 #capture)에서는 고정 탭 줄이 요소 스크린샷의 프레임 위를 덮지 않게 한다.
  if (location.hash === '#capture') document.body.classList.add('lph-capture');

  var frames = [];
  // 프레임은 data-frame × data-frame-height 뷰포트 크기로 고정한다. 내용 높이에 맞춰 늘리지 않는다 —
  // 프로젝트 CSS의 100vh(min-h-screen 등) 규칙이 프레임 높이를 따라 커지며 무한 루프가 되기 때문이다.
  function layout(item){
    var avail = item.stage.clientWidth - 24;
    var scale = (fitBox.checked && avail > 0) ? Math.min(1, avail / item.width) : 1;
    item.frame.style.transform = scale < 1 ? 'scale(' + scale + ')' : '';
    item.box.style.width = Math.round(item.width * scale) + 'px';
    item.box.style.height = Math.round(item.height * scale) + 'px';
    if (item.scaleNote) item.scaleNote.textContent = scale < 1 ? '축소 ' + Math.round(scale * 100) + '%' : '';
  }
  function layoutAll(){ frames.forEach(layout); }
  function el(tag, cls, text){
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  var screens = sources.map(function(src, si){
    var id = 'lph-screen-' + (si + 1);
    var label = src.getAttribute('data-label');
    var width = parseInt(src.getAttribute('data-frame'), 10) || 1280;
    var height = parseInt(src.getAttribute('data-frame-height'), 10) || (width >= 768 ? 800 : 844);
    var screen = el('section', 'lph-screen');
    screen.id = id;
    var head = el('header', 'lph-screen-head');
    head.appendChild(el('h2', 'lph-screen-title', label));
    head.appendChild(el('span', 'lph-badge', width + '×' + height + 'px'));
    var scaleNote = head.appendChild(el('span', 'lph-hint'));
    screen.appendChild(head);

    var a = el('a', null, label);
    a.href = '#' + id;
    tabs.appendChild(a);

    // 변형은 <template data-variant="이름">이다. 없으면 섹션 안 마크업 전체가 변형 하나다.
    var tpls = Array.prototype.slice.call(src.querySelectorAll(':scope > template[data-variant]'));
    var variants = tpls.length
      ? tpls.map(function(t, vi){ return { name: t.getAttribute('data-variant') || ('변형 ' + (vi + 1)), html: t.innerHTML }; })
      : [{ name: '기본', html: src.innerHTML }];
    var multi = variants.length > 1;
    if (multi) {
      screen.classList.add('lph-multi');
      screen.setAttribute('role', 'radiogroup');
      screen.setAttribute('aria-label', label + ' 변형 선택');
    }

    var radios = [];
    variants.forEach(function(v, vi){
      var box = el('div', 'lph-variant');
      var vhead = el('label', 'lph-variant-head');
      var radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'lph-pick-' + id;
      radio.value = v.name;
      radios.push(radio);
      vhead.appendChild(radio);
      vhead.appendChild(document.createTextNode(v.name));
      box.appendChild(vhead);

      var stage = el('div', 'lph-stage');
      var fit = el('div', 'lph-fit');
      var frame = document.createElement('iframe');
      frame.title = label + ' · ' + v.name;
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.style.width = width + 'px';
      frame.style.height = height + 'px';
      frame.srcdoc = lphFrameDoc(projectStyle, v.html, width);
      fit.appendChild(frame);
      stage.appendChild(fit);
      box.appendChild(stage);
      screen.appendChild(box);
      frames.push({ stage: stage, box: fit, frame: frame, width: width, height: height, scaleNote: vi === 0 ? scaleNote : null });
    });

    screen.addEventListener('change', function(e){
      if (e.target.name !== 'lph-pick-' + id) return;
      Array.prototype.forEach.call(screen.querySelectorAll('.lph-variant'), function(v){
        v.classList.toggle('lph-picked', v.contains(e.target));
      });
    });

    var notes = el('div', 'lph-notes');
    var ta = el('textarea', 'lph-ta');
    ta.id = id + '-notes';
    ta.setAttribute('autocomplete', 'off');
    ta.placeholder = '예: 카드 간격을 좁게, 날짜를 제목 옆으로, 빈 상태 문구를 더 구체적으로…';
    var nl = el('label', null, label + ' 세부 수정 요구사항');
    nl.htmlFor = ta.id;
    notes.appendChild(nl);
    notes.appendChild(ta);
    screen.appendChild(notes);
    host.appendChild(screen);
    return { el: screen, label: label, multi: multi, radios: radios, notes: ta };
  });

  layoutAll();
  window.addEventListener('resize', layoutAll);
  fitBox.addEventListener('change', layoutAll);

  if ('IntersectionObserver' in window) {
    var links = tabs.querySelectorAll('a');
    var io = new IntersectionObserver(function(entries){
      entries.forEach(function(en){
        if (!en.isIntersecting) return;
        links.forEach(function(l){
          var on = l.getAttribute('href') === '#' + en.target.id;
          l.classList.toggle('lph-active', on);
          if (on) l.setAttribute('aria-current', 'true'); else l.removeAttribute('aria-current');
        });
      });
    }, { rootMargin: '-40% 0px -55% 0px' });
    screens.forEach(function(s){ io.observe(s.el); });
  }

  function picked(s){ for (var i = 0; i < s.radios.length; i++) if (s.radios[i].checked) return s.radios[i].value; return ''; }
  lphWireSubmit(function(verdict){
    return {
      stage: 'detail',
      title: document.querySelector('.lph-top h1').textContent.trim(),
      verdict: verdict,
      base: null,
      overall: document.getElementById('lph-overall').value.trim(),
      items: screens.map(function(s){ return { label: s.label, choice: s.multi ? picked(s) : null, note: s.notes.value.trim() }; })
    };
  }, function(){
    var open = screens.filter(function(s){ return s.multi && !picked(s); });
    return open.length ? '변형을 고르지 않은 화면이 있습니다: ' + open.map(function(s){ return s.label; }).join(', ') : '';
  }, screens.length);
})();
