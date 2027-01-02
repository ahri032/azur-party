// 파티 추천 엔진 (순수 함수). 설계 6장. 행동 순서는 DPS_측정기.md와 같다: 3번 → 2번 → 1번(딜러).
export const KO_ELEMENT = { fire: '불', water: '물', wood: '나무', wind: '바람', thunder: '번개', ice: '얼음', earth: '땅', light: '빛', dark: '어둠' };
export const KO_STAT = { crit_rate: '치명 확률', crit_dmg: '치명 피해', atk: '공격력', hp: 'HP', def: '방어력', def_pen: '방어 관통', charged_dmg: '중격 피해', dmg: '피해', overlimit: '초월 강도', overlimit_dmg: '초월 피해', normal_dmg: '일반 공격 피해', e_dmg: '성명기 피해', ultimate_dmg: '성결기 피해', dmg_taken: '적이 받는 피해' };
export const statLabel = (s) => (s?.startsWith('dmg_') && KO_ELEMENT[s.slice(4)] ? `${KO_ELEMENT[s.slice(4)]} 피해` : KO_STAT[s] ?? s);
const list = (el) => (Array.isArray(el) ? el : el ? [el] : []);
const SKIP_WHEN = new Set(['passive', 'on_mark_gain']);
// 오프너에서 실제로 쓰이는 스킬(성명기·성결기·성휴기·특수)과 상시 패시브(성사·고유 패시브)만 버프로 센다.
const BUFF_SKILLS = { character: new Set(['성명기', '성결기', '성휴기', '성사']), kibo: new Set(['특수', '고유 패시브']) };
// 적에게 거는 디버프 중 딜러에게 도움이 되는 스탯 (적 방어력 감소는 언제나 도움)
const DEBUFF_STATS = new Set(['def', 'dmg_taken', 'def_pen']);

// 색인은 data 객체마다 한 번만 만든다. 검수된(verified) 효과와 data.constellation({캐릭터 id: 단계}) 이하의 조율 효과만 넣는다. data를 바꾸면 새 객체를 넘겨야 한다.
const indexes = new WeakMap();
function indexOf(data) {
  let idx = indexes.get(data);
  if (!idx) {
    idx = { by: { character: new Map(), kibo: new Map() }, chars: new Map(data.characters.map((c) => [c.id, c])), kibo: new Map((data.kibo ?? []).map((k) => [k.id, k])) };
    for (const e of data.effects) {
      if (e.status != null && e.status !== 'verified') continue;
      if (e.constellation != null && e.constellation > (data.constellation?.[e.owner.id] ?? 0)) continue; // 조율: 화면에서 고른 단계(기본 0)
      const m = idx.by[e.owner.kind];
      let o = m.get(e.owner.id);
      if (!o) m.set(e.owner.id, (o = { all: [], skill: new Map() }));
      o.all.push(e);
      if (!o.skill.has(e.skill)) o.skill.set(e.skill, []);
      o.skill.get(e.skill).push(e);
    }
    indexes.set(data, idx);
  }
  return idx;
}
const NONE = [];
const of = (data, kind, id, skill) => {
  const o = indexOf(data).by[kind].get(id);
  return o ? (skill == null ? o.all : o.skill.get(skill) ?? NONE) : NONE;
};
const charName = (data, id) => indexOf(data).chars.get(id)?.name_ko ?? String(id);
const kiboName = (data, id) => indexOf(data).kibo.get(id)?.name_ko ?? String(id);

export function analyzeDealer(data, dealerId) {
  const dealer = indexOf(data).chars.get(dealerId);
  const needs = of(data, 'character', dealerId, '성결기')
    .filter((e) => e.effect === 'mark_use' || e.effect === 'disorder_use')
    .map((e) => ({ kind: e.effect === 'mark_use' ? 'mark' : 'disorder', elements: list(e.element), count: e.count, upTo: e.condition === '최대', effectId: e.id }));
  // 각인 보유 조건: 어느 스킬에 있든 성결기 직전 보유량으로 판정한다 (소모 없음).
  for (const e of of(data, 'character', dealerId).filter((x) => x.effect === 'mark_hold'))
    needs.push({ kind: 'hold', elements: list(e.element), count: e.count, upTo: false, effectId: e.id, skill: e.skill, condition: e.condition });
  // 스킬 종류별 피해(일반·중격·성명기·성결기)도 딜러 피해를 올리므로 센다
  const stats = ['atk', 'crit_rate', 'crit_dmg', 'dmg', 'dmg_taken', 'def_pen', 'normal_dmg', 'charged_dmg', 'e_dmg', 'ultimate_dmg',
    ...dealer.elements.map((x) => `dmg_${x}`)];
  if (dealer.scales && dealer.scales !== 'atk') stats.push(dealer.scales);
  if (needs.some((x) => x.kind === 'mark')) stats.push('overlimit', 'overlimit_dmg');
  const eFirst = of(data, 'character', dealerId, '성명기').some((e) => e.effect === 'buff' || e.effect === 'mark_gain');
  return { dealer, needs, wants: { elements: dealer.elements, stats }, eFirst, pending: data.pending?.[`character:${dealerId}`] ?? 0 };
}

