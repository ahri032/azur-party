// 직접 계산: 미리 풀어 둔 상위 파티 시나리오(sim/<딜러>.json)에 적·전투 시간·행동 순서를 바꿔 브라우저에서 바로 다시 잰다. 조율·장비도 여기서 입힌다.
import { renderCredits, portrait } from './ui.js';
import { tip } from './shell.js';
import { fmt, skillShare, act, bar } from './dps-values.js';
import { measure } from './meter.js';
import { applyCons, applySettings, enemyDefense, ordersOf, searchGear, searchOrders, supportPerMinute } from './sim-core.js';
import { applyGear, usableSets } from './sim-gear.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const MODE = { mid: '성결기: 에너지가 찰 때마다', 'no-ult': '성결기 안 씀', ult: '성결기: 매 순환' };
const names = { char: new Map(), kibo: new Map() };
let entries = []; let entry = null; let orders = []; let policy = 'fill'; let base = null; let token = 0;
let data = null; let table = null; let levels = [0, 0, 0]; let sets = [null, null, null]; let consTimer = 0;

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
  return ok ? { level: level.value, defense: defense.value, resistance: resistance.value / 100, seconds: seconds.value, startFull: $('start-full').checked, orders, policy } : null;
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

// 조율 → 장비 순으로 입힌 시나리오. lv를 주면 조율만 바꿔 본다.
const built = (lv = levels) => applyGear(data, table, applyCons(entry, lv), sets);

function renderBuilds() {
  const usable = usableSets(data);
  $('builds').innerHTML = entry.scenario.party.map((m, i) => `<section class="sim-slot"><h3>${i + 1}번 ${esc(who(m))}</h3>
    <label>조율 <select data-level="${i}">${[0, 1, 2, 3, 4, 5, 6].map((n) => `<option${n === levels[i] ? ' selected' : ''} value="${n}">${n}조율</option>`).join('')}</select></label>
    <label>장비 세트 <select data-set="${i}"><option value="">장비 없음</option>${usable.map((s) => `<option${s === sets[i] ? ' selected' : ''}${s !== sets[i] && sets.includes(s) ? ' disabled' : ''}>${esc(s)}</option>`).join('')}</select></label></section>`).join('');
}
function renderGear({ notes, loadout }) {
  const worn = loadout.map((g, i) => (g ? `<li><b>${i + 1}번 ${esc(g.set)}</b> ${[g.weapon, g.armor, g.boots, ...g.accs].map((x) => esc(x.name)).join(', ')}</li>` : '')).join('');
  const skipped = entry.cons_skip.flatMap((list, i) => list.filter(([n]) => n <= levels[i]).map(([n, what, why]) => `${who(entry.scenario.party[i])} ${n}조율 ${what}: ${why}`));
  const out = [...notes, ...skipped];
  $('gear-body').innerHTML = `${worn ? `<ul>${worn}</ul>` : '<p class="muted">고른 장비가 없어요.</p>'}${out.length ? `<h3>계산에서 빠진 효과</h3><p class="hint ko-only-note">아래 자세한 기록은 한국어로만 있어요.</p><ul lang="ko" data-no-i18n>${out.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
}
// 한 명씩 0~6조율로 바꿔 본다(다른 두 명은 지금 고른 조율 그대로). 펼쳤을 때만, 입력이 멈춘 뒤 잰다.
function renderCons(set) {
  clearTimeout(consTimer);
  if (!$('cons-detail').open) return;
  consTimer = setTimeout(() => {
    const party = entry.scenario.party;
    const dps = party.map((m, i) => [0, 1, 2, 3, 4, 5, 6].map((n) => (n && !entry.cons[i][n - 1] ? null : measure(applySettings(built(levels.map((x, k) => (k === i ? n : x))).scenario, set)).dps)));
    $('cons-body').innerHTML = `<table class="sim-tl"><thead><tr><th scope="col">단계</th>${party.map((m) => `<th scope="col" class="num">${esc(who(m))}</th>`).join('')}</tr></thead><tbody>${[1, 2, 3, 4, 5, 6]
      .map((n) => `<tr><th scope="row">${n}조율</th>${dps.map((x) => `<td class="num">${x[n] == null ? '—' : gainText((x[n] / x[0] - 1) * 100)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <p class="hint">표 보는 법 ${tip('그 캐릭터가 0조율일 때와 견준 파티 화력이에요. —는 계산에 넣을 수치가 없는 단계라 앞 단계와 같아요.')}</p>`;
  }, 250);
}
const gainText = (g) => (Math.abs(g) < 0.05 ? '같음' : `${g > 0 ? '+' : '−'}${Math.abs(g).toFixed(1)}%`);

function supportHtml(scn, r) {
  const rows = supportPerMinute(entry, scn, r, sets.map((s) => (s === '자비로운 치유' ? 0.2 : 0)));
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
      <div><dt>기본 설정과 차이 ${tip(`기본 설정은 크리샤(Lv.85, 방어력 ${enemyDefense(85)}, 저항 10%)와 오래 싸울 때의 평균이고 0조율에 장비가 없어요(${fmt(base)}).`)}</dt><dd>${gainText(gain)}</dd></div>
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
  levels = [0, 0, 0]; sets = [null, null, null];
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
  [data, meta, table] = await Promise.all([get('data.json'), get('sim/meta.json'), get('sim/gear.json')]);
  renderCredits($('credits'), data.version);
  for (const c of data.characters) names.char.set(c.id, c.name_ko);
  for (const k of data.kibo) names.kibo.set(String(k.id), k.name_ko);
  $('dealer').innerHTML = meta.dealers.map((id) => [id, names.char.get(id) ?? String(id)]).sort((a, b) => a[1].localeCompare(b[1], 'ko')).map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join('');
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
  $('builds').addEventListener('change', (e) => {
    const { level, set } = e.target.dataset;
    stopSearch();
    if (level != null) levels[level] = Number(e.target.value);
    else { sets[set] = e.target.value || null; renderBuilds(); $('builds').querySelector(`[data-set="${set}"]`).focus(); }
    render();
  });
  $('build-reset').addEventListener('click', () => { stopSearch(); levels = [0, 0, 0]; sets = [null, null, null]; renderBuilds(); render(); });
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
    const best = await find('gear-note', (set, o) => searchGear(data, table, applyCons(entry, levels), set, usableSets(data), o));
    if (!best) return;
    sets = best.sets;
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
