import { recommend, matchup, diversify, splitParties, evaluateParty, kiboEffects, compareParties, analyzeDealer, KO_ELEMENT, statLabel, partyKey, partyValue, makeEstimate, marksMet, sortGrown, HEAL_BONUS, kiboFamily, kiboClash } from './engine.js';
import { cleanSaved, savedFull, ownedHash, parseOwned, makeBackup, readBackup, partySummary } from './share.js';
import { recommendGear, incompleteSets, itemElement } from './gear.js';
import { tip, tipBadge, t, nameScore } from './shell.js';

const KEY = 'ap-builder-v1';
const UNRELEASED = new Set([101006]); // 출시되면 목록에서 지운다.
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };
const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 저장이 막혀도 화면은 동작 */ } };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const elName = (e) => KO_ELEMENT[e] ?? '무';
// 판정 기호는 낭독기가 유니코드 이름으로 읽으므로 숨기고 뜻을 글자로 붙인다.
const MARK = { true: ['✔\uFE0E', '충족'], false: ['✘\uFE0E', '미충족'], null: ['◐', '규칙에 따라 달라짐'] };
const mark = (ok) => `<span aria-hidden="true">${MARK[ok][0]}</span><span class="vh">${MARK[ok][1]}:</span>`;
// 상태 알림(#status): 짧게 모아서 한 번만 말한다(타이핑 중 연속 안내 방지).
let sayT;
const say = (msg) => { clearTimeout(sayT); sayT = setTimeout(() => { $('status').textContent = msg; }, 500); };
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; }; // 같은 글이면 건드리지 않음
const cls = (...xs) => xs.filter(Boolean).join(' ');
const CLASSES = { Assault: '강공', Burst: '폭발', Destruction: '파괴', Amplification: '증폭', Bestow: '부여' };

// 캐릭터 초상화를 첫 글자 위에 얹고, 키보는 첫 글자 자리표시를 씁니다.
// 불러오기에 실패한 경로는 기억해 두고 다시 요청하지 않는다(그림이 하나도 없어도 자리표시만 남는다).
// site/img/characters에 있는 초상만 요청합니다.
const portraitIds = new Set([
  101003, 101006, 101007, 101008, 101010, 101014, 102001, 103002,
  104001, 107001, 107002, 107003, 108001, 108002, 108003, 108005,
  109001, 109002, 111001, 112001, 112002, 199001, 199003, 199008,
]);
const missing = new Set();
document.addEventListener('error', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLImageElement) || !t.classList.contains('pic-img')) return;
  // 연결이 잠깐 끊긴 것일 수 있어 한 번은 다시 받아 본다. 그래도 안 되면 없는 그림으로 기억한다.
  if (!t.dataset.retry) { t.dataset.retry = '1'; setTimeout(() => { t.srcset = t.getAttribute('srcset'); }, 1000); } else { missing.add(t.getAttribute('src')); t.remove(); }
}, true);
export function portrait(kind, id, name, el, shape, eager = false) {
  const src = `img/characters/${encodeURIComponent(id)}.webp`;
  // 큰 원본을 한 번에 크게 줄이면 거칠어 보여서, 미리 줄인 그림(96·192·384px 폭)을 화면 크기에 맞춰 고르게 한다.
  // 이미지 폭은 칸의 130%(작은 칸 32px → 42px, 큰 칸 최대 96px → 125px). src는 원본이라 구도 규칙(src$=)이 그대로 맞는다.
  const sized = (w) => `img/characters/${w}/${encodeURIComponent(id)}.webp ${w}w`;
  const sizes = /\b(xs|sm)\b/.test(shape) ? '42px' : '125px';
  const img = kind === 'kibo' || !portraitIds.has(Number(id)) || missing.has(src) ? '' : `<img class="pic-img" loading="${eager ? 'eager' : 'lazy'}" decoding="async" alt="" width="64" height="64" srcset="${esc([96, 192, 384].map(sized).join(', '))}" sizes="${sizes}" src="${esc(src)}">`;
  return `<span class="${esc(cls('pic', shape, `el-${el ?? 'none'}`))}" aria-hidden="true"><span class="ph">${esc(t(String(name))[0] ?? '?')}</span>${img}</span>`;
}
// 각인 태그: 속성 색 마름모 + 글자. 동료 공급과 딜러 소모가 이어지면(공급·…) 강조.
const pill = ({ t, el }) => `<span class="${cls('tag', t.includes('공급·') && 'match')}"><i class="${esc(`gem el-${el ?? 'none'}`)}" aria-hidden="true"></i>${esc(t)}</span>`;

// 맨 위 한 줄: 데이터 기준일 · 계산 모델 버전·생성일.
export function dateInSeoul(timestamp) {
  const date = new Date(timestamp ?? '');
  if (Number.isNaN(date.getTime())) return null;
  const fields = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return fields.filter(({ type }) => type !== 'literal').map(({ value }) => value).join('-');
}
// 예시 묶음 이름을 화면용으로 바꾼다. 데이터(dps.json)는 그대로 둔다.
export const groupName = (g) => String(g ?? '').replace(' 자동 시나리오 (시제품)', ' 파티');
export function renderMeta(el, version, calc) {
  if (!el) return;
  const day = dateInSeoul(calc?.generated);
  const labels = [version && `데이터 기준일 <time>${esc(version)}</time>`, calc?.meter && `계산 모델 <code translate="no">${esc(String(calc.meter).slice(0, 7))}</code>${day ? ` (<time>${esc(day)}</time> 계산)` : ''}`];
  el.innerHTML = `<span class="meta-labels">${labels.filter(Boolean).map((label) => `<span>${label}</span>`).join('')}</span><a href="how.html#data">데이터 정보</a>`;
}
export function renderCredits(el, version) {
  el.innerHTML = `데이터: BWiki(캐릭터 스킬), 아카라이브 키보 스킬 도감 작성자(키보), 나무위키(CC BY-NC-SA 2.0 KR), azurpromiliadb.com(속성·직업)${version ? ` · 기준일 ${esc(version)}` : ''}. 팬 제작 비공식 도구예요.<br>비영리 목적으로만 이용할 수 있어요. 영리 목적으로는 이용할 수 없어요. <a href="how.html#license">이용 조건</a> · <a href="news.html">업데이트 내역</a> · <a href="news.html#report">오류 제보</a>`;
}