export function simulateOpener(data, slots, analysis, { pool, cap, light = false }) {
  const buckets = pool === 'party' ? [{}] : [{}, {}, {}];
  const bucket = (i) => (pool === 'party' ? buckets[0] : buckets[i]);
  const disorder = {};
  const timeline = [];
  const gains = [];
  let last = null;
  const put = (b, el, n) => { b[el] = cap == null ? (b[el] ?? 0) + n : Math.min(cap, (b[el] ?? 0) + n); };

  const run = (i, kind, skill, swapWhen = null) => {
    const s = slots[i];
    const id = kind === 'char' ? s.charId : s.kiboId;
    if (id == null) return;
    const effs = of(data, kind === 'char' ? 'character' : 'kibo', id, skill);
    const who = light ? null : kind === 'char' ? charName(data, id) : kiboName(data, id);
    for (const e of effs) {
      if (SKIP_WHEN.has(e.when)) continue;
      if (swapWhen && (swapWhen === 'enter' ? e.when !== 'enter' : e.when === 'enter')) continue;
      if (e.effect === 'mark_gain' || (e.effect === 'mark_copy' && last)) {
        const elements = e.effect === 'mark_copy' ? [last] : list(e.element);
        const gained = [];
        const toDealer = e.target === 'party' || i === 0 || pool === 'party';
        for (const el of elements) {
          const before = bucket(i)[el] ?? 0;
          const dealerBefore = bucket(0)[el] ?? 0;
          if (e.target === 'party' && pool !== 'party') {
            for (const b of buckets) put(b, el, e.count);
          } else put(bucket(i), el, e.count);
          const actual = (bucket(i)[el] ?? 0) - before;
          const reported = toDealer ? (bucket(0)[el] ?? 0) - dealerBefore : actual;
          if (actual || reported) gained.push(el);
          if (!light && reported) gains.push({ slot: i + 1, who, skill, element: el, n: reported, kind: 'mark', toDealer });
        }
        if (gained.length) last = gained.length === 1 ? gained[0] : null;
      } else if (e.effect === 'mark_use') {
        const b = bucket(i);
        // 여러 속성 중 하나: 가장 많이 가진 속성(같으면 앞쪽) — 측정기 mark_effects와 같은 규칙
        const el = list(e.element).reduce((m, x) => ((b[x] ?? 0) > (b[m] ?? 0) ? x : m), list(e.element)[0]);
        if ((b[el] ?? 0) > 0) b[el] -= Math.min(b[el], e.count);
      } else if (e.effect === 'disorder_apply') {
        for (const el of list(e.element)) disorder[el] = (disorder[el] ?? 0) + e.count;
        if (!light) gains.push({ slot: i + 1, who, skill, element: list(e.element)[0], n: e.count, kind: 'disorder', toDealer: true });
      } else if (e.effect === 'disorder_use') {
        const el = list(e.element).find((x) => (disorder[x] ?? 0) > 0);
        if (el) disorder[el] -= Math.min(disorder[el], e.count);
      }
    }
    if (!light) timeline.push({ slot: i + 1, who, skill, marks: { ...bucket(0) }, disorder: { ...disorder } });
  };

  for (const i of [2, 1]) {
    if (i === 1) run(i, 'char', '성휴기', 'enter');
    run(i, 'char', '성명기');
    run(i, 'kibo', '특수');
    run(i, 'char', '성결기');
    run(i, 'char', '성휴기', 'swap_out');
  }
  run(0, 'char', '성휴기', 'enter');
  if (analysis.eFirst) run(0, 'char', '성명기');
  run(0, 'kibo', '특수');

  const dealerBucket = bucket(0);
  // 或 필요(원소가 여럿): 원소 하나가 count를 채워야 한다. 합산하지 않는다.
  const needs = analysis.needs.map((nd) => {
    const src = nd.kind === 'disorder' ? disorder : dealerBucket;
    const have = Math.min(nd.count, Math.max(0, ...nd.elements.map((el) => src[el] ?? 0)));
    return { ...nd, have };
  });
  const total = needs.reduce((s, x) => s + x.count, 0);
  const ratio = total ? needs.reduce((s, x) => s + x.have, 0) / total : 1;
  return { needs, ratio, timeline, gains };
}

// 소유자(캐릭터/키보) 한 개가 딜러에게 주는 버프·디버프와 파괴·회복 역할. 분석 결과별로 캐시한다.
const ownerMemo = new WeakMap();
function ownerInfo(data, analysis, kind, id, isDealer) {
  let m = ownerMemo.get(analysis);
  if (!m) { m = { stats: new Set(analysis.wants.stats), map: { character0: new Map(), character1: new Map(), kibo0: new Map(), kibo1: new Map() } }; ownerMemo.set(analysis, m); }
  const cache = m.map[kind + (isDealer ? 1 : 0)];
  let info = cache.get(id);
  if (info) return info;
  const dEl = analysis.wants.elements;
  const effs = of(data, kind, id);
  const buffs = [];
  if (!(kind === 'character' && isDealer)) {
    for (const e of effs) {
      if (e.effect !== 'buff' && e.effect !== 'debuff') continue;
      if (!BUFF_SKILLS[kind].has(e.skill)) continue;
      let hits = false;
      if (e.effect === 'debuff') hits = e.target === 'enemy' && DEBUFF_STATS.has(e.stat);
      else if (!m.stats.has(e.stat)) hits = false;
      else if (e.target === 'party') hits = true;
      else if (e.target.startsWith('party_element:')) hits = dEl.includes(e.target.split(':')[1]);
      else if (isDealer && kind === 'kibo' && e.target === 'equipped') hits = true;
      if (!hits) continue;
      if (e.condition?.startsWith('element:') && !dEl.includes(e.condition.slice(8))) continue;
      // 같은 소유자의 같은 수치라도 스킬·대상·조건이 다르면 다른 버프(루루카 치명 +10% 두 개 등)
      buffs.push({ e, k: `${kind}|${String(id)}|${e.skill}|${e.effect}|${e.stat}|${e.value}|${e.target}|${e.condition ?? ''}` });
    }
  }
  // 회복 역할은 아군에게 닿는 회복만(키보 자기 회복·장착 캐릭터만 회복은 제외).
  info = { buffs, brk: kind === 'character' ? effs.find((e) => e.effect === 'break') : undefined, heal: effs.find((e) => e.effect === 'heal' && e.target !== 'self' && e.target !== 'equipped') };
  cache.set(id, info);
  return info;
}

