// 직접 계산: 미리 풀어 둔 상위 파티 시나리오(sim/<딜러>.json)에 적·전투 시간·행동 순서를 바꿔 브라우저에서 바로 다시 잰다. 조율·장비·영자·육성도 여기서 입힌다.
import { renderCredits, portrait } from './ui.js';
import { tip } from './shell.js';
import { fmt, skillShare, act, bar } from './dps-values.js';
import { measure } from './meter.js';
import { applySettings, enemyDefense, ordersOf, searchGear, searchOrders, supportPerMinute } from './sim-core.js';
import { usableSets } from './sim-gear.js';
import { KO_ELEMENT } from './engine.js';
import { CONS } from './sim-mods.js';
import { applyBuild, defaultBuild, foeMatchup, isFixed, soulText, wonSkill } from './sim-build.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const MODE = { mid: '성결기: 에너지가 찰 때마다', 'no-ult': '성결기 안 씀', ult: '성결기: 매 순환' };
const names = { char: new Map(), kibo: new Map() };
let entries = []; let entry = null; let orders = []; let policy = 'fill'; let base = null; let token = 0;
let data = null; let table = null; let builds = []; let consTimer = 0; // builds: 칸별 육성(sim-build.js defaultBuild)

const who = (m) => names.char.get(m.character_id) ?? `${m.character_id}`;
const kiboOf = (i) => names.kibo.get(entry.key.split('|')[i].split(':')[1]) ?? '키보 없음';
const label = (e) => e.key.split('|').map((x) => { const [c, k] = x.split(':'); return `${names.char.get(+c)}·${names.kibo.get(k) ?? '키보 없음'}`; }).join(' / ');

// 숫자 칸: 비었거나 범위를 벗어나면 null과 함께 그 칸에 오류를 표시한다(optional이면 빈칸 허용).
function read(id, optional = false) {
  const el = $(id);
  const ok = el.checkValidity() && (optional || el.value !== '');
  el.setAttribute('aria-invalid', String(!ok));
  return { ok, value: el.value === '' ? null : Number(el.value) };
}
function settings() {
  const timed = $('time-mode').value === 'timed';
  $('time-box').hidden = !timed;
  const level = read('foe-level'); const defense = read('foe-defense', true); const resistance = read('foe-resistance');
  const seconds = timed ? read('seconds') : { ok: true, value: null };
  $('foe-defense').placeholder = level.ok ? `${enemyDefense(level.value)} (레벨로 계산)` : '';
  const ok = [level, defense, resistance, seconds].every((x) => x.ok);
  $('form-error').hidden = ok;
  const foes = [...new Set([$('foe-el1').value, $('foe-el2').value])].filter(Boolean);
  return ok ? { matchup: foeMatchup(foes), level: level.value, defense: defense.value, resistance: resistance.value / 100, seconds: seconds.value, startFull: $('start-full').checked, orders, policy } : null;
}

function renderOrders() {
  $('orders').innerHTML = entry.scenario.party.map((m, i) => `<section class="sim-slot"><h3>${i + 1}번 ${esc(who(m))}</h3><ol>${orders[i]
    .map((a, j) => (m.actions[a]?.disabled ? '' : `<li><span>${esc(act(a))}</span>
      <button type="button" data-move="${i},${j},-1" aria-label="${esc(`${who(m)} ${act(a)} 앞으로`)}"${prev(m, orders[i], j) < 0 ? ' disabled' : ''}>▲</button>
      <button type="button" data-move="${i},${j},1" aria-label="${esc(`${who(m)} ${act(a)} 뒤로`)}"${next(m, orders[i], j) < 0 ? ' disabled' : ''}>▼</button></li>`)).join('')}</ol></section>`).join('');
}
// 안 쓰는 행동(성결기 안 씀)은 건너뛰고 바로 앞·뒤 행동의 자리를 찾는다. 없으면 -1.
const prev = (m, list, j) => { let k = j - 1; while (k >= 0 && m.actions[list[k]]?.disabled) k -= 1; return k; };
const next = (m, list, j) => { let k = j + 1; while (k < list.length && m.actions[list[k]]?.disabled) k += 1; return k < list.length ? k : -1; };

// 고른 육성을 모두 입힌 시나리오. list를 주면 그 육성으로 바꿔 본다.
const built = (list = builds) => applyBuild(entry, list, data, table);
const reset = () => { builds = entry.scenario.party.map((m) => defaultBuild(table, m.character_id)); };

