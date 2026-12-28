// 다국어: 원문(한국어)은 코드에 그대로 두고, 화면에 나온 글자를 사전(lang/<언어>.json)으로 바꾼다.
// 사전에 없는 글은 한국어로 남는다. 새 문구를 넣으면 tools/i18n.test.mjs가 빠진 고정 문구를 알려 준다.
(() => {
  const LANGS = ['ko', 'en'];
  const root = document.documentElement;
  const asked = new URLSearchParams(location.search).get('lang');
  let saved = null;
  try { saved = localStorage.getItem('ap-lang'); } catch { /* 저장소를 못 쓰면 브라우저 언어를 쓴다 */ }
  const browser = (navigator.language ?? 'ko').toLowerCase().startsWith('ko') ? 'ko' : 'en';
  const lang = [asked, saved, browser].find((x) => LANGS.includes(x));
  if (LANGS.includes(asked)) try { localStorage.setItem('ap-lang', asked); } catch { /* 이번 화면에만 적용 */ }
  const set = (next) => {
    try { localStorage.setItem('ap-lang', next); } catch { /* 아래 주소로 전달한다 */ }
    const url = new URL(location.href);
    url.searchParams.set('lang', next);
    location.replace(url);
    if (url.href === location.href) location.reload();
  };
  const I18N = window.I18N = { lang, langs: LANGS, set, t: (s) => s, missing: new Set() };
  root.lang = lang;
  if (lang !== 'ko') root.dataset.langWait = ''; // 사전이 오기 전에 한국어가 번쩍이지 않게 한다. 못 받아도 3초 뒤에는 보여 준다.
  const show = () => delete root.dataset.langWait;
  setTimeout(show, 3000);

  // 한국어 화면: 처음 보는 사람도 알 수 있게 스킬 이름을 PC 기본 조작 키로 보여 준다(사용자 2026-12-28).
  // 자료·코드·영어 사전의 원문은 게임 속 이름 그대로 둔다. 키: Q 키보 특수, E 액티브, R 궁극기.
  const JOSA = { 가: '이', 를: '을', 는: '은', 와: '과' };
  const TERMS = [[/성명기([가를는와](?![가-힣]))?/g, 'E스킬'], [/성결기([가를는와](?![가-힣]))?/g, 'R스킬'], [/성휴기([가를는와](?![가-힣]))?/g, '교대 스킬'],
    [/(입장|퇴장) 교대기([가를는와](?![가-힣]))?/g, '$1 교대 스킬'], [/특수기 계수/g, 'Q스킬 계수'], [/키보 특수기([가를는와](?![가-힣]))?/g, '키보 Q스킬'],
    [/(?<![가-힣])성사(?=[가를는와의](?![가-힣])|(?![가-힣]))/g, '패시브'], [/(?<=^\s*|[가-힣A-Za-z)] )특수(?=\s*$| \d|\)| →| 뒤로| 앞으로| 패시브)/g, 'Q스킬']];
  const terms = (s) => TERMS.reduce((x, [re, to]) => x.replace(re, (m, a, b) => {
    const place = to.includes('$1') ? a : '', josa = to.includes('$1') ? b : a;
    return to.replace('$1', place) + (typeof josa === 'string' && JOSA[josa] ? JOSA[josa] : '');
  }), s);
  const HANGUL = /[가-힣]/;
  const ATTRS = ['aria-label', 'title', 'placeholder', 'alt', 'data-tip', 'label', 'content'];
  const UNIT = /^(?:번|개|명|위|초|성|조율|단|중첩)/; // 이 앞자리는 숫자만 받는다("번개"를 "번" + "개"로 읽지 않게)
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // 괄호 밖에 있는 구분자에서만 나눈다: "공격력 +6% (명중, 최대 3중첩), 방어력 −5%" → 두 토막
  const split = (s, sep) => {
    const out = [];
    let depth = 0, from = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') depth--;
      else if (!depth && s.startsWith(sep, i)) { out.push(s.slice(from, i)); from = i + sep.length; i = from - 1; }
    }
    return [...out, s.slice(from)];
  };
  function build(dict) {
    const exact = new Map(Object.entries({ ...dict.names, ...dict.text }));
    // "{}개 더" 같은 틀. 고정 글자가 긴 것부터 맞춰 본다.
    const patterns = Object.entries(dict.patterns).sort((a, b) => b[0].replaceAll('{}', '').length - a[0].replaceAll('{}', '').length)
      .map(([k, v]) => [new RegExp(`^${k.split('{}').map(escRe).reduce((a, x) => a + (UNIT.test(x) ? '([\\d.,~→≤]+)' : '([\\s\\S]+?)') + x)}$`), v]);
    const names = Object.keys(dict.names).sort((a, b) => b.length - a.length).map(escRe).join('|');
    const nameRe = new RegExp(`(?<![가-힣])(?:${names || '(?!)'})(?![가-힣])`, 'g');
    const memo = new Map();
    const tr = (s) => {
      if (!HANGUL.test(s)) return s;
      if (memo.has(s)) return memo.get(s);
      const out = work(s).replace(/(\d[\d.,]*)((?: [\w/]+){1,2})\(s\)/g, (_, n, word) => `${n}${word}${n === '1' ? '' : 's'}`);
      memo.set(s, out);
      return out;
    };
    const work = (s) => {
      const [, head, body, tail] = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const key = body.replace(/[ \t]*\n\s*/g, '\n');
      const hit = exact.get(key) ?? exact.get(key.replace(/\s+/g, ' '));
      if (hit != null) return head + hit + tail;
      for (const [re, to] of patterns) {
        const m = key.match(re);
        if (!m) continue;
        const parts = m.slice(1).map(tr);
        if (parts.some((x) => HANGUL.test(x))) continue; // 안쪽까지 다 옮겨지는 틀을 찾는다
        let i = 0;
        return head + to.replace(/\{(\d*)\}/g, (_, n) => parts[n === '' ? i++ : +n]) + tail;
      }
      const named = key.replace(nameRe, (n) => dict.names[n]); // 이름만 먼저 옮기고 나머지를 다시 맞춘다
      if (named !== key) { const v = tr(named); if (!HANGUL.test(v)) return head + v + tail; }
      for (const sep of ['\n', ' · ', ' / ', ' → ', ', ', '·', '. ']) {
        if (!key.includes(sep)) continue;
        const parts = split(key, sep);
        if (parts.length < 2) continue;
        parts.forEach((x, i) => { parts[i] = tr(sep === '. ' && i < parts.length - 1 ? `${x}.` : x); }); // 문장은 마침표째 찾는다
        if (parts.every((x) => !HANGUL.test(x))) return head + parts.join({ '·': '/', '. ': ' ' }[sep] ?? sep) + tail;
      }
      return s;
    };
    return (s) => { const v = tr(s); if (HANGUL.test(v)) I18N.missing.add(s.trim()); return v; };
  }
  const skip = (el) => el?.closest?.(`${lang === 'ko' ? '[data-no-terms]' : '[data-no-i18n]'}, script, style, noscript, textarea`);
  const doText = (n) => { if (HANGUL.test(n.data) && !skip(n.parentElement)) { const v = I18N.t(n.data); if (v !== n.data) n.data = v; } };
  const doAttrs = (el) => { for (const a of ATTRS) { const v = el.getAttribute(a); if (v && HANGUL.test(v) && !skip(el)) { const to = I18N.t(v); if (to !== v) el.setAttribute(a, to); } } };
  const walk = (node) => {
    if (node.nodeType === 3) { doText(node); return; }
    if (node.nodeType !== 1) return;
    doAttrs(node);
    const w = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    while (w.nextNode()) if (w.currentNode.nodeType === 3) doText(w.currentNode); else doAttrs(w.currentNode);
  };
  const watch = () => {
    walk(root);
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') m.addedNodes.forEach(walk);
        else if (m.type === 'characterData') doText(m.target);
        else doAttrs(m.target);
      }
    }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  };
  if (lang === 'ko') { I18N.t = terms; I18N.ready = Promise.resolve(); watch(); return; }
  I18N.ready = fetch(`lang/${lang}.json`).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then((dict) => {
    I18N.t = build(dict);
    watch();
  }).catch((err) => console.error('번역을 불러오지 못했어요', err)).finally(show);
})();