// 조합 비교용 점수. light면 타임라인·출처를 만들지 않는다.
function scoreParty(data, slots, analysis, { rules, purpose, light }) {
  const pools = rules.mark_pool?.value === 'party' || rules.mark_pool?.value === 'individual' ? [rules.mark_pool.value] : ['party', 'individual'];
  const cap = typeof rules.mark_cap?.value === 'number' ? rules.mark_cap.value : null;
  const sims = pools.map((pool) => ({ pool, sim: simulateOpener(data, slots, analysis, { pool, cap, light }) }));
  let worst = Infinity, best = -Infinity, top = sims[0];
  for (const x of sims) { worst = Math.min(worst, x.sim.ratio); best = Math.max(best, x.sim.ratio); if (x.sim.ratio > top.sim.ratio) top = x; }
  const seen = new Map();
  let brk, heal;
  let kiboCount = 0;
  slots.forEach((s, i) => {
    if (s.kiboId != null) kiboCount++;
    for (const [kind, id] of [['character', s.charId], ['kibo', s.kiboId]]) {
      if (id == null) continue;
      const info = ownerInfo(data, analysis, kind, id, i === 0);
      for (const b of info.buffs) if (!seen.has(b.k)) seen.set(b.k, b.e);
      brk ??= info.brk; heal ??= info.heal;
    }
  });
  return { slots, worst, best, buffs: [...seen.values()], brk, heal, hasBreak: !!brk, hasHeal: !!heal, purpose, sims, sim: top.sim, cap, kiboCount };
}

const ownerLabel = (data, e) => `${e.owner.kind === 'kibo' ? kiboName(data, e.owner.id) : charName(data, e.owner.id)} ${e.skill}`;
const condLabel = (c) => (c.startsWith('element:') ? `${KO_ELEMENT[c.slice(8)] ?? c.slice(8)} 속성` : c);
function buffText(e) {
  const v = e.value ?? '?';
  const cond = e.condition ? ` (${condLabel(e.condition)})` : '';
  if (e.effect === 'debuff') return e.stat === 'dmg_taken' ? `적이 받는 피해 +${v}%${cond}` : `적 ${statLabel(e.stat)} −${v}%${cond}`;
  return `${statLabel(e.stat)} +${v}%${cond}${e.target === 'party' ? ' (파티)' : ''}`;
}

export function evaluateParty(data, slots, analysis, { rules, purpose }) {
  const sc = scoreParty(data, slots, analysis, { rules, purpose, light: false });
  const { sims, sim, cap, buffs } = sc;

  const checks = [];
  for (const nd of sim.needs) {
    const name = nd.elements.map((x) => KO_ELEMENT[x]).join('·');
    // 공급원: 원소별로 모은 뒤 가장 많이 모인 원소의 것을, 필요량이 채워진 지점까지만 적는다.
    const per = nd.elements.map((el) => sim.gains.filter((g) => g.kind === (nd.kind === 'disorder' ? 'disorder' : 'mark') && g.element === el && g.toDealer));
    const total = (a) => a.reduce((s, g) => s + g.n, 0);
    const pick = per.reduce((a, b) => (total(b) > total(a) ? b : a), per[0] ?? []);
    const used = [];
    let acc = 0;
    for (const g of pick) { used.push(g); acc += g.n; if (acc >= nd.count) break; }
    const src = used.map((g) => `${g.who} ${g.skill} ${g.n}`).join(' → ');
    const label = nd.kind === 'mark' ? `${name} 각인` : nd.kind === 'hold' ? `${name} 각인 보유` : `${name} 실서 각인`;
    const holdNote = nd.kind === 'hold' ? ` — ${nd.condition ? `${nd.condition}, ` : ''}${analysis.dealer.name_ko} ${nd.skill} 조건` : '';
    const worstHave = Math.min(...sims.map((x) => x.sim.needs.find((m) => m.effectId === nd.effectId).have));
    // "최대 N개 소모"는 덜 채워도 쓸 수 있다(그만큼 초월 피해가 줄 뿐) → 부분 충족(◐).
    const full = nd.have >= nd.count;
    const ok = full ? (worstHave >= nd.count ? true : null) : nd.upTo && nd.have > 0 ? null : false;
    const tail = full ? (ok === null ? ' — 각인 공용 풀일 때만' : '') : nd.upTo && nd.have > 0 ? ' — 최대치 미만, 그만큼만 초월 피해' : '';
    checks.push({ ok, text: `성결기 전 ${label} ${nd.have}/${nd.upTo ? '최대 ' : ''}${nd.count}${holdNote}${src ? ` (${src})` : ''}${tail}` });
  }
  for (const b of buffs) checks.push({ ok: true, text: `${buffText(b)} — ${ownerLabel(data, b)}` });
  if (purpose === 'boss') checks.push(sc.brk ? { ok: true, text: `파괴 역할 확보 (${ownerLabel(data, sc.brk)})` } : { ok: false, text: '파괴 역할 없음 (보스전)' });
  checks.push(sc.heal ? { ok: true, text: `회복 수단 (${ownerLabel(data, sc.heal)})` } : { ok: false, text: '회복 수단 없음' });
  if (cap == null && analysis.needs.some((x) => x.kind === 'mark')) checks.push({ ok: null, text: '각인 상한 미확인 — 개수를 자르지 않고 계산' });
  const pending = slots.reduce((sum, s) => sum + (data.pending?.[`character:${s.charId}`] ?? 0) + (s.kiboId ? (data.pending?.[`kibo:${s.kiboId}`] ?? 0) : 0), 0);
  if (pending > 0) checks.push({ ok: null, text: `확인 중인 효과 ${pending}개는 빼고 계산` });

  return { slots, worst: sc.worst, best: sc.best, conditional: sc.worst !== sc.best, buffs, hasBreak: sc.hasBreak, hasHeal: sc.hasHeal, checks, sim, purpose, pending, kiboCount: sc.kiboCount };
}