const SKILLS = ['일반 공격·강공격', '성명기', '성결기', '교대 스킬'];
const PIECE = { weapon: ['무기', 'weapon'], armor: ['옷', 'armor'], boots: ['신발', 'boots'], acc1: ['장신구 1', 'accessory'], acc2: ['장신구 2', 'accessory'] };
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, k) => from + k);
const option = (value, text, now, off = false) => `<option value="${esc(value ?? '')}"${(now ?? '') === (value ?? '') ? ' selected' : ''}${off ? ' disabled' : ''}>${esc(text)}</option>`;
const select = (i, key, name, options, off = false) => `<label>${name} <select data-b="${i}.${key}"${off ? ' disabled' : ''}>${options}</select></label>`;
const number = (i, key, name, value, max, off = false) => `<label>${name} <input data-b="${i}.${key}" type="number" inputmode="numeric" min="1" max="${max}" step="1" value="${value}"${off ? ' disabled' : ''}></label>`;

function renderBuilds() {
  const usable = usableSets(data);
  const souls = Object.entries(table.souls).sort((a, b) => b[1].star - a[1].star || a[1].n.localeCompare(b[1].n, 'ko'));
  const opened = new Set([...$('builds').querySelectorAll('details[open]')].map((x) => x.dataset.fold));
  const fold = (i, id, name, body) => `<details class="fold" data-fold="${i}${id}"${opened.has(`${i}${id}`) ? ' open' : ''}><summary>${name}</summary><div class="sim-grow">${body}</div></details>`;
  $('builds').innerHTML = entry.scenario.party.map((m, i) => {
    const b = builds[i]; const id = m.character_id; const lock = isFixed(table, id);
    const taken = builds.map((x) => x.set);
    const first = table.default_soul[id];
    return `<section class="sim-slot"><h3>${i + 1}번 ${esc(who(m))}</h3>
    ${select(i, 'cons', '조율', range(0, 6).map((n) => option(n, `${n}조율`, b.cons)).join(''))}
    ${select(i, 'set', '장비 세트', option(null, '장비 없음', b.set) + usable.map((x) => option(x, x, b.set, x !== b.set && taken.includes(x))).join(''))}
    ${select(i, 'soul', '영자', [[first, table.souls[first]], ...souls.filter(([k]) => k !== first)].map(([k, x]) => option(k, k === first ? `${x.n} (추천)` : x.n, b.soul)).join(''))}
    ${select(i, 'refine', '영자 고유 효과', [option(0, '넣지 않음', b.refine), ...range(1, 5).map((n) => option(n, `제련 ${n - 1}단계`, b.refine))].join(''))}
    ${b.refine ? `<p class="hint ko-only-note">이 효과 설명은 한국어로만 있어요.</p><p class="hint" lang="ko" data-no-i18n>${esc(soulText(table, b.soul, b.refine))}</p>` : ''}
    ${fold(i, 'g', '레벨과 스킬', `${lock ? '<p class="hint wide">이 캐릭터는 레벨별 자료가 없어 레벨과 승급도가 고정이에요.</p>' : ''}
      ${number(i, 'level', '캐릭터 레벨', b.level, 100, lock)}${select(i, 'rank', '승급도', range(1, 12).map((n) => option(n, `${n}단계`, b.rank)).join(''), lock)}
      ${SKILLS.map((n, k) => select(i, `skill.${k}`, n, range(1, 10).map((v) => option(v, `Lv.${v}`, b.skill[k])).join(''))).join('')}
      ${select(i, 'fav', '호감도', range(0, 10).map((n) => option(n, `${n}`, b.fav)).join(''), lock || id === 199001)}${number(i, 'soulLv', '영자 레벨', b.soulLv, 100)}`)}
    ${fold(i, 'e', '장비 강화와 부위', `${select(i, 'plus', '강화', range(0, 15).map((n) => option(n, `+${n}`, b.plus)).join(''))}
      ${select(i, 'quality', '품질', [option(0, '보정 없음', b.quality), ...table.quality.map(([, x], k) => option(k + 1, `능력치 ×${x.toFixed(1)}`, b.quality))].join(''))}
      ${select(i, 'star', '초월 단계', range(0, 6).map((n) => option(n, `★${n}`, b.star)).join(''))}
      ${Object.entries(PIECE).map(([k, [n, slot]]) => select(i, `items.${k}`, n, option(null, '자동', b.items[k]) + data.equipment.items.filter((x) => x.slot === slot)
    .map((x) => option(x.name, x.name, b.items[k], x.name === b.items[{ acc1: 'acc2', acc2: 'acc1' }[k]])).join(''))).join('')}`)}
    ${fold(i, 'k', '키보 육성', `${number(i, 'kiboLv', '키보 레벨', b.kiboLv, 100)}${select(i, 'pot', '잠재력', range(1, 9).map((n) => option(n, n === 4 ? '4등급 (C)' : `${n}등급`, b.pot)).join(''))}
      <div class="wide">${select(i, 'won', '원맥', table.kibo.won.reduce((a, x, k) => a + option(k + 1, `${x.n}까지 (스킬 Lv.${wonSkill(table, k + 1)})`, b.won), option(0, '열지 않음 (스킬 Lv.1)', b.won)))}</div>
      <div class="wide">${select(i, 'factor', '인자 넣기 (최대 8개)', option(null, b.factors.length < 8 ? '고르기' : '8개를 다 골랐어요', null) + table.kibo.factors.filter((x) => !b.factors.includes(x.id)).map((x) => option(x.id, `${x.n}: ${x.t}`, null)).join(''), b.factors.length >= 8)}</div>
      ${b.factors.length ? `<div class="wide sim-chips">${b.factors.map((f) => { const x = table.kibo.factors.find((y) => y.id === f); return `<button type="button" data-drop="${i}.${f}" title="${esc(`${x.n}: ${x.t}`)}" aria-label="${esc(`${x.n} 빼기`)}">${esc(x.n)} ×</button>`; }).join('')}</div>` : ''}`)}
    </section>`;
  }).join('');
}
function setBuild(path, raw) {
  const [i, key, sub] = path.split('.');
  const b = builds[i]; const num = Number(raw);
  if (key === 'set') b.set = raw || null;
  else if (key === 'soul') { b.soul = raw; b.refine ||= 1; } // 영자를 바꾸면 고유 효과도 함께 켠다
  else if (key === 'skill') b.skill[sub] = num;
  else if (key === 'items') { if (raw) b.items[sub] = raw; else delete b.items[sub]; }
  else if (key === 'factor') { if (raw) b.factors.push(raw); } else if (['level', 'soulLv', 'kiboLv'].includes(key)) b[key] = Math.min(100, Math.max(1, Math.round(num) || b[key]));
  else b[key] = num;
}
// 1번의 육성 정도만 옮긴다. 조율·영자·세트·부위·인자는 캐릭터마다 달라 두고 간다.
const GROWTH = ['level', 'rank', 'fav', 'soulLv', 'plus', 'quality', 'star', 'kiboLv', 'pot', 'won'];
const copyGrowth = () => builds.slice(1).forEach((b, k) => {
  const lock = isFixed(table, entry.scenario.party[k + 1].character_id);
  for (const x of GROWTH) if (!(lock && ['level', 'rank', 'fav'].includes(x))) b[x] = builds[0][x];
  b.skill = [...builds[0].skill];
});

