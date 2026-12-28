// 직접 계산 화면의 계산 부분(화면 없음). 시나리오에 적·전투 시간·행동 순서를 덮어쓰고 meter.js로 잰다.
import { measure } from './meter.js';

const perms = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
const SUPPORT_ORDERS = perms(['e', 'kibo', 'ultimate']);
const MAIN_ORDERS = perms(['kibo', 'ultimate', 'e']).map((o) => [...o, 'charged', 'normal']);
const LONG_TOP = 32; // 긴 창으로 다시 재는 후보 수(auto-scenarios.py와 같음)

export const enemyDefense = (level, coef = 1.15) => Math.floor(coef * (500 + 5 * level) + 1e-9);
/** 칸별 행동 순서 [1번, 2번, 3번]. */
export const ordersOf = (scn) => [scn.main_action_order, scn.party[1].action_order, scn.party[2].action_order];

/** 파이썬 측정기가 미리 푼 조율(entry.cons)을 입힌 시나리오. 화면은 sim-build.js를 쓰고, 이 함수는 측정기와 값이 같은지 보는 테스트에 쓴다. 칸별 단계 [0~6 ×3]. cons[칸][단계-1]이 null이면 앞 단계와 같다. */
export function applyCons(entry, levels) {
  const scn = { ...entry.scenario, party: [...entry.scenario.party], static_effects: { ...entry.scenario.static_effects } };
  levels.forEach((n, i) => {
    const x = entry.cons[i].slice(0, n).findLast(Boolean);
    if (!x) return;
    scn.party[i] = x.member;
    for (const [k, list] of Object.entries(x.add)) scn.static_effects[k] = [...(scn.static_effects[k] ?? []), ...list];
  });
  return scn;
}

/** set: { level, defense, resistance(0~1), matchup(공격 속성별 상성 배율), seconds(null = 오래 싸울 때 평균), startFull, orders, policy } → 새 시나리오 */
export function applySettings(scn, set) {
  const next = { ...scn, enemy: { ...scn.enemy, level: set.level, resistance: set.resistance }, cooldown_policy: set.policy,
    main_action_order: set.orders[0], party: scn.party.map((m, i) => (i ? { ...m, action_order: set.orders[i] } : m)) };
  if (set.matchup) next.enemy.matchup = set.matchup;
  if (set.defense != null) next.enemy.defense = set.defense;
  // 교대가 한 순환에 3번, 교체 대기가 2초씩이라 한 순환은 5초를 넘는다고 보고 순환 수를 넉넉히 잡는다. 전투 시간을 넘으면 계산은 멈춘다.
  if (set.seconds != null) Object.assign(next, { horizon_seconds: set.seconds, ult_start_full: set.startFull, warmup_cycles: 0, cycles: Math.ceil(set.seconds / 5) + 2 });
  return next;
}

/** 측정기와 같은 순서 탐색(216가지 × 대기 처리 2가지). 한 번에 몇 개씩 재고 progress(0~1)를 부르며 쉰다. stopped()가 참이면 null. */
export function searchOrders(scn, set, opts = {}) {
  const ult = scn.party.some((m) => m.actions.ultimate && !m.actions.ultimate.disabled);
  const seen = new Set();
  const list = [];
  for (const c of SUPPORT_ORDERS) for (const b of SUPPORT_ORDERS) for (const a of MAIN_ORDERS) {
    const id = JSON.stringify(ult ? [a, b, c] : [a, b, c].map((o) => o.filter((x) => x !== 'ultimate')));
    if (seen.has(id)) continue;
    seen.add(id);
    for (const policy of ['fill', 'wait']) list.push({ orders: [a, b, c], policy });
  }
  return best(list, (x) => applySettings(scn, { ...set, ...x }), opts);
}

/** 세트 조합 전수(서로 다른 세트 3개). build(sets)는 그 세트까지 입힌 시나리오를 돌려준다. */
export function searchGear(build, set, sets, opts = {}) {
  const list = sets.flatMap((a) => sets.flatMap((b) => sets.map((c) => ({ sets: [a, b, c] })))).filter((x) => new Set(x.sets).size === 3);
  return best(list, (x) => applySettings(build(x.sets), set), opts);
}

/** list에서 화력이 가장 높은 항목. 오래 싸울 때는 17순환으로 먼저 재고 상위 32개만 제대로 다시 잰다. */
async function best(list, toScn, { progress = () => {}, stopped = () => false, pause = () => new Promise((r) => { setTimeout(r); }) }) {
  const probe = toScn(list[0]);
  const long = probe.horizon_seconds == null && probe.cycles > 17;
  const run = async (items, cycles, from, to) => {
    let at = performance.now();
    for (let i = 0; i < items.length; i += 1) {
      const x = items[i];
      const s = toScn(x);
      if (cycles) s.cycles = cycles;
      x.dps = measure(s).dps;
      if (performance.now() - at > 40) { progress(from + ((to - from) * i) / items.length); await pause(); if (stopped()) return null; at = performance.now(); }
    }
    return items.sort((p, q) => q.dps - p.dps);
  };
  let ranked = await run(list, long ? 17 : null, 0, long ? 0.7 : 1);
  if (ranked && long) ranked = await run(ranked.slice(0, LONG_TOP), null, 0.7, 1);
  return ranked && ranked[0];
}

/** 아군 한 명이 1분에 받는 회복·보호막. entry.heals: [칸, 행동, 종류, 한 번에 받는 양]. bonus: 칸별 치료 보너스(캐릭터 회복에만). */
export function supportPerMinute(entry, scn, r, bonus = [0, 0, 0]) {
  const from = scn.horizon_seconds == null ? r.timeline.find((t) => t.action === 'cycle' && t.cycle === 2)?.start ?? 0 : 0;
  return entry.heals.map(([slot, action, kind, amount]) => {
    const m = scn.party[slot];
    const name = action === 'swap' ? m.swap[0] : action;
    const count = m.actions[name]?.disabled ? 0 : r.timeline.filter((t) => t.slot === slot + 1 && t.action === name && t.start >= from).length;
    const once = amount * (kind === 'heal' && action !== 'kibo' ? 1 + bonus[slot] : 1);
    return { slot, action, kind, once, count, perMinute: (once * count * 60) / r.seconds };
  });
}