// 속성 상성: 공격 속성 → [유리한 상대, 불리한 상대]. 유리 하나마다 +25%, 불리 하나마다 −25%(두 속성 적은 겹침, 50~150%).
// 근거: 수집메모.md의 상성표(DB 사이트와 나무위키 81칸 일치). 무속성은 상성에서 빠진다.
const MATCHUP = {
  fire: [['wood', 'ice'], ['earth', 'water']], water: [['fire', 'earth'], ['wood', 'thunder']], wind: [['earth', 'ice'], ['wood', 'thunder']],
  thunder: [['wind', 'water'], ['earth', 'ice']], ice: [['wood', 'thunder'], ['fire', 'wind']], wood: [['wind', 'water'], ['fire', 'ice']],
  earth: [['fire', 'thunder'], ['wind', 'water']], light: [['dark'], []], dark: [['light'], []],
};
export const matchup = (el, foe) => foe.reduce((sum, f) => sum + (MATCHUP[el]?.[0].includes(f) ? 0.25 : MATCHUP[el]?.[1].includes(f) ? -0.25 : 0), 1);

// 효과로 키보 찾기: 검수된 효과만 [{ key, group, label, who }]로. who는 효과를 받는 쪽이고, 같은 효과가 여러 스킬에 있으면 who를 모은다.
// 자세(파괴) 피해는 모든 키보의 협동 스킬에 있어 찾는 조건이 되지 않으므로 뺀다.
const WHO = { party: '파티', equipped: '장착 캐릭터', self: '키보 자신', enemy: '적' };
const whoText = (t) => WHO[t] ?? (t?.startsWith('party_element:') ? `${KO_ELEMENT[t.slice(14)] ?? t.slice(14)} 파티원` : t ?? '');
export function kiboEffects(data, id) {
  const out = new Map();
  const add = (key, group, label, target) => {
    if (!out.has(key)) out.set(key, { key, group, label, who: [] });
    const w = whoText(target);
    if (w && !out.get(key).who.includes(w)) out.get(key).who.push(w);
  };
  for (const e of of(data, 'kibo', id)) {
    const stat = statLabel(e.stat)?.replace(/^ko:/, '');
    if (e.effect === 'mark_gain') for (const el of list(e.element)) add(`mark:${el}`, '각인 주기', `${KO_ELEMENT[el]} 각인`, e.target);
    else if (e.effect === 'mark_use') for (const el of list(e.element)) add(`use:${el}`, '각인 쓰기', `${KO_ELEMENT[el]} 각인 소모`, e.target);
    else if (e.effect === 'buff') add(`buff:${e.stat}`, '올려 주기', stat, e.target);
    else if (e.effect === 'debuff') add(`debuff:${e.stat}`, '적 약화', e.stat === 'dmg_taken' ? '받는 피해 증가' : `${stat} 감소`, e.target);
    else if (e.effect === 'heal') add('heal', '회복', 'HP 회복', e.target);
  }
  return [...out.values()];
}

// 파티 식별 키(칸 순서 포함): "캐릭터:키보|…". DPS 결과(dps-rank.json)와 카드를 잇는다.
// 진화 계열(전기당→체인맨티스 등)이 같은 키보는 한 파티에 같이 못 넣는다(사용자 2026-12-06). 계열 미상이면 키보 자신.
export const kiboFamily = (data, id) => indexOf(data).kibo.get(id)?.family ?? id;
export const kiboClash = (data, ids) => {
  const f = [];
  for (const id of ids) {
    if (id == null) continue;
    const x = kiboFamily(data, id);
    if (f.includes(x)) return true;
    f.push(x);
  }
  return false;
};
export const partyKey = (slots) => slots.map((s) => `${s.charId}:${s.kiboId ?? ''}`).join('|');

// 회복 수단은 DPS 가산점(사용자 결정 2026-12-03): 회복 있는 파티는 DPS 1위와 이 비율 안이면 앞서고, 크게 뒤지면 DPS 순.
export const HEAL_BONUS = 0.1;
export const healScore = (dpsValue, hasHeal) => dpsValue * (hasHeal ? 1 + HEAL_BONUS : 1);

// 추정표(tools/build-dps-estimate.mjs → site/dps-estimate.json): 측정 안 된 파티의 화력을 딜러 키보·동료·동료 키보 기여도로 어림한다.
// 지금 쓰는 순위 파일로 만든 표가 아니면 null(다른 계산의 값과 섞지 않음). 돌려주는 함수: slots → 추정 화력, 모르면 null.
// discount: 추정으로 고른 조합이 실제보다 높게 나오는 만큼 낮추는 보정(표에 기록, 근거는 만드는 도구 주석).
// 기여도가 없는 캐릭터·키보가 하나라도 있으면 추정 불가(0으로 두면 평균으로 쳐서 과대평가된다).
export function makeEstimate(table, rankFile) {
  if (table?.version !== 1 || !table.dealers || !rankFile) return null;
  if (table.rank?.generated == null || table.rank.generated !== rankFile.generated || (table.rank.keyset ?? null) !== (rankFile.candidates?.keyset ?? null)) return null;
  const est = (slots) => {
    const t = table.dealers[slots[0].charId];
    if (!t) return null;
    let sum = t.mean + (t.dealerKibo[slots[0].kiboId ?? ''] ?? NaN);
    for (const s of slots.slice(1)) sum += (t.mate[s.charId] ?? NaN) + (t.mateKibo[s.kiboId ?? ''] ?? NaN);
    return Number.isFinite(sum) ? Math.exp(sum) * (table.discount ?? 1) : null;
  };
  // 키보 후보용 기여도(role: 'dealer' | 'mate'). 모르면 null.
  est.kibo = (dealerId, role, id) => table.dealers[dealerId]?.[role === 'dealer' ? 'dealerKibo' : 'mateKibo'][id] ?? null;
  return est;
}
// 카드 비교에 쓰는 화력: 측정값이 있으면 측정값, 없으면 추정값, 둘 다 없으면 null.
export const partyValue = (slots, dps, est) => dps?.get(partyKey(slots)) ?? est?.(slots) ?? null;

