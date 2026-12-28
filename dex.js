// 도감: data.json에 있는 캐릭터·키보·장비 세트를 보여 주기만 한다. 주소는 #c<캐릭터> #k<키보> #s<세트>, 목록은 #char #kibo #set.
import { renderCredits, renderMeta, portrait } from './ui.js';
import { KO_ELEMENT, statLabel } from './engine.js';
import { fmt } from './dps-values.js';
import { tip, nameScore, t } from './shell.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const elName = (e) => KO_ELEMENT[e] ?? '무';
const CLASSES = { Assault: '강공', Burst: '폭발', Destruction: '파괴', Amplification: '증폭', Bestow: '부여' };
const KIND = { weapon: '무기', armor: '옷', boots: '신발', accessory: '장신구' };
const TABS = [['char', '캐릭터'], ['kibo', '키보'], ['set', '장비 세트']];
const WHO = { self: '자신', party: '파티 전원', enemy: '적', equipped: '장착한 캐릭터' };
const who = (x) => WHO[x] ?? (x?.startsWith('party_element:') ? `${elName(x.slice(14))} 속성 파티원` : '');
const SKILL_ORDER = ['성명기', '성결기', '일반', '일반 공격', '성휴기', '성사', '특수', '협동', '탑승'];
const elTags = (els) => (els.length ? els : ['none']).map((e) => `<span class="tag"><i class="gem el-${esc(e)}" aria-hidden="true"></i>${elName(e)}</span>`).join(' ');

// 효과 기록 한 줄. 게임 원문(quote)은 싣지 않고 수치만 적는다.
function effectText(e) {
  const els = [].concat(e.element ?? []).map(elName).join('·');
  const n = e.count ?? 1, stat = statLabel(e.stat)?.replace(/^ko:/, '');
  if (e.effect === 'buff') return `${stat} +${e.value}%`;
  if (e.effect === 'debuff') return e.stat === 'dmg_taken' ? `받는 피해 +${e.value}%` : `${stat} −${Math.abs(e.value)}%`;
  if (e.effect === 'mark_gain') return `${els} 각인 ${n}개 얻기`;
  if (e.effect === 'mark_use') return `${els} 각인 ${n}개 쓰기`;
  if (e.effect === 'mark_hold') return `${els} 각인 ${n}개 보유 필요`;
  if (e.effect === 'mark_copy') return `각인 ${n}개 복사`;
  if (e.effect === 'disorder_apply') return `${els} 실서 각인 ${n}개 부여`;
  if (e.effect === 'heal') return 'HP 회복';
  return '자세 파괴 피해';
}
function condText(c) {
  if (!c) return '';
  if (c.startsWith('element:')) return `${elName(c.slice(8))} 속성일 때`;
  if (/[\u4e00-\u9fff]/.test(c)) return '특정 상태일 때'; // 번역되지 않은 상태 이름
  return c === '최대' ? '최대치' : c;
}
function effectsHtml(list) {
  if (!list.length) return '<p class="muted">기록된 효과가 없어요.</p>';
  const by = Map.groupBy(list, (e) => e.skill);
  return [...by].sort((a, b) => SKILL_ORDER.indexOf(a[0]) - SKILL_ORDER.indexOf(b[0])).map(([skill, es]) => `<section class="dex-skill"><h3>${esc(skill)}</h3><ul>${es.map((e) => {
    const more = [['buff', 'debuff', 'heal'].includes(e.effect) && who(e.target), e.duration && `${e.duration}초`, condText(e.condition)].filter(Boolean);
    return `<li><b>${esc(effectText(e))}</b>${more.map((x) => ` <span class="small muted">${esc(x)}</span>`).join('')}</li>`;
  }).join('')}</ul></section>`).join('');
}

