// 모든 화면이 같이 쓰는 부품: 누르면 뜨는 설명, 전체 검색, 언어 고르기, 앱으로 추가.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const t = (s) => window.I18N?.t(s) ?? s;

// 설명 단추. 화면에는 사용법만 적고, 뜻·기준·한계는 여기에 넣는다. 줄바꿈(\n)은 그대로 보인다.
export const tip = (text, label = '설명 보기') => `<button type="button" class="tip" data-tip="${esc(text)}" aria-label="${esc(label)}"></button>`;
export const tipBadge = (word, text, kind = '') => `<button type="button" class="badge tip-badge${kind ? ` ${kind}` : ''}" data-tip="${esc(text)}">${esc(word)}</button>`;

/* ---------- 설명창 ---------- */
let pop, anchor = null, pinned = false, watcher;
function place() {
  const a = anchor.getBoundingClientRect(), p = pop.getBoundingClientRect(), gap = 8, edge = 8;
  const w = document.documentElement.clientWidth, h = window.innerHeight;
  const above = a.bottom + gap + p.height > h - edge && a.top - gap - p.height > edge;
  pop.style.left = `${Math.round(Math.max(edge, Math.min(a.left + a.width / 2 - p.width / 2, w - p.width - edge)))}px`;
  pop.style.top = `${Math.round(above ? a.top - gap - p.height : a.bottom + gap)}px`;
}
function closeTip() {
  if (!anchor) return;
  anchor.removeAttribute('aria-describedby'); anchor.setAttribute('aria-expanded', 'false');
  anchor = null; pinned = false;
  watcher.disconnect();
  if (pop.matches(':popover-open')) pop.hidePopover();
}
function openTip(el, pin) {
  if (anchor !== el) closeTip();
  if (!pop) {
    pop = Object.assign(document.createElement('div'), { id: 'tip-pop', className: 'tip-pop', popover: 'manual' });
    pop.setAttribute('role', 'status');
    document.body.append(pop);
    watcher = new MutationObserver(() => { if (anchor && !anchor.isConnected) closeTip(); });
  }
  anchor = el; pinned = pin;
  pop.textContent = el.dataset.tip;
  el.setAttribute('aria-expanded', 'true'); el.setAttribute('aria-describedby', 'tip-pop');
  if (!pop.matches(':popover-open')) pop.showPopover();
  watcher.observe(document.body, { childList: true, subtree: true }); // 화면을 다시 그려 단추가 없어지면 닫는다
  place();
}
document.addEventListener('click', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (!el) { if (!pop?.contains(e.target)) closeTip(); return; }
  e.preventDefault(); e.stopPropagation();
  if (anchor === el && pinned) closeTip(); else openTip(el, true);
}, true);
const canHover = matchMedia('(hover: hover) and (pointer: fine)');
document.addEventListener('pointerover', (e) => {
  if (!canHover.matches || pinned) return;
  const el = e.target.closest?.('[data-tip]');
  if (el) { if (el !== anchor) openTip(el, false); } else if (anchor && !pop.contains(e.target)) closeTip();
});
document.addEventListener('focusout', (e) => { if (e.target === anchor) closeTip(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && anchor) { e.preventDefault(); e.stopPropagation(); closeTip(); } }, true);
addEventListener('scroll', (e) => { if (anchor && e.target !== pop) closeTip(); }, { capture: true, passive: true });
addEventListener('resize', closeTip);