// est(추정 함수)가 있을 때의 순서: (보스전) 파괴 역할 → 화력을 아는 카드 → 회복 가산 화력 → 각인 충족률 → 버프 수 → 회복 → 키보 수.
// 기준마다 카드 하나만 보고 정해지는 값이라 측정·추정·추정 불가가 섞여도 순서가 돌고 돌지 않는다(이행적).
function compareEstimated(a, b, x, y) {
  return (a.purpose === 'boss' ? (b.hasBreak - a.hasBreak) : 0)
    || (y != null) - (x != null)
    || (x != null ? healScore(y, b.hasHeal) - healScore(x, a.hasHeal) : 0)
    || (b.worst - a.worst) || (b.best - a.best) || (b.buffs.length - a.buffs.length) || (b.hasHeal - a.hasHeal)
    || ((b.kiboCount ?? 0) - (a.kiboCount ?? 0));
}

// est가 없을 때(추정표 없음) — dps: Map(partyKey → 부분 DPS). 각인 판정이 같고 두 카드 모두 DPS가 있으면 (보스전) 파괴 역할 → 회복 가산 DPS 순.
// 한쪽만 DPS가 있으면 있는 쪽이 앞(그래야 DPS 있는·없는 카드가 섞여도 순서가 이행적).
export function compareCards(a, b, dps, est = null) {
  if (est) return compareEstimated(a, b, partyValue(a.slots, dps, est), partyValue(b.slots, dps, est));
  const x = dps?.get(partyKey(a.slots)), y = dps?.get(partyKey(b.slots));
  const byDps = x != null && y != null
    ? ((a.purpose === 'boss' ? (b.hasBreak - a.hasBreak) : 0) || (healScore(y, b.hasHeal) - healScore(x, a.hasHeal)))
    : (y != null) - (x != null);
  return (b.worst - a.worst) || (b.best - a.best) || byDps || (b.buffs.length - a.buffs.length)
    || (a.purpose === 'boss' ? (b.hasBreak - a.hasBreak) : 0) || (b.hasHeal - a.hasHeal)
    || ((b.kiboCount ?? 0) - (a.kiboCount ?? 0));
}

// 메인 딜러의 각인 요구(소모·최대 N개 소모·보유·실서)를 다 채우는지. 각인 공유 규칙이 여럿이면 가장 나쁜 경우로 본다
// = 「성결기 전 …」 판정이 모두 ✔. 자동 추천은 이 파티만 보여 준다(사용자 2026-12-13, 2026-12-23). 동료의 각인 소모는 조건이 아니다.
export const marksMet = (card) => card.worst >= 1;

// 키운 캐릭터마다 뽑은 1순위 파티 [{ dealerId, card }]를 보여 줄 순서로 정렬한다(원본은 그대로).
// 각인을 다 채운 파티 → 부족한 파티(충족률 순) → 만들 수 없는 파티(card 없음). 같은 묶음 안은 추천 카드와 같은 기준이다.
export function sortGrown(rows, dps, est = null) {
  const group = (r) => (!r.card ? 2 : r.card.short ? 1 : 0);
  return [...rows].sort((a, b) => group(a) - group(b)
    || (group(a) === 1 ? (b.card.worst - a.card.worst) || (b.card.best - a.card.best) : 0)
    || (a.card && b.card ? compareCards(a.card, b.card, dps, est) : 0));
}
// 키보 특수기의 각인·실서 효과만 뽑은 서명. 서명이 같으면 어느 키보든 각인 충족 결과가 같다.
const MARK_EFFECTS = new Set(['mark_gain', 'mark_copy', 'mark_use', 'disorder_apply', 'disorder_use']);
const markSign = (data, id) => (id == null ? '' : of(data, 'kibo', id, '특수').filter((e) => MARK_EFFECTS.has(e.effect) && !SKIP_WHEN.has(e.when))
  .map((e) => `${e.effect},${list(e.element).join('/')},${e.count},${e.target}`).join(';'));

const EST_KIBO = 5; // 추정 기여도 상위로 더 보는 키보 수(진화 계열마다 하나)
function kiboCandidates(data, owned, analysis, role, top, healTop = 1, est = null) {
  const needEls = new Set(analysis.needs.filter((x) => x.kind === 'mark' || x.kind === 'hold').flatMap((x) => x.elements));
  const disEls = new Set(analysis.needs.filter((x) => x.kind === 'disorder').flatMap((x) => x.elements));
  const score = owned.map((id) => {
    const effs = of(data, 'kibo', id);
    const marks = new Map();
    const disorder = new Map();
    for (const e of effs) {
      const units = e.effect === 'mark_gain' ? marks : e.effect === 'disorder_apply' ? disorder : null;
      if (!units || e.skill !== '특수' || SKIP_WHEN.has(e.when)) continue;
      for (const el of list(e.element)) units.set(el, (units.get(el) ?? 0) + e.count);
    }
    const info = ownerInfo(data, analysis, 'kibo', id, role === 'dealer');
    const dmg = indexOf(data).kibo.get(id)?.special_pct ?? 0;
    // 키보의 파괴 효과는 키보 후보를 고를 때만 쓴다.
    return { id, marks, disorder, dmg, buff: info.buffs.length, heal: Number(!!info.heal), break: Number(effs.some((e) => e.effect === 'break')) };
  });
  // 동점이면 버프 수 → 특수기 계수(예: 윈드킹 > 윈링) → id
  const topBy = (value, limit = top) => score.filter((x) => value(x) > 0)
    .sort((a, b) => value(b) - value(a) || b.buff - a.buff || b.dmg - a.dmg || String(a.id).localeCompare(String(b.id)))
    .slice(0, limit).map((x) => x.id);
  const supply = [...needEls].flatMap((el) => topBy((x) => x.marks.get(el) ?? 0));
  const disorder = [...disEls].flatMap((el) => topBy((x) => x.disorder.get(el) ?? 0));
  const ruled = [...supply, ...disorder, ...topBy((x) => x.buff), ...topBy((x) => x.heal, healTop), ...topBy((x) => x.break, 1)];
  // head: 동료 쌍을 먼저 추릴 때 쓰는 짧은 목록. 각인·실서 공급 키보를 넣어야 각인을 채울 수 있는 쌍이 여기서 빠지지 않는다.
  if (!est) return { all: [...new Set(ruled), null], head: [...new Set([...[...new Set(ruled)].filter(Boolean).slice(0, 3), ...supply, ...disorder]), null] };
  // 추정 기여도 상위(계열마다 하나) + 기여도가 가장 큰 회복·파괴 키보를 규칙 후보 앞에 둔다.
  const fams = new Set();
  const known = score.map((x) => ({ ...x, est: est.kibo(analysis.dealer.id, role, x.id) })).filter((x) => x.est != null)
    .sort((a, b) => b.est - a.est || String(a.id).localeCompare(String(b.id)));
  const best = known.filter((x) => !fams.has(kiboFamily(data, x.id)) && fams.add(kiboFamily(data, x.id))).map((x) => x.id);
  const roles = [known.find((x) => x.heal), known.find((x) => x.break)].filter(Boolean).map((x) => x.id);
  const feed = [...[...needEls].map((el) => known.filter((x) => x.marks.get(el))), ...[...disEls].map((el) => known.filter((x) => x.disorder.get(el)))]
    .flatMap((xs) => xs.slice(0, 2)).map((x) => x.id); // 공급 키보 중 기여도 상위
  const uniq = (...ks) => [...new Set(ks.flat())];
  return { all: [...uniq(best.slice(0, EST_KIBO), roles, feed, ruled), null], head: [...uniq(best.slice(0, 3), roles, feed, ...[...needEls].map((el) => topBy((x) => x.marks.get(el) ?? 0, 1)), ...[...disEls].map((el) => topBy((x) => x.disorder.get(el) ?? 0, 1)), best.length < 3 ? ruled.slice(0, 3) : []), null] };
}