async function main() {
  await window.I18N?.ready; // 다른 언어의 이름 첫 글자·검색에 사전이 필요하다
  const r = await fetch('data.json');
  if (!r.ok) throw new Error(`data.json HTTP ${r.status}`);
  const raw = await r.json();
  raw.characters = raw.characters.filter((c) => !UNRELEASED.has(c.id));
  let data = raw; // 조율 단계를 바꾸면 { ...raw, constellation }로 새 객체(engine 색인이 객체마다 캐시됨)
  const getJson = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // 순위(tools/build-site-rank.mjs): meta.json(가정·계산 예시 목록)과 필요한 딜러의 값만 받는다. 없거나 깨져도 추천은 각인·역할 판정으로 동작한다.
  // 대표값은 중간(에너지 기반 성결기 주기), 상·하한은 범위 표시용. 세 값은 같은 입력으로 잰 것만 한 파일에 들어 있다.
  // 파티 키가 딜러 ID로 시작하므로 여러 딜러의 값을 한 맵에 모아도 섞이지 않는다.
  const rank = new Map(), low = new Map(), high = new Map();
  const loaded = new Map(); // 딜러 ID → 받았으면 true, 실패했으면 false
  const loading = new Map(); // 딜러 ID → 받는 중인 Promise
  let metaDone = false, rankReady = false, rankFailed = false; // 뒤의 둘은 지금 딜러 기준
  let rankFile = null;
  let est = null; // 측정 안 된 파티의 추정 화력(tools/build-dps-estimate.mjs). 파일이 없거나 다른 순위로 만든 표면 null → 기존 순서
  let dpsByParty = new Map();
  const loadRank = async () => {
    let estFile;
    [rankFile, estFile] = await Promise.all([getJson('rank/meta.json'), getJson('dps-estimate.json')]);
    est = makeEstimate(estFile, rankFile);
    if (estFile && rankFile && !est) console.warn('추정 화력 생략: dps-estimate.json이 지금 순위 파일로 만든 표가 아닙니다');
    dpsByParty = Map.groupBy(rankFile?.examples?.scenarios ?? [], (s) => partyKey(s.party));
    metaDone = true;
    useRank();
    if (rankReady) onRank();
    else if (step() === 'dealer') renderGrown(); // 키운 캐릭터 파티는 고른 딜러의 값을 기다리지 않는다
  };
  // 딜러 한 명의 값을 받는다. 이미 받았거나 받는 중이면 다시 받지 않는다.
  const loadDealer = (id) => {
    if (loaded.has(id)) return Promise.resolve();
    if (!rankFile || !rankFile.dealers.includes(String(id))) { loaded.set(id, true); return Promise.resolve(); } // 계산한 파티가 없는 딜러
    if (!loading.has(id)) loading.set(id, getJson(`rank/${id}.json?v=${rankFile.id}`).then((f) => {
      const ok = f?.id === rankFile.id; // 다른 계산의 파일이면 쓰지 않는다
      if (ok) for (const [k, v] of Object.entries(f.parties)) [rank, low, high].forEach((m, n) => { if (v[n] != null) m.set(`${id}:${k}`, v[n]); });
      loaded.set(id, ok);
      loading.delete(id);
    }));
    return loading.get(id);
  };
  // 지금 딜러의 값이 준비됐는지 갱신한다. 아직 받지 않았으면 받고 나서 다시 그린다.
  const useRank = () => {
    const id = st.dealerId;
    if (metaDone && id && !loaded.has(id)) {
      const p = loadDealer(id);
      if (!loaded.has(id)) p.then(() => { if (st.dealerId === id) { useRank(); onRank(); } });
    }
    const baseId = st.base?.[0].charId; // 비교 기준이 다른 딜러면 그 딜러의 값도 받는다
    if (metaDone && baseId && baseId !== id && !loaded.has(baseId)) {
      const p = loadDealer(baseId);
      if (!loaded.has(baseId)) p.then(() => { if (st.base?.[0].charId === baseId && rankReady) onRank(); });
    }
    rankReady = metaDone && (!id || loaded.has(id));
    rankFailed = metaDone && (!rankFile || loaded.get(id) === false);
  };
  const fmt = (n) => Math.round(n).toLocaleString('ko-KR');
  const dpsRange = (list) => {
    const v = list.map((s) => s.dps ?? s.modeled_dps).filter((x) => x != null);
    if (!v.length) return '';
    const lo = Math.min(...v), hi = Math.max(...v);
    const full = list.every((s) => s.dps != null);
    return `${full ? 'DPS' : '화력 비교값'} ${fmt(lo)}${hi - lo >= 1 ? `~${fmt(hi)}` : ''}`;
  };
  renderCredits($('credits'), data.version);
  renderMeta($('meta'), data.version, null);
  const saved = load();
  const charById = new Map(data.characters.map((c) => [c.id, c]));
  const kiboById = new Map(data.kibo.map((k) => [k.id, k]));
  const cleanKibo = (list) => { const ids = Array.isArray(list) ? [...new Set(list)].filter((id) => kiboById.has(id)) : []; return ids.length ? ids : [...kiboById.keys()]; };
  const st = {
    ownedChars: Array.isArray(saved.ownedChars) ? [...new Set(saved.ownedChars)].filter((id) => charById.has(id)) : [...charById.keys()],
    // 추천에 쓸 키보 = 키운 키보. 아직 고르지 않았으면 전부(저장·링크·백업 형식은 예전 「보유 키보」 그대로).
    ownedKibo: cleanKibo(saved.ownedKibo),
    kiboAll: saved.kiboAll === true && cleanKibo(saved.ownedKibo).length === kiboById.size, // 「모두 선택」으로 전부 고른 것(고르기 전과 구분)
    dealerId: null,
    mates: [null, null], // 2·3번 칸에 직접 넣은 동료. 둘 다 있으면 키보만 추천
    purpose: saved.purpose === 'field' ? 'field' : 'boss',
    noteOff: saved.noteOff === true, // "모두 보유로 계산" 안내를 닫았는지
    // 키운 캐릭터(서포터·기본 지급 포함). 보유에서 빼도 표시는 남기고 화면에서만 뺀다.
    grown: Array.isArray(saved.grown) ? [...new Set(saved.grown)].filter((id) => charById.has(id)) : [],
    grownOnly: saved.grownOnly === true, // 추천 동료도 키운 캐릭터 안에서만 고른다
    // 추천에서만 뺀 동료·키보(보유는 그대로). 되돌릴 때까지 모든 딜러의 추천에 적용한다.
    diverse: saved.diverse === true, // 같은 동료가 몰리지 않게 보기
    gear: Array.isArray(saved.gear) ? [...new Set(saved.gear)].filter((x) => data.equipment?.items.some((it) => it.name === x)) : null, // 가진 장비 이름. null이면 전부로 추천
    foe: Array.isArray(saved.foe) ? [...new Set(saved.foe)].filter((e) => Object.hasOwn(KO_ELEMENT, e)).slice(0, 2) : [], // 적 속성(표시만)
    skipChars: Array.isArray(saved.skipChars) ? [...new Set(saved.skipChars)].filter((id) => charById.has(id)) : [],
    skipKibo: Array.isArray(saved.skipKibo) ? [...new Set(saved.skipKibo)].filter((id) => kiboById.has(id)) : [],
    base: null, // 비교 기준으로 고정한 파티(칸 3개)
    party: null, // "이 파티로 정하기"로 정한 파티(칸 3개). 있으면 ③ 장비 단계
    // 조율 단계 { 캐릭터 id: 1~6 }. 없으면 0. 추천(규칙 판정)에만 쓰고 DPS 순위는 모두 0조율 기준.
    constellation: Object.fromEntries(Object.entries(saved.constellation ?? {})
      .filter(([id, n]) => charById.has(+id) && Number.isInteger(n) && n >= 1 && n <= 6)),
  };
  const setData = () => { data = { ...raw, constellation: st.constellation }; };
  setData();
  // 조율 효과 기록이 있는 캐릭터와 그 최고 단계
  const constMax = new Map();
  for (const e of raw.effects) if (e.constellation != null && e.owner.kind === 'character')
    constMax.set(e.owner.id, Math.max(constMax.get(e.owner.id) ?? 0, e.constellation));
  // 파티 키(partyKey 형식 "캐릭터:키보|…")를 칸으로 되돌린다. 저장값과 공유 링크(#p=…&m=…)가 같이 쓴다.
  const parseParty = (key) => {
    const slots = String(key ?? '').split('|').map((x) => { const [c, k] = x.split(':'); return { charId: +c, kiboId: k || null }; });
    return slots.length === 3 && String(key).split('|').every((x) => x.split(':').length === 2) && !kiboClash(data, slots.map((x) => x.kiboId)) && new Set(slots.map((x) => x.charId)).size === 3
      && slots.every((x) => charById.has(x.charId) && (x.kiboId == null || kiboById.has(x.kiboId))) ? slots : null;
  };
  if (charById.has(saved.dealerId) && st.ownedChars.includes(saved.dealerId)) st.dealerId = saved.dealerId;
  if (Array.isArray(saved.mates)) st.mates = [0, 1].map((i) => (st.ownedChars.includes(saved.mates[i]) && saved.mates[i] !== st.dealerId ? saved.mates[i] : null));
  if (st.mates[0] != null && st.mates[0] === st.mates[1]) st.mates[1] = null;
  st.party = parseParty(saved.party);
  st.base = parseParty(saved.base);
  st.saved = cleanSaved(saved.saved, parseParty);
  // 공유받은 보유 목록(#c=…&k=…): 그 목록으로 보여 주기만 하고 내 저장값은 건드리지 않는다(persist가 멈춤).
  const allChars = [...charById.keys()], allKibo = [...kiboById.keys()];
  let guest = null; // 공유받은 목록의 해시 부분. 새로고침해도 유지되게 주소에 남긴다.
  const shared = new URLSearchParams(location.hash.slice(1));
  const sharedOwned = parseOwned(shared, allChars, allKibo);
  if (sharedOwned) {
    guest = ownedHash(sharedOwned, allChars, allKibo);
    Object.assign(st, sharedOwned, { ownedKibo: cleanKibo(sharedOwned.ownedKibo), kiboAll: false, dealerId: null, mates: [null, null], party: null, base: null, skipChars: [], skipKibo: [], saved: [] });
    st.grownOnly = false;
    setData();
  }
  // 공유 링크는 저장값보다 우선. 처음 열 때와, 같은 화면에서 주소만 바뀔 때 같이 쓴다.
  const applyLink = () => {
    const link = new URLSearchParams(location.hash.slice(1));
    const linked = parseParty(link.get('p'));
    if (linked) { st.party = linked; st.dealerId = linked[0].charId; st.mates = [null, null]; if (['boss', 'field'].includes(link.get('m'))) st.purpose = link.get('m'); }
    // 도감에서 온 링크(#d=캐릭터): 그 캐릭터를 메인 딜러로 고른 추천 단계로 간다. 가지고 있지 않으면 딜러 선택판을 보여 준다.
    const lead = +link.get('d');
    if (!linked && charById.has(lead) && charById.get(lead).dealer !== false) {
      history.replaceState(null, '', location.pathname + location.search);
      if (st.ownedChars.includes(lead) && (st.party?.[0].charId === lead || !st.party || window.confirm(t('확정한 파티가 해제돼요. 계속할까요?')))) { st.dealerId = lead; st.mates = [null, null]; st.party = null; } else if (!st.ownedChars.includes(lead)) needOwn = lead;
    }
    return linked ? 'ok' : link.has('p') || (link.has('c') && !guest) ? 'bad' : 'none';
  };
  let needOwn = null;
  const BAD_LINK = '공유 링크를 읽지 못했어요. 링크가 잘렸거나 지금 없는 편성이에요.';
  let linkState = applyLink();
  let A = null; // 현재 딜러 분석
  let cards = [];
  let selIdx = -1;
  let cur = null; // 편성 칸에 올라간 카드(키보를 바꾸면 다시 평가한 결과)
  const ui = { edit: null, pick: 0, board: needOwn != null, mark: false }; // 화면 전용. mark: 선택판에서 키운 것 표시 중('char' 캐릭터, 'kibo' 키보). edit: 직접 편집(manual) 또는 키보 탭에서 시작한 편집(tab)
  const flt = { el: 'all', cls: 'all', kel: 'all', keff: '', bel: 'all', bcls: 'all' }; // b로 시작하면 딜러 선택판
  const partyHash = () => `#p=${encodeURIComponent(partyKey(st.party))}&m=${st.purpose}`;
  const shareUrl = () => location.origin + location.pathname + location.search + (st.party ? partyHash() : '');
  const persist = () => guest || save({ ownedChars: st.ownedChars, ownedKibo: st.ownedKibo, kiboAll: st.kiboAll, dealerId: st.dealerId, mates: st.mates, purpose: st.purpose, foe: st.foe, diverse: st.diverse, gear: st.gear, noteOff: st.noteOff, grown: st.grown, grownOnly: st.grownOnly, skipChars: st.skipChars, skipKibo: st.skipKibo, base: st.base && partyKey(st.base), saved: st.saved, party: st.party && partyKey(st.party), constellation: st.constellation });
  // 단계: ① 딜러(선택판) ② 파티(추천) ③ 장비(정한 파티)
  const step = () => (ui.board || !st.dealerId ? 'dealer' : st.party ? 'gear' : 'party');
  const stepTitle = { dealer: 'board-title', party: 'recs-title', gear: 'gear-title' }; // 단계별 보이는 제목
  const pickingMate = () => step() === 'party' && ui.pick > 0 && !ui.edit;
  const confirmPartyRelease = () => !st.party || window.confirm(t('확정한 파티가 해제돼요. 계속할까요?'));
  const releasePartyForOwnership = (matchesSlot) => {
    if (!st.party?.some(matchesSlot)) return true;
    if (!confirmPartyRelease()) return false;
    st.party = null;
    return true;
  };
  // 추천에 쓸 수 있는 것 = 보유 − 추천에서 뺀 것. 직접 넣은 동료는 뺀 목록에 있어도 쓴다(고를 때 목록에서 지움).
  const isGrown = (id) => st.grown.includes(id) && st.ownedChars.includes(id);
  const grownChars = () => st.ownedChars.filter((id) => isGrown(id) && !st.skipChars.includes(id));
  const grownOnly = () => st.grownOnly && st.grown.some(isGrown);
  const usableChars = () => st.ownedChars.filter((id) => !st.skipChars.includes(id) && (!grownOnly() || isGrown(id) || st.mates.includes(id)));
  const kiboPicked = () => st.kiboAll || st.ownedKibo.length < kiboById.size; // 키운 키보를 골랐는지. 고르기 전에는 전부 쓴다
  const isGrownKibo = (id) => kiboPicked() && st.ownedKibo.includes(id);
  // 처음 고르면 그 키보만 남기고, 마지막 하나를 빼면 고르기 전(전부)으로 돌아간다.
  const setKibo = (ids) => { st.kiboAll = ids.length === kiboById.size; st.ownedKibo = cleanKibo(ids); };
  const toggleKibo = (id) => setKibo(!kiboPicked() ? [id] : st.ownedKibo.includes(id) ? st.ownedKibo.filter((x) => x !== id) : [...st.ownedKibo, id]);
  const usableKibo = () => st.ownedKibo.filter((id) => !st.skipKibo.includes(id));
  const bothFixed = () => st.mates.every((x) => x != null);

  const selectionFeedback = (selector) => document.querySelector(selector)?.setAttribute('data-selection-feedback', '');
  const focusChip = (selector, changed = true) => {
    document.querySelector(selector)?.focus();
    if (changed) selectionFeedback(selector);
  };
  const chipBtn = (grp, val, label, dot) => `<button type="button" class="${cls('fchip', flt[grp] === val && 'on')}" aria-pressed="${flt[grp] === val}" data-f="${grp}" data-v="${esc(val)}">${dot ? `<i class="${esc(`gem el-${val ?? 'none'}`)}" aria-hidden="true"></i>` : ''}${esc(label)}</button>`;
  function renderFilters() {
    $('f-el').innerHTML = chipBtn('el', 'all', '전체') + Object.entries(KO_ELEMENT).map(([e, ko]) => chipBtn('el', e, ko, true)).join('') + chipBtn('el', 'none', '무', true);
    $('f-cls').innerHTML = chipBtn('cls', 'all', '전체') + Object.entries(CLASSES).map(([c, ko]) => chipBtn('cls', c, ko)).join('');
  }
  const passes = (c) => (flt.el === 'all' || (c.elements.length ? c.elements.includes(flt.el) : flt.el === 'none')) && (flt.cls === 'all' || c.class_label === flt.cls);

  // 역할 태그: 딜러는 필요 각인(소모/보유), 동료는 그 칸(캐릭터+키보)이 실제로 준 각인(공급).
  const NEED_WORD = { mark: '소모', disorder: '실서 소모', hold: '보유' };
  const uniq = (tags) => [...new Map(tags.map((x) => [x.t, x])).values()];
  const roleTags = (i, card) => uniq(i === 0
    ? (A?.needs ?? []).flatMap((n) => n.elements.map((e) => ({ t: `#${elName(e)} ${NEED_WORD[n.kind]}`, el: e })))
    : (card?.sim.gains ?? []).filter((g) => g.slot === i + 1).map((g) => ({ t: `#${elName(g.element)} ${g.kind === 'disorder' ? '실서 ' : ''}공급`, el: g.element })));
  // 카드 단위 요약: 같은 속성을 동료가 공급하고 딜러가 쓰면 "공급·소모".
  function cardTags(card) {
    const m = new Map();
    const get = (el, dis) => { const k = `${el}|${dis}`; if (!m.has(k)) m.set(k, { el, dis, sup: false, use: '' }); return m.get(k); };
    for (const n of A.needs) for (const e of n.elements) get(e, n.kind === 'disorder').use = n.kind === 'hold' ? '보유' : '소모';
    for (const g of card.sim.gains) if (g.slot !== 1) get(g.element, g.kind === 'disorder').sup = true;
    return [...m.values()].map((v) => ({ t: `#${elName(v.el)}${v.dis ? ' 실서' : ''} ${v.sup && v.use ? `공급·${v.use}` : v.sup ? '공급' : v.use}`, el: v.el }));
  }

  function updatePickerFade(tiles) {
    tiles.parentElement.classList.toggle('more-tiles', tiles.scrollHeight - tiles.clientHeight - tiles.scrollTop > 1);
  }
  const pickerResize = new ResizeObserver((entries) => {
    for (const { target } of entries) updatePickerFade(target);
  });
  for (const id of ['char-tiles', 'kibo-tiles']) {
    const tiles = $(id);
    tiles.addEventListener('scroll', () => updatePickerFade(tiles), { passive: true });
    pickerResize.observe(tiles);
  }
  // 적 속성 상성: 표시만 한다. 속성별 피해 비율을 모르므로 화력 값과 순서에는 넣지 않는다.
  // 고른 카드·바꾼 키보를 지키려고 다시 그리지 않고 붙어 있는 표시(data-foe)만 고친다.
  // brief: 자리가 좁은 타일·추천 카드. 변화가 없는 100%는 숨긴다.
  const foeText = (els, brief) => {
    const list = (els.length ? els : ['none']).filter((e) => !brief || matchup(e, st.foe) !== 1);
    return st.foe.length && list.length ? `${brief ? '<span>상성</span>' : '<span class="vh">적 상성 </span>'}${list.map((e) => {
    const m = matchup(e, st.foe);
    return `<span class="${m > 1 ? 'up' : m < 1 ? 'down' : ''}">${elName(e)} ${m > 1 ? '<span aria-hidden="true">▲</span>' : m < 1 ? '<span aria-hidden="true">▼</span>' : ''}${m * 100}%</span>`;
    }).join(brief ? ' ' : ' · ')}` : '';
  };
  const foeTag = (els, brief = false) => `<span class="foe-tag${brief ? ' brief' : ''}" data-foe="${esc(els.join())}">${foeText(els, brief)}</span>`;
  function renderFoe() {
    setText($('foe-title'), st.foe.length ? `적 상성: ${st.foe.map(elName).join('·')}` : '적 속성 상성');
    $('foe-chips').innerHTML = Object.entries(KO_ELEMENT).map(([e, ko]) => { const on = st.foe.includes(e); return `<button type="button" class="${cls('fchip', on && 'on')}" aria-pressed="${on}" data-foe-el="${e}"><i class="gem el-${e}" aria-hidden="true"></i>${ko}</button>`; }).join('');
    document.querySelectorAll('[data-foe]').forEach((x) => { x.innerHTML = foeText(x.dataset.foe.split(',').filter(Boolean), x.classList.contains('brief')); });
  }
  $('foe-chips').addEventListener('click', (e) => {
    const el = e.target.closest('[data-foe-el]')?.dataset.foeEl;
    if (!el) return;
    st.foe = st.foe.includes(el) ? st.foe.filter((x) => x !== el) : [...st.foe, el].slice(-2); // 세 번째를 고르면 먼저 고른 것이 빠진다
    persist(); renderFoe();
    focusChip(`[data-foe-el="${el}"]`);
    say(st.foe.length ? `${st.foe.map(elName).join('·')} 속성 적의 상성을 표시했어요` : '적 속성을 지웠어요');
  });
  renderFoe();

  // 효과로 키보 찾기: 고를 수 있는 효과와 그 이름
  const kiboFx = new Map(data.kibo.map((k) => [k.id, kiboEffects(data, k.id)]));
  const kiboEffect = (id) => kiboFx.get(id).find((x) => x.key === flt.keff);
  const kiboEffectName = new Map([...kiboFx.values()].flat().map((x) => [x.key, x.label]));
  {
    const groups = new Map(['각인 주기', '올려 주기', '적 약화', '회복', '각인 쓰기'].map((g) => [g, new Map()]));
    for (const x of [...kiboFx.values()].flat()) groups.get(x.group).set(x.key, (groups.get(x.group).get(x.key) ?? 0) + 1);
    $('kibo-effect').innerHTML = `<option value="">전체</option>${[...groups].map(([g, m]) => `<optgroup label="${g}">${[...m].map(([key, n]) => `<option value="${esc(key)}">${esc(kiboEffectName.get(key))} (${n})</option>`).join('')}</optgroup>`).join('')}`;
  }
  // 키운 키보를 고르는 타일. 오른쪽 패널과 선택판이 같이 쓴다.
  const kiboTiles = (q) => data.kibo.filter((k) => (!q || nameScore(k.name_ko, q) != null || k.id.toUpperCase() === q.toUpperCase())
      && (flt.kel === 'all' || (k.elements.length ? k.elements : ['none']).includes(flt.kel)) && (!flt.keff || kiboEffect(k.id))).map((k) => {
    const on = isGrownKibo(k.id), who = flt.keff ? kiboEffect(k.id).who.join('·') : '';
    return `<button type="button" class="${cls('tile', on && 'on')}" data-k="${esc(k.id)}" aria-pressed="${on}" aria-label="${esc(`${k.name_ko} (${k.id})${who ? `, 받는 쪽: ${who}` : ''}`)}">
        ${portrait('kibo', k.id, k.name_ko, k.elements[0], 'square')}<span class="tile-name">${esc(k.name_ko)}</span><small class="tile-key">${esc(who || k.id)}</small></button>`;
  }).join('') || '<p class="muted">맞는 키보가 없어요.</p>';
  function renderPicker() {
    const charFilters = [flt.el !== 'all' && elName(flt.el), CLASSES[flt.cls]].filter(Boolean);
    setText($('char-filter-summary'), ['캐릭터 필터', ...charFilters].join(' · '));
    setText($('kibo-filter-summary'), ['키보 필터', flt.keff && kiboEffectName.get(flt.keff), flt.kel !== 'all' && elName(flt.kel)].filter(Boolean).join(' · '));
    const stage = step();
    const mate = pickingMate();
    const idle = !ui.edit && !mate;
    const title = mate ? `${ui.pick + 1}번 슬롯 · 동료` : '캐릭터·키보 관리';
    setText($('picker-title'), title);
    setText($('sheet-title'), title);
    $('owned-count').textContent = `보유 캐릭터 ${st.ownedChars.length} · 키운 키보 ${kiboPicked() ? st.ownedKibo.length : 0}`;
    setText($('edit-owned'), ui.edit ? '편집 완료' : '내 캐릭터 고르기'); // 글자가 바뀌므로 눌림 상태는 따로 알리지 않는다
    $('edit-owned').classList.toggle('on', Boolean(ui.edit));
    $('all-chars').hidden = !ui.edit; $('none-chars').hidden = !ui.edit;
    $('pane-char').classList.toggle('picker-idle', idle);
    $('gear-picker-hint').hidden = stage !== 'gear';
    $('pick-hint').hidden = idle && stage === 'gear';
    $('pick-hint').innerHTML = ui.edit ? '타일을 누르면 보유 여부가 바뀌고 바로 저장돼요. 다 고르면 「편집 완료」를 누르세요.'
      : mate ? `${ui.pick + 1}번 칸에 넣을 동료를 고르세요. <button type="button" id="pick-cancel" class="link-btn">동료 선택 닫기</button>`
        : stage === 'dealer' ? '딜러를 고른 뒤 동료 슬롯을 누르면 후보가 여기에 나와요.' : '동료 슬롯을 누르면 후보가 여기에 나와요.';
    // 다시 그려도 격자 스크롤 위치를 유지(Safari는 innerHTML 교체 때 맨 위로 튄다).
    const tops = ['char-tiles', 'kibo-tiles'].map((id) => [id, $(id).scrollTop]);
    const q = $('char-search').value.trim();
    // 동료 후보에서 현재 딜러와 다른 칸에 고정한 캐릭터를 제외한다.
    const shown = (c) => ui.edit || (c.id !== st.dealerId && c.id !== st.mates[2 - ui.pick]);
    $('char-tiles').innerHTML = idle ? '' : data.characters.filter((c) => shown(c) && passes(c) && (!q || nameScore(c.name_ko, q) != null)).map((c) => {
      const owned = st.ownedChars.includes(c.id);
      const on = ui.edit ? owned : st.mates[ui.pick - 1] === c.id;
      const els = c.elements.length ? c.elements : ['none'];
      const label = `${c.name_ko}, ${els.map(elName).join('·')} 속성${owned ? '' : ', 미보유'}`;
      return `<button type="button" class="${cls('tile', !owned && 'off', on && 'on')}" data-c="${esc(c.id)}" aria-pressed="${on}" aria-label="${esc(label)}"${!ui.edit && !owned ? ' aria-disabled="true"' : ''}>
        ${portrait('char', c.id, c.name_ko, c.elements[0], 'square', true)}
        <span class="dots">${els.map((e) => `<i class="${esc(`dot el-${e}`)}"></i>`).join('')}</span>
        <span class="tile-name">${esc(c.name_ko)}</span></button>`;
    }).join('') || '<p class="muted">맞는 캐릭터가 없어요.</p>';
    $('kibo-tiles').innerHTML = kiboTiles($('kibo-search').value.trim());
    for (const [id, top] of tops) {
      const tiles = $(id);
      tiles.scrollTop = top;
      updatePickerFade(tiles);
    }
  }

  const needText = (n) => `${n.elements.map((e) => elName(e)).join('·')} ${n.kind === 'hold' ? `각인 보유 ${n.count}개${n.elements.length > 1 ? '(한 속성)' : ''}` : `${n.kind === 'mark' ? '각인' : '실서 각인'} ${n.upTo ? '최대 ' : ''}${n.count}개`}`;
  // ① 딜러 선택판: 딜러 후보 전부를 큰 타일로, 타일마다 성결기 전에 필요한 각인.
  const needChip = (n) => {
    if (n.kind === 'hold' && n.elements.length > 1) return [`${n.elements.map(elName).join('/')} 중`, `한 속성 ${n.count}개 보유`];
    const elements = n.elements.map(elName).join('·');
    const kind = n.kind === 'disorder' ? ' 실서' : n.kind === 'hold' ? ' 보유' : '';
    return [`${elements}${kind}`, `${n.upTo ? '≤' : ''}${n.count}개`];
  };
  const needCache = new Map();
  const needsOf = (id) => { if (!needCache.has(id)) needCache.set(id, analyzeDealer(data, id).needs); return needCache.get(id); };
  const dealers = data.characters.filter((c) => c.dealer !== false);
  // 표시하는 동안에는 서포터까지 모든 캐릭터를 보여 준다.
  const boardChars = () => (ui.mark ? data.characters : dealers);
  // 키운 캐릭터를 앞에 둔다. 표시하는 동안에는 누른 타일이 움직이지 않게 원래 순서를 지킨다.
  const boardShown = () => boardChars().filter((c) => (flt.bel === 'all' || (c.elements.length ? c.elements : ['none']).includes(flt.bel)) && (flt.bcls === 'all' || c.class_label === flt.bcls))
    .sort((a, b) => (ui.mark ? 0 : isGrown(b.id) - isGrown(a.id)));
  // 키운 캐릭터마다 그 캐릭터가 메인 딜러인 1위 파티. 한 명에 0.1~0.7초 걸려 한 명씩 나눠 계산하고, 조건이 같으면 다시 쓴다.
  const GROWN_TOP = 3; // 나머지는 접어 둬서 딜러 타일이 너무 밀리지 않게 한다
  let grownCards = new Map(), grownKey = '', grownRun = 0;
  function renderGrown() {
    const ids = dealers.map((c) => c.id).filter(isGrown), marked = st.grown.filter(isGrown).length;
    const skipped = st.skipChars.length + st.skipKibo.length;
    const run = ++grownRun; // 새로 그리면 앞서 돌던 계산은 멈춘다
    const button = `<button id="mark-grown" type="button" class="${cls(ui.mark && 'primary')}">${ui.mark ? '표시 완료' : marked || kiboPicked() ? '표시 바꾸기' : '키운 캐릭터·키보 고르기'}</button>`;
    const box = (body) => { keepFocus(() => { $('grown').innerHTML = `<div class="grown-head"><h3>키운 캐릭터·키보로 짠 파티</h3>${button}</div>${body}${skipped && ids.length && !ui.mark ? `<p class="hint">추천에서 뺀 ${skipped}개는 넣지 않았어요. 딜러를 고른 뒤 추천 목록 위에서 되돌릴 수 있어요.</p>` : ''}`; }); };
    if (ui.mark) {
      const kibo = ui.mark === 'kibo', part = (k, label, n) => `<button type="button" data-mark-part="${k}" aria-pressed="${ui.mark === k}" class="${cls('fchip', ui.mark === k && 'on')}">${label} ${n}</button>`;
      box(`<div class="chips mark-parts" role="group" aria-label="무엇을 고를까요">${part('char', '캐릭터', marked)}${part('kibo', '키보', kiboPicked() ? st.ownedKibo.length : 0)}</div>
      <p class="hint">${kibo ? `키운 키보를 모두 누르고 「표시 완료」를 누르세요. ${tip('유효 옵션이 붙은 반짝 키보처럼 실제로 키워서 쓰는 키보만 고르면 돼요. 하나도 고르지 않으면 모든 키보로 추천해요. 키보의 옵션 수치는 아직 계산에 들어가지 않아요.')}`
    : `서포터와 기본 지급 캐릭터까지, 키운 캐릭터를 모두 누른 뒤 「키보」로 넘어가세요. ${tip('하나도 고르지 않으면 가진 캐릭터 전체로 추천해요.')}`}</p>
      <div class="row"><button type="button" data-mark-all="1">${kibo ? kiboAllLabel() : '보이는 캐릭터 모두 표시'}</button><button type="button" data-mark-all="0">모두 해제</button></div>`); return; }
    if (!marked) { box('<p class="hint">「키운 캐릭터·키보 고르기」를 눌러 골라 두면, 그 캐릭터와 키보만으로 짠 파티가 여기에 나와요.</p>'); return; }
    if (!ids.length) { box('<p class="hint">표시한 캐릭터 중에 메인 딜러로 쓸 캐릭터가 없어요. 「표시 바꾸기」에서 딜러도 골라 주세요.</p>'); return; }
    const pool = grownChars();
    const key = JSON.stringify([pool, usableKibo(), st.purpose, st.constellation, metaDone]);
    if (key !== grownKey) { grownCards = new Map(); grownKey = key; }
    const draw = () => {
      const done = metaDone && ids.every((id) => grownCards.has(id));
      const rows = ids.map((id) => ({ dealerId: id, card: grownCards.get(id) }));
      // 다 계산할 때까지는 누를 수 없게 둔다(끝나는 순간 순서가 바뀌어 다른 딜러를 누를 수 있음)
      const html = (done ? sortGrown(rows, rank, est) : rows).map((r, i) => grownRow(r, i, done));
      const open = $('grown').querySelector('details')?.open; // 다시 그려도 펼침 유지
      const rest = html.slice(GROWN_TOP);
      const valued = done && rows.some((r) => r.card && partyValue(r.card.slots, rank, est) != null);
      const count = metaDone ? ` ${ids.filter((id) => grownCards.has(id)).length}/${ids.length}` : '';
      box(`${kiboPicked() && usableKibo().length < 3 ? '<p class="hint">키운 키보가 세 마리보다 적으면 키보 없는 칸이 생겨요. 「표시 바꾸기」에서 더 고를 수 있어요.</p>' : ''}${pool.length < 3 || !pool.some((id) => charById.get(id).dealer === false) ? '<p class="hint">동료도 표시한 캐릭터 안에서만 골라요. 키운 서포터나 기본 지급 캐릭터가 있으면 「표시 바꾸기」에서 함께 눌러 주세요.</p>' : ''}${done ? '' : `<p class="hint">파티 계산 중${count}</p>`}<ol class="grown-list">${html.slice(0, GROWN_TOP).join('')}</ol>
        ${rest.length ? `<details class="fold"${open ? ' open' : ''}><summary>키운 캐릭터 파티 ${rest.length}개 더</summary><ol class="grown-list" start="${GROWN_TOP + 1}">${rest.join('')}</ol></details>` : ''}
        ${valued ? `<p class="hint">파티를 누르면 추천 목록으로 넘어가요. ${tip(`표시한 ${marked}명과 ${kiboPicked() ? '키운 키보' : '모든 키보'} 안에서 메인 딜러마다 가장 좋은 파티를 하나씩 골랐어요(${st.purpose === 'boss' ? '보스전' : '필드'} 기준). 순서: 각인 충족 → ${st.purpose === 'boss' ? '파괴 역할 → ' : ''}화력 비교값. 값은 세 명을 똑같이 키웠다고 보고 계산해서, 동료를 덜 키웠다면 실제는 더 낮아요.`)}</p>` : ''}`);
      return done;
    };
    ids.forEach((id) => { if (metaDone) loadDealer(id); });
    const next = () => {
      if (run !== grownRun || !metaDone || step() !== 'dealer') return;
      const id = ids.find((x) => !grownCards.has(x));
      if (id == null) return;
      if (!loaded.has(id)) { loadDealer(id).then(next); return; }
      grownCards.set(id, partiesFor(id, [null, null], pool)[0] ?? null);
      draw();
      setTimeout(next);
    };
    if (!draw()) setTimeout(next, 30);
  }
  // card: undefined면 계산 전, null이면 만들 수 있는 파티 없음
  function grownRow({ dealerId, card }, i, done) {
    const d = charById.get(dealerId);
    const slots = card?.slots ?? [{ charId: dealerId, kiboId: null }];
    const v = card ? partyValue(card.slots, rank, est) : null;
    const guess = card && rank.get(partyKey(card.slots)) == null;
    const lack = 3 - new Set([dealerId, ...grownChars()]).size;
    const detail = card === undefined ? '<span class="muted">파티를 계산하는 중…</span>' : !card ? `<span class="muted">${lack > 0 ? `키운 캐릭터가 ${lack}명 더 필요해요` : '만들 수 있는 파티가 없어요'}</span>`
      : `<span class="grown-mates">${slots.slice(1).map((s) => esc(charById.get(s.charId).name_ko)).join(' · ')}</span>
        <span class="small muted">키보 ${slots.map((s) => esc(s.kiboId ? kiboById.get(s.kiboId).name_ko : '없음')).join(' · ')}</span>`;
    return `<li><button type="button" class="${cls('grown-row', card === null && 'none')}" data-grown="${esc(dealerId)}"${card && done ? '' : ' disabled'}>
      <span class="rank">${done && card ? `${i + 1}<span class="vh">위</span>` : '–'}</span>
      <span class="grown-pics">${slots.map((s) => { const c = charById.get(s.charId); return portrait('char', c.id, c.name_ko, c.elements[0], 'round', true); }).join('')}</span>
      <span class="grown-text"><b>${esc(d.name_ko)}</b>${detail}</span>
      ${card ? `<span class="grown-value">${card.short ? '<em class="badge pend">각인 부족</em>' : ''}${v == null ? '<span class="small muted">화력 계산 안 됨</span>'
        : `<span class="small muted">화력 비교값${est ? ` <em class="${cls('badge', !guess && 'measured')}">${guess ? '추정' : '측정'}</em>` : ''}</span><strong>${guess ? '약 ' : ''}${fmt(v)}</strong>`}</span>` : ''}</button></li>`;
  }
  // 걸러 보는 중이면 보이는 것만 고른다.
  const kiboAllLabel = () => (flt.kel === 'all' && !flt.keff && !$('board-kibo-q').value.trim() ? '모두 선택' : '보이는 키보 모두 선택');
  function renderBoardKibo() {
    const top = $('board-kibo-tiles').scrollTop;
    $('b-kel').innerHTML = $('f-kel').innerHTML;
    $('board-kibo-tiles').innerHTML = kiboTiles($('board-kibo-q').value.trim());
    $('board-kibo-tiles').scrollTop = top;
    setText($('grown').querySelector('[data-mark-all="1"]'), kiboAllLabel());
  }
  let dealerTilesShown = false;
  function renderBoard() {
    renderGrown(); renderFree(); renderMulti();
    $('board-hint').hidden = ui.mark;
    const markKibo = ui.mark === 'kibo';
    $('board-kibo').hidden = !markKibo;
    document.querySelector('.board-filters').hidden = markKibo; $('board-tiles').hidden = markKibo;
    if (markKibo) renderBoardKibo();
    setText($('board-title'), markKibo ? '키운 키보를 모두 골라 주세요' : ui.mark ? '키운 캐릭터를 모두 골라 주세요' : '누구를 메인 딜러로 쓸까요?');
    for (const [id, what] of [['b-el', '속성'], ['b-cls', '직업']]) $(id).setAttribute('aria-label', `${ui.mark ? '캐릭터' : '딜러'} ${what} 필터`);
    // 고를 딜러가 있는 속성·직업만 칩으로 둔다.
    $('b-el').innerHTML = chipBtn('bel', 'all', '전체 속성') + [...Object.entries(KO_ELEMENT), ['none', '무']].filter(([e]) => boardChars().some((c) => (c.elements.length ? c.elements : ['none']).includes(e))).map(([e, ko]) => chipBtn('bel', e, ko, true)).join('');
    $('b-cls').innerHTML = chipBtn('bcls', 'all', '전체 직업') + Object.entries(CLASSES).filter(([k]) => boardChars().some((c) => c.class_label === k)).map(([k, ko]) => chipBtn('bcls', k, ko)).join('');
    $('board-tiles').innerHTML = boardShown().map((c) => {
      const owned = st.ownedChars.includes(c.id);
      const needs = new Map(needsOf(c.id).map((n) => [needText(n), n]));
      const grown = isGrown(c.id);
      const on = ui.mark ? grown : st.dealerId === c.id;
      const support = c.dealer === false; // 표시 중에만 나온다
      const label = `${c.name_ko}${grown && !ui.mark ? ', 키운 캐릭터' : ''}, ${support ? '서포터' : needs.size ? `${[...needs.keys()].join(', ')} 필요` : '확인된 필요 각인 없음'}${owned ? '' : ', 미보유'}`;
      return `<button type="button" class="${cls('tile dtile', !owned && 'off', on && 'on')}" data-dealer="${esc(c.id)}" aria-label="${esc(label)}"${ui.mark ? ` aria-pressed="${grown}"` : on ? ' aria-current="true"' : ''}${owned || ui.mark ? '' : ' aria-disabled="true"'}>
        ${portrait('char', c.id, c.name_ko, c.elements[0], 'square', true)}<span class="dt-name">${esc(c.name_ko)}</span>${foeTag(c.elements, true)}${grown && !ui.mark ? '<span class="grown-mark" aria-hidden="true">키움</span>' : ''}
        <span class="dt-needs" aria-hidden="true">${support ? '<span>서포터</span>' : needs.size ? [...needs].map(([text, n]) => {
          const [elements, quantity] = needChip(n);
          const holdChoice = n.kind === 'hold' && n.elements.length > 1;
          return `<span class="${cls('need', holdChoice && 'need-hold-choice')}" title="${esc(text)}"><span class="need-gems">${n.elements.map((e) => `<i class="${esc(`gem el-${e}`)}"></i>`).join('')}</span><span><span class="need-elements">${esc(elements)}</span> <span class="need-quantity">${esc(quantity)}</span></span></span>`;
        }).join('') : '<span>확인된 필요 각인 없음</span>'}</span></button>`;
    }).join('') || '<p class="muted empty-state">맞는 캐릭터가 없어요. 필터를 「전체」로 바꿔 보세요.</p>';
    if (!dealerTilesShown) {
      const tiles = [...$('board-tiles').querySelectorAll('.dtile')].slice(0, 4);
      tiles.forEach((tile, i) => { tile.dataset.enter = i + 1; });
      dealerTilesShown = tiles.length > 0;
    }
  }
  function renderSteps() {
    const s = step();
    const items = [['dealer', '딜러'], ['party', '파티'], ['gear', '장비']];
    const at = items.findIndex(([k]) => k === s);
    const reach = { dealer: true, party: !!st.dealerId, gear: !!st.party };
    $('steps').innerHTML = items.map(([k, l], i) => (i === at ? `<li aria-current="step"><span>${l}</span></li>`
      : `<li class="${i < at ? 'done' : ''}">${reach[k] ? `<button type="button" class="link-btn" data-step="${k}"><b>${l}</b></button>` : `<span>${l}</span>`}</li>`)).join('');
  }
  function renderGear() {
    if (step() !== 'gear' || !cur) return;
    $('gear-body').innerHTML = `${data.equipment ? '' : lineup(cur, 'g')}${cur.conditional ? '<p><em class="badge">규칙에 따라 달라짐</em></p>' : ''}${gearHtml(cur.slots)}`;
  }
  const bar = $('bar-pick').parentElement;
  const barResize = new ResizeObserver(([entry]) => {
    const height = entry.borderBoxSize[0].blockSize;
    document.documentElement.style.setProperty('--bar-height', `${Math.ceil(height / 4) * 4}px`);
  });
  barResize.observe(bar, { box: 'border-box' });

  // 모바일 아래 막대: 지금 딜러·목적(누르면 고르기 시트) + 추천/장비로 이동
  function renderBar() {
    if (ui.mark) { // 타일이 길어 위의 「표시 완료」가 안 보이므로 아래 막대로도 끝낼 수 있게 한다
      $('bar-pick').textContent = ui.mark === 'kibo' ? `키보 ${kiboPicked() ? st.ownedKibo.length : 0}마리 표시 · 표시 완료` : `${st.grown.filter(isGrown).length}명 표시 · 표시 완료`;
      $('bar-pick').removeAttribute('aria-haspopup');
      $('bar-jump').hidden = true;
      return;
    }
    $('bar-pick').setAttribute('aria-haspopup', 'dialog');
    const s = step();
    const d = st.dealerId && charById.get(st.dealerId);
    const label = s === 'dealer' || !d ? '캐릭터·키보 고르기' : `${ownedName(d, st.ownedChars)} · ${st.purpose === 'boss' ? '보스전' : '필드'}`;
    $('bar-pick').innerHTML = `<span>${esc(label)}</span> <span aria-hidden="true">▾</span>`;
    $('bar-jump').hidden = s === 'dealer';
    $('bar-jump').href = s === 'gear' ? '#gear-title' : '#recs-title';
    $('bar-jump').innerHTML = `${s === 'gear' ? '장비' : rankReady ? `추천 ${cards.length}개` : '추천'} <span aria-hidden="true">↓</span>`;
  }
  const stagePanels = { dealer: 'board-title', party: 'recs', gear: 'gear-sec' };
  let renderedStage;
  function renderStage() {
    const s = step();
    $('board').hidden = s !== 'dealer';
    $('team-sec').hidden = s === 'dealer';
    $('recs').hidden = s !== 'party';
    $('gear-sec').hidden = s !== 'gear';
    renderSteps(); renderBar();
    if (s === 'dealer') renderBoard();
    renderGear();
    if (renderedStage !== s) {
      if (renderedStage) {
        delete $(stagePanels[renderedStage]).dataset.enter;
        const stages = Object.keys(stagePanels);
        $(stagePanels[s]).dataset.enter = stages.indexOf(s) > stages.indexOf(renderedStage) ? 'forward' : 'back';
      }
      renderedStage = s;
    }
    // 공유 링크: 정한 파티가 있으면 주소 해시에 남긴다.
    history.replaceState(null, '', st.party || guest ? `#${[st.party && partyHash().slice(1), guest].filter(Boolean).join('&')}` : location.pathname + location.search);
    if (!$('share-url').hidden) $('share-url').value = shareUrl(); // 열린 링크 칸도 지금 파티로
  }

  function renderAnalysis() {
    $('analysis').classList.toggle('muted', !A);
    if (!A) { setText($('analysis'), '메인 딜러를 고르면 필요한 각인을 분석해요.'); return; }
    const need = A.needs.length ? A.needs.map(needText).join(', ') : '확인된 필요 각인 없음';
    const wants = [...new Set(A.wants.stats.filter((x) => x !== 'atk' && x !== 'dmg').map(statLabel))].join('·');
    setText($('analysis'), `성결기 전 각인: ${need} · 선호 버프: ${wants}${A.pending ? ` · 확인 중인 효과 ${A.pending}개는 빼고 계산` : ''}`);
  }

  const ownedName = (entry, ownedIds) => entry.name_ko + (ownedIds.includes(entry.id) ? '' : ' (미보유)');
  const kiboLabel = (k) => k.name_ko + (st.ownedKibo.includes(k.id) ? '' : ' (안 키움)');

  // 공유 파티의 현재 키보도 표시하고, 다른 칸이 쓰는 진화 계열은 비활성화한다.
  function kiboOpts(card, idx) {
    const currentId = card.slots[idx].kiboId;
    return '<option value="">키보 없음</option>' + data.kibo
      .filter((k) => k.id === currentId || st.ownedKibo.includes(k.id))
      .map((k) => {
        const clashes = card.slots.some((slot, i) => i !== idx && slot.kiboId && kiboFamily(data, slot.kiboId) === kiboFamily(data, k.id));
        return `<option value="${esc(k.id)}"${k.id === currentId ? ' selected' : ''}${clashes ? ' disabled' : ''}>${esc(kiboLabel(k))}</option>`;
      }).join('');
  }

  let renderedMembers = [];
  function renderTeam() {
    renderCompare(); renderSaved(); renderSwap();
    const base = [st.dealerId, ...st.mates].map((id) => (id != null ? { charId: id, kiboId: null } : null));
    const slots = cur ? cur.slots : base;
    $('team-hint').hidden = !st.dealerId || slots.every(Boolean);
    $('team').innerHTML = [0, 1, 2].map((i) => {
      const fixedHere = i > 0 && st.mates[i - 1] != null && !st.party;
      const head = `<span class="slot-head">${i + 1}번${i === 0 ? ' · 메인 딜러' : fixedHere ? ' · 직접 편성' : ''}${fixedHere
        ? ` <button type="button" class="link-btn" data-unpick="${i}" aria-label="${i + 1}번 칸 비우기">비우기</button>` : ''}${i === 0 && st.dealerId
        ? ' <button type="button" class="link-btn" data-board aria-label="메인 딜러 바꾸기">바꾸기</button>' : ''}</span>`;
      const s = slots[i];
      if (!s) {
        const hint = i === 0 ? '<span class="wide-only">오른쪽</span><span class="narrow-only">아래</span>에서 메인 딜러를 고르세요'
          : st.dealerId ? '동료 넣기' : '메인 딜러를 먼저 고르세요';
        return `<div class="${cls('slot empty', ui.pick === i && !ui.edit && 'picking')}">${head}<button type="button" class="slot-add" data-pick="${i}"${i > 0 && !st.dealerId ? ' disabled' : ''}><span class="plus" aria-hidden="true">+</span><span>${hint}</span></button></div>`;
      }
      const c = charById.get(s.charId);
      const k = s.kiboId ? kiboById.get(s.kiboId) : null;
      const tags = roleTags(i, cur);
      return `<div class="slot"${step() !== 'dealer' && renderedMembers[i] !== s.charId ? ' data-new-member' : ''}>${head}${portrait('char', c.id, c.name_ko, c.elements[0], 'tall', true)}
        <div class="slot-info"><span class="slot-name">${esc(ownedName(c, st.ownedChars))}</span>
        <span class="badges">${c.elements.map((e) => `<span class="${esc(`elb el-${e}`)}">${elName(e)}</span>`).join('')}${CLASSES[c.class_label] ? `<span class="clb">${CLASSES[c.class_label]}</span>` : ''}</span>
        ${foeTag(c.elements)}
        ${tags.length ? `<span class="tags">${tags.map(pill).join('')}</span>` : ''}</div>
        <div class="slot-kibo">${k ? portrait('kibo', k.id, k.name_ko, k.elements[0], 'square sm') : '<span class="pic square sm el-none" aria-hidden="true"><span class="ph">–</span></span>'}
          <span class="kibo-name">${k ? `${esc(kiboLabel(k))} ${foeTag(k.elements)}` : '키보 없음'}</span>
          ${cur ? `<select data-slot="${i}" aria-label="${i + 1}번 키보 바꾸기">${kiboOpts(cur, i)}</select>` : '<span class="small muted">추천 카드를 고르면 정해져요</span>'}
        </div></div>`;
    }).join('');
    renderedMembers = step() === 'dealer' ? [] : slots.map((slot) => slot?.charId);
  }

  const names = (card) => card.slots.map((s) => charById.get(s.charId).name_ko).join(' · ');
  // 편성표는 슬롯 순서대로 이름, 속성·역할, 키보를 표시합니다.
  const lineup = (card, idx) => `<ol class="lineup" id="cn${idx}">${card.slots.map((s, i) => {
    const c = charById.get(s.charId);
    const k = s.kiboId ? kiboById.get(s.kiboId) : null;
    return `<li class="${cls('lu', i === 0 && 'lu-dealer')}">${portrait('char', c.id, c.name_ko, c.elements[0], 'round')}
      <b class="lu-name">${esc(ownedName(c, st.ownedChars))}</b>
      <span class="lu-role">${c.elements.map(elName).join('·') || '무'} · ${i === 0 ? '딜러' : '동료'}</span>${foeTag(c.elements, true)}
      <span class="lu-kibo">${k ? `${portrait('kibo', k.id, k.name_ko, k.elements[0], 'square xs')}<span class="lu-kibo-name">${esc(kiboLabel(k))}</span>` : '<span class="muted">키보 없음</span>'}</span></li>`;
  }).join('')}</ol>`;
  // 대표값은 중간(또는 상한), 범위는 같은 입력으로 잰 하한과 상한.
  const rangeText = (key, v) => {
    const lo = low.get(key), hi = high.get(key);
    return lo != null && hi != null ? `<span class="vh">성결기 없을 때 </span>${fmt(lo)}~<span class="vh">매 순환 성결기 </span>${fmt(hi)}` : '';
  };
  const rankLine = (card, top) => {
    if (!rankFile || rankFailed) return '';
    const key = partyKey(card.slots);
    const v = rank.get(key);
    if (v == null) {
      const e = est?.(card.slots);
      if (e == null) return `<span class="meter muted">${est ? '계산·추정 안 됨' : '계산 안 됨'}</span>`;
      return `<span class="meter"><span class="meter-value"><span class="small muted">화력 비교값 ${tipBadge('추정', '직접 계산하지 않은 조합이라, 계산해 둔 파티들의 동료·키보별 기여도로 어림한 값이에요.')}</span><strong>약 ${fmt(e)}</strong></span>
      <span class="meter-details"><span class="meter-meta">직접 계산 안 함 · 0조율${card.hasHeal ? ` · 회복 +${HEAL_BONUS * 100}%` : ''}</span></span></span>`;
    }
    const pct = top ? Math.round((v / top) * 100) : 100;
    const range = rangeText(key, v);
    return `<span class="meter">
      <span class="meter-value"><span class="small muted">화력 비교값${est ? ` ${tipBadge('측정', '이 조합을 계산 모델로 직접 계산한 값이에요. 게임 안에서 잰 값은 아니에요.', 'measured')}` : ''}</span><strong><span class="vh">성결기 가끔(에너지 기준) </span>${fmt(v)}</strong></span>
      <span class="meter-details"><span class="meter-ratio"><span class="rbar" aria-hidden="true"><i style="--w:${pct}%"></i></span><span><span class="vh">최고값 대비 </span>${pct}%</span></span>
      <span class="meter-meta">${range ? `${range} · ` : ''}0조율${card.hasHeal ? ` · 회복 +${HEAL_BONUS * 100}%` : ''}</span></span></span>`;
  };
  // 근거 비교: 판정문(괄호·대시 앞)과 결과가 같으면 같은 근거. 모든 카드에 글자까지 같으면 목록 위 공통 줄로,
  // 판정문만 같고 출처가 다르면 카드에 출처만 작게 남긴다. 카드에는 ✘ → ◐ → ✔ 순으로 2줄.
  const head = (c) => `${c.ok}|${c.text.split(' (')[0].split(' — ')[0]}`;
  const ORDER = { false: 0, null: 1, true: 2 };
  // 출처만 다른 근거는 "무엇 · 누가"로 줄인다. 예: "성결기 전 바람 각인 3/최대 3 (윈드킹 특수 1 → 성림자 성결기 1)" → "바람 각인 · 윈드킹, 성림자"
  const srcShort = (t) => {
    const what = t.split(' (')[0].split(' — ')[0].replace(/^성결기 전 /, '').replace(/ \d+\/(최대 )?\d+$/, '');
    const mark = t.startsWith('성결기 전');
    const chain = mark ? t.match(/\(([^()]+)\)/)?.[1] : t.includes(' — ') ? t.split(' — ').at(-1) : t.match(/\(([^()]+)\)$/)?.[1];
    if (!chain) return t;
    const who = mark ? [...new Set(chain.split(' → ').map((x) => x.split(' ').slice(0, -2).join(' ') || x))].join(', ') : chain;
    return `${what} · ${who}`;
  };
  const CARD_LINES = 2;
  let common = { heads: new Set(), texts: new Set() };
  const PENDING = /^확인 중인 효과 /; // 카드 줄 대신 배지로(각인 규칙 ◐과 다른 종류의 불확실성)
  // 대표 이유 순서: ✘ → 각인 판정 → 그 밖의 조건부(◐) → 파괴 → 버프(수치 큰 것 먼저) → 회복
  const weight = (c) => (c.ok === false ? 0 : c.text.startsWith('성결기 전') ? 1 : c.ok == null ? 2 : c.text.startsWith('파괴 역할') ? 3
    : c.text.startsWith('회복 수단') ? 5 : 4);
  const pct = (c) => Math.abs(parseFloat(c.text.match(/([\d.]+)%/)?.[1] ?? 0));
  const byReason = (x, y) => (weight(x) - weight(y)) || (pct(y) - pct(x));
  const cardLines = (card) => card.checks.filter((c) => !common.texts.has(c.text) && !PENDING.test(c.text))
    .map((c) => ({ ...c, srcOnly: common.heads.has(head(c)) }))
    .sort((x, y) => (x.srcOnly - y.srcOnly) || byReason(x, y));
  const cardHtml = (card, idx, top, showTags) => {
    const reasons = cardLines(card);
    const tags = showTags ? cardTags(card) : [];
    const cmp = cmpLine(card);
    const lines = reasons.slice(0, CARD_LINES - Number(tags.length > 0)).map((c) => ({
      ...c, preview: c.srcOnly ? srcShort(c.text) : c.text.split(' (')[0].split(' — ')[0],
    }));
    const more = reasons.length - lines.length + Math.max(0, tags.length - 1)
      + lines.filter((c) => c.text !== c.preview).length;
    const badges = [
      card.measured && tipBadge('화력 측정 상위', '추천 규칙 후보에는 없지만 각인을 모두 채우면서 화력 비교값이 더 높게 계산된 파티예요.', 'measured'),
      card.short && '<em class="badge pend">각인 부족</em>',
      card.conditional && tipBadge('규칙에 따라 달라짐', '각인 풀 규칙이 확인되지 않아 경우별로 계산했어요.'),
      card.pending && tipBadge(`미검수 ${card.pending}`, `아직 확인하지 못한 효과 ${card.pending}개를 판정과 계산에서 뺐어요.`, 'pend'),
    ].filter(Boolean).join('');
    return `<article class="${cls('card', idx === selIdx && 'on')}" aria-labelledby="cr${idx} cn${idx}">
      <div class="card-head">${card.healAlt
        ? `<span class="rank alt" id="cr${idx}"><span aria-hidden="true">↳</span><span class="vh">${cards.slice(0, idx).filter((k) => !k.healAlt).length}위의</span> 회복 대안</span>`
        : `<span class="rank" id="cr${idx}">${cards.slice(0, idx + 1).filter((k) => !k.healAlt).length}<span class="vh">위</span></span>`}
        ${rankLine(card, top)}</div>
      <p class="cmp-line"${cmp ? '' : ' hidden'}>${cmp}</p>
      ${lineup(card, idx)}
      ${tags.length || lines.length ? `<div class="card-evidence">
        ${tags.length ? `<div class="tags">${pill(tags[0])}</div>` : ''}
        ${lines.length ? `<ul class="card-checks">${lines.map((c) => (c.srcOnly
          ? `<li class="src muted">${esc(c.preview)}</li>` : `<li class="ok-${c.ok}">${mark(c.ok)} ${esc(c.preview)}</li>`)).join('')}</ul>` : ''}
      </div>` : ''}
      <div class="card-foot">
        ${badges ? `<div class="card-badges">${badges}</div>` : ''}
        <div class="card-action">
          ${more > 0 ? `<span class="small muted">근거 ${more}개 더</span>` : ''}
          <button type="button" class="card-btn" data-i="${idx}" id="cb${idx}" aria-labelledby="cb${idx} cn${idx}" aria-haspopup="dialog" aria-current="${idx === selIdx}">상세 보기</button>
        </div>
      </div>
    </article>`;
  };

  // 측정 상위: 추천 규칙 후보에서 빠졌지만 화력 비교값이 추천 카드보다 높은 파티(tools/dps-local-search.py가 찾아 순위에 넣은 것 등).
  // 이 딜러·보유 캐릭터/키보·고정 동료·진화 계열 조건을 통과한 것만, 같은 동료 구성은 최고 배치 하나만. 칸 순서는 키 그대로.
  // 규칙(사용자 2026-12-13): 위로 올리는 파티는 딜러 각인 판정(「성결기 전 …」)이 전부 ✔여야 한다 — ✘·◐(최대치 미만, 공용 풀일 때만)는 올리지 않는다.
  const MEASURED_TOP = 3;
  const measuredTop = (recs, dealerId, fixed, chars, kibos) => {
    if (!rank.size) return [];
    const shown = new Set(recs.map((k) => partyKey(k.slots)));
    const floor = Math.max(0, ...recs.map((k) => (k.short ? 0 : partyValue(k.slots, rank, est) ?? 0)));
    const ownC = new Set(chars), ownK = new Set(kibos), seen = new Set(), out = [];
    const prefix = `${dealerId}:`;
    for (const [k, v] of [...rank].filter(([k, v]) => v > floor && k.startsWith(prefix) && !shown.has(k)).sort((a, b) => b[1] - a[1])) {
      const s = parseParty(k);
      if (!s || !s.slice(1).every((x, i) => ownC.has(x.charId) && (fixed[i] == null || fixed[i] === x.charId))
        || !s.every((x) => x.kiboId == null || ownK.has(x.kiboId)) || kiboClash(data, s.map((x) => x.kiboId))) continue;
      const mates = `${s[1].charId},${s[2].charId}`;
      if (seen.has(mates)) continue;
      const card = evaluateParty(data, s, analyzeDealer(data, dealerId), { rules: data.rules, purpose: st.purpose });
      if (!marksMet(card)) continue;
      seen.add(mates);
      out.push(Object.assign(card, { measured: true }));
      if (out.length === MEASURED_TOP) break;
    }
    return out;
  };

  // 한 딜러의 추천 카드 목록. 추천 화면과 선택판의 「키운 캐릭터 파티」가 같이 써서 1위가 서로 같다.
  const partiesFor = (dealerId, fixed, chars = usableChars(), limit = 5, kibos = usableKibo()) => {
    const recs = recommend(data, { dealerId, ownedChars: chars, ownedKibo: kibos, purpose: st.purpose, rules: data.rules, dps: rank, est, fixed, limit }).cards;
    const top = measuredTop(recs, dealerId, fixed, chars, kibos);
    return [...top, ...(top.length ? recs.filter((k) => !k.short) : recs)]; // 각인 충족 파티가 하나라도 있으면 부족한 파티는 섞지 않는다
  };

  // 새 캐릭터를 얻으면: 없는 캐릭터를 한 명씩 더해 지금 딜러의 1위 파티를 다시 찾는다.
  // 한 명에 최대 1초 가까이 걸려 펼쳤을 때만 한 명씩 나눠 계산하고, 조건이 같으면 다시 쓴다.
  let recruits = new Map(), recruitKey = '', recruitRun = 0;
  function renderRecruit() {
    const run = ++recruitRun, box = $('recruit');
    const ids = data.characters.map((c) => c.id).filter((id) => !st.ownedChars.includes(id));
    box.hidden = !A || !rankReady || bothFixed() || !ids.length;
    if (box.hidden) return;
    setText($('recruit-count'), `없는 캐릭터 ${ids.length}명`);
    if (!box.open) return;
    const key = JSON.stringify([st.dealerId, st.mates, usableChars(), usableKibo(), st.purpose, st.constellation]);
    if (key !== recruitKey) { recruits = new Map(); recruitKey = key; }
    const now = cards[0] ?? null;
    const step1 = () => {
      if (run !== recruitRun) return;
      const id = ids.find((x) => !recruits.has(x));
      if (id != null) {
        $('recruit-body').innerHTML = `<p class="hint">파티 계산 중 ${recruits.size}/${ids.length}</p>`;
        setTimeout(() => {
          if (run !== recruitRun || !box.open) return;
          recruits.set(id, partiesFor(st.dealerId, st.mates, [...usableChars(), id])[0] ?? null);
          step1();
        });
        return;
      }
      const has = (card, id) => card?.slots.some((s) => s.charId === id);
      const better = ids.map((id) => ({ dealerId: id, card: recruits.get(id) }))
        .filter((r) => has(r.card, r.dealerId) && (!now || sortGrown([{ card: now }, r], rank, est)[0] === r));
      const same = ids.filter((id) => !better.some((r) => r.dealerId === id));
      const names = (xs) => xs.map((id) => esc(charById.get(id).name_ko)).join(' · ');
      const rows = sortGrown(better, rank, est).map(({ dealerId: id, card }, i) => {
        const c = charById.get(id), v = partyValue(card.slots, rank, est), d = now && compareParties(now, card, rank, est);
        const note = [...(d ? [d.pct == null ? powerText(d) : d.guess ? '<em class="badge">추정</em>' : '', ...flipsOf(d)] : [`파티를 만들 수 있게 돼요${v == null ? '' : ` · 화력 비교값 ${rank.has(partyKey(card.slots)) ? '' : '추정 약 '}${fmt(v)}`}`]), card.short ? '각인은 아직 부족' : ''].filter(Boolean).join(' · ');
        return `<li class="recruit-row gain-row"><span class="rank">${i + 1}<span class="vh">위</span></span>${portrait('char', c.id, c.name_ko, c.elements[0], 'round', true)}<div><b>${esc(c.name_ko)}</b>${note ? `<span>${note}</span>` : ''}
          <span class="small muted">${names(card.slots.map((s) => s.charId))} / 키보 ${card.slots.map((s) => esc(s.kiboId ? kiboById.get(s.kiboId).name_ko : '없음')).join(' · ')}</span></div>${d && d.pct != null ? `<b class="recruit-gain ${d.pct >= 0.05 ? 'up' : d.pct <= -0.05 ? 'down' : ''}"><span class="small muted">화력</span> ${d.guess ? '약 ' : ''}${signed(d.pct)}</b>` : ''}</li>`;
      });
      $('recruit-body').innerHTML = `<p class="hint">${esc(charById.get(st.dealerId).name_ko)}의 지금 1위 추천 파티와, 한 명을 새로 얻었을 때의 1위를 비교해요. ${tip('키운 키보만 쓰고, 새 캐릭터도 0조율로 똑같이 키웠다고 봐요. 순서는 추천과 같아서 회복 수단이 있으면 10%를 더해 정해요. 「추정」이 붙은 작은 차이는 실제와 반대일 수 있어요.')}</p>
        ${rows.length ? `<ol class="grown-list">${rows.slice(0, 5).join('')}</ol>${rows.length > 5 ? `<details class="fold"><summary>${rows.length - 5}명 더</summary><ol class="grown-list" start="6">${rows.slice(5).join('')}</ol></details>` : ''}` : '<p>어떤 캐릭터를 얻어도 지금 1위 파티가 그대로예요.</p>'}
        ${rows.length && same.length ? `<p class="small muted">얻어도 1위 파티가 바뀌지 않는 캐릭터: ${names(same)}</p>` : ''}`;
      say(`새 캐릭터 비교 끝, 더 좋아지는 캐릭터 ${rows.length}명`);
    };
    step1();
  }
  $('recruit').addEventListener('toggle', () => { if ($('recruit').open) renderRecruit(); });

  // 바꾸기 전후 비교. 기준 딜러의 값을 아직 못 받았으면 null(추정값을 측정값처럼 비교하지 않게).
  let baseCard = null; // { key, card } 같은 기준·목적·조율이면 다시 쓴다
  const baseOf = () => {
    if (!st.base || !metaDone || !loaded.has(st.base[0].charId)) return null;
    const key = JSON.stringify([partyKey(st.base), st.purpose, st.constellation]);
    if (baseCard?.key !== key) baseCard = { key, card: evaluateParty(data, st.base, analyzeDealer(data, st.base[0].charId), { rules: data.rules, purpose: st.purpose }) };
    return baseCard.card;
  };
  const signed = (n) => { const r = Math.round(n * 10) / 10; return r === 0 ? '차이 없음' : `${r > 0 ? '+' : '−'}${Math.abs(r)}%`; };
  const marksText = (r) => (r >= 1 ? '모두 채움' : `${Math.floor(r * 100)}%만 채움`);
  const cmpLine = (card) => {
    const base = baseOf();
    if (!base) return '';
    const d = compareParties(base, card, rank, est);
    if (d.same) return '<b>비교 기준 파티</b>';
    return [`기준보다 ${powerText(d)}`, ...flipsOf(d)].join(' · ');
  };
  const flipsOf = (d) => [['각인', d.a.marks >= 1, d.b.marks >= 1, '모두 채움', '부족해짐'], ['파괴 역할', d.a.hasBreak, d.b.hasBreak, '생김', '없어짐'], ['회복', d.a.hasHeal, d.b.hasHeal, '생김', '없어짐']]
      .filter(([, x, y]) => x !== y).map(([name, , y, on, off]) => `<span class="${y ? 'up' : 'down'}">${name} ${y ? on : off}</span>`);
  const powerText = (d) => (d.pct == null ? '화력 비교 안 됨' : `화력 ${d.guess ? '약 ' : ''}<b class="${d.pct >= 0.05 ? 'up' : d.pct <= -0.05 ? 'down' : ''}">${signed(d.pct)}</b>${d.guess ? ` ${tipBadge('추정', '한쪽 이상이 추정값이라 실제 차이와 다를 수 있어요.')}` : ''}`);
  // 2번·3번 자리 바꾸기: 동료는 3번 → 2번 순서로 행동하므로 자리가 화력과 각인을 바꾼다.
  // 추정값은 칸 순서를 구분하지 못해 두 순서가 모두 계산된 파티만 차이를 보여 준다.
  const swapped = (slots) => [slots[0], slots[2], slots[1]];
  function renderSwap() {
    $('team-swap-row').hidden = !(cur || st.mates.some((x) => x != null)) || !st.dealerId;
    if (!cur) { setText($('team-swap-note'), ''); return; }
    const d = compareParties(cur, evaluateParty(data, swapped(cur.slots), A, { rules: data.rules, purpose: st.purpose }), rank, null);
    $('team-swap-note').innerHTML = `바꾸면 ${[...flipsOf(d), d.pct == null ? '화력 차이는 알 수 없어요(아직 계산 안 된 순서가 있음)' : powerText(d)].join(' · ')}`;
  }
  const cmpHtml = (card) => {
    const base = baseOf();
    const d = base && compareParties(base, card, rank, est);
    if (!d || d.same) return '';
    const yes = (x) => (x ? '있음' : '없음');
    const val = (x) => (x.value == null ? '계산 안 됨' : `${x.guess ? '추정 약 ' : ''}${fmt(x.value)}`);
    const row = (name, x, y) => `<tr class="${x === y ? '' : 'diff'}"><th scope="row">${name}</th><td>${x}</td><td>${y}</td></tr>`;
    const who = (k, i) => esc(charById.get(k.slots[i].charId).name_ko);
    const kibo = (k, i) => (k.slots[i].kiboId ? esc(kiboById.get(k.slots[i].kiboId).name_ko) : '없음');
    const buffs = (title, xs) => (xs.length ? `<p class="small"><b>${title}</b> ${xs.map(esc).join(', ')}</p>` : '');
    return `<h3>기준 파티와 비교</h3><table class="cmp"><thead><tr><th scope="col"><span class="vh">항목</span></th><th scope="col">기준</th><th scope="col">이 파티</th></tr></thead><tbody>
      ${[0, 1, 2].map((i) => row(i ? `${i + 1}번 동료` : '메인 딜러', who(base, i), who(card, i)) + row(`${i + 1}번 키보`, kibo(base, i), kibo(card, i))).join('')}
      ${row('딜러 각인', marksText(d.a.marks), marksText(d.b.marks))}${row('파괴 역할', yes(d.a.hasBreak), yes(d.b.hasBreak))}${row('회복 수단', yes(d.a.hasHeal), yes(d.b.hasHeal))}
      ${row('화력 비교값', val(d.a), val(d.b))}</tbody></table>
      <p class="small">${d.pct == null ? '한쪽 화력 비교값이 없어서 화력 차이는 알 수 없어요.' : `화력 차이 ${d.guess ? '약 ' : ''}<b>${signed(d.pct)}</b>${d.guess ? ' — 한쪽 이상이 추정값이라 참고만 하세요.' : ''}`} 회복 가산은 넣지 않은 차이예요.</p>
      ${buffs('새로 생기는 버프', d.gained)}${buffs('없어지는 버프', d.lost)}`;
  };
  const isBase = (slots) => Boolean(st.base && slots) && partyKey(st.base) === partyKey(slots);
  function setBase(slots) {
    st.base = slots ? slots.map((x) => ({ ...x })) : null;
    persist(); useRank();
    if (step() === 'party') markCompare();
    renderCompare(); renderSaved();
  }
  // 카드를 새로 만들지 않고(고른 카드·바꾼 키보 유지) 비교 줄만 바꾼다.
  const markCompare = () => cards.forEach((card, i) => {
    const el = $(`cb${i}`)?.closest('.card').querySelector('.cmp-line');
    if (el) { el.innerHTML = cmpLine(card); el.hidden = !el.innerHTML; }
  });
  function renderCompare() {
    const bar = $('base-bar'), base = baseOf();
    bar.hidden = !st.base;
    if (st.base) {
      const v = base && partyValue(st.base, rank, est);
      bar.innerHTML = `<span>비교 기준: <b>${esc(st.base.map((x) => charById.get(x.charId).name_ko).join(' · '))}</b>${v == null ? '' : ` <span class="small muted">화력 비교값 ${rank.has(partyKey(st.base)) ? '' : '추정 약 '}${fmt(v)}</span>`}
        <button id="base-clear" type="button" class="link-btn">기준 해제</button></span>`;
    }
    const line = cur ? cmpLine(cur) : '';
    $('team-cmp').hidden = !line;
    $('team-cmp').innerHTML = line;
    $('gear-base').hidden = step() !== 'gear';
    $('gear-base').textContent = isBase(st.party) ? '비교 기준 해제' : '비교 기준으로 고정';
  }
  const savedAt = () => st.saved.findIndex((x) => st.party && x.key === partyKey(st.party) && x.purpose === st.purpose);
  const partyNames = (slots) => slots.map((x) => charById.get(x.charId).name_ko).join(' · ');
  const savedWho = (x) => {
    const slots = parseParty(x.key), names = partyNames(slots);
    return `<b>${esc(x.name || names)}</b>${x.name ? `<span class="small">${esc(names)}</span>` : ''}${x.memo ? `<span class="small">${esc(x.memo)}</span>` : ''}<span class="small muted">${x.purpose === 'boss' ? '보스전' : '필드'} · 키보 ${slots.map((s) => esc(s.kiboId ? kiboById.get(s.kiboId).name_ko : '없음')).join(' · ')}</span>`;
  };
  function renderSaved() {
    $('guest-bar').hidden = !guest;
    if (guest) $('guest-count').textContent = `캐릭터 ${st.ownedChars.length}명 · 키운 키보 ${kiboPicked() ? st.ownedKibo.length : 0}마리.`;
    for (const id of ['party-save', 'backup']) $(id).hidden = Boolean(guest); // 저장되지 않는 동안에는 저장 조작을 숨긴다
    $('party-save').textContent = savedAt() >= 0 ? '✓ 저장됨' : '파티 저장';
    $('party-save').disabled = savedAt() >= 0;
    $('saved-box').hidden = !st.saved.length;
    setText($('saved-title'), `저장한 파티 ${st.saved.length}`);
    const html = st.saved.map((x, i) => {
      const slots = parseParty(x.key), names = partyNames(slots);
      return `<li class="saved-item">
        <span class="saved-pics">${slots.map((s) => { const ch = charById.get(s.charId); return portrait('char', ch.id, ch.name_ko, ch.elements[0], 'round', true); }).join('')}</span>
        <span class="saved-who">${savedWho(x)}</span>
        <button type="button" data-sopen="${i}" aria-label="${esc(`${x.name || names} 열기`)}">열기</button>
        <details class="saved-edit" data-skey="${esc(`${x.key}#${x.purpose}`)}"><summary aria-label="${esc(`${x.name || names} 수정`)}">수정</summary><div>
        <label class="small">이름 <input type="text" data-sname="${i}" maxlength="40" value="${esc(x.name)}" placeholder="예: 보스용…" autocomplete="off"></label>
        <label class="small">메모 <input type="text" data-smemo="${i}" maxlength="200" value="${esc(x.memo)}" autocomplete="off"></label>
        <span class="row"><button type="button" data-sbase="${i}" aria-pressed="${isBase(slots)}" aria-label="${esc(`${x.name || names} 비교 기준으로 고정`)}">${isBase(slots) ? '비교 기준임' : '비교 기준으로'}</button>
          <button type="button" class="link-btn" data-sdel="${i}" aria-label="${esc(`${x.name || names} 지우기`)}">지우기</button></span></div></details></li>`;
    }).join('');
    if ($('saved-list').dataset.html !== html) {
      const open = new Set([...$('saved-list').querySelectorAll('.saved-edit[open]')].map((d) => d.dataset.skey));
      $('saved-list').innerHTML = html;
      $('saved-list').querySelectorAll('.saved-edit').forEach((d) => { d.open = open.has(d.dataset.skey); });
      $('saved-list').dataset.html = html; } // 바뀐 때만 다시 그려 입력 중인 칸을 지킨다
  }
  function renderSkips() {
    const chip = (kind, id, name) => `<button type="button" class="skip-chip" data-unskip="${kind}:${esc(id)}" aria-label="${esc(`${name} 추천에 다시 넣기`)}">${esc(name)} <span aria-hidden="true">✕</span></button>`;
    const chips = [...st.skipChars.map((id) => chip('c', id, charById.get(id).name_ko)), ...st.skipKibo.map((id) => chip('k', id, kiboById.get(id).name_ko))];
    $('skips').hidden = !chips.length;
    $('skips').innerHTML = chips.length ? `<span class="small">추천에서 뺀 것</span>${chips.join('')}${chips.length > 1 ? '<button type="button" class="link-btn" data-unskip="all">모두 되돌리기</button>' : ''}` : '';
  }

  $('grown-only').addEventListener('change', (e) => { st.grownOnly = e.target.checked; refresh(); say(countText()); });
  $('diverse').checked = st.diverse;
  $('diverse').addEventListener('change', (e) => { st.diverse = e.target.checked; refresh(); say(countText()); });
  let renderedRecommendations = new Set();
  function renderCards() { $('diverse-row').hidden = bothFixed(); drawCards(); renderRecruit(); }
  function drawCards() {
    const previous = renderedStage === 'party' ? renderedRecommendations : new Set();
    renderedRecommendations = new Set();
    selIdx = -1; cur = null;
    if ($('drawer').open) $('drawer').close();
    $('recs-title').textContent = bothFixed() ? '추천 키보 배치' : '추천 동료';
    if (!A) { cards = []; $('cards').innerHTML = '<p class="muted">메인 딜러를 먼저 고르세요.</p>'; return; }
    if (!rankReady) { cards = []; $('cards').innerHTML = '<p class="muted loading">화력 비교값을 불러오는 중…</p>'; return; }
    $('grown-only-row').hidden = !st.grown.some(isGrown);
    $('grown-only').checked = grownOnly();
    cards = st.diverse && !bothFixed() ? diversify(partiesFor(st.dealerId, st.mates, usableChars(), 15), 5, { except: st.mates }) : partiesFor(st.dealerId, st.mates);
    const note = bothFixed() ? `<p class="small muted">카드의 「상세 보기」에서 키보 배치를 정하세요. ${tip(`세 칸을 직접 편성해서 키보 배치만 추천해요. ${est ? '직접 계산하지 않은 배치는 추정값으로 비교해요.' : '이 배치들은 대부분 화력 비교값이 계산 안 돼서 각인·역할 판정으로 정렬해요.'}`)}</p>`
      : st.mates.some((x) => x != null) ? '<p class="small muted">직접 넣은 동료는 고정하고 나머지 칸을 추천해요.</p>' : '';
    const isShort = cards.some((k) => k.short);
    const legend = rank.size && cards.length > 1 ? `<p class="small muted order-note">「상세 보기」를 눌러 파티를 정하면 장비 추천으로 넘어가요. ${tip(`${isShort || !A.needs.length ? '' : '메인 딜러의 각인을 모두 채우는 파티만 추천해요. '}순서: ${est ? `${isShort ? '각인 충족률 → ' : ''}${st.purpose === 'boss' ? '파괴 역할 → ' : ''}화력 비교값(「측정」이 없으면 「추정」)` : `${isShort ? '각인 충족률 → ' : ''}${st.purpose === 'boss' ? '파괴 역할 → ' : ''}화력 비교값`}. 회복 수단이 있는 파티는 값에 ${HEAL_BONUS * 100}%를 더해 비교해요.${cards.some((k) => k.measured) ? ' 「화력 측정 상위」는 추천 규칙 후보에는 없지만 각인을 모두 채우고 값이 더 높은 파티예요.' : ''}${cards.some((k) => k.pending) ? ' 「미검수」는 확인 중이라 계산에서 뺀 효과 수예요.' : ''}`, '추천 순서')}</p>` : '';
    const shortNote = isShort ? `<p class="warn short-note"><strong>각인이 부족한 파티예요.</strong> ${tip(`${bothFixed() ? '이 동료 둘과 지금 고른 키보로는' : grownOnly() ? '키운 캐릭터와 지금 고른 키보로는' : '가진 캐릭터와 지금 고른 키보로는'} ${charById.get(st.dealerId).name_ko}의 각인을 모두 채우는 파티를 찾지 못했어요. 가장 많이 채우는 파티부터 보여 줘요.`)}</p>` : '';
    const failed = rankFailed ? '<p class="warn">화력 비교값을 불러오지 못해 각인·역할 판정으로만 정렬했어요. <button type="button" id="rank-retry" class="link-btn">다시 불러오기</button></p>' : '';
    if (!cards.length) { $('cards').innerHTML = `<p class="muted">${st.skipChars.length ? '추천에 쓸 동료가 모자라요. 위의 「추천에서 뺀 것」에서 되돌려 보세요.' : grownOnly() ? '키운 동료가 모자라요. 위의 「키운 캐릭터 안에서만 추천」을 끄거나, 딜러 단계의 「표시 바꾸기」에서 더 표시해 주세요.' : '보유 캐릭터가 2명 이상 더 필요해요.'}</p>`; return; }
    const many = cards.length > 1;
    const all = (f) => many && cards.every(f);
    const shared = cards[0].checks.filter((c) => !PENDING.test(c.text) && all((k) => k.checks.some((x) => x.text === c.text))).sort(byReason);
    common = { texts: new Set(shared.map((c) => c.text)), heads: new Set(cards[0].checks.map(head).filter((h) => all((k) => k.checks.some((x) => head(x) === h)))) };
    const tagKey = (k) => cardTags(k).map((x) => x.t).join();
    const sameTags = all((k) => tagKey(k) === tagKey(cards[0]));
    const top = Math.max(0, ...cards.map((k) => partyValue(k.slots, rank, est) ?? 0));
    const li = (c) => `<li class="ok-${c.ok}">${mark(c.ok)} ${esc(c.text.split(' (')[0].split(' — ')[0])}</li>`;
    const commonHtml = shared.length || sameTags ? `<div class="common"><p class="common-head"><b>추천 ${cards.length}개 공통</b>
      ${sameTags ? `<span class="tags">${cardTags(cards[0]).map(pill).join('')}</span>` : ''}</p>
      ${shared.length ? `<ul class="common-list">${shared.slice(0, 4).map(li).join('')}</ul>` : ''}
      ${shared.length > 4 ? `<details class="fold"><summary>공통 근거 ${shared.length - 4}개 더</summary><ul class="checks">${shared.slice(4).map(li).join('')}</ul></details>` : ''}</div>` : '';
    const groups = [];
    cards.forEach((card, i) => {
      const html = cardHtml(card, i, top, !sameTags);
      if (card.healAlt) groups.at(-1).alternatives.push(html);
      else groups.push({ html, alternatives: [], key: partyKey(card.slots) });
    });
    let entering = 0;
    const visible = step() === 'party';
    $('cards').innerHTML = failed + note + shortNote + legend + commonHtml + groups.map(({ html, alternatives, key }, i) => {
      const enter = visible && !previous.has(key) && entering < 4 ? ` data-enter="${++entering}"` : '';
      if (visible) renderedRecommendations.add(key);
      return `<div class="card-group"${enter}>${html}${alternatives.length ? `<details class="healing-alts"><summary>${i + 1}위 회복 대안 보기</summary>${alternatives.join('')}</details>` : ''}</div>`;
    }).join('');
  }

  // 순위용 부분 DPS(공통 가정) 설명 + 같은 파티(캐릭터·키보·칸 순서)를 측정한 시나리오.
  const rankHtml = (slots) => {
    if (!rankFile || rankFailed) return '';
    const k = partyKey(slots), v = rank.get(k), lo = low.get(k), hi = high.get(k);
    const e = v == null ? est?.(slots) : null;
    const extra = [hi != null && `매 순환 성결기 ${fmt(hi)}`, lo != null && `성결기 없이 ${fmt(lo)}`].filter(Boolean).join(', ');
    return `<h3>화력 비교값 ${tip(`모든 파티를 같은 가정으로 계산한 비교용 값이에요(0조율·스킬 Lv.${rankFile.plain.skill}·장비 없음). ${est ? '파괴 역할이 같은 카드끼리 순서를 정할 때 쓰고, 각인 판정은 값이 같을 때만 봐요' : '각인 판정과 파괴 역할이 같은 카드끼리 순서를 정할 때 쓰고'}(${rankFile.plain.ult}), 회복 수단이 있는 파티는 ${HEAL_BONUS * 100}%를 더해 비교해요.
실제보다 낮게 만드는 것: ${rankFile.plain.lower}
실제보다 높게 만드는 것: ${rankFile.plain.higher}`)}</h3><p class="small">${v != null ? `<b>${fmt(v)}</b>${extra ? ` (${extra})` : ''}` : e != null ? `<b>추정 약 ${fmt(e)}</b> ${tip('직접 계산하지 않아, 계산해 둔 파티들의 기여도로 어림한 값이에요.')}` : '이 조합은 계산 안 됨'}</p>
      <p class="small calc-links">${Object.keys(rankFile.unmeasured ?? {}).length ? `계수 미확정으로 계산 안 됨: ${esc(Object.keys(rankFile.unmeasured).join(', '))}. ` : ''}<a href="how.html#assume">공통 가정 보기</a> · <a href="dps.html">계산 예시 보기</a></p>`;
  };
  const measHtml = (list) => (list.length ? `<h3>계산 예시 <span class="small muted">가정 기반</span></h3>
    <ul class="checks meter-list">${list.map((s) => `<li><a href="dps.html#${encodeURIComponent(s.id)}">${esc(groupName(s.group))} · ${esc(s.title)}</a>
      <b>${esc(dpsRange([s]))}</b></li>`).join('')}</ul>` : '');

  // 장비 추천(장비 측정 결과 순서). 장비 이름 뒤에 주 능력치 2개.
  const gearItem = (label, it, el) => (it ? `<li><span class="gear-kind">${label}</span> <b>${esc(it.name)}</b>
    <span class="small muted">${esc(it.main.map((m) => `${m[0]} +${m[1]}`).join(' · '))}${el && it.slot !== 'armor' && it.slot !== 'boots' && itemElement(it) !== el ? ' · 속성 다름' : ''}</span></li>` : '');
  const emptySlots = (g) => {
    const miss = [!g.weapon && '무기', !g.armor && '옷', !g.boots && '신발', g.accs.length < 2 && `장신구 ${2 - g.accs.length}개`].filter(Boolean);
    return st.gear && miss.length ? `<li class="small muted"><span class="gear-kind">빈 칸</span> ${miss.join(' · ')}</li>` : '';
  };
  // 가진 장비 고르기: 켜면 고른 장비 안에서만 추천한다. 목록은 처음 펼칠 때만 만든다.
  const KIND = { weapon: '무기', armor: '옷', boots: '신발', accessory: '장신구' };
  const gem = (it) => ` <i class="${esc(`gem el-${itemElement(it) ?? 'none'}`)}" aria-hidden="true"></i><span class="small">${elName(itemElement(it))}</span>`;
  function renderOwnGear() {
    const box = $('own-gear');
    box.hidden = !data.equipment;
    if (box.hidden) return;
    const { items, sets } = data.equipment;
    setText($('own-gear-count'), st.gear ? `${st.gear.length}/${items.length}개 선택` : '지금은 모든 장비로 추천 중');
    setText($('own-gear-on'), st.gear ? '모든 장비로 추천하기' : '가진 장비 고르기');
    $('own-gear-none').hidden = !st.gear;
    const openSets = new Set([...$('own-gear-list').querySelectorAll('.gear-group[open]')].map((d) => d.dataset.set));
    $('own-gear-list').innerHTML = !st.gear || !box.open ? '' : [[null, '무기'], ...Object.keys(sets).map((s) => [s, s])].map(([set, title]) => {
      const its = items.filter((x) => x.set === set);
      const n = its.filter((x) => st.gear.includes(x.name)).length;
      return its.length ? `<details class="fold gear-group" data-set="${esc(title)}"${openSets.has(title) ? ' open' : ''}><summary>${esc(title)} <span class="small muted">${n}/${its.length}</span></summary><p class="row"><button type="button" class="link-btn" data-gear-all="${esc(title)}">${n === its.length ? '모두 해제' : '모두 선택'}</button></p><div class="chips">${its.map((x) => { const on = st.gear.includes(x.name); return `<button type="button" class="${cls('fchip', on && 'on')}" aria-pressed="${on}" data-gear="${esc(x.name)}" title="${esc(x.main.map((m) => `${m[0]} +${m[1]}`).join(' · '))}">${esc(x.name)}${set ? ` <span class="small">${KIND[x.slot]}</span>${x.slot === 'accessory' ? gem(x) : ''}` : gem(x)}</button>`; }).join('')}</div></details>` : '';
    }).join('');
  }
  const setGear = (list) => { st.gear = list; persist(); keepFocus(() => { renderGear(); renderOwnGear(); }); };
  $('own-gear').addEventListener('toggle', renderOwnGear);
  $('own-gear-on').addEventListener('click', () => setGear(st.gear ? null : []));
  $('own-gear-none').addEventListener('click', () => setGear([]));
  $('own-gear-list').addEventListener('click', (e) => {
    const all = e.target.closest('[data-gear-all]')?.dataset.gearAll;
    if (all) {
      const its = data.equipment.items.filter((x) => (x.set ?? '무기') === all).map((x) => x.name), rest = st.gear.filter((x) => !its.includes(x));
      setGear(its.every((x) => st.gear.includes(x)) ? rest : [...rest, ...its]);
      document.querySelector(`[data-gear-all="${CSS.escape(all)}"]`)?.focus();
      return;
    }
    const name = e.target.closest('[data-gear]')?.dataset.gear;
    if (!name) return;
    setGear(st.gear.includes(name) ? st.gear.filter((x) => x !== name) : [...st.gear, name]);
    focusChip(`[data-gear="${CSS.escape(name)}"]`);
  });
  renderOwnGear();

  // 한 줄 파티(무료 파티, 여러 파티 짜기). 링크는 공유 링크와 같은 주소라 누르면 그 파티의 장비 단계로 간다.
  const partyRow = (card) => {
    const v = partyValue(card.slots, rank, est), c = charById.get(card.slots[0].charId);
    return `<li class="recruit-row">${portrait('char', c.id, c.name_ko, c.elements[0], 'round', true)}<div><b>${card.slots.map((s) => esc(charById.get(s.charId).name_ko)).join(' · ')}</b>
      <span>${v == null ? '화력 계산 안 됨' : `화력 비교값 ${rank.has(partyKey(card.slots)) ? '' : '추정 약 '}${fmt(v)}`}${card.short ? ' · 각인 부족' : ''}</span>
      <span class="small muted">키보 ${card.slots.map((s) => esc(s.kiboId ? kiboById.get(s.kiboId).name_ko : '없음')).join(' · ')}</span>
      </div><a href="#p=${encodeURIComponent(partyKey(card.slots))}&amp;m=${st.purpose}">이 파티로 보기</a></li>`;
  };

  // 여러 파티 겹치지 않게 짜기. 같은 키보를 여러 파티에 쓸 수는 있지만 그만큼 따로 키워야 해서(2026-12-23 사용자 확인) 겹쳐 쓸지 고르게 한다.
  const multi = { dealers: null, run: 0 };
  const multiPool = () => (grownOnly() ? grownChars() : usableChars());
  const multiDealers = () => dealers.filter((c) => multiPool().includes(c.id));
  function renderMulti() {
    if (!$('multi').open) return;
    const can = multiDealers().map((c) => c.id);
    multi.dealers = (multi.dealers ?? can.filter(isGrown).slice(0, 3)).filter((id) => can.includes(id));
    $('multi-dealers').innerHTML = multiDealers().map((c) => { const on = multi.dealers.includes(c.id); return `<button type="button" class="${cls('fchip', on && 'on')}" aria-pressed="${on}" data-multi="${c.id}">${esc(c.name_ko)}</button>`; }).join('');
    $('multi-go').disabled = multi.dealers.length < 2 || !metaDone;
    const need = multi.dealers.length * 3 - multiPool().length;
    setText($('multi-msg'), multi.dealers.length < 2 ? '메인 딜러를 두 명 이상 고르세요' : need > 0 ? `${grownOnly() ? '키운 ' : ''}캐릭터가 ${need}명 모자라서 다 짤 수 없어요` : grownOnly() ? '키운 캐릭터 안에서만 짜요' : '');
    if (need > 0) $('multi-go').disabled = true;
  }
  const clearMulti = () => { multi.run++; $('multi-body').innerHTML = ''; renderMulti(); };
  $('multi').addEventListener('toggle', renderMulti);
  $('multi-kibo').addEventListener('change', clearMulti);
  $('multi-dealers').addEventListener('click', (e) => {
    const id = +e.target.closest('[data-multi]')?.dataset.multi;
    if (!id) return;
    multi.dealers = multi.dealers.includes(id) ? multi.dealers.filter((x) => x !== id) : [...multi.dealers, id].slice(-3);
    clearMulti();
    focusChip(`[data-multi="${id}"]`);
  });
  $('multi-go').addEventListener('click', async () => {
    const run = ++multi.run, share = $('multi-kibo').checked;
    $('multi-body').innerHTML = '';
    setText($('multi-msg'), '짜는 중');
    await Promise.all(multi.dealers.map(loadDealer));
    const work = splitParties(data, { dealers: multi.dealers, chars: multiPool(), kibos: usableKibo(), shareKibo: share,
      find: (d, c, k) => partiesFor(d, [null, null], c, 5, k)[0] ?? null, value: (card) => partyValue(card.slots, rank, est) });
    for (;;) {
      await new Promise((r) => { setTimeout(r); });
      if (run !== multi.run) return; // 고른 것이 바뀌었거나 다시 눌렀다
      const { done, value } = work.next();
      if (!done) { setText($('multi-msg'), `짜는 중 ${value}`); continue; }
      setText($('multi-msg'), value ? '다 짰어요' : '이 캐릭터들로는 겹치지 않게 짤 수 없어요');
      const twice = value ? [...Map.groupBy(value.cards.flatMap((x) => x.slots).filter((s) => s.kiboId != null), (s) => kiboFamily(data, s.kiboId)).values()].filter((g) => g.length > 1) : [];
      const twiceHtml = twice.length ? `<p>겹치는 키보: ${twice.map((g) => `<b>${[...new Set(g.map((s) => esc(kiboById.get(s.kiboId).name_ko)))].join('·')}</b> ${g.length}마리`).join(', ')}. 그만큼 따로 키워야 해요.</p>` : '';
      if (value) $('multi-body').innerHTML = `${twiceHtml}<ol class="grown-list">${value.cards.map(partyRow).join('')}</ol>
        ${value.total == null ? '' : `<p class="small muted">화력 비교값 합 ${value.cards.some((x) => !rank.has(partyKey(x.slots))) ? '약 ' : ''}${fmt(value.total)}</p>`}`;
      return;
    }
  });

  // 무료 캐릭터: 2026-12-23 웹 조사, 같은 날 사용자가 확인(기본 지급은 성림자뿐이고 나머지는 이벤트로 한 장씩). 이벤트가 끝나면 이 목록을 고친다.
  const FREE = [[199001, null], [112002, '사전등록 보상 우편'], [101008, '이벤트 「꼬마 협객 성장기」 임무 35개'], [199003, '출석 이벤트 7일'], [101003, '「황혼의 연무」 진행 보상']].filter(([id]) => charById.has(id));
  let freeKey = '';
  function renderFree() {
    if (!$('free').open || !metaDone) return;
    const ids = FREE.map(([id]) => id), leads = ids.filter((id) => charById.get(id).dealer !== false);
    const wait = leads.filter((id) => !loaded.has(id));
    if (wait.length) { $('free-body').innerHTML = '<p class="hint">파티 계산 중</p>'; Promise.all(wait.map(loadDealer)).then(renderFree); return; }
    const key = JSON.stringify([usableKibo(), st.purpose, st.constellation]);
    if (key === freeKey) return;
    freeKey = key;
    const rows = sortGrown(leads.map((id) => ({ dealerId: id, card: partiesFor(id, [null, null], ids)[0] ?? null })).filter((r) => r.card), rank, est);
    $('free-body').innerHTML = `<p class="hint">「이 파티로 보기」를 누르면 장비 추천까지 볼 수 있어요. ${tip(`뽑기 없이 얻는 ${ids.length}명만으로 만든 파티예요(${st.purpose === 'boss' ? '보스전' : '필드'} 기준). 키보는 키운 것으로 표시한 것 중에서 골라요. 표시하지 않았으면 전체에서 골라요.\n2026-12-23 기준이에요. 이벤트 캐릭터는 기간이 끝나면 못 받을 수 있으니, 없는 캐릭터는 보유에서 빼고 추천을 보세요.`)}</p>
      <p><b>기본 지급</b> ${FREE.filter(([, how]) => !how).map(([id]) => esc(charById.get(id).name_ko)).join(', ')}<br><b>이벤트 지급</b> ${FREE.filter(([, how]) => how).map(([id, how]) => `${esc(charById.get(id).name_ko)} <span class="small muted">${how}</span>`).join(', ')}</p>
      <ol class="grown-list">${rows.map(({ card }) => partyRow(card)).join('')}</ol>`;
  }
  $('free').addEventListener('toggle', renderFree);

  const gearHtml = (slots) => {
    if (!data.equipment) return '';
    if (st.gear && !st.gear.length) return '<p class="muted empty-state">위에서 가진 장비를 고르면 그 안에서 추천해요.</p>';
    const miss = st.gear ? [] : incompleteSets(data.equipment);
    return `<h3>${st.gear ? `가진 장비 ${st.gear.length}개로 추천` : '장비 추천'} ${tip('장비 측정 결과가 높은 순서로 골랐어요. 전용 장비 칸은 빠져 있어요.')}</h3><div class="gear-cards">${recommendGear(data, slots, null, st.gear).map((g) => {
      const c = charById.get(g.charId);
      const kiboId = slots.find((s) => s.charId === g.charId)?.kiboId;
      const k = kiboId ? kiboById.get(kiboId) : null;
      return `<article class="gear" aria-labelledby="gn${esc(c.id)}">
        <div class="gear-who">${portrait('char', c.id, c.name_ko, c.elements[0], 'square')}<div><h4 id="gn${esc(c.id)}">${esc(ownedName(c, st.ownedChars))}</h4>
          <span class="small muted">${esc(g.label)} · 주 속성 ${elName(g.element)}</span>
          <span class="small">키보 ${k ? esc(kiboLabel(k)) : '없음'}</span></div></div>
        <div class="gear-set">${g.set ? `<p><b>${esc(g.set)} 4세트</b></p><p class="small">${esc(g.why)}</p>
          <dl class="small muted"><dt>2세트</dt><dd>${esc(g.setText['2'])}</dd><dt>4세트</dt><dd>${esc(g.setText['4'])}</dd></dl>` : g.partial ? `<p><b>${esc(g.partial)} 2세트</b></p><p class="small">가진 장비로는 4세트를 맞출 수 없어 2세트만 맞췄어요.</p><dl class="small muted"><dt>2세트</dt><dd>${esc(data.equipment.sets[g.partial]['2'])}</dd></dl>` : '<p class="muted">맞출 수 있는 세트 없음</p>'}</div>
        <ul class="gear-items">${gearItem('무기', g.weapon, g.element)}${gearItem('옷', g.armor)}${gearItem('신발', g.boots)}${g.accs.map((a) => gearItem('장신구', a, g.element)).join('')}${emptySlots(g)}</ul></article>`;
    }).join('')}</div>${miss.length ? `<p class="small muted">추천에서 뺀 세트 ${miss.length}개 ${tip(`모은 장비 자료로 4세트를 맞출 수 없어 뺐어요: ${miss.map((m) => `${m.name}(${m.missing.join('·')} 없음)`).join(', ')}`)}</p>` : ''}`;
  };

  // "없어요": 추천에 나온 캐릭터(딜러 제외)·키보를 그 자리에서 보유에서 뺀다.
  const dropBtn = (kind, id, name) => (kind === 'k' ? !isGrownKibo(id) ? '' : `<button type="button" class="link-btn drop" data-drop="k:${esc(id)}" aria-label="${esc(`${name} 안 키움`)}">안 키움</button>` : `<button type="button" class="link-btn drop" data-drop="${kind}:${esc(id)}" aria-label="${esc(`${name} 보유에서 지우기`)}">보유에서 지우기</button>`);
  const skipBtn = (kind, id, name) => `<button type="button" class="link-btn drop" data-skip="${kind}:${esc(id)}" aria-label="${esc(`${name} 추천에서 빼기`)}">추천에서 빼기</button>`;
  function renderDrawer() {
    const foldKey = (d) => t(d.querySelector('summary').textContent); // 다른 언어에서는 이미 옮겨진 글과 비교한다
    const folds = new Set([...$('drawer-body').querySelectorAll('details.fold[open]')].map(foldKey)); // 다시 그려도 펼침 유지
    const drop = step() === 'party';
    $('confirm').hidden = !drop;
    $('drawer-body').innerHTML = `<div class="d-mems">${cur.slots.map((s, i) => {
      const c = charById.get(s.charId);
      const k = s.kiboId ? kiboById.get(s.kiboId) : null;
      return `<div class="d-mem">
        <div class="d-char">${portrait('char', c.id, c.name_ko, c.elements[0], 'round lg')}<b>${esc(ownedName(c, st.ownedChars))}</b><span class="small muted">${i + 1}번${i === 0 ? ' · 딜러' : ''}</span></div>
        <span class="d-kibo">${k ? portrait('kibo', k.id, k.name_ko, k.elements[0], 'square xs') : ''}<span>${k ? esc(kiboLabel(k)) : '키보 없음'}</span></span>
        <span class="tags">${roleTags(i, cur).map(pill).join('')}</span></div>`;
    }).join('')}</div>${cur.conditional ? '<p>' + tipBadge('규칙에 따라 달라짐', '각인 풀 규칙이 확인되지 않아 경우별로 계산했어요.') + '</p>' : ''}
      <p class="row"><button type="button" id="drawer-base">${isBase(cur.slots) ? '비교 기준 해제' : '비교 기준으로 고정'}</button></p>
      ${drop ? `<details class="fold"><summary>동료·키보 빼기</summary>
        <p class="hint">이번 추천에서만 빼려면 「추천에서 빼기」, 없거나 키우지 않았으면 「보유에서 지우기」나 「안 키움」을 누르세요.</p>
        ${[...cur.slots.slice(1).map((s) => ['c', s.charId, charById.get(s.charId).name_ko]), ...cur.slots.filter((s) => s.kiboId).map((s) => ['k', s.kiboId, kiboById.get(s.kiboId).name_ko])]
          .map(([kind, id, name]) => `<div class="drop-row"><b>${esc(name)}</b>${skipBtn(kind, id, name)}${dropBtn(kind, id, name)}</div>`).join('')}</details>` : ''}
      ${baseOf() && !isBase(cur.slots) ? `<p class="cmp-line">${cmpLine(cur)}</p>` : ''}
      <h3>근거</h3><div class="tags">${cardTags(cur).map(pill).join('')}</div><ul class="checks">${cur.checks.map((c) => `<li class="ok-${c.ok}">${mark(c.ok)} ${esc(c.text)}</li>`).join('')}</ul>
      ${cmpHtml(cur)}
      <details class="fold"><summary>DPS 계산 자세히 <span class="muted small">가정 · 계산 예시 · 행동 순서</span></summary>
      ${rankHtml(cur.slots)}
      ${measHtml(dpsByParty.get(partyKey(cur.slots)) ?? [])}
      <h3>행동 순서</h3><ol class="timeline">${cur.sim.timeline.map((t) => `<li><b>${t.slot}번</b> ${esc(t.who)} ${esc(t.skill)}
        <span class="marks">${Object.entries(t.marks).filter(([, v]) => v > 0).map(([e, v]) => `${elName(e)} ${v}`).join(' · ') || '각인 없음'}</span></li>`).join('')}
        <li><b>1번</b> 성결기 판정</li></ol></details>`;
    $('drawer-body').querySelectorAll('details.fold').forEach((d) => { d.open = folds.has(foldKey(d)); });
  }
  const narrow = matchMedia('(max-width: 1023.98px)');
  const dialogHeadResize = new ResizeObserver((entries) => {
    for (const { target, borderBoxSize } of entries) {
      const height = Math.ceil(borderBoxSize[0].blockSize / 4) * 4;
      target.parentElement.style.setProperty('--dialog-head-height', `${height}px`);
    }
  });
  document.querySelectorAll('.drawer-head').forEach((head) => dialogHeadResize.observe(head, { box: 'border-box' }));
  function openDrawer() {
    renderDrawer();
    const d = $('drawer');
    $('drawer-title').textContent = names(cur);
    if (!d.open) { if (narrow.matches) d.showModal(); else d.show(); }
    document.querySelector('.picker').inert = !d.matches(':modal'); // 비모달 서랍이 덮는 고르기 패널은 포커스에서 뺀다
    $('drawer-title').focus();
  }

  // 다시 그린 뒤에도 키보드 포커스를 같은 타일·카드·선택 상자에 돌려놓는다.
  function keepFocus(fn) {
    const a = document.activeElement;
    const d = a?.dataset ?? {};
    const key = ['c', 'k', 'i', 'slot', 'const', 'dealer', 'grown'].find((x) => d[x] != null);
    fn();
    if (a?.id === 'mark-grown' && !a.isConnected) $('mark-grown')?.focus();
    if (key && !a.isConnected) document.querySelector(`[data-${key}="${CSS.escape(d[key])}"]`)?.focus();
  }
  function renderConst() {
    const list = data.characters.filter((c) => constMax.has(c.id) && st.ownedChars.includes(c.id));
    $('const-list').innerHTML = list.length ? list.map((c) => {
      const n = st.constellation[c.id] ?? 0;
      return `<label class="const-row"><span>${esc(c.name_ko)}</span><select data-const="${esc(c.id)}">${
        Array.from({ length: 7 }, (_, i) => `<option value="${i}"${i === n ? ' selected' : ''}>${i}조율</option>`).join('')}</select></label>`;
    }).join('') : '<p class="muted small">조율 자료가 있는 보유 캐릭터가 없어요.</p>';
  }
  const refresh = () => keepFocus(() => {
    if (st.party && st.party[0].charId !== st.dealerId) st.party = null; // 딜러가 바뀌면 정한 파티는 풀림
    persist();
    useRank();
    A = st.dealerId ? analyzeDealer(data, st.dealerId) : null;
    renderFilters(); renderPicker(); renderConst(); renderAnalysis(); renderSkips(); renderCards();
    if (st.party && A) cur = evaluateParty(data, st.party, A, { rules: data.rules, purpose: st.purpose });
    renderTeam(); renderStage();
    $('owned-note').hidden = st.noteOff || Boolean(ui.mark) || grownOnly() || st.ownedChars.length < charById.size || kiboPicked();
    $('undo').hidden = true;
  });
  // 딜러의 순위 도착: 추천 카드를 그린다. 장비 단계면 비교 줄과 열린 근거만 다시 그린다.
  function onRank() {
    renderMeta($('meta'), data.version, rankFile);
    if (step() === 'gear') { renderCompare(); renderSwap(); if ($('drawer').open) keepFocus(renderDrawer); return; }
    keepFocus(() => { renderCards(); renderTeam(); renderBar(); if (step() === 'dealer') { renderGrown(); renderFree(); renderMulti(); } });
    if (step() === 'party') say(`추천 ${cards.length}개`);
  }
  const countText = () => (rankReady ? `추천 ${cards.length}개` : '추천을 계산하는 중');
  const scrollToControl = (element, block) => {
    dispatchEvent(new Event('ap:scroll-to'));
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    element.scrollIntoView({ behavior, block });
  };

  // 고르기 패널
  const tabs = { char: [$('tab-char'), $('pane-char')], kibo: [$('tab-kibo'), $('pane-kibo')] };
  const showTab = (name) => {
    for (const [n, [tab, pane]] of Object.entries(tabs)) {
      tab.setAttribute('aria-selected', n === name);
      tab.tabIndex = n === name ? 0 : -1;
      pane.hidden = n !== name;
    }
    if (name === 'kibo' && !narrow.matches && step() === 'dealer' && !ui.edit) {
      ui.edit = 'tab';
      renderPicker();
    }
  };
  const endTabEdit = () => {
    if (ui.edit !== 'tab') return;
    ui.edit = null;
    showTab('char');
  };
  $('tab-char').addEventListener('click', () => showTab('char'));
  $('tab-kibo').addEventListener('click', () => showTab('kibo'));
  // ARIA 탭 패턴: ←/→로 이웃 탭, Home/End로 처음/끝 탭(선택도 함께 바뀜).
  document.querySelector('[role=tablist]').addEventListener('keydown', (e) => {
    const names = Object.keys(tabs);
    const i = names.findIndex((n) => tabs[n][0] === e.target);
    const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: names.length - 1 }[e.key];
    if (i < 0 || j == null) return;
    e.preventDefault();
    const n = names[(j + names.length) % names.length];
    showTab(n); tabs[n][0].focus();
  });
  showTab('char');
  const onFilter = (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    const changed = flt[b.dataset.f] !== b.dataset.v;
    flt[b.dataset.f] = b.dataset.v;
    renderFilters(); renderPicker(); say(`캐릭터 ${tileCount('char-tiles')}명`);
    focusChip(`[data-f="${b.dataset.f}"][data-v="${b.dataset.v}"]`, changed);
  };
  $('f-el').addEventListener('click', onFilter);
  $('f-cls').addEventListener('click', onFilter);
  const tileCount = (id) => $(id).querySelectorAll('.tile').length;
  $('char-search').addEventListener('input', () => { renderPicker(); say(`캐릭터 ${tileCount('char-tiles')}명`); });
  $('kibo-search').addEventListener('input', () => { renderPicker(); say(`키보 ${tileCount('kibo-tiles')}개`); });
  $('edit-owned').addEventListener('click', () => {
    const done = Boolean(ui.edit);
    ui.edit = done ? null : 'manual'; renderPicker();
    if (!done) return;
    say(`보유 캐릭터 ${st.ownedChars.length}명으로 추천해요.`);
    if ($('sheet').open) $('sheet').close(); // 모바일은 시트까지 닫아 결과로 돌아간다
  });
  $('const-list').addEventListener('change', (e) => {
    const sel = e.target.closest('[data-const]');
    if (!sel) return;
    const id = +sel.dataset.const, n = +sel.value;
    if (n > 0) st.constellation[id] = n; else delete st.constellation[id];
    setData(); refresh(); say(`${charById.get(id).name_ko} ${n}조율로 추천에 반영`);
  });
  $('char-tiles').addEventListener('click', (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    const id = +b.dataset.c;
    const owned = st.ownedChars.includes(id);
    if (ui.edit) {
      if (owned && !releasePartyForOwnership((slot) => slot.charId === id)) return;
      st.ownedChars = owned ? st.ownedChars.filter((x) => x !== id) : [...st.ownedChars, id];
      if (!st.ownedChars.includes(st.dealerId)) st.dealerId = null;
      st.mates = st.mates.map((m) => (st.ownedChars.includes(m) ? m : null));
      refresh();
      selectionFeedback(`#char-tiles [data-c="${id}"]`);
      return;
    }
    if (!owned || !pickingMate()) return;
    st.mates[ui.pick - 1] = id;
    st.skipChars = st.skipChars.filter((x) => x !== id);
    ui.pick = st.mates[2 - ui.pick] == null ? 3 - ui.pick : 0; // 다른 동료 칸이 비었으면 이어서 그 칸
    const sheet = $('sheet');
    // 후보 타일을 교체하기 전에 목록 밖으로 포커스를 옮긴다.
    if (ui.pick > 0 || sheet.open) $('char-search').focus({ preventScroll: true });
    else $('recs-title').focus();
    refresh();
    if (ui.pick === 0 && sheet.open) {
      sheet.close();
      $('recs-title').focus();
    }
  });
  $('pick-hint').addEventListener('click', (e) => {
    if (e.target.id !== 'pick-cancel') return;
    ui.pick = 0; refresh();
    $('edit-owned').focus();
  });
  // 고른 뒤 정한 파티에 목록 밖 키보가 남으면 파티를 풀지 먼저 묻는다.
  const changeKibo = (change) => {
    const before = { ownedKibo: st.ownedKibo, kiboAll: st.kiboAll };
    change();
    if (st.party?.some((x) => x.kiboId && !st.ownedKibo.includes(x.kiboId))) {
      if (!confirmPartyRelease()) { Object.assign(st, before); return false; }
      st.party = null;
    }
    refresh();
    return true;
  };
  const pickKibo = (id) => changeKibo(() => toggleKibo(id));
  const addKibo = (ids) => { if (ids.length && changeKibo(() => setKibo([...new Set([...(kiboPicked() ? st.ownedKibo : []), ...ids])]))) say(`키운 키보 ${st.ownedKibo.length}마리를 골랐어요.`); };
  $('board-kibo-tiles').addEventListener('click', (e) => {
    const id = e.target.closest('[data-k]')?.dataset.k;
    if (id && pickKibo(id)) selectionFeedback(`#board-kibo-tiles [data-k="${CSS.escape(id)}"]`);
  });
  $('board-kibo-q').addEventListener('input', () => { renderBoardKibo(); say(`키보 ${tileCount('board-kibo-tiles')}개`); });
  $('b-kel').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kel]');
    if (!b) return;
    flt.kel = b.dataset.kel; renderKiboFilter(); renderPicker(); renderBoardKibo();
    focusChip(`#b-kel [data-kel="${CSS.escape(flt.kel)}"]`);
    say(`키보 ${tileCount('board-kibo-tiles')}개`);
  });
  $('kibo-tiles').addEventListener('click', (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    const id = b.dataset.k;
    if (!pickKibo(id)) return;
    selectionFeedback(`#kibo-tiles [data-k="${CSS.escape(id)}"]`);
  });
  $('all-chars').addEventListener('click', () => { st.ownedChars = data.characters.map((c) => c.id); refresh(); });
  $('none-chars').addEventListener('click', () => {
    if (!releasePartyForOwnership(() => true)) return;
    st.ownedChars = []; st.dealerId = null; st.mates = [null, null]; refresh(); say('보유 캐릭터를 모두 해제했어요');
  });
  const clearKibo = () => { setKibo([]); refresh(); say('키운 키보를 모두 해제했어요. 모든 키보로 추천해요.'); };
  $('none-kibo').addEventListener('click', clearKibo);
  $('all-kibo').addEventListener('click', () => addKibo(allKibo));
  $('f-kel').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kel]');
    if (!b) return;
    const changed = flt.kel !== b.dataset.kel;
    flt.kel = b.dataset.kel; renderKiboFilter(); renderPicker(); say(`키보 ${tileCount('kibo-tiles')}개`);
    focusChip(`#f-kel [data-kel="${b.dataset.kel}"]`, changed);
  });
  $('kibo-effect').addEventListener('change', (e) => { flt.keff = e.target.value; renderPicker(); say(`키보 ${tileCount('kibo-tiles')}개`); });
  function renderKiboFilter() {
    const els = ['all', ...Object.keys(KO_ELEMENT).filter((e) => data.kibo.some((k) => k.elements.includes(e)))];
    $('f-kel').innerHTML = els.map((v) => `<button type="button" class="${cls('fchip', flt.kel === v && 'on')}" aria-pressed="${flt.kel === v}" data-kel="${esc(v)}">${
      v === 'all' ? '' : `<i class="${esc(`gem el-${v}`)}" aria-hidden="true"></i>`}${esc(v === 'all' ? '전체' : elName(v))}</button>`).join('');
  }
  renderKiboFilter();

  // 편성 칸
  $('team').addEventListener('click', (e) => {
    const un = e.target.closest('[data-unpick]');
    if (un) {
      const i = un.dataset.unpick;
      st.mates[+i - 1] = null;
      if (ui.pick > 0 && !ui.edit) ui.pick = +i; // 동료 고르기 중이면 고르기 대상도 방금 비운 칸으로
      refresh();
      document.querySelector(`[data-pick="${i}"]`)?.focus(); // 비운 칸의 「동료 넣기」로
      return;
    }
    const b = e.target.closest('[data-pick]');
    if (!b || step() !== 'party' || +b.dataset.pick === 0) return;
    ui.pick = +b.dataset.pick; ui.edit = null;
    showTab('char'); refresh(); openSheet(`[data-pick="${ui.pick}"]`);
    const t = $('char-search');
    scrollToControl(t, 'center');
    t.focus({ preventScroll: true });
  });
  $('team').addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-slot]');
    if (!sel || !cur) return;
    const slots = cur.slots.map((s, i) => ({ ...s, kiboId: i === +sel.dataset.slot ? sel.value || null : s.kiboId }));
    cur = evaluateParty(data, slots, A, { rules: data.rules, purpose: st.purpose });
    if (st.party) { st.party = cur.slots.map(({ charId, kiboId }) => ({ charId, kiboId })); persist(); }
    keepFocus(() => { renderTeam(); if ($('drawer').open) renderDrawer(); renderStage(); });
  });
  document.querySelectorAll('input[name=purpose]').forEach((r) => { r.checked = r.value === st.purpose; r.addEventListener('change', () => { st.purpose = r.value; refresh(); say(`${r.parentElement.textContent.trim()} 기준 ${countText()}`); }); });

  $('team-swap').addEventListener('click', () => {
    const slots = cur && swapped(cur.slots), fixed = st.mates.some((x) => x != null);
    st.mates.reverse();
    if (st.party) st.party = slots.map(({ charId, kiboId }) => ({ charId, kiboId }));
    if (fixed || st.party) refresh(); // 직접 고정한 동료의 칸이 바뀌면 추천도 다시 찾는다
    if (slots) {
      cur = evaluateParty(data, slots, A, { rules: data.rules, purpose: st.purpose });
      keepFocus(() => { renderTeam(); if ($('drawer').open) renderDrawer(); renderStage(); });
    }
    say('2번과 3번 자리를 바꿨어요');
  });
  // 추천 카드 → 편성 2·3번 + 상세 서랍
  $('cards').addEventListener('click', (e) => {
    const b = e.target.closest('.card')?.querySelector('.card-btn'); // 카드 어디를 눌러도 상세 보기
    if (!b) return;
    selIdx = +b.dataset.i;
    cur = cards[selIdx];
    $('cards').querySelectorAll('.card-btn').forEach((x) => { const on = x === b; x.closest('.card').classList.toggle('on', on); x.setAttribute('aria-current', on); });
    renderTeam();
    openDrawer();
  });
  // 서랍이 열린 채 1024px 경계를 넘으면 모달/비모달을 다시 맞춘다(close 이벤트는 비동기라 다시 열려 있으면 포커스 복귀를 건너뜀).
  narrow.addEventListener('change', () => {
    const d = $('drawer');
    if (!d.open || d.matches(':modal') === narrow.matches) return;
    d.close();
    openDrawer();
  });
  $('drawer-close').addEventListener('click', () => $('drawer').close());
  // 없어요 → 보유에서 빼고 다시 추천. 서랍은 닫히므로 포커스는 되돌리기 버튼으로.
  let undoSnap = null;
  const objJosa = (name) => (/[가-힣]$/.test(name) && (name.at(-1).charCodeAt(0) - 0xac00) % 28 ? '을' : '를'); // 받침 있으면 '을'
  // 빼기 → 보유는 그대로 두고 추천에서만 뺀다. 되돌리기는 위의 「추천에서 뺀 것」으로 한다.
  $('drawer-body').addEventListener('click', (e) => {
    if (e.target.closest('#drawer-base')) {
      setBase(isBase(cur.slots) ? null : cur.slots);
      renderDrawer(); $('drawer-base').focus();
      say(st.base ? '비교 기준으로 고정했어요. 추천 카드마다 기준과의 차이를 보여 줘요.' : '비교 기준을 해제했어요.');
      return;
    }
    const b = e.target.closest('[data-skip]');
    if (!b) return;
    const [kind, raw] = b.dataset.skip.split(':');
    if (kind === 'c') { st.skipChars = [...st.skipChars, +raw]; st.mates = st.mates.map((m) => (m === +raw ? null : m)); }
    else st.skipKibo = [...st.skipKibo, raw];
    const name = kind === 'c' ? charById.get(+raw).name_ko : kiboById.get(raw).name_ko;
    refresh();
    $('skips').querySelector(`[data-unskip="${kind}:${CSS.escape(raw)}"]`).focus();
    say(`${name}${objJosa(name)} 추천에서 뺐어요. 추천 ${cards.length}개`);
  });
  $('skips').addEventListener('click', (e) => {
    const v = e.target.closest('[data-unskip]')?.dataset.unskip;
    if (!v) return;
    const [kind, raw] = v.split(':');
    if (v === 'all') { st.skipChars = []; st.skipKibo = []; }
    else if (kind === 'c') st.skipChars = st.skipChars.filter((x) => x !== +raw);
    else st.skipKibo = st.skipKibo.filter((x) => x !== raw);
    refresh();
    ($('skips').querySelector('button') ?? $('recs-title')).focus();
    say(`추천에 다시 넣었어요. 추천 ${cards.length}개`);
  });
  $('base-bar').addEventListener('click', (e) => {
    if (!e.target.closest('#base-clear')) return;
    setBase(null); $('recs-title').focus(); say('비교 기준을 해제했어요.');
  });
  $('gear-base').addEventListener('click', () => {
    setBase(isBase(st.party) ? null : st.party);
    if ($('drawer').open) renderDrawer();
    say(st.base ? '비교 기준으로 고정했어요. 「파티 바꾸기」를 누르면 다른 파티와 비교할 수 있어요.' : '비교 기준을 해제했어요.');
  });
  $('drawer-body').addEventListener('click', (e) => {
    const b = e.target.closest('[data-drop]');
    if (!b) return;
    const [kind, raw] = b.dataset.drop.split(':');
    undoSnap = { ownedChars: st.ownedChars, ownedKibo: st.ownedKibo, kiboAll: st.kiboAll, mates: [...st.mates] };
    const name = kind === 'c' ? charById.get(+raw).name_ko : kiboById.get(raw).name_ko;
    if (kind === 'c') { st.ownedChars = st.ownedChars.filter((x) => x !== +raw); st.mates = st.mates.map((m) => (m === +raw ? null : m)); }
    else toggleKibo(raw);
    refresh();
    const msg = `${name}${objJosa(name)} ${kind === 'c' ? '보유' : '키운 키보'}에서 뺐어요. 추천 ${cards.length}개로 다시 계산했어요.`;
    $('undo-msg').textContent = msg; $('undo').hidden = false;
    $('undo-btn').focus(); say(msg);
  });
  $('undo-btn').addEventListener('click', () => {
    if (!undoSnap) return;
    Object.assign(st, undoSnap); undoSnap = null;
    refresh();
    $('recs-title').focus(); say(`되돌렸어요. 추천 ${cards.length}개`);
  });
  $('owned-note-close').addEventListener('click', () => { st.noteOff = true; persist(); $('owned-note').hidden = true; $(stepTitle[step()]).focus(); }); // 지금 단계의 보이는 제목으로
  $('owned-note-edit').addEventListener('click', () => {
    if ($('drawer').open) $('drawer').close();
    ui.board = true; ui.pick = 0; endTabEdit();
    if (!ui.mark) toggleMark();
    $('board-title').focus();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('drawer').open) $('drawer').close(); });
  $('drawer').addEventListener('close', () => {
    if ($('drawer').open) return; // 1024px 경계에서 다시 열린 경우
    document.querySelector('.picker').inert = false;
    if (document.activeElement === $('edit-owned')) return;
    if (step() === 'gear') { if (document.activeElement === document.body) $('gear-why').focus(); return; }
    $('cards').querySelector(`[data-i="${selIdx}"]`)?.focus();
  });

  // ① 딜러 선택판
  document.querySelector('.board-filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    const { f, v } = b.dataset;
    const changed = flt[f] !== v;
    flt[f] = v; renderBoard();
    focusChip(`.board-filters [data-f="${f}"][data-v="${CSS.escape(v)}"]`, changed);
    say(`${ui.mark ? '캐릭터' : '딜러'} ${boardShown().length}명`);
  });
  $('board-tiles').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dealer]');
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    const id = +b.dataset.dealer;
    if (ui.mark) {
      setGrown([id], !isGrown(id));
      persist(); keepFocus(renderBoard); renderBar();
      selectionFeedback(`#board-tiles [data-dealer="${id}"]`);
      return;
    }
    if (st.dealerId !== id && !confirmPartyRelease()) return;
    if (st.dealerId !== id) { st.dealerId = id; st.mates = st.mates.map((m) => (m === id ? null : m)); st.party = null; }
    ui.board = false; ui.pick = 0;
    endTabEdit();
    refresh();
    $('team-title').focus();
    say(`${charById.get(id).name_ko} 선택, ${countText()}`);
  });
  // 미보유 캐릭터를 키웠다고 표시하면 보유에도 넣는다.
  const setGrown = (ids, on) => {
    st.grown = on ? [...new Set([...st.grown, ...ids])] : st.grown.filter((x) => !ids.includes(x));
    if (on) st.ownedChars = [...new Set([...st.ownedChars, ...ids])];
    st.grownOnly = st.grown.some(isGrown);
  };
  const toggleMark = () => {
    ui.mark = ui.mark ? false : 'char';
    if (ui.mark) { flt.bel = 'all'; flt.bcls = 'all'; flt.kel = 'all'; flt.keff = ''; $('kibo-effect').value = ''; $('board-kibo-q').value = ''; renderKiboFilter(); } // 가려진 캐릭터를 빠뜨리지 않게 전체로 시작한다
    refresh(); clearMulti();
    say(ui.mark ? '키운 캐릭터 표시 중. 타일을 누르면 표시가 바뀌어요.' : `키운 캐릭터 ${st.grown.filter(isGrown).length}명, 키보 ${kiboPicked() ? st.ownedKibo.length : 0}마리를 저장했어요.`);
  };
  $('grown').addEventListener('click', (e) => {
    if (e.target.closest('#mark-grown')) { toggleMark(); return; }
    const part = e.target.closest('[data-mark-part]')?.dataset.markPart;
    if (part) { ui.mark = part; renderBoard(); renderBar(); document.querySelector(`[data-mark-part="${part}"]`).focus(); return; }
    const all = e.target.closest('[data-mark-all]')?.dataset.markAll;
    if (all && ui.mark === 'kibo') {
      if (all === '1') addKibo([...$('board-kibo-tiles').querySelectorAll('[data-k]')].map((x) => x.dataset.k)); else clearKibo();
      document.querySelector(`[data-mark-all="${all}"]`).focus();
      return;
    }
    if (all) {
      setGrown(all === '1' ? boardShown().map((c) => c.id) : [...st.grown], all === '1');
      persist(); renderBoard(); renderBar();
      document.querySelector(`[data-mark-all="${all}"]`).focus();
      say(`키운 캐릭터 ${st.grown.filter(isGrown).length}명 표시`);
      return;
    }
    const b = e.target.closest('[data-grown]');
    if (!b || !confirmPartyRelease()) return;
    const id = +b.dataset.grown;
    // 보여 준 파티가 추천 1위로 그대로 나오게, 직접 넣은 동료와 정한 파티는 비운다
    st.dealerId = id; st.mates = [null, null]; st.party = null; st.grownOnly = true;
    ui.board = false; ui.pick = 0;
    endTabEdit();
    refresh();
    $('recs-title').focus();
    say(`${charById.get(id).name_ko} 선택, ${countText()}`);
  });
  // 단계 표시: 지난 단계로 돌아가기
  $('steps').addEventListener('click', (e) => {
    const k = e.target.closest('[data-step]')?.dataset.step;
    if (!k) return;
    if (k === 'party' && !confirmPartyRelease()) return;
    ui.board = k === 'dealer'; ui.mark = false;
    ui.pick = 0;
    if (k === 'party') st.party = null;
    if (step() !== 'dealer') endTabEdit();
    refresh();
    $(stepTitle[step()]).focus();
  });
  // ② → ③ 이 파티로 정하기
  $('confirm').addEventListener('click', () => {
    ui.pick = 0;
    st.party = cur.slots.map(({ charId, kiboId }) => ({ charId, kiboId }));
    $('drawer').close();
    refresh();
    $('gear-title').focus();
    say(`${names(cur)} 파티로 정했어요. 장비 추천을 보여 드려요.`);
  });
  $('party-change').addEventListener('click', () => { st.party = null; refresh(); $('recs-title').focus(); say(countText()); });
  $('gear-why').addEventListener('click', openDrawer);
  // 공유 링크 복사. 복사가 막힌 환경(http 주소 등)에서는 링크 칸을 보여 주고 선택해 둔다.
  const shareT = new Map(); // 버튼 → 글자를 되돌릴 타이머
  // 복사. 막힌 브라우저에서는 글 칸을 보여 주고 선택해 둔다.
  const copy = async (text, btn, box, what) => {
    try {
      await navigator.clipboard.writeText(text);
      btn.dataset.label ??= btn.textContent;
      btn.textContent = '복사했어요'; say(`${what} 복사했어요.`);
      clearTimeout(shareT.get(btn)); shareT.set(btn, setTimeout(() => { btn.textContent = btn.dataset.label; }, 2000));
    } catch {
      box.value = text; box.hidden = false; box.focus(); box.select();
      say(`${what} 선택해 두었어요. 복사해서 보내세요.`);
    }
  };
  $('share-open').addEventListener('click', () => {
    const open = $('share-row').hidden;
    $('share-row').hidden = !open; $('share-open').setAttribute('aria-expanded', open);
    if (!open) { $('share-url').hidden = true; $('share-text').hidden = true; }
  });
  document.querySelector('.board-jump').addEventListener('click', (e) => {
    const box = $(e.target.closest('[data-jump]')?.dataset.jump);
    if (!box) return;
    box.open = true;
    scrollToControl(box, 'start');
    box.querySelector('summary').focus({ preventScroll: true });
  });
  $('share').addEventListener('click', () => copy(shareUrl(), $('share'), $('share-url'), '링크를')); // 본문 이동(#gear-title)으로 주소가 바뀌어 있어도 늘 지금 파티
  $('share-sum').addEventListener('click', () => {
    const v = partyValue(cur.slots, rank, est);
    const facts = [v == null ? '화력 비교값 없음' : `화력 비교값 ${rank.has(partyKey(cur.slots)) ? fmt(v) : `약 ${fmt(v)}(추정)`}`, `딜러 각인 ${marksText(cur.worst)}`, `파괴 역할 ${cur.hasBreak ? '있음' : '없음'}`, `회복 ${cur.hasHeal ? '있음' : '없음'}`];
    const members = cur.slots.map((x) => ({ name: charById.get(x.charId).name_ko, kibo: x.kiboId && kiboById.get(x.kiboId).name_ko }));
    copy(partySummary({ purpose: st.purpose, members, facts, url: shareUrl() }).split('\n').map(t).join('\n'), $('share-sum'), $('share-text'), '요약을');
  });

  // 편성 이미지: 1200×630 PNG. 캐릭터 그림은 허락받은 공식 그림이고, 키보는 이름만 쓴다(키보 그림은 출처가 없음).
  async function partyImage() {
    const W = 1200, H = 630, cv = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = cv.getContext('2d');
    const font = (px, bold) => { g.font = `${bold ? 700 : 400} ${px}px ${getComputedStyle(document.body).fontFamily}`; };
    const fit = (raw, x, y, max, px, bold) => { const text = t(raw); do font(px, bold); while (g.measureText(text).width > max && --px > 14); g.fillText(text, x, y); };
    g.fillStyle = '#22222b'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#ffffff'; fit(`${charById.get(cur.slots[0].charId).name_ko} 파티 · ${st.purpose === 'boss' ? '보스전' : '필드'}`, 48, 76, 1100, 40, true);
    const v = partyValue(cur.slots, rank, est);
    const pics = await Promise.all(cur.slots.map((s) => new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(null); im.src = `img/characters/384/${s.charId}.webp`; })));
    cur.slots.forEach((s, i) => {
      const x = 48 + i * 376, c = charById.get(s.charId), k = s.kiboId && kiboById.get(s.kiboId);
      g.fillStyle = '#31313c'; g.fillRect(x, 112, 352, 400);
      if (pics[i]) { const im = pics[i], r = Math.min(320 / im.width, 256 / im.height); g.drawImage(im, x + 176 - (im.width * r) / 2, 128 + 256 - im.height * r, im.width * r, im.height * r); }
      g.fillStyle = '#c9c9d6'; fit(i ? `${i + 1}번 동료` : '메인 딜러', x + 16, 416, 320, 20);
      g.fillStyle = '#ffffff'; fit(c.name_ko, x + 16, 452, 320, 32, true);
      g.fillStyle = '#c9c9d6'; fit(`키보 ${k ? k.name_ko : '없음'}`, x + 16, 490, 320, 22);
    });
    g.fillStyle = '#ffffff'; fit([v == null ? '화력 비교값 없음' : `화력 비교값 ${rank.has(partyKey(cur.slots)) ? '' : '추정 약 '}${fmt(v)}`, `딜러 각인 ${marksText(cur.worst)}`, `파괴 역할 ${cur.hasBreak ? '있음' : '없음'}`, `회복 ${cur.hasHeal ? '있음' : '없음'}`].join(' · '), 48, 562, 1100, 26, true);
    g.fillStyle = '#c9c9d6'; fit('아주프 파티 도우미 · 화력 비교값은 게임 안에서 잰 값이 아니라 계산값이에요', 48, 600, 1100, 20);
    return new Promise((ok) => { cv.toBlob(ok, 'image/png'); });
  }
  $('share-img').addEventListener('click', async () => {
    const blob = await partyImage(), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `${t('아주프-파티')}-${t(charById.get(cur.slots[0].charId).name_ko)}.png`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    say('편성 이미지를 저장했어요');
  });

  // 파티 저장·열기
  $('party-save').addEventListener('click', () => {
    if (!st.party || savedAt() >= 0) return;
    if (savedFull(st.saved)) { say('30개까지 저장할 수 있어요.'); window.alert(t('파티는 30개까지 저장할 수 있어요. 안 쓰는 파티를 지운 뒤 저장해 주세요.')); return; }
    st.saved = [{ key: partyKey(st.party), purpose: st.purpose, name: '', memo: '' }, ...st.saved];
    persist(); renderSaved();
    $('saved-box').open = true;
    $('saved-list').querySelector('.saved-edit').open = true;
    $('saved-list').querySelector('[data-sname="0"]').focus();
    say('파티를 저장했어요. 이름과 메모를 적을 수 있어요.');
  });
  $('saved-list').addEventListener('change', (e) => {
    const { sname, smemo } = e.target.dataset;
    const i = sname ?? smemo;
    if (i == null) return;
    st.saved = st.saved.map((x, n) => (n === +i ? { ...x, [sname != null ? 'name' : 'memo']: e.target.value.trim() } : x));
    persist(); say('저장했어요.');
    e.target.closest('.saved-item').querySelector('.saved-who').innerHTML = savedWho(st.saved[i]); // 입력 칸은 그대로 두고 제목만 고친다
  });
  let savedSnap = null;
  $('saved-list').addEventListener('click', (e) => {
    const d = e.target.closest('button')?.dataset;
    if (!d) return;
    if (d.sopen != null) {
      const x = st.saved[+d.sopen];
      if (st.party && partyKey(st.party) !== x.key && !confirmPartyRelease()) return;
      st.party = parseParty(x.key); st.dealerId = st.party[0].charId; st.mates = [null, null]; st.purpose = x.purpose;
      ui.board = false; ui.mark = false; ui.pick = 0; endTabEdit();
      document.querySelectorAll('input[name=purpose]').forEach((r) => { r.checked = r.value === st.purpose; });
      if ($('drawer').open) $('drawer').close();
      refresh(); $('gear-title').focus(); say('저장한 파티를 열었어요.');
    } else if (d.sbase != null) {
      const slots = parseParty(st.saved[+d.sbase].key);
      setBase(isBase(slots) ? null : slots);
      $('saved-list').querySelector(`[data-sbase="${d.sbase}"]`).focus();
      say(st.base ? '비교 기준으로 고정했어요.' : '비교 기준을 해제했어요.');
    } else if (d.sdel != null) {
      savedSnap = st.saved;
      const gone = st.saved[+d.sdel];
      st.saved = st.saved.filter((_, n) => n !== +d.sdel);
      persist(); renderSaved();
      $('saved-undo-msg').textContent = `「${gone.name || partyNames(parseParty(gone.key))}」 파티를 지웠어요.`;
      $('saved-undo').hidden = false; $('saved-undo-btn').focus();
    }
  });
  $('saved-undo-btn').addEventListener('click', () => {
    st.saved = savedSnap; savedSnap = null;
    persist(); renderSaved(); $('saved-undo').hidden = true; $('saved-title').focus(); say('되돌렸어요.');
  });

  // 백업과 보유 목록 공유
  $('backup-save').addEventListener('click', () => {
    persist();
    const day = new Date().toLocaleDateString('sv-SE');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([makeBackup(load(), day)], { type: 'application/json' }));
    a.download = `아주프파티_백업_${day}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    $('backup-msg').textContent = '백업 파일을 저장했어요.';
  });
  $('backup-load').addEventListener('click', () => $('backup-file').click());
  $('backup-file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = ''; // 같은 파일을 다시 골라도 동작하게
    if (!f) return;
    const state = f.size < 1e6 ? readBackup(await f.text()) : null;
    if (!state) { $('backup-msg').textContent = '이 사이트에서 저장한 백업 파일이 아니에요. 바뀐 것은 없어요.'; return; }
    if (!window.confirm(t(`백업에는 보유 캐릭터 ${state.ownedChars.length}명, 키운 키보 ${!state.kiboAll && cleanKibo(state.ownedKibo).length === kiboById.size ? 0 : state.ownedKibo.length}마리, 저장한 파티 ${Array.isArray(state.saved) ? state.saved.length : 0}개가 있어요. 지금 이 브라우저의 내용을 모두 바꿀까요?`))) return;
    save(state);
    reloadClean();
  });
  const reloadClean = () => { history.replaceState(null, '', location.pathname + location.search); location.reload(); };
  $('owned-link').addEventListener('click', () => copy(`${location.origin}${location.pathname}#${ownedHash(st, allChars, allKibo)}`, $('owned-link'), $('owned-url'), '보유 목록 링크를'));
  $('guest-exit').addEventListener('click', reloadClean);
  $('guest-save').addEventListener('click', () => {
    if (!window.confirm(t('내 보유 목록, 키운 캐릭터 표시, 조율 단계를 지금 보는 목록으로 바꿀까요? 저장한 파티는 그대로 있어요.'))) return;
    const { ownedChars, ownedKibo, grown, constellation } = st;
    save({ ...load(), ownedChars, ownedKibo, kiboAll: st.kiboAll, grown, constellation });
    reloadClean();
  });
  // 모바일: 고르기 패널을 아래 시트로 옮긴다(데스크톱에선 오른쪽 패널).
  const picker = document.querySelector('.picker');
  const placePicker = () => {
    if (narrow.matches) { if (picker.parentElement !== $('sheet')) $('sheet').append(picker); }
    else { if ($('sheet').open) $('sheet').close(); $('builder').append(picker); }
  };
  let sheetOpener;
  function openSheet(opener = null) {
    if (!narrow.matches || $('sheet').open) return;
    sheetOpener = opener ?? (document.activeElement === document.body ? '#bar-pick' : document.activeElement);
    placePicker();
    $('sheet').showModal();
  }
  $('sheet').addEventListener('close', () => {
    const target = typeof sheetOpener === 'string' ? document.querySelector(sheetOpener) : sheetOpener;
    if (narrow.matches && document.activeElement !== $('recs-title')) {
      (target?.isConnected && target.getClientRects().length ? target : $('bar-pick')).focus(); // 숨은 여는 버튼이면 아래 막대로
    }
  });
  narrow.addEventListener('change', placePicker);
  placePicker();
  $('bar-pick').addEventListener('click', () => {
    if (!ui.mark) { openSheet('#bar-pick'); return; }
    toggleMark();
    $('mark-grown').focus(); // 결과가 나오는 위쪽으로
  });
  $('cards').addEventListener('click', (e) => {
    if (!e.target.closest('#rank-retry')) return;
    loaded.delete(st.dealerId);
    if (!rankFile) { metaDone = false; loadRank(); } // 설명 파일부터 다시 받는다
    refresh();
    $('recs-title').tabIndex = -1; $('recs-title').focus();
  });
  $('sheet-close').addEventListener('click', () => $('sheet').close());
  $('team').addEventListener('click', (e) => { if (e.target.closest('[data-board]')) { ui.board = true; refresh(); $('board-title').focus(); } });

  const showBadLink = () => {
    if (needOwn != null) { $('meta').insertAdjacentHTML('afterend', `<p class="note-bar" role="status"><span><b>${esc(charById.get(needOwn).name_ko)}</b> 캐릭터는 보유 목록에 없어요. 「내 캐릭터 고르기」에서 고른 뒤 쓸 수 있어요.</span></p>`); needOwn = null; }
    $('link-error')?.remove();
    if (linkState === 'bad') $('meta').insertAdjacentHTML('afterend', `<p id="link-error" class="error" role="alert">${BAD_LINK}</p>`);
  };
  addEventListener('hashchange', () => {
    const next = new URLSearchParams(location.hash.slice(1));
    if (next.has('c') && next.get('c') + next.get('k') !== (guest && new URLSearchParams(guest).get('c') + new URLSearchParams(guest).get('k'))) { location.reload(); return; } // 다른 보유 목록 링크
    const before = st.party && partyHash();
    linkState = applyLink();
    showBadLink();
    if (linkState === 'ok') {
      if (partyHash() === before) return;
      ui.board = false; ui.mark = false; ui.pick = 0; endTabEdit();
      document.querySelectorAll('input[name=purpose]').forEach((r) => { r.checked = r.value === st.purpose; });
      if ($('drawer').open) $('drawer').close();
      refresh(); $('gear-title').focus();
    } else if (st.party) history.replaceState(null, '', partyHash()); // 본문 이동 뒤에도 주소창은 공유 링크로
  });

  refresh();
  showBadLink();
  loadRank();
}

if ($('team')) main().catch((err) => {
  console.error(err);
  for (const x of [$('builder'), $('steps'), $('meta'), $('owned-note'), document.querySelector('.bottom-bar')]) x.hidden = true; // 못 쓰는 조작부를 남기지 않는다
  document.querySelector('#main h1').insertAdjacentHTML('afterend', `<p class="error" role="alert">캐릭터 데이터를 불러오지 못했어요. <button type="button" id="reload">새로고침</button></p>`);
  $('reload').addEventListener('click', () => location.reload());
});
