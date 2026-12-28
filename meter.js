// dps_meter.py measure()를 브라우저에서 돌리는 이식본. 입력은 tools/build-sim.py가 계수·키보·교대기를 미리 풀어 둔 시나리오다.
// 규칙의 근거와 설명은 dps_meter.py 주석에 있다. 거기를 고치면 여기도 같이 고치고 tools/meter.test.mjs로 값이 같은지 확인한다.
const SUPPORT = ['e', 'kibo', 'ultimate'];
const MAIN = ['kibo', 'ultimate', 'e', 'charged', 'normal'];
const MAIN_E_FIRST = ['e', 'kibo', 'ultimate', 'charged', 'normal'];
const GATED = ['marks_gain', 'marks_spend', 'extra_hits_at_impact', 'multipliers_on_end', 'crit_on_end', 'strength_on_end', 'enemy_reductions_on_end'];
const EPS = 1e-9;
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
const on = (b, at) => b.start <= at && at < b.end;

// 같은 이름 효과는 겹치지 않고 갱신하고, 중첩 수를 이어받아 늘린다.
function addStacked(items, item, cap, scale, gain = 1) {
  let stacks = Math.min(cap, gain);
  const at = item.start;
  for (const old of items) {
    if (old.name === item.name && old.start <= at && at < old.end) {
      stacks = Math.max(stacks, Math.min(cap, (old.stacks ?? 1) + gain));
      old.end = at;
    }
  }
  item.stacks = stacks;
  if (stacks > 1) scale(item, stacks);
  items.push(item);
}

function markEffects(spec, pools, caps, op) {
  return (spec[`marks_${op}`] ?? []).map((rule) => {
    const pool = pools[rule.pool];
    let element = null;
    let count = 0;
    if (op === 'spend') {
      const min = rule.minimum ?? rule.count;
      for (const e of rule.elements) if ((pool[e] ?? 0) >= min && (element === null || pool[e] > pool[element])) element = e;
      if (element !== null) count = Math.min(rule.count, pool[element]);
    } else {
      element = rule.element;
      const room = caps[rule.pool]?.[element];
      count = room == null ? rule.count : Math.max(0, Math.min(rule.count, room - (pool[element] ?? 0)));
    }
    if (element !== null) pool[element] = (pool[element] ?? 0) + (op === 'gain' ? count : -count);
    return { pool: rule.pool, element, count };
  });
}