// dps: Map(partyKey → 부분 DPS, 선택). ties: 카드마다 규칙 점수가 같은 키보 배치(variants)도 돌려준다(DPS 일괄 계산용).
// est: makeEstimate()가 준 추정 함수(선택). 있으면 모든 카드를 측정값 또는 추정값으로 비교하고, 없으면 기존 순서 그대로.
// 메인 딜러의 각인 요구를 다 채우는 파티(marksMet)만 돌려준다. 하나도 없을 때만 부족한 파티를 충족률 → 화력 순으로 돌려주고
// 카드에 short: true를 붙인다(충족·부족을 섞지 않음).
// fixed: [2번, 3번] 칸에 사용자가 직접 넣은 동료(없으면 null). 둘 다 정해지면 그 파티의 키보 배치만 추천한다.
export function recommend(data, { dealerId, ownedChars, ownedKibo, purpose = 'boss', rules, limit = 5, kiboTop = 2, dps, est = null, ties = false, fixed = [null, null] }) {
  // 고정 동료가 딜러나 서로와 겹치면 겹친 칸은 비운다(같은 캐릭터 두 번 편성 방지 — 화면 밖 호출도 안전하게)
  fixed = fixed.map((x, i) => (x === dealerId || (i === 1 && x != null && x === fixed[0]) ? null : x));
  const analysis = analyzeDealer(data, dealerId);
  const chars = indexOf(data).chars;
  const mates = ownedChars.filter((id) => id !== dealerId && chars.has(id));
  // 직접 편성(동료 둘 고정)은 파티가 하나라 키보 후보를 넓힌다.
  const wide = fixed[0] != null && fixed[1] != null;
  if (wide) kiboTop = Math.max(kiboTop, 4);
  const kD = kiboCandidates(data, ownedKibo, analysis, 'dealer', kiboTop, wide ? kiboTop : 1, est);
  const kM = kiboCandidates(data, ownedKibo, analysis, 'mate', kiboTop, wide ? kiboTop : 1, est);
  // 각인 충족률(worst)은 동료와 키보 서명으로만 정해지므로 동료 쌍마다 서명 조합별로 한 번만 계산한다.
  const signNo = new Map(), signs = new Map(), ratios = new Map();
  for (const id of [...kD.all, ...kM.all]) {
    const sign = markSign(data, id);
    if (!signNo.has(sign)) signNo.set(sign, signNo.size);
    signs.set(id, signNo.get(sign));
  }
  const S = signNo.size;
  const worstFor = (m2, m3) => {
    const k = `${m2}|${m3}`;
    if (!ratios.has(k)) ratios.set(k, new Map());
    const memo = ratios.get(k);
    return (slots) => {
      const no = (signs.get(slots[0].kiboId) * S + signs.get(slots[1].kiboId)) * S + signs.get(slots[2].kiboId);
      let w = memo.get(no);
      if (w == null) memo.set(no, (w = scoreParty(data, slots, analysis, { rules, purpose, light: true }).worst));
      return w;
    };
  };
  const search = (strict, wideHead = false) => {
    const cmp = (a, b) => (strict ? 0 : (b.worst - a.worst) || (b.best - a.best)) || compareCards(a, b, dps, est);
    const bestFor = (m2, m3, d, m, collect = false) => {
      const worstOf = worstFor(m2, m3);
      let best = null, rule = null, top = null; // top: 지금 최고 배치의 회복 가산 화력(모르면 null)
      const all = [];
      for (const k1 of d) for (const k2 of m) for (const k3 of m) {
        if (kiboClash(data, [k1, k2, k3])) continue;
        const slots = [{ charId: dealerId, kiboId: k1 }, { charId: m2, kiboId: k2 }, { charId: m3, kiboId: k3 }];
        const worst = worstOf(slots);
        if (strict ? worst < 1 : best && !collect && worst < best.worst) continue; // 각인이 모자란 배치는 자르기·비교 전에 뺀다
        // 캐릭터 셋이 같아 파괴 판정도 같다. 회복 가산을 받아도 지금 최고를 못 이기면 건너뛴다.
        if (strict && top != null && !collect) {
          const v = partyValue(slots, dps, est);
          if (v == null || healScore(v, true) < top) continue;
        }
        const sc = scoreParty(data, slots, analysis, { rules, purpose, light: true });
        if (collect) all.push(sc);
        if (!rule || compareCards(sc, rule) < 0) rule = sc;
        if (!best || cmp(sc, best) < 0) {
          best = sc;
          const v = est ? partyValue(slots, dps, est) : null;
          top = v == null ? null : healScore(v, sc.hasHeal);
        }
      }
      if (best) Object.assign(best, { all, rule, tied: all.filter((sc) => compareCards(sc, rule) === 0).map((sc) => sc.slots) });
      return best;
    };
    // 동료 순서(2·3번 칸)는 행동 순서·DPS에 영향이 있어 두 순서를 모두 본다.
    const fullFor = (p) => {
      const [a, b] = [p.slots[1].charId, p.slots[2].charId];
      const xs = (fixed.some((x) => x != null) ? [bestFor(a, b, kD.all, kM.all, ties)] : [bestFor(a, b, kD.all, kM.all, ties), bestFor(b, a, kD.all, kM.all, ties)]).filter(Boolean);
      const rule = xs.map((x) => x.rule).sort(compareCards)[0];
      const win = xs.sort(cmp)[0];
      win.tied = xs.filter((x) => compareCards(x.rule, rule) === 0).flatMap((x) => x.tied);
      return win;
    };
    // 조합 수가 키보 후보³ × 동료 쌍이라, 앞의 후보 3개로 쌍을 먼저 추리고 상위 쌍만 전체 후보로 다시 찾는다.
    // ponytail: 1차에서 밀린 쌍이 전체 후보로는 이길 수 있음 — 상위 max(limit×4, 30) 쌍까지 재탐색해 완화.
    const toCard = (p) => Object.assign(evaluateParty(data, p.slots, analysis, { rules, purpose }),
      ties ? { variants: p.tied } : {}, dps ? { dps: dps.get(partyKey(p.slots)) ?? null } : {},
      est ? { estimate: dps?.has(partyKey(p.slots)) ? null : est(p.slots) } : {}, strict ? {} : { short: true }); // estimate: 측정값이 없을 때만
    // 회복 수단 없는 카드 바로 뒤에 같은 멤버로 키보 하나를 회복 키보로 바꾼 대안을 붙인다
    // (사용자 요청 2026-12-04: 회복이 없으면 인게임 체감이 큼. 예: 윈드킹 → 사운드킹개굴).
    const healKibo = ownedKibo.filter((id) => ownerInfo(data, analysis, 'kibo', id, false).heal);
    const withHeal = (p) => {
      let best = null;
      for (let i = 0; i < 3; i++) for (const k of healKibo) {
        if (kiboClash(data, p.slots.map((s, j) => (j === i ? k : s.kiboId)))) continue;
        const sc = scoreParty(data, p.slots.map((s, j) => (j === i ? { ...s, kiboId: k } : s)), analysis, { rules, purpose, light: true });
        if (sc.hasHeal && (!strict || marksMet(sc)) && (!best || cmp(sc, best) < 0)) best = sc;
      }
      return best;
    };
    const withAlts = (top) => {
      const keys = new Set(top.map((p) => partyKey(p.slots)));
      return top.flatMap((p) => {
        const card = toCard(p);
        const h = card.hasHeal ? null : withHeal(p);
        if (!h || keys.has(partyKey(h.slots))) return [card];
        keys.add(partyKey(h.slots));
        h.tied = [h.slots];
        return [card, Object.assign(toCard(h), { healAlt: true })];
      });
    };
    // 이미 측정된 파티(보유·고정 동료·진화 계열 조건을 지키는 화력 상위 60개)는 키보 후보 제한과 상관없이 비교에 넣는다.
    const measured = () => {
      const ownC = new Set(mates), ownK = new Set(ownedKibo), found = [];
      for (const [k, v] of dps ?? []) {
        if (!k.startsWith(`${dealerId}:`)) continue;
        const slots = k.split('|').map((x) => { const [c, kb] = x.split(':'); return { charId: Number(c), kiboId: kb === '' ? null : kb }; });
        if (slots.length !== 3 || slots.slice(1).some((s, i) => !ownC.has(s.charId) || (fixed[i] != null && fixed[i] !== s.charId))) continue;
        if (slots.some((s) => s.kiboId != null && !ownK.has(s.kiboId)) || kiboClash(data, slots.map((s) => s.kiboId))) continue;
        found.push([v, slots]);
      }
      const out = [];
      for (const [, slots] of found.sort((a, b) => b[0] - a[0])) {
        const sc = scoreParty(data, slots, analysis, { rules, purpose, light: true });
        if (strict && !marksMet(sc)) continue;
        if (out.push(Object.assign(sc, { tied: [slots] })) === 60) break;
      }
      return out;
    };
    if (fixed[0] != null && fixed[1] != null) {
      const b = bestFor(fixed[0], fixed[1], kD.all, kM.all, true);
      // 대부분 DPS 미산정이라 규칙 동점이면 키보 특수기 계수 합으로 가른다(윈드킹 > 윈령 > 윈링).
      const pct = (sc) => sc.slots.reduce((s, x) => s + (indexOf(data).kibo.get(x.kiboId)?.special_pct ?? 0), 0);
      const keys = new Set(b?.all.map((sc) => partyKey(sc.slots)));
      const all = [...(b?.all ?? []), ...measured().filter((sc) => !keys.has(partyKey(sc.slots)))];
      return { analysis, cards: all.length ? withAlts(all.sort((x, y) => cmp(x, y) || pct(y) - pct(x)).slice(0, limit)) : [] };
    }
    const rough = [];
    for (let i = 0; i < mates.length; i++) for (let j = i + 1; j < mates.length; j++)
      for (const [m2, m3] of [[mates[i], mates[j]], [mates[j], mates[i]]]) {
        if ((fixed[0] != null && m2 !== fixed[0]) || (fixed[1] != null && m3 !== fixed[1])) continue;
        const sc = bestFor(m2, m3, wideHead ? kD.all : kD.head, wideHead ? kM.all : kM.head);
        if (sc) rough.push(sc);
      }
    const seenPair = new Set();
    // 동점은 동료 ID 순으로 고정하고(입력 순서 의존 제거), 컷 경계와 동점인 쌍은 컷의 2배까지 함께 넘긴다.
    const pairId = (p) => `${p.slots[1].charId}|${p.slots[2].charId}`;
    const uniq = rough.sort((a, b) => cmp(a, b) || pairId(a).localeCompare(pairId(b))).filter((p) => {
      const key = [p.slots[1].charId, p.slots[2].charId].sort().join();
      return !seenPair.has(key) && seenPair.add(key);
    });
    const cut = Math.max(limit * 4, 30);
    let end = Math.min(cut, uniq.length);
    while (end < Math.min(cut * 2, uniq.length) && cmp(uniq[end], uniq[cut - 1]) === 0) end++;
    let picks = uniq.slice(0, end).map(fullFor);
    if (dps) { // 측정된 파티를 더하고, 같은 동료 쌍은 가장 좋은 배치만 남긴다
      const seen = new Set();
      picks = [...picks, ...measured()].sort(cmp).filter((p) => {
        const pair = [p.slots[1].charId, p.slots[2].charId].sort().join();
        return !seen.has(pair) && seen.add(pair);
      });
    }
    // 전체 카드(문구·타임라인)는 최종 상위 조합에만 만든다.
    return { analysis, cards: withAlts(picks.sort(cmp).slice(0, limit)) };
  };
  // 짧은 목록으로 충족 파티를 못 찾으면 전체 후보로 한 번 더 찾은 뒤에만 부족한 파티로 넘어간다.
  for (const args of [[true], [true, true]]) { const r = search(...args); if (r.cards.length) return r; }
  return search(false);
}