let data, tab = 'char', el = 'all', charById, kiboById;
function listHtml() {
  const q = $('dex-q').value.trim();
  const hit = (name, id) => !q || nameScore(name, q) != null || String(id).toLowerCase() === q.toLowerCase();
  const inEl = (els) => el === 'all' || (els.length ? els : ['none']).includes(el);
  if (tab === 'set') return Object.entries(data.equipment.sets).filter(([n]) => hit(n)).map(([n, s]) => `<li><a class="dex-card dex-set" href="#s${encodeURIComponent(n)}"><b>${esc(n)}</b><span class="small muted">${esc(s['2'])}</span></a></li>`);
  const list = tab === 'char' ? data.characters : data.kibo;
  return list.filter((x) => hit(x.name_ko, x.id) && inEl(x.elements)).map((x) => `<li><a class="dex-card" href="#${tab === 'char' ? 'c' : 'k'}${esc(x.id)}">${portrait(tab, x.id, x.name_ko, x.elements[0], 'square')}
    <span><b>${esc(x.name_ko)}</b><span class="small muted">${tab === 'kibo' ? `<span data-no-i18n>No.${esc(x.id)}</span> ` : `${CLASSES[x.class_label]} `}<span>${(x.elements.length ? x.elements : ['none']).map(elName).join('·')}</span></span></span></a></li>`);
}
function drawList() {
  const rows = listHtml();
  $('dex-count').textContent = `${rows.length}개`;
  $('dex-list').innerHTML = rows.join('') || '<li class="muted empty-state">맞는 항목이 없어요. 검색어나 속성을 바꿔 보세요.</li>';
  $('dex-els').hidden = tab === 'set';
  $('dex-els').innerHTML = [['all', '전체'], ...Object.entries(KO_ELEMENT), ['none', '무']].map(([k, n]) => `<button type="button" class="fchip${el === k ? ' on' : ''}" aria-pressed="${el === k}" data-el="${k}">${k === 'all' ? '' : `<i class="gem el-${k}" aria-hidden="true"></i>`}${n}</button>`).join('');
  document.querySelectorAll('#dex-tabs a').forEach((a) => (a.hash === `#${tab}` ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
}

// 이 캐릭터가 메인 딜러인 화력 비교값 상위 파티(동료 구성마다 하나).
async function topParties(id) {
  const meta = await fetch('rank/meta.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!meta?.dealers.includes(String(id))) return '';
  const f = await fetch(`rank/${id}.json?v=${meta.id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (f?.id !== meta.id) return '';
  const seen = new Set(), rows = [];
  for (const [k, v] of Object.entries(f.parties).filter(([, v]) => v[0] != null).sort((a, b) => b[1][0] - a[1][0])) {
    const slots = `${id}:${k}`.split('|').map((x) => x.split(':'));
    const mates = slots.slice(1).map((x) => x[0]).sort().join();
    if (seen.has(mates)) continue;
    seen.add(mates);
    rows.push(`<li class="recruit-row"><div><b>${slots.map(([c]) => esc(charById.get(+c).name_ko)).join(' · ')}</b><span class="small muted">키보 ${slots.map(([, k2]) => esc(kiboById.get(k2)?.name_ko ?? '없음')).join(' · ')}</span></div>
      <span class="grown-value"><span class="small muted">화력 비교값</span><strong>${fmt(v[0])}</strong></span><a href="builder.html#p=${encodeURIComponent(`${id}:${k}`)}&amp;m=boss">이 파티로 보기</a></li>`);
    if (rows.length === 3) break;
  }
  return `<h2>화력이 높은 파티 ${tip('모든 파티를 같은 가정으로 계산한 비교용 값이에요. 각인을 다 채우는지는 보지 않은 순서라서, 파티 빌더의 추천 순서와 다를 수 있어요.')}</h2><ol class="grown-list">${rows.join('')}</ol>`;
}

let run = 0;
function detail(kind, id) {
  const mine = ++run;
  const back = `<a class="dex-back" href="#${kind}">${TABS.find(([k]) => k === kind)[1]} 목록으로</a>`;
  const effects = (type) => data.effects.filter((e) => e.owner.kind === type && String(e.owner.id) === String(id));
  const note = tip('확인을 마친 기록만 적었어요. 피해 계수는 넣지 않았고, 일부 조건은 줄여 적었어요. 틀린 값을 찾으면 「오류 제보」로 알려 주세요.');
  let html, name;
  if (kind === 'set') {
    const s = data.equipment.sets[id]; name = id;
    const items = data.equipment.items.filter((x) => x.set === id);
    html = `<h1 tabindex="-1" id="dex-name">${esc(id)}</h1><dl class="dex-facts"><dt>2세트</dt><dd>${esc(s['2'])}</dd><dt>4세트</dt><dd>${esc(s['4'])}</dd></dl>
      <h2>장비</h2><ul class="dex-items">${items.map((x) => `<li><span class="gear-kind">${KIND[x.slot]}</span> <b>${esc(x.name)}</b> <span class="small muted">${esc(x.main.map((m) => `${m[0]} +${m[1]}`).join(' · '))}</span></li>`).join('') || '<li class="muted">모은 장비 자료가 없어요.</li>'}</ul>`;
  } else {
    const x = (kind === 'char' ? charById : kiboById).get(kind === 'char' ? +id : id); name = x.name_ko;
    const pic = kind === 'char' ? `<img class="dex-art" src="img/characters/384/${esc(id)}.webp" alt="" width="180" height="225">` : portrait('kibo', x.id, x.name_ko, x.elements[0], 'square');
    const family = kind === 'kibo' ? data.kibo.filter((k) => k.family === x.family && k.id !== x.id) : [];
    html = `<div class="dex-hero">${pic}<div><h1 tabindex="-1" id="dex-name">${esc(x.name_ko)}</h1><p class="tags">${elTags(x.elements)}</p>
      <dl class="dex-facts">${kind === 'char' ? `<dt>직업</dt><dd>${CLASSES[x.class_label]}</dd><dt>등급</dt><dd>${esc(x.stars)}성</dd><dt>역할</dt><dd>${x.dealer === false ? '서포터' : '메인 딜러'}</dd><dt>피해 기준</dt><dd>${esc(statLabel(x.scales))}</dd>`
    : `<dt>번호</dt><dd data-no-i18n>${esc(x.id)}</dd>${x.special_pct ? `<dt>특수기 계수</dt><dd>${esc(x.special_pct)}%</dd>` : ''}${family.length ? `<dt>같은 계열</dt><dd>${family.map((k) => `<a href="#k${esc(k.id)}">${esc(k.name_ko)}</a>`).join(', ')}</dd>` : ''}`}</dl>
      ${kind === 'char' && x.dealer !== false ? `<p><a class="btn-link" href="builder.html#d=${esc(id)}">이 캐릭터로 파티 짜기</a></p>` : ''}</div></div>
      <h2>효과 ${note}</h2><div class="dex-skills">${effectsHtml(effects(kind === 'char' ? 'character' : 'kibo'))}</div><div id="dex-top"></div>`;
    if (kind === 'char' && x.dealer !== false) topParties(id).then((h) => { if (mine === run && $('dex-top')) $('dex-top').innerHTML = h; });
  }
  $('dex-detail').innerHTML = back + html;
  return name;
}
const valid = (kind, id) => (kind === 'set' ? Object.hasOwn(data.equipment.sets, id) : (kind === 'char' ? charById.has(+id) : kiboById.has(id)));
let first = true;
function route() {
  let h = ''; try { h = decodeURIComponent(location.hash.slice(1)); } catch { /* 깨진 주소면 목록 */ }
  const list = TABS.some(([k]) => k === h);
  const kind = list ? null : { c: 'char', k: 'kibo', s: 'set' }[h[0]];
  const id = h.slice(1), show = kind && valid(kind, id);
  if (list) tab = h; else if (show) tab = kind;
  $('dex-browse').hidden = !!show; $('dex-detail').hidden = !show;
  run++;
  if (show) {
    const name = detail(kind, id);
    document.title = `${t(name)} · ${t('도감 · 아주프 파티 도우미')}`;
    scrollTo(0, 0);
    if (!first) $('dex-name').focus();
  } else { document.title = t('도감 · 아주프 파티 도우미'); drawList(); }
  first = false;
}

async function main() {
  const r = await fetch('data.json');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  data = await r.json();
  await window.I18N?.ready;
  charById = new Map(data.characters.map((c) => [c.id, c])); kiboById = new Map(data.kibo.map((k) => [k.id, k]));
  renderMeta($('meta'), data.version, null); renderCredits($('credits'), data.version);
  $('dex-q').addEventListener('input', drawList);
  $('dex-els').addEventListener('click', (e) => { const b = e.target.closest('[data-el]'); if (!b) return; el = b.dataset.el; drawList(); $('dex-els').querySelector(`[data-el="${el}"]`).focus(); });
  addEventListener('hashchange', route);
  route();
}
main().catch((err) => { console.error(err); $('dex-list').innerHTML = '<li class="error" role="alert">도감 자료를 불러오지 못했어요. 새로고침해 보세요.</li>'; });