/** 시나리오(3명 편성·적·자세) → { dps, damage, seconds, groups, kinds, timeline }. 입력은 바꾸지 않는다. */
export function measure(scn) {
  const { party, stance = null } = scn;
  const timeline = [];
  let buffs = []; let reductions = []; let strengths = []; let crits = [];
  let elapsed = 0; let latest = null; let lastSwap = null;
  let summary = { main: 0, allies: 0, kibo: 0 };
  let kinds = { direct: 0, overlimit: 0 };
  const pools = { party: {}, enemy: {} };
  const caps = scn.mark_caps ?? {};
  const pending = [];
  const enemy = scn.enemy;
  // enemy.defense가 있으면 그 값을 그대로 쓴다(사용자 직접 입력). 없으면 레벨로 계산한다.
  const baseDefense = enemy.defense ?? Math.floor(enemy.coef * (500 + 5 * enemy.level) + EPS);
  const baseResistance = enemy.resistance ?? 0.1;
  // 칸별 레벨(member.level)이 없으면 모두 enemy.attacker_level이다.
  const levels = party.map((m) => m.level ?? enemy.attacker_level);
  const defenseScales = levels.map((x) => 500 + 5 * x);
  const levelMults = levels.map((x) => 0.96 ** Math.max(0, enemy.level - x));

  const gain = (spec) => {
    const changes = markEffects(spec, pools, caps, 'gain');
    for (const c of changes) if (c.pool === 'party' && c.count) latest = c.element;
    return changes;
  };
  const flushMarks = (until) => { while (pending.length && pending[0][0] <= until) gain({ marks_gain: pending.shift()[1] }); };

  // ── 자세 게이지
  const stanceMax = stance?.max;
  const threshold = stance?.pass_coop ? stanceMax * stance.pass_ratio : 0;
  let gauge = stanceMax; let breakEnd = -Infinity; let ticks = []; let carry = 0;
  const effs = party.flatMap((m) => (m.stance?.break_eff ?? []).filter((b) => b.trigger === 'always').map((b) => ({ ...b, start: 0, end: Infinity })));
  let coopDue = false; let field = 3; let smallAt = null; let smallUsed = false;
  const coopReady = { 1: -Infinity, 2: -Infinity, 3: -Infinity };
  let breakWaits = [];

  const startBreak = (at) => {
    smallAt = null; smallUsed = false;
    breakEnd = at + stance.break_seconds;
    gauge = stanceMax; coopDue = false;
    buffs.push({ name: stance.name, groups: ['main', 'allies', 'kibo'], slots: [1, 2, 3], start: at, end: breakEnd, multiplier: stance.multiplier, stack_group: 'break' });
    timeline.push({ slot: null, action: 'stance_break', start: at, end: breakEnd });
    for (const x of scn.static_effects?.on_break ?? []) buffs.push({ ...x, start: at, end: at + x.duration_seconds });
    for (const [since, until, apply] of breakWaits) if (since <= at && at <= until + EPS) apply(at);
    breakWaits = [];
  };
  const hitStance = (at, amount, slot = null) => {
    let cut = amount;
    for (const series of ['attacker', 'target']) cut *= 1 + sum(effs.filter((b) => b.series === series && b.slots.includes(slot) && on(b, at)), (b) => b.pct) / 100;
    if (at < breakEnd) { if (!stance.discard_during_break) carry += cut; return; }
    if (coopDue) {
      if (coopDue === 'due' && at < coopReady[field]) { gauge -= cut; if (gauge <= 0) startBreak(at); }
      return;
    }
    gauge -= cut + carry;
    carry = 0;
    if (gauge <= threshold) {
      smallAt = null;
      if (threshold && stance.coop && party[field - 1].coop?.length) coopDue = 'due';
      else startBreak(at);
    } else if (threshold && stance.coop && !smallUsed && gauge <= stanceMax * (stance.small_ratio ?? 0)) {
      smallAt = at + stance.small_delay; smallUsed = true;
    }
  };

  // ── 짧은 전투·여러 순환
  const horizon = scn.horizon_seconds ?? null;
  const startFull = scn.ult_start_full ?? false;

  /** 피해 조각에 버프·치명·방어·저항·파괴 배율을 적용해 더한다. */
  function deal(parts, slot, action, spec, group, impact, critBase, attackType, held) {
    const defenseScale = defenseScales[slot - 1];
    let amount = null; let over = 0;
    for (const [raw, element, kind] of parts) {
      if (raw == null) continue;
      if (!raw) { amount ??= 0; continue; }
      let part = raw;
      if (action === 'kibo' && kind === 'direct') part *= spec.kibo_damage_multiplier ?? 1;
      const buckets = new Map();
      const add = (k, v) => buckets.set(k, (buckets.get(k) ?? 0) + v);
      for (const b of buffs) {
        if (!b.groups.includes(group) || !b.slots.includes(slot) || (b.kind != null && b.kind !== kind)) continue;
        if (b.actions?.length && !b.actions.includes(attackType)) continue;
        if ((b.stack_group === 'atk' || b.stack_group === 'def') && (b.stack_group === 'def') !== (kind === 'direct' && spec.scale_stat === 'defense')) continue;
        if (!on(b, impact) || (b.element != null && b.element !== element)) continue;
        if (b.stack_group) add(b.stack_group, b.multiplier - 1);
        else part *= b.multiplier;
      }
      if (kind === 'direct') for (const r of held) if (r.multiplier && r.element === element) add(r.stack_group, r.multiplier - 1);
      const zone = buckets.get('elem_dmg') ?? 0;
      buckets.delete('elem_dmg');
      for (const v of buckets.values()) part *= Math.max(0, 1 + v);
      if (kind === 'direct' && critBase) {
        let rate = critBase.rate; let dmg = critBase.bonus_damage;
        if (group === 'kibo') {
          const c = spec.self_crit ?? {};
          if (impact >= (c.from_seconds ?? 0)) rate += c.rate ?? 0;
          else if (impact >= (c.prior_from_seconds ?? Infinity)) rate += c.prior_rate ?? 0;
          dmg += c.damage ?? 0;
        } else for (const c of crits) if (c.slots.includes(slot) && on(c, impact) && (!c.actions || c.actions.includes(attackType))) { rate += c.rate; dmg += c.damage; }
        for (const r of held) rate += r.crit_rate ?? 0;
        part *= 1 + Math.min(1, rate) * dmg;
      }
      let defense = baseDefense; let resistance = baseResistance; let pierce = 0;
      for (const r of reductions) {
        if ((r.slots != null && !r.slots.includes(slot)) || (r.groups && !r.groups.includes(group)) || !on(r, impact) || (r.element != null && r.element !== element)) continue;
        if (r.kind === 'defense') defense -= baseDefense * r.amount;
        else if (r.kind === 'pierce') pierce += r.amount;
        else resistance -= r.amount;
      }
      defense *= 1 - Math.min(1, pierce);
      part *= (defenseScale / (defenseScale + Math.max(0, defense))) * Math.max(0, 1 + zone - resistance) * levelMults[slot - 1] * (enemy.matchup?.[element] ?? 1);
      amount = (amount ?? 0) + part;
      if (horizon === null || impact <= horizon + EPS) { summary[group] += part; kinds[kind] += part; }
      if (kind === 'overlimit') over += part;
    }
    return [amount, over];
  }

  const flushStance = (until) => {
    while (stance && ticks.length && ticks[0].at <= until) {
      const t = ticks.shift();
      if (t.hit) {
        const [damage] = deal(t.hit.map((h) => [h.damage, h.element, 'direct']), t.slot, 'periodic', {}, t.slot === 1 ? 'main' : 'allies', t.at,
          party[t.slot - 1].crit_base ?? scn.crit_base, 'periodic', []);
        timeline.push({ slot: t.slot, action: 'periodic', source: t.src, start: t.at, end: t.at, damage, overlimit: 0 });
      }
      if (!t.hit || t.cut) hitStance(t.at, t.cut, t.slot);
    }
  };

  const fixed = scn.static_effects ?? {};
  for (const x of fixed.multipliers ?? []) buffs.push({ ...x, start: 0, end: Infinity });
  for (const x of fixed.reductions ?? []) reductions.push({ ...x, start: 0, end: Infinity });
  for (const x of fixed.strength ?? []) strengths.push({ name: x.name, pct: x.percent, slots: x.slots, start: 0, end: Infinity });
  for (const x of fixed.crits ?? []) crits.push({ rate: 0, damage: 0, overlimit_rate: 0, ...x, start: 0, end: Infinity });
  gain({ marks_gain: scn.initial_marks ?? [] });

  // ── 행동 순서표
  const swaps = party.map((m) => m.swap ?? [null, {}]);
  const one = [];
  for (const slot of [3, 2, 1]) {
    const m = party[slot - 1];
    if (slot !== 3) {
      if (swaps[slot][0] === 'swap_out') one.push([slot + 1, 'swap_out', swaps[slot][1]]);
      one.push([slot, 'swap', {}]);
      if (m.on_enter) one.push([slot, 'enter', m.on_enter]);
      if (swaps[slot - 1][0] === 'swap_in') one.push([slot, 'swap_in', swaps[slot - 1][1]]);
    }
    const order = slot === 1 ? scn.main_action_order ?? (scn.main_e_is_buff ? MAIN_E_FIRST : MAIN) : m.action_order ?? SUPPORT;
    for (const a of order) { const spec = m.actions?.[a] ?? {}; for (let i = 0; i < (spec.repeat ?? 1); i += 1) one.push([slot, a, spec]); }
  }
  const cycles = scn.cycles ?? 1;
  const warmup = scn.warmup_cycles ?? (cycles > 1 ? 1 : 0);
  const CYCLE = [null, 'cycle', {}];
  const bridge = [...(swaps[0][0] === 'swap_out' ? [[1, 'swap_out', swaps[0][1]]] : []), [3, 'swap', {}], ...(party[2].on_enter ? [[3, 'enter', party[2].on_enter]] : []), ...(swaps[2][0] === 'swap_in' ? [[3, 'swap_in', swaps[2][1]]] : [])];
  const queue = [CYCLE, ...(party[2].on_enter ? [[3, 'enter', party[2].on_enter]] : []), ...one];
  for (let i = 1; i < cycles; i += 1) queue.push(CYCLE, ...bridge, ...one);

  const swapCooldown = scn.swap_skill_cooldown_seconds ?? null;
  const swapGap = scn.swap_gap_seconds;
  const swapSeconds = scn.swap_seconds;
  const fill = (scn.cooldown_policy ?? 'fill') === 'fill';
  const coopEnergy = { 1: 0, 2: 0, 3: 0 }; const ultUsed = { 1: 0, 2: 0, 3: 0 };
  const readyAt = new Map(); const charges = new Map(); const lastEnd = new Map();
  const ready = (slot, a) => readyAt.get(`${slot}|${a}`) ?? -Infinity;
  const recent = (slot, need) => need.actions.some((a) => lastEnd.has(`${slot}|${a}`) && elapsed - lastEnd.get(`${slot}|${a}`) <= need.seconds);
  const met = (slot, x) => (!x.requires_recent || recent(slot, x.requires_recent))
    && (!x.requires_hold || x.requires_hold.elements.some((e) => (pools.party[e] ?? 0) >= x.requires_hold.minimum))
    && (!x.if_periodic?.length || ticks.some((t) => t.slot === slot && x.if_periodic.includes(t.src)));
  let cycleNo = 0; let snap = null; let index = 0;

  while (index < queue.length) {
    if (horizon !== null && elapsed > horizon + EPS) break;
    if ((coopDue === 'due' || (smallAt !== null && elapsed >= smallAt - EPS)) && elapsed >= coopReady[field] - EPS) {
      const steps = party[field - 1].coop ?? [];
      if (steps.length) {
        const last = coopDue ? { coop_break: true } : { coop_cut: sum(steps, ([, s]) => s.stance_cut ?? 0) };
        const at = field;
        queue.splice(index, 0, ...steps.map(([a, s], k) => [at, a, k === steps.length - 1 ? { ...s, ...last } : s]));
        if (coopDue) coopDue = 'queued';
        else { smallAt = null; coopReady[field] = elapsed + stance.coop_cooldown; }
      } else if (coopDue) startBreak(elapsed);
    }
    let [slot, action, spec] = queue[index]; // eslint-disable-line prefer-const
    index += 1;
    if (spec.every_rate != null) {
      const r = spec.every_rate;
      const can = startFull ? 1 + Math.floor(r * (cycleNo - 1) + coopEnergy[slot] / 100 + EPS)
        : Math.floor(r * (cycleNo - 1) + 0.5 + coopEnergy[slot] / 100) - Math.floor(0.5 - r);
      if (can > ultUsed[slot]) {
        if (startFull && !ultUsed[slot]) coopEnergy[slot] = 0;
        ultUsed[slot] = can;
      } else spec = spec.off_cycle ?? { disabled: true };
    }
    if (action === 'cycle') {
      const alive = (x) => x.end > elapsed;
      buffs = buffs.filter(alive); reductions = reductions.filter(alive); strengths = strengths.filter(alive); crits = crits.filter(alive);
      cycleNo += 1;
      timeline.push({ slot: null, action: 'cycle', start: elapsed, end: elapsed, cycle: cycleNo });
      if (cycleNo === warmup + 1) snap = { summary: { ...summary }, kinds: { ...kinds }, elapsed };
      if (stance?.counters_per_cycle) {
        flushStance(elapsed);
        for (let i = 0; i < stance.counters_per_cycle; i += 1) hitStance(elapsed, stanceMax * (party[2].stance?.counter_pct ?? 0) / 100);
      }
      continue;
    }
    if (action === 'swap') {
      if (swapGap && lastSwap !== null && elapsed < lastSwap + swapGap - EPS) {
        timeline.push({ slot, action: 'wait', start: elapsed, end: lastSwap + swapGap });
        elapsed = lastSwap + swapGap;
      }
      lastSwap = elapsed; field = slot;
      timeline.push({ slot, action, start: elapsed, end: elapsed + swapSeconds });
      elapsed += swapSeconds;
      continue;
    }
    if (spec.disabled) continue;
    const key = `${slot}|${action}`;
    const isSwap = action === 'swap_in' || action === 'swap_out';
    const cooldown = spec.cooldown_seconds !== undefined ? spec.cooldown_seconds : isSwap ? swapCooldown : null;
    if (cooldown != null) {
      if (elapsed < ready(slot, action) - EPS) {
        if (isSwap) {
          for (const [k, n] of Object.entries(spec.skip_energy ?? {})) coopEnergy[k] -= n;
          continue;
        }
        let j = index; let moved = false;
        while (j < queue.length && queue[j][0] === slot && !['swap', 'swap_out', 'cycle'].includes(queue[j][1])) {
          const [, a, s] = queue[j];
          if (fill && a !== 'charged' && a !== 'normal' && !s.disabled && (s.cooldown_seconds == null || elapsed >= ready(slot, a) - EPS)) {
            queue.splice(index - 1, 0, ...queue.splice(j, 1));
            moved = true;
            break;
          }
          j += 1;
        }
        index -= 1;
        if (!moved) {
          const at = fill ? Math.min(...queue.slice(index, j).filter((x) => x[2].cooldown_seconds != null).map((x) => ready(slot, x[1]))) : ready(slot, action);
          timeline.push({ slot, action: 'wait', start: elapsed, end: at });
          elapsed = at;
        }
        continue;
      }
      const n = Math.trunc(spec.charges ?? 1);
      if (n > 1) {
        const q = charges.get(key) ?? Array(n).fill(-Infinity);
        q.splice(q.indexOf(Math.min(...q)), 1);
        q.push(Math.max(elapsed, ...q) + cooldown);
        charges.set(key, q);
        readyAt.set(key, Math.min(...q));
      } else readyAt.set(key, elapsed + cooldown);
    }
    const fellBack = !!spec.requires_recent && !recent(slot, spec.requires_recent);
    if (fellBack) spec = spec.fallback;
    let { seconds } = spec;
    let hit = spec.hit_offset_seconds ?? seconds;
    let frozen = 0;
    if (action === 'ultimate' && seconds) { frozen = seconds; seconds = spec.after_cutscene_seconds ?? 0; hit = 0; }
    const start = elapsed; const end = elapsed + seconds; const impact = elapsed + hit;
    const member = party[slot - 1];
    const group = action === 'kibo' || action === 'coop_kibo' ? 'kibo' : slot === 1 ? 'main' : 'allies';
    const critBase = (group === 'kibo' ? spec : member).crit_base ?? scn.crit_base;
    const delay = spec.marks_gain?.length ? spec.marks_gain_delay_seconds ?? null : null;
    if (delay !== null) { pending.push([elapsed + delay, spec.marks_gain]); pending.sort((a, b) => a[0] - b[0]); }
    flushMarks(impact);
    flushStance(impact);
    if (GATED.some((k) => spec[k]?.some((x) => !met(slot, x)))) {
      spec = { ...spec };
      for (const k of GATED) if (spec[k]) spec[k] = spec[k].filter((x) => met(slot, x));
    }
    const held = (spec.mark_hold_bonus ?? []).filter((r) => r.elements.some((x) => (pools[r.pool][x] ?? 0) >= r.minimum));
    const spends = markEffects(spec, pools, caps, 'spend');
    const spentAny = spends.some((x) => x.count);
    // requires_mark_spend: true면 아무 각인이나, 속성 목록이면 그 각인을 소모했을 때만
    const paid = (x) => !x.requires_mark_spend || (Array.isArray(x.requires_mark_spend) ? spends.some((c) => c.count && x.requires_mark_spend.includes(c.element)) : spentAny);
    const parts = [[spec.damage, spec.element ?? null, 'direct']];
    for (const x of spec.extra_hits_at_impact ?? []) {
      if (!ticks.some((t) => t.slot === slot && x.unless_periodic?.includes(t.src))) parts.push([x.damage, x.element, 'direct']);
    }
    (spec.marks_spend ?? []).forEach((rule, i) => {
      const s = spends[i];
      if (!s.count || !rule.bonus) return;
      let bonus;
      if (rule.bonus.model === 'overlimit') {
        const hits = { per_mark: s.count, once: 1, none: 0 }[rule.overlimit_hits ?? 'per_mark'];
        if (!hits) return;
        const st = (action === 'kibo' ? spec.overlimit_stats : member.stats) ?? {};
        const rate = Math.min(1, (st.overlimit_crit_rate ?? 0) + sum(crits.filter((c) => c.slots.includes(slot) && on(c, impact)), (c) => c.overlimit_rate));
        const strength = st.overlimit_strength * (1 + sum(strengths.filter((b) => b.slots.includes(slot) && on(b, impact)), (b) => b.pct));
        bonus = st.attack == null || st.overlimit_strength == null ? null : 0.4 * hits * st.attack * (1 + strength / 100) * (1 + rate);
      } else bonus = rule.bonus.damage;
      parts.push([bonus, rule.bonus.element ?? s.element, 'overlimit']);
    });
    const [amount, over] = deal(parts, slot, action, spec, group, impact, critBase, spec.attack_type ?? action, held);
    flushMarks(end);
    const gains = delay === null ? gain(spec) : [];
    if (spec.copy_latest_party_mark && latest && !(latest in (caps.party ?? {}) && (pools.party[latest] ?? 0) >= caps.party[latest])) {
      gains.push(...gain({ marks_gain: [{ pool: 'party', element: latest, count: 1 }] }));
    }
    for (const x of spec.strength_on_end ?? []) {
      if (!paid(x)) continue;
      addStacked(strengths, { name: x.name, pct: x.percent, slots: x.slots, start: end, end: end + x.duration_seconds }, x.stack_cap ?? 1, (b, n) => { b.pct *= n; }, x.stack_gain ?? 1);
    }
    (spec.crit_on_end ?? []).forEach((x, i) => {
      if (!paid(x)) return;
      const apply = (at) => addStacked(crits, { name: x.name ?? `${slot}:${action}:치명${i}`, slots: x.slots, start: at, end: at + x.duration_seconds,
        actions: x.actions, rate: x.rate ?? 0, damage: x.damage ?? 0, overlimit_rate: x.overlimit_rate ?? 0 }, x.stack_cap ?? 1,
      (b, n) => { b.rate *= n; b.damage *= n; b.overlimit_rate *= n; }, x.stack_gain ?? 1);
      if (x.break_within !== undefined) breakWaits.push([end, end + x.break_within, apply]);
      else apply(end);
    });
    for (const x of spec.enemy_reductions_on_end ?? []) {
      if (!paid(x)) continue;
      addStacked(reductions, { kind: x.kind, amount: x.amount, element: x.element, name: x.name, slots: x.slots, groups: x.groups, start: end, end: end + x.duration_seconds },
        x.stack_cap ?? 1, (b, n) => { b.amount = Math.min(1, b.amount * n); }, x.stack_gain ?? 1);
    }
    if (stance) {
      flushStance(end);
      const src = isSwap ? 'swap' : action;
      const row = member.stance?.actions?.[src];
      if (row) hitStance(end, fellBack && row.fallback != null ? row.fallback : spentAny && row.mark != null ? row.mark : row.damage, slot);
      for (const b of member.stance?.break_eff ?? []) {
        if (b.trigger === src && paid(b)) addStacked(effs, { name: b.name, slots: b.slots, series: b.series, pct: b.pct, start: end, end: end + b.duration_s }, b.stack_cap ?? 1, (x, n) => { x.pct *= n; });
      }
      for (const p of member.stance?.periodic ?? []) {
        if (p.source !== src) continue;
        const same = (t) => t.slot === slot && (p.replaces ?? [src]).includes(t.src);
        const gone = ticks.filter(same).map((t) => t.at);
        ticks = ticks.filter((t) => !same(t));
        const until = gone.length && p.inherit_end ? Math.max(...gone) : Infinity;
        for (let k = 1; k <= Math.trunc(p.duration_s / p.every_s + EPS); k += 1) {
          const at = end + p.every_s * k;
          if (at <= until + EPS) ticks.push({ at, cut: p.damage, slot, src, hit: p.hit });
        }
        ticks.sort((a, b) => a.at - b.at);
      }
    }
    for (const x of spec.multipliers_on_end ?? []) {
      if (!paid(x)) continue;
      let active = x.duration_seconds;
      if (x.during != null) {
        const w = buffs.find((b) => b.name === x.during && on(b, end));
        if (!w) continue;
        active = w.end - end;
      }
      let cap = x.stack_cap ?? 1; let n = x.stack_gain ?? 1;
      if (x.per_mark_spent) { cap = x.max_stacks ?? 99; n = sum(spends, (s) => s.count); if (!n) continue; }
      addStacked(buffs, { name: x.name, groups: x.groups, slots: x.slots, start: end, end: end + active, multiplier: x.multiplier, element: x.element, actions: x.actions, stack_group: x.stack_group, kind: x.kind },
        cap, (b, k) => { b.multiplier = 1 + (b.multiplier - 1) * k; }, n);
    }
    if (action !== 'enter') timeline.push({ slot, action, start, end, damage: amount, overlimit: over, spent: spends.filter((x) => x.count), gained: gains.filter((x) => x.count), ...(frozen ? { frozen } : {}) });
    lastEnd.set(key, end);
    for (const a of spec.resets_cooldowns ?? []) { readyAt.delete(`${slot}|${a}`); charges.delete(`${slot}|${a}`); }
    elapsed = end;
    if (frozen) {
      for (const [k, v] of readyAt) readyAt.set(k, v - frozen);
      for (const [k, q] of charges) charges.set(k, q.map((x) => x - frozen));
      for (const k of [1, 2, 3]) coopReady[k] -= frozen;
      if (lastSwap !== null) lastSwap -= frozen;
    }
    if (action === 'coop' || action === 'coop_kibo') coopEnergy[slot] += spec.energy ?? 0;
    if (spec.coop_break) startBreak(end);
    else if (spec.coop_cut !== undefined) hitStance(end, spec.coop_cut, slot);
  }

  let seconds = elapsed;
  if (snap) {
    for (const k of Object.keys(summary)) summary[k] -= snap.summary[k];
    for (const k of Object.keys(kinds)) kinds[k] -= snap.kinds[k];
    seconds -= snap.elapsed;
  }
  if (horizon !== null) {
    if (elapsed <= horizon) throw new Error('계산할 순환이 전투 시간보다 짧아요');
    seconds = horizon;
  }
  const damage = summary.main + summary.allies + summary.kibo;
  return { dps: damage / seconds, damage, seconds, groups: summary, kinds, timeline };
}