// 여러 파티를 겹치지 않게 짜기. dealers: 파티마다의 메인 딜러(2~3명). find(딜러, 쓸 수 있는 캐릭터, 쓸 수 있는 키보) → 1위 카드 또는 null.
// 앞 파티부터 1위를 고르고 쓴 캐릭터(shareKibo가 거짓이면 키보도)를 빼는 일을 모든 딜러 순서로 해 보고 가장 좋은 것을 고른다.
// ponytail: 파티마다 1위만 보므로 2위끼리의 조합이 더 좋은 경우는 놓칠 수 있다. 한 번 계산할 때마다 yield해 화면이 멈추지 않게 한다.
export function* splitParties(data, { dealers, chars, kibos, shareKibo = false, find, value }) {
  const memo = new Map();
  const orders = dealers.length < 2 ? [dealers] : dealers.flatMap((d) => { const rest = dealers.filter((x) => x !== d); return rest.length < 2 ? [[d, ...rest]] : [[d, ...rest], [d, ...rest.toReversed()]]; });
  let best = null;
  for (const order of orders) {
    const usedC = new Set(dealers), usedK = new Set(), cards = [];
    for (const d of order) {
      const c = chars.filter((id) => id === d || !usedC.has(id)), k = kibos.filter((id) => !usedK.has(kiboFamily(data, id)) );
      const key = `${d}|${c.join()}|${k.join()}`;
      if (!memo.has(key)) { memo.set(key, find(d, c, k)); yield memo.size; }
      const card = memo.get(key);
      if (!card) break;
      cards.push(card);
      for (const s of card.slots) { usedC.add(s.charId); if (!shareKibo && s.kiboId != null) usedK.add(kiboFamily(data, s.kiboId)); }
    }
    if (cards.length < dealers.length) continue;
    // 각인이 부족한 파티가 적은 것 → 화력을 모르는 파티가 적은 것 → 화력 합이 큰 것
    const v = cards.map(value), rank = [-cards.filter((x) => x.short).length, -v.filter((x) => x == null).length, v.reduce((n, x) => n + (x ?? 0), 0)];
    const diff = best && rank.map((x, i) => x - best.rank[i]).find((x) => x !== 0);
    if (!best || diff > 0) best = { rank, cards: dealers.map((d) => cards.find((x) => x.slots[0].charId === d)) };
  }
  return best && { cards: best.cards, total: best.rank[1] === 0 ? best.rank[2] : null };
}