/* ---------- 전체 검색 ---------- */
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const squash = (s) => String(s).toLowerCase().replace(/[\s·.,'’\-]/g, '');
const initials = (s) => [...s].map((c) => { const n = c.charCodeAt(0) - 0xac00; return n >= 0 && n < 11172 ? CHO[Math.floor(n / 588)] : c; }).join('');
// 이름 검색 점수. 작을수록 먼저, 맞지 않으면 null. 초성(ㅇㅂ), 영어 이름, 띄어쓰기 없이도 찾는다.
export function nameScore(name, query) {
  const q = squash(query);
  if (!q) return null;
  let best = null;
  for (const raw of new Set([name, t(name)])) {
    const s = squash(raw), at = s.indexOf(q);
    let v = at === 0 ? (s === q ? 0 : 1) : at > 0 ? 2 : null;
    if (v == null && /^[ㄱ-ㅎ]+$/.test(q)) { const i = initials(s).indexOf(q); v = i === 0 ? 3 : i > 0 ? 4 : null; }
    if (v != null && (best == null || v < best)) best = v;
  }
  return best;
}
const PAGES = [
  ['파티 빌더', 'builder.html', '메인 딜러에게 맞는 동료·키보 추천'], ['DPS 계산기', 'dps.html', '파티별 화력과 피해 내역'],
  ['직접 계산', 'sim.html', '적·조율·장비·행동 순서를 바꿔 계산'], ['도감', 'dex.html', '캐릭터·키보·장비 세트 정보'],
  ['계산 방법', 'how.html', '추천 순서와 공통 가정'], ['각인 규칙', 'how.html#h-rules', '계산 방법'], ['공통 가정', 'how.html#assume', '계산 방법'],
  ['용어', 'how.html#h-terms', '계산 방법'], ['데이터 한계', 'how.html#h-limits', '계산 방법'], ['이용 조건', 'how.html#license', '계산 방법'],
  ['업데이트 내역', 'news.html', '바뀐 점'], ['오류 제보', 'news.html#report', '틀린 수치나 화면 문제 알리기'],
].map(([name, href, sub]) => ({ kind: '화면', name, href, sub }));
let index = null, found = [], at = 0;
async function loadIndex() {
  if (index) return;
  index = [...PAGES];
  const data = await fetch('data.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!data) { index = null; found = PAGES; return; } // 다음에 열 때 다시 받는다
  index = [
    ...data.characters.map((c) => ({ kind: '캐릭터', name: c.name_ko, href: `dex.html#c${c.id}`, el: c.elements })),
    ...data.kibo.map((k) => ({ kind: '키보', name: k.name_ko, href: `dex.html#k${k.id}`, el: k.elements, id: k.id })),
    ...Object.keys(data.equipment?.sets ?? {}).map((s) => ({ kind: '장비 세트', name: s, href: `dex.html#s${encodeURIComponent(s)}`, el: [] })),
    ...PAGES,
  ];
}
function drawFound() {
  const q = $('finder-q').value.trim();
  found = !q ? PAGES : (index ?? PAGES).map((x) => ({ x, v: x.id && x.id.toLowerCase() === q.toLowerCase() ? 0 : nameScore(x.name, q) })).filter((r) => r.v != null)
    .sort((a, b) => a.v - b.v).slice(0, 12).map((r) => r.x);
  at = Math.min(at, Math.max(0, found.length - 1));
  $('finder-list').innerHTML = found.map((x, i) => `<li role="option" id="fo${i}" aria-selected="${i === at}"><a href="${esc(x.href)}" tabindex="-1"><span class="finder-kind">${esc(x.kind)}</span>
    <b>${esc(x.name)}</b> ${x.el ? `<span class="finder-els">${x.el.map((e) => `<i class="gem el-${esc(e)}" aria-hidden="true"></i>`).join('')}</span>` : `<span class="small muted">${esc(x.sub)}</span>`}</a></li>`).join('');
  $('finder-none').hidden = found.length > 0;
  $('finder-q').setAttribute('aria-activedescendant', found.length ? `fo${at}` : '');
  $(`fo${at}`)?.scrollIntoView({ block: 'nearest' });
}
function openFinder() {
  closeTip();
  if (!$('finder')) {
    document.body.insertAdjacentHTML('beforeend', `<dialog id="finder" class="finder" aria-label="전체 검색"><div class="finder-head">
      <input id="finder-q" type="search" role="combobox" aria-expanded="true" aria-controls="finder-list" aria-autocomplete="list" aria-label="캐릭터·키보·장비·화면 이름" placeholder="캐릭터, 키보, 장비, 화면 이름" autocomplete="off" spellcheck="false">
      <button type="button" id="finder-close" class="icon-btn" aria-label="검색 닫기">✕</button></div>
      <p id="finder-none" class="muted" hidden>맞는 결과가 없어요. 이름 일부나 초성(예: ㅇㅂ)으로 찾아보세요.</p>
      <ul id="finder-list" role="listbox" aria-label="검색 결과"></ul></dialog>`);
    const d = $('finder');
    $('finder-q').addEventListener('input', () => { at = 0; drawFound(); });
    $('finder-close').addEventListener('click', () => d.close());
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('a')) d.close(); });
    $('finder-q').addEventListener('keydown', (e) => {
      if (e.isComposing) return; // 한글을 조합하는 중의 Enter는 글자 확정이다
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (found.length) at = (at + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
        drawFound();
      } else if (e.key === 'Enter' && found[at]) { e.preventDefault(); d.close(); location.href = found[at].href; }
    });
  }
  if ($('finder').open) return;
  if (document.querySelector('dialog:modal')) return; // 다른 창이 열려 있으면 겹쳐 열지 않는다
  $('finder-q').value = ''; at = 0;
  $('finder').showModal(); drawFound(); $('finder-q').focus();
  loadIndex().then(drawFound);
}
$('find-open')?.addEventListener('click', openFinder);
document.addEventListener('keydown', (e) => {
  const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
  if ((e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); openFinder(); }
});

/* ---------- 언어 ---------- */
const langSel = $('lang');
if (langSel && window.I18N) {
  langSel.value = window.I18N.lang;
  langSel.addEventListener('change', () => window.I18N.set(langSel.value));
}

/* ---------- 앱처럼 추가 ---------- */
const install = $('install');
if (install && !matchMedia('(display-mode: standalone)').matches && !navigator.standalone) {
  install.hidden = false;
  let ask = null;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ask = e; $('install-go').hidden = false; });
  $('install-go').addEventListener('click', async () => { if (!ask) return; ask.prompt(); await ask.userChoice; ask = null; $('install-go').hidden = true; });
  addEventListener('appinstalled', () => { install.hidden = true; });
}