function renderGear({ notes, worn }) {
  const list = worn.map((g, i) => (g.some(Boolean) ? `<li><b>${i + 1}번</b> ${g.filter(Boolean).map((x) => `<span>${esc(x.name)}</span>`).join(', ')}</li>` : '')).join('');
  $('gear-body').innerHTML = `${list ? `<ul>${list}</ul>` : '<p class="muted">고른 장비가 없어요.</p>'}${notes.length ? `<h3>빠졌거나 어림한 효과</h3><p class="hint ko-only-note">아래 자세한 기록은 한국어로만 있어요.</p><ul lang="ko" data-no-i18n>${[...new Set(notes)].map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
}
// 한 명씩 0~6조율로 바꿔 본다(다른 두 명은 지금 고른 조율 그대로). 펼쳤을 때만, 입력이 멈춘 뒤 잰다.
function renderCons(set) {
  clearTimeout(consTimer);
  if (!$('cons-detail').open) return;
  consTimer = setTimeout(() => {
    const party = entry.scenario.party;
    const dps = party.map((m, i) => [0, 1, 2, 3, 4, 5, 6].map((n) => (n && !CONS[m.character_id][n - 1].some(Array.isArray) && !CONS[m.character_id][n - 1].some((x) => x.key || x.olhit) ? null : measure(applySettings(built(builds.map((x, k) => (k === i ? { ...x, cons: n } : x))).scenario, set)).dps)));
    $('cons-body').innerHTML = `<table class="sim-tl"><thead><tr><th scope="col">단계</th>${party.map((m) => `<th scope="col" class="num">${esc(who(m))}</th>`).join('')}</tr></thead><tbody>${[1, 2, 3, 4, 5, 6]
      .map((n) => `<tr><th scope="row">${n}조율</th>${dps.map((x) => `<td class="num">${x[n] == null ? '—' : gainText((x[n] / x[0] - 1) * 100)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <p class="hint">표 보는 법 ${tip('그 캐릭터가 0조율일 때와 견준 파티 화력이에요. —는 계산에 넣을 수치가 없는 단계라 앞 단계와 같아요.')}</p>`;
  }, 250);
}
const gainText = (g) => (Math.abs(g) < 0.05 ? '같음' : `${g > 0 ? '+' : '−'}${Math.abs(g).toFixed(1)}%`);

function supportHtml(scn, r) {
  const rows = supportPerMinute(entry, scn, r, builds.map((b) => (b.set === '자비로운 치유' ? 0.2 : 0)));
  const party = entry.scenario.party;
  const sum = (kind) => rows.filter((x) => x.kind === kind).reduce((a, x) => a + x.perMinute, 0);
  if (!rows.length) return '<h3>회복과 보호막</h3><p class="small muted">이 파티에는 횟수를 셀 수 있는 아군 회복이나 보호막이 없어요.</p>';
  return `<h3>회복과 보호막 ${tip('효과가 끝날 때까지 범위 안에 있다고 보고, 넘치는 회복과 덮어쓴 보호막도 더한 값이에요. 일반 공격 회복과 가드 보호막은 빠졌어요.')}</h3><p>아군 한 명이 1분에 ${[['heal', '회복'], ['shield', '보호막']].filter(([k]) => rows.some((x) => x.kind === k)).map(([k, n]) => `${n} <b>${fmt(sum(k))}</b>`).join(', ')}</p>
    <ul class="sim-top">${rows.map((x) => `<li><span>${esc(x.action === 'kibo' ? kiboOf(x.slot) : who(party[x.slot]))} ${esc(act(x.action))} ${x.kind === 'heal' ? '회복' : '보호막'}</span> <span>한 번에 ${fmt(x.once)}, ${x.count}번</span></li>`).join('')}</ul>`;
}

// 막대: 다시 그리기 직전에 보이던 위치·길이에서 새 비율로 이어집니다(연속으로 바꿔도 중간 위치에서 이어짐). 수치는 바로 바뀝니다.
const segments = () => new Map([...$('result').querySelectorAll('.bar')].flatMap((el, i) => [...el.children].map((x) => [`${i} ${x.classList[0]}`, x])));
const boxes = () => new Map([...segments()].map(([k, x]) => [k, x.getBoundingClientRect()]));
function moveBars(before) {
  if (!before.size || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const css = getComputedStyle(document.documentElement);
  const timing = { duration: parseFloat(css.getPropertyValue('--motion-bar')), easing: css.getPropertyValue('--ease').trim() };
  const after = boxes();
  for (const [k, x] of segments()) {
    const to = after.get(k), from = before.get(k) ?? { left: to.left, width: 0 };
    if (to.width && (from.left !== to.left || from.width !== to.width)) x.animate([{ transform: `translateX(${from.left - to.left}px) scaleX(${from.width / to.width})` }, { transform: 'none' }], timing);
  }
}

function render() {
  const set = settings();
  if (!set) return;
  const gear = built();
  const scn = applySettings(gear.scenario, set);
  const r = measure(scn);
  const party = entry.scenario.party;
  const gain = (r.dps / base - 1) * 100;
  const { rows } = skillShare(r.timeline.map((t) => ({ ...t, who: t.slot ? who(party[t.slot - 1]) : '' })));
  const first = r.timeline.findIndex((t) => t.cycle === 2);
  const shown = r.timeline.slice(0, first < 0 ? undefined : first).filter((t) => t.action !== 'cycle');
  const before = boxes();
  $('result').innerHTML = `<h2>결과</h2>
    <dl class="stats"><div><dt>화력 비교값</dt><dd class="big">${fmt(r.dps)}</dd></div>
      <div><dt>기본 설정과 차이 ${tip(`기본 설정은 크리샤(Lv.85, 방어력 ${enemyDefense(85)}, 저항 10%)와 오래 싸울 때의 평균이고 캐릭터와 키보는 Lv.80, 0조율, 장비 없음이에요(${fmt(base)}).`)}</dt><dd>${gainText(gain)}</dd></div>
      <div><dt>${set.seconds == null ? '계산한 시간' : '전투 시간'}</dt><dd>${fmt(r.seconds)}초</dd></div></dl>
    <div class="bars">${bar('누가 넣었나', [['main', '메인 딜러', r.groups.main], ['allies', '동료', r.groups.allies], ['kibo', '키보', r.groups.kibo]], r.damage)}
      ${bar('어떤 피해인가', [['direct', '직접', r.kinds.direct], ['overlimit', '초월', r.kinds.overlimit]], r.damage)}</div>
    <h3>피해가 큰 행동</h3><ul class="sim-top">${rows.slice(0, 6).map((x) => `<li><span>${esc(x.who)} ${esc(act(x.action))}</span> <b>${x.share.toFixed(1)}%</b></li>`).join('')}</ul>
    ${supportHtml(scn, r)}
    <details class="fold"${$('result').querySelector('details')?.open ? ' open' : ''}><summary>첫 순환 행동 순서</summary>
      <div><table class="sim-tl"><thead><tr><th scope="col">캐릭터</th><th scope="col">행동</th><th scope="col" class="num">시간</th><th scope="col" class="num">피해</th></tr></thead><tbody>${shown.map((t) => `<tr>
        <td>${t.slot ? esc(who(party[t.slot - 1])) : '적'}</td><td>${esc(act(t.action))}</td>
        <td class="num">${+t.start.toFixed(1)}→${+t.end.toFixed(1)}초</td><td class="num">${t.damage ? fmt(t.damage) : '—'}</td></tr>`).join('')}</tbody></table></div></details>`;
  moveBars(before);
  $('live').textContent = `화력 비교값 ${fmt(r.dps)}`;
  renderGear(gear);
  renderCons(set);
}

function resetOrders() { orders = ordersOf(entry.scenario).map((o) => [...o]); policy = entry.scenario.cooldown_policy ?? 'fill'; $('fill').checked = policy === 'fill'; }
function stopSearch() { token += 1; for (const id of ['search', 'gear-search']) $(id).disabled = false; $('search-note').textContent = ''; $('gear-note').textContent = ''; }
function pick(i) {
  stopSearch();
  entry = entries[i];
  base = entry.dps;
  resetOrders();
  reset();
  $('members').innerHTML = entry.scenario.party.map((m, n) => `<div class="d-mem">${portrait('char', m.character_id, who(m), 'none', 'round lg', true)}<b>${esc(who(m))}</b>
    <span class="small muted">${n + 1}번${n ? '' : ' · 딜러'}</span><span class="d-kibo"><span>${esc(kiboOf(n))}</span></span></div>`).join('');
  $('full-row').hidden = entry.mode === 'no-ult';
  renderBuilds();
  renderOrders();
  render();
}
async function loadDealer(id) {
  const mine = ++token;
  const r = await fetch(`sim/${id}.json`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const list = await r.json();
  if (mine !== token) return;
  entries = list;
  $('party').innerHTML = Object.keys(MODE).map((m) => `<optgroup label="${MODE[m]}">${entries.map((e, i) => (e.mode === m ? `<option value="${i}">${esc(label(e))}</option>` : '')).join('')}</optgroup>`).join('');
  pick(0);
  $('party').value = '0';
}
const fail = (err) => { console.error(err); $('load-error').hidden = false; };

async function main() {
  await window.I18N?.ready;
  const get = (f) => fetch(f).then((r) => { if (!r.ok) throw new Error(`${f} HTTP ${r.status}`); return r.json(); });
  let meta;
  [data, meta, table] = await Promise.all([get('data.json'), get('sim/meta.json'), get('sim/build.json')]);
  renderCredits($('credits'), data.version);
  for (const c of data.characters) names.char.set(c.id, c.name_ko);
  for (const k of data.kibo) names.kibo.set(String(k.id), k.name_ko);
  $('dealer').innerHTML = meta.dealers.map((id) => [id, names.char.get(id) ?? String(id)]).sort((a, b) => a[1].localeCompare(b[1], 'ko')).map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join('');
  for (const id of ['foe-el1', 'foe-el2']) $(id).innerHTML = option(null, '없음', null) + Object.entries(KO_ELEMENT).map(([k, n]) => option(k, n, null)).join('');
  await loadDealer($('dealer').value);
  $('sim').hidden = false;
  $('loading').hidden = true;

  $('dealer').addEventListener('change', () => loadDealer($('dealer').value).catch(fail));
  $('party').addEventListener('change', () => pick(Number($('party').value)));
  $('settings').addEventListener('input', () => { stopSearch(); render(); });
  $('settings').addEventListener('submit', (e) => e.preventDefault());
  $('foe-reset').addEventListener('click', () => { $('settings').reset(); stopSearch(); render(); });
  $('fill').addEventListener('change', () => { stopSearch(); policy = $('fill').checked ? 'fill' : 'wait'; render(); });
  $('orders').addEventListener('click', (e) => {
    const b = e.target.closest('[data-move]');
    if (!b) return;
    stopSearch();
    const [i, j, d] = b.dataset.move.split(',').map(Number);
    const m = entry.scenario.party[i];
    const k = d < 0 ? prev(m, orders[i], j) : next(m, orders[i], j);
    [orders[i][j], orders[i][k]] = [orders[i][k], orders[i][j]];
    renderOrders();
    const same = $('orders').querySelector(`[data-move="${i},${k},${d}"]`); // 옮긴 행동의 버튼에 포커스를 남긴다. 끝이면 반대 방향 버튼
    (same.disabled ? $('orders').querySelector(`[data-move="${i},${k},${-d}"]`) : same).focus();
    render();
  });
  $('order-reset').addEventListener('click', () => { stopSearch(); resetOrders(); renderOrders(); render(); });
  const redraw = (focus) => { renderBuilds(); if (focus) $('builds').querySelector(focus)?.focus(); render(); };
  $('builds').addEventListener('change', (e) => {
    const path = e.target.dataset.b;
    if (!path) return;
    stopSearch();
    setBuild(path, e.target.value);
    redraw(`[data-b="${path}"]`);
  });
  $('builds').addEventListener('click', (e) => {
    const b = e.target.closest('[data-drop]');
    if (!b) return;
    stopSearch();
    const [i, id] = b.dataset.drop.split('.');
    builds[i].factors = builds[i].factors.filter((x) => x !== id);
    redraw(`[data-b="${i}.factor"]`);
  });
  $('build-copy').addEventListener('click', () => { stopSearch(); copyGrowth(); redraw(); });
  $('build-reset').addEventListener('click', () => { stopSearch(); reset(); redraw(); });
  $('cons-detail').addEventListener('toggle', () => { const set = settings(); if (set) renderCons(set); });
  // 찾기 버튼 공통: 진행률을 보여 주고, 도중에 설정이 바뀌면 null을 돌려준다.
  const find = async (note, run) => {
    const set = settings();
    if (!set) return null;
    stopSearch();
    const mine = token;
    for (const id of ['search', 'gear-search']) $(id).disabled = true;
    const best = await run(set, { stopped: () => mine !== token, progress: (p) => { if (mine === token) $(note).textContent = `찾는 중… ${Math.round(p * 100)}%`; } });
    if (!best || mine !== token) return null;
    stopSearch();
    return best;
  };
  $('gear-search').addEventListener('click', async () => {
    const best = await find('gear-note', (set, o) => searchGear((list) => built(builds.map((b, i) => ({ ...b, set: list[i] }))).scenario, set, usableSets(data), o));
    if (!best) return;
    builds.forEach((b, i) => { b.set = best.sets[i]; });
    renderBuilds();
    render();
    $('gear-note').textContent = `지금 순서에서 가장 높은 조합을 적용했어요. 화력 비교값 ${fmt(best.dps)}`;
  });
  $('search').addEventListener('click', async () => {
    const best = await find('search-note', (set, o) => searchOrders(built().scenario, set, o));
    if (!best) return;
    orders = best.orders.map((o) => [...o]);
    policy = best.policy;
    $('fill').checked = policy === 'fill';
    renderOrders();
    render();
    $('search-note').textContent = `이 설정에서 가장 높은 순서를 적용했어요. 화력 비교값 ${fmt(best.dps)}`;
  });
}
main().catch(fail);