// 추천을 다양하게: 순서는 그대로 두고, 같은 동료가 max번을 넘는 파티를 건너뛰어 n개를 고른다. 회복 대안(healAlt)은 바로 앞 파티에 붙어 다닌다.
// except: 직접 고정한 동료(횟수를 세지 않음). 1위는 언제나 그대로다.
export function diversify(cards, n, { max = 2, except = [] } = {}) {
  const used = new Map(), out = [];
  let picked = 0, take = false;
  for (const card of cards) {
    if (!card.healAlt) {
      const mates = card.slots.slice(1).map((s) => s.charId).filter((id) => !except.includes(id));
      take = picked < n && mates.every((id) => (used.get(id) ?? 0) < max);
      if (take) { picked++; for (const id of mates) used.set(id, (used.get(id) ?? 0) + 1); }
    }
    if (take) out.push(card);
  }
  return out;
}

// 바꾸기 전후 비교: 기준 파티(base)와 다른 파티(next)의 차이. 둘 다 evaluateParty()가 준 카드이고 같은 목적으로 판정한 것이어야 한다.
// 화력은 같은 가정의 비교값(회복 가산 없음)이고, 한쪽이라도 추정이면 guess가 true. 한쪽이라도 값이 없으면 pct는 null.
export function compareParties(base, next, dps, est = null) {
  const side = (card) => {
    const measured = dps?.get(partyKey(card.slots));
    return { value: measured ?? est?.(card.slots) ?? null, guess: measured == null, marks: card.worst, hasBreak: card.hasBreak, hasHeal: card.hasHeal };
  };
  const a = side(base), b = side(next);
  const known = a.value > 0 && b.value != null;
  const texts = (card) => [...new Set(card.buffs.map(buffText))];
  const ta = texts(base), tb = texts(next);
  return {
    same: partyKey(base.slots) === partyKey(next.slots), a, b,
    pct: known ? (b.value / a.value - 1) * 100 : null, guess: known && (a.guess || b.guess),
    lost: ta.filter((x) => !tb.includes(x)), gained: tb.filter((x) => !ta.includes(x)),
  };
}
