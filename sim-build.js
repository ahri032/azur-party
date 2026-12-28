// 직접 계산 화면의 육성 반영: 캐릭터 레벨·승급도·스킬·호감도·조율, 영자, 장비, 키보 육성을 시나리오에 입힌다(화면 없음).
// 시나리오의 피해는 「Lv.80, 승급도 7단계, 스킬 Lv.5, 영자 추천 1순위 Lv.80 능력치」로 미리 풀려 있어 새 공격력과의 비율로 옮긴다. 기본 설정이면 값이 그대로다.
// 효과표는 sim-mods.js, 능력치 표는 sim/build.json(tools/build-sim-build.py가 만듦).
import { measure } from './meter.js';
import { KO_ELEMENT, matchup } from './engine.js';
import { recommendGear, itemElement } from './gear.js';
import { CONS, SOULS, GEAR_SKILLS, GEAR_MAIN, SET2, SET4 } from './sim-mods.js';

const CN = { fire: '火', water: '水', wood: '木', wind: '风', thunder: '雷', ice: '冰', earth: '地', light: '光', dark: '暗', none: '无' };
const ALL = ['main', 'allies'];
const ACTIONS = ['e', 'ultimate', 'charged', 'normal', 'swap'];
const SKILL = { normal: 0, charged: 0, e: 1, coop: 1, ultimate: 2, swap: 3 };
const KEEP = 5; // 시나리오에 든 스킬 레벨
export const skillScale = (lv) => (1 + 0.1 * (lv - 1)) / (1 + 0.1 * (KEEP - 1));
const PARTS = { n: ['normal'], c: ['charged'], e: ['e'], r: ['ultimate'] };
const GROUP = { n: 'normal_dmg', c: 'charged_dmg', e: 'e_dmg', r: 'ultimate_dmg' };
// 스킬 레벨을 따라 커지는 버프: 캐릭터 → [행동, 자리, 버프 이름에 든 글자, 값 이름]
const GROW = {
  101014: ['ultimate', 'multipliers_on_end', '성결기 dmg', 'multiplier'], 107003: ['ultimate', 'multipliers_on_end', '성결기 dmg_taken', 'multiplier'],
  108002: ['ultimate', 'crit_on_end', '성결기 crit_rate', 'rate'], 112001: ['ultimate', 'crit_on_end', '성결기 crit_dmg', 'damage'], 199001: ['swap', 'multipliers_on_end', '성휴기 atk', 'multiplier'],
};
const KIBO_STEP = [1, 1.25, 1.64, 2, 2.25]; const KIBO_HIT = [1, 1.2, 1.5, 1.8, 2]; const COOP_HIT = [1, 1.4, 1.8, 2.2, 2.6];
const KIBO_BASE = { level: 80, pot: 4 };

export const defaultBuild = (T, charId) => ({ level: 80, rank: 7, skill: [5, 5, 5, 5], fav: 0, cons: 0, soul: T.default_soul[charId], soulLv: 80, refine: 0,
  set: null, plus: 0, quality: 0, star: 0, items: {}, kiboLv: 80, pot: 4, won: 0, factors: [] });
/** 레벨표가 없어 레벨·승급도·호감도를 바꿀 수 없는 캐릭터(치요) */
export const isFixed = (T, charId) => !!T.chars[charId].fixed;

/** 캐릭터 + 영자의 흰 능력치 */
export function baseStats(T, charId, b) {
  const c = T.chars[charId]; const s = T.souls[b.soul];
  const at = (k) => T.curves[k][b.soulLv - 1];
  const fav = c.fav?.[Math.min(b.fav, c.fav.length - 1)]; // 성림자는 호감도가 없다
  const own = c.fixed ? { atk: c.atk, def: c.def, hp: c.hp, str: c.str }
    : Object.fromEntries(['atk', 'def', 'hp', 'str'].map((k, i) => [k, c[k][b.level - 1] + c.ranks[b.rank - 1][i + 1] + (k === 'atk' ? fav[0] : k === 'hp' ? fav[1] : 0)]));
  const out = { ...own, strOwn: own.str, brk: c.brk, crit: 5, cdmg: 50, olcrit: 0, atkPct: 0, defPct: 0 };
  if (s) {
    out.atk += at(s.c[0]); out.def += at(s.c[1]); out.hp += at(s.c[2]);
    const [k, key, div] = s.x; const v = at(key) / div;
    if (k === 'atk%') out.atkPct += v; else if (k === 'def%') out.defPct += v; else if (k !== 'hp%') out[k] += v;
  }
  return out;
}
export const wonSkill = (T, n) => 1 + T.kibo.won.slice(0, n).reduce((a, x) => a + x.sk, 0);
export const soulText = (T, id, refine) => T.souls[id].t.replace(/\{(\d)\}/g, (_, i) => T.souls[id].v[i][Math.max(1, refine) - 1]);

/** 칸별 다섯 부위: 세트가 있으면 세트 자동 선택, 부위를 직접 고르면 그 장비로 바꾼다. 돌려줌: 칸별 [무기, 옷, 신발, 장신구, 장신구] */
export const PIECES = ['weapon', 'armor', 'boots', 'acc1', 'acc2'];
export function wornItems(data, scn, builds) {
  const auto = recommendGear(data, scn.party.map((m) => ({ charId: m.character_id, kiboId: m.kibo_id })), builds.map((b) => b.set));
  return builds.map((b, i) => {
    const g = auto[i]; const base = b.set ? [g.weapon, g.armor, g.boots, ...g.accs] : [];
    const out = PIECES.map((p, k) => (b.items[p] ? data.equipment.items.find((x) => x.name === b.items[p]) : base[k] ?? null));
    if (out[3] && out[3] === out[4]) out[b.items.acc1 ? 4 : 3] = base.slice(3).find((x) => x !== out[3]) ?? null; // 같은 장신구를 두 번 끼지 않게
    return out;
  });
}

/** foes: 적 약점 계산에 쓸 적 속성(en) 목록 → 공격 속성(한자)별 배율 */
export const foeMatchup = (foes) => Object.fromEntries(Object.keys(KO_ELEMENT).map((e) => [CN[e], matchup(e, foes)]).filter(([, v]) => v !== 1));

const cycleSeconds = new WeakMap();
function cycleOf(entry) { // 초당 에너지를 순환당 양으로 바꿀 때 쓰는 한 순환 시간(기본 시나리오)
  if (!cycleSeconds.has(entry)) cycleSeconds.set(entry, measure({ ...entry.scenario, cycles: 9 }).seconds / 8);
  return cycleSeconds.get(entry);
}

/** entry: sim/<딜러>.json 한 항목, builds: 칸별 육성 [3]. → { scenario, notes: [글], worn: 칸별 장비 5칸 } */
export function applyBuild(entry, builds, data, T) {
  const src = entry.scenario;
  const party = structuredClone(src.party);
  const fixed = { multipliers: [], reductions: [], strength: [], crits: [], on_break: [], ...structuredClone(src.static_effects ?? {}) };
  fixed.multipliers = fixed.multipliers.filter((x) => !/번 영자 (공격력|방어력)/.test(x.name));
  const notes = [];
  const worn = wornItems(data, src, builds);
  const stats = []; const cd = [0, 0, 0]; const cds = [0, 0, 0];
  const energy = [0, 1, 2].map(() => ({ pct: 0, cycle: 0, ult: 0 }));
  const kiboIds = entry.key.split('|').map((x) => x.split(':')[1]);
  const getSpec = (m, a) => (a === 'swap' ? (m.swap[0] ? m.swap[1] : null) : a === 'enter' ? (m.on_enter ??= { seconds: 0 }) : m.actions[a]?.disabled ? null : m.actions[a] ?? null);
  const push = (spec, key, item) => { spec[key] = [...(spec[key] ?? []), item]; };

  party.forEach((m, i) => scaleMember(m, i));
  const white = stats.map((s) => s.atk);
  party.forEach((m, i) => {
    const id = m.character_id; const b = builds[i];
    const gained = (els) => ACTIONS.filter((a) => getSpec(m, a)?.marks_gain?.some((g) => els.includes(g.element))).map((a) => (a === 'swap' ? m.swap[0] : a));
    const run = (tag, list) => list.forEach((x, k) => {
      if (typeof x === 'string') notes.push(`${i + 1}번 ${tag}: ${x}`);
      else if (Array.isArray(x)) applyMod(i, tag, x, k);
      else applyTune(m, x);
    });
    (CONS[id] ?? []).slice(0, b.cons).forEach((list, k) => run(`${k + 1}조율`, list));
    const s = T.souls[b.soul];
    if (s && b.refine) { const [x, y] = s.v.map((v) => v[b.refine - 1]); run(`영자 「${s.n}」`, SOULS[b.soul](x, y, m, 1, gained)); }
    gear(i, run);
  });
  party.forEach((m, i) => finish(m, i));
  party.forEach((m, i) => {
    const u = m.actions.ultimate; const e = energy[i];
    if (u?.every_rate != null) u.every_rate = Math.min(1, (u.every_rate * (1 + e.pct / 100) + e.cycle / 100) / (1 - Math.min(0.9, e.ult / 100)));
  });
  return { scenario: { ...src, party, static_effects: fixed }, notes, worn };

  // ── 레벨·영자·스킬 레벨: 이미 풀린 피해를 비율로 옮긴다
  function scaleMember(m, i) {
    const b = builds[i]; const id = m.character_id;
    const old = baseStats(T, id, defaultBuild(T, id)); const now = baseStats(T, id, b);
    stats.push(now);
    if (!T.chars[id].fixed) m.level = b.level;
    const rate = { atk: now.atk / old.atk, def: now.def / old.def };
    const f = (a) => skillScale(b.skill[SKILL[a]]);
    const hit = (spec, a) => {
      if (!spec) return;
      const r = rate[spec.scale_stat === 'defense' ? 'def' : 'atk'] * f(a);
      if (spec.damage) spec.damage *= r;
      for (const x of spec.extra_hits_at_impact ?? []) if (x.damage) x.damage *= rate.atk * f(a);
      if (spec.fallback) hit(spec.fallback, a);
    };
    for (const a of ['e', 'ultimate', 'charged', 'normal']) hit(m.actions[a], a);
    hit(m.swap[1], 'swap');
    for (const [a, spec] of m.coop ?? []) if (a === 'coop') hit(spec, a);
    for (const p of m.stance?.periodic ?? []) for (const h of p.hit ?? []) h.damage *= rate.atk * f(p.source);
    const g = GROW[id];
    if (g) for (const x of getSpec(m, g[0])?.[g[1]] ?? []) if (x.name?.includes(g[2])) x[g[3]] = g[3] === 'multiplier' ? 1 + (x[g[3]] - 1) * f(g[0]) : x[g[3]] * f(g[0]);
    if (id === 111001) for (const x of m.stance?.break_eff ?? []) if (x.trigger === 'ultimate') x.pct *= f('ultimate');
    // 기초 HP·초월 강도를 따라 커지는 버프. 기본 육성 때와 견준 차이만 더한다.
    const steps = (v, per, base, cap) => Math.min(cap, base + Math.floor(v / per)) / 100;
    const shift = (key, part, field, list = ACTIONS) => (fn, v) => { const d = fn(now[v]) - fn(old[v]); if (d) for (const a of list) for (const x of getSpec(m, a)?.[key] ?? []) if (x.name?.includes(part)) x[field] += d; };
    if (id === 107002) { shift('multipliers_on_end', '성사 dmg', 'multiplier')((v) => steps(v, 4000, 4, 8), 'hp'); shift('multipliers_on_end', '성결기 dmg', 'multiplier')((v) => steps(v, 1000, 16, 32), 'hp'); }
    if (id === 108002) { shift('crit_on_end', '성사 crit_dmg', 'damage')((v) => steps(v, 1000, 15, 30), 'hp'); shift('crit_on_end', '智慧之灵', 'rate')((v) => steps(v, 1600, 10, 20), 'hp'); }
    if (id === 101014) shift('multipliers_on_end', '성사 dmg', 'multiplier')((v) => steps(v, 240, 5, 10), 'strOwn');
    kibo(m, i);
  }

  // ── 키보: 레벨·잠재력은 비율, 원맥과 인자는 더하기
  function kibo(m, i) {
    const b = builds[i]; const k = m.actions.kibo; const info = T.kibo.ids[kiboIds[i]];
    if (!k || !info) return;
    const K = T.kibo; const lv = K.lv[b.kiboLv - 1]; const lv0 = K.lv[KIBO_BASE.level - 1];
    const pot = K.pot[b.pot - 1]; const pot0 = K.pot[KIBO_BASE.pot - 1];
    const ratio = [0, 1, 2, 3].map((x) => (lv[x] * pot[x]) / (lv0[x] * pot0[x]));
    const crit0 = (k.crit_base?.rate ?? 0) * 100; const critUp = (pot[5] - pot0[5]) / 100;
    ratio.push(crit0 ? (crit0 + critUp) / crit0 : 1);
    const add = { atk: 0, str: 0, crit: critUp, olcrit: 0, brk: 0 }; const pct = { atk: 0, cdmg: 0, dmg: 0 };
    for (const s of K.won.slice(0, b.won)) for (const [x, v] of Object.entries(s[info.over ? 'over' : 'crit'])) if (x in add) add[x] += v;
    const sk = wonSkill(T, b.won) - 1;
    for (const id of b.factors) for (const [x, v, el] of K.factors.find((f) => f.id === id).m) {
      if (x === 'atk+') add.atk += v; else if (x === 'str+') add.str += v; else if (x === 'crit' || x === 'olcrit') add[x] += v;
      else if (x === 'elem') { if (el === k.element) pct.dmg += v; } else if (x === 'pierce') fixed.reductions.push({ name: `${i + 1}번 키보 인자`, kind: 'pierce', amount: v / 100, slots: [i + 1], groups: ['kibo'] });
      else if (x === 'taken') push(k, 'multipliers_on_end', { name: '키보 인자 받는 피해', multiplier: 1 + v / 100, duration_seconds: 10, slots: [1, 2, 3], groups: [...ALL, 'kibo'], stack_group: 'elem_dmg' });
      else pct[x] += v;
    }
    const st = k.overlimit_stats; const atk0 = st.attack;
    const up = ((atk0 * ratio[0] + add.atk) * (1 + pct.atk / 100)) / atk0; const dmg = 1 + pct.dmg / 100;
    st.attack = atk0 * up; st.overlimit_strength = st.overlimit_strength * ratio[3] + add.str; st.overlimit_crit_rate = (st.overlimit_crit_rate ?? 0) + add.olcrit / 100;
    const crit = (x) => { if (x.crit_base) x.crit_base = { rate: Math.min(1, Math.max(0, x.crit_base.rate + add.crit / 100)), bonus_damage: x.crit_base.bonus_damage + pct.cdmg / 100 }; };
    if (k.damage) k.damage *= up * dmg * KIBO_HIT[sk];
    for (const x of k.extra_hits_at_impact ?? []) x.damage *= up * dmg * KIBO_HIT[sk];
    crit(k);
    for (const [a, spec] of m.coop ?? []) if (a === 'coop_kibo') { spec.damage *= up * dmg * COOP_HIT[sk]; if (spec.stance_cut) spec.stance_cut *= 1 + add.brk / 160; crit(spec); }
    const row = m.stance?.actions?.kibo; if (row?.damage) row.damage *= 1 + add.brk / 160;
    for (const s of info.sc) {
      const grow = (v) => (v * 100 < s.b ? v : Math.min(s.c[sk], s.b + (v * 100 - s.b) * KIBO_STEP[sk] * ratio[s.s]) / 100);
      for (const x of k.multipliers_on_end ?? []) if (x.stack_group === (s.k === 'elem' ? 'elem_dmg' : s.k)) x.multiplier = 1 + grow(x.multiplier - 1);
      for (const x of k.crit_on_end ?? []) { if (s.k === 'olcrit' && x.overlimit_rate) x.overlimit_rate = grow(x.overlimit_rate); if (s.k === 'crit' && x.rate) x.rate = grow(x.rate); }
    }
  }

  // ── 장비: 주 능력치(강화·품질), 초월로 열린 스킬(부위 합산), 2·4세트
  function gear(i, run) {
    const b = builds[i]; const items = worn[i].filter(Boolean); const m = party[i];
    if (!items.length) return;
    const q = b.quality ? T.quality[b.quality - 1][1] : 1;
    const main = []; const levels = {}; const sets = {};
    for (const it of items) {
      const g = T.gear[it.name];
      g.m.forEach((k, n) => {
        const v = T.plus[k][b.plus] * q;
        if (k === 'elem') { const e = CN[itemElement(it.main[n] === it.main[0] ? it : { main: [it.main[n]] })]; main.push(['el', v, { el: [e] }]); } else if (GEAR_MAIN[k]) main.push([GEAR_MAIN[k], v]);
      });
      for (const [star, id, lv] of g.s) if (star <= b.star) levels[id] = (levels[id] ?? 0) + lv;
      if (it.set) sets[it.set] = (sets[it.set] ?? 0) + 1;
    }
    run('장비', main);
    for (const [id, lv] of Object.entries(levels)) { const v = T.skills[id].v; run('장비 스킬', GEAR_SKILLS[id](v[Math.min(lv, v.length) - 1], Math.min(lv, v.length))); }
    for (const [name, n] of Object.entries(sets)) {
      const two = SET2[data.equipment.sets[name][2]];
      if (n >= 2 && two) run(name, [two]);
      if (n < 4) continue;
      if (!SET4[name]) run(name, ['4세트 효과는 피해 계산에 닿지 않아요']);
      else if (name === '자비로운 치유' && !entry.heals.some((h) => h[0] === i && h[2] === 'heal' && h[1] !== 'kibo')) run(name, ['이 캐릭터의 회복 스킬이 순환에 없어 4세트가 빠졌어요']);
      else if (name === '파쇄의 칼날' && !m.actions.normal) run(name, ['동료는 일반 공격과 강공격을 하지 않아 4세트가 발동하지 않아요']);
      else run(name, SET4[name]);
      if (name === '숨겨진 칼날') m.hidden_blade = true; // 치명타율이 정해진 뒤 finish에서 넣는다
    }
  }

  function applyTune(m, x) {
    if (x.copy) { const from = m.actions[x.from]?.[x.key]?.find((y) => y.name.includes(x.copy)); const to = getSpec(m, x.to); if (from && to) push(to, x.key, structuredClone(from)); return; }
    if (x.recent) { const r = m.actions[x.recent]?.requires_recent; if (r) r.actions = [...r.actions, x.add]; return; }
    if (x.olhit) { const s = getSpec(m, x.olhit); if (s) push(s, 'marks_spend', { pool: 'party', elements: [x.el], count: 1, minimum: 1, bonus: { model: 'overlimit' }, overlimit_hits: 'once' }); return; }
    for (const a of x.on ? [x.on] : ACTIONS) for (const y of getSpec(m, a)?.[x.key] ?? []) if (y.name?.includes(x.part)) x.change(y, a);
  }

  function actionsOf(i, o) {
    const m = party[i];
    return [o.on].flat().flatMap((on) => {
      if (on === 'spend') return ACTIONS.filter((a) => getSpec(m, a)?.marks_spend?.some((r) => !Array.isArray(o.spend) || r.elements.some((e) => o.spend.includes(e))));
      if (on === 'gain') return ACTIONS.filter((a) => getSpec(m, a)?.marks_gain?.some((g) => o.marks.includes(g.element)));
      if (on === 'heal' || on === 'shield') return entry.heals.filter((h) => h[0] === i && h[2] === on && h[1] !== 'kibo' && (!o.only || o.only === h[1])).map((h) => h[1]);
      if (on.startsWith('hit:')) return ACTIONS.filter((a) => { const s = getSpec(m, a); return s && ((s.damage && s.element === on.slice(4)) || s.extra_hits_at_impact?.some((x) => x.element === on.slice(4))); });
      return [on];
    }).filter((a) => a === 'break' || getSpec(m, a));
  }

  function applyMod(i, tag, [stat, value, o = {}], k) {
    const m = party[i]; const slot = i + 1; const s = stats[i];
    const slots = o.to === 'party' ? [1, 2, 3] : o.to === 'main' ? [1] : [slot];
    const v = o.of ? (value / 100) * s[o.of] : value;
    if (o.kind === 'normal') { // 여러 타를 한 행동으로 재는 평타는 평균 2중첩을 평타에만, 한 타씩 재는 루비는 그대로
      if (m.actions.charged?.attack_type === 'normal') return applyMod(i, tag, [stat, value, { ...o, kind: null, on: 'charged' }], k);
      return m.actions.normal ? applyMod(i, tag, [stat, 2 * value, { el: o.el, acts: ['normal'] }], k) : null;
    }
    const name = `${slot}번 ${tag} ${o.name ?? k} ${stat}`;
    const at = o.on ? actionsOf(i, o) : null;
    if (at && !at.length) return null;
    const time = at && { duration_seconds: o.d, stack_cap: o.cap ?? 1, stack_gain: o.gain ?? 1, ...(o.spend ? { requires_mark_spend: o.spend } : {}), ...(o.hold ? { requires_hold: { elements: o.hold[0], minimum: o.hold[1] } } : {}),
      ...(o.recent ? { requires_recent: { ...o.recent, actions: o.recent.actions } } : {}) };
    const each = (key, item) => { for (const a of at) push(getSpec(m, a), key, { name, ...item, ...time }); };
    const buff = (item) => {
      const x = { name, slots, groups: ALL, multiplier: 1 + v / 100, ...item };
      if (!at) fixed.multipliers.push(x);
      else if (at.includes('break')) fixed.on_break.push({ ...x, duration_seconds: o.d });
      else each('multipliers_on_end', x);
      return null;
    };
    const flat = (n) => slots.forEach((t) => { // 정수 공격력은 받는 캐릭터의 기초 공격력에 견준 비율로 더한다
      const x = { name: `${name} ${t}`, slots: [t], groups: ALL, multiplier: 1 + n / white[t - 1], stack_group: 'atk' };
      if (at) each('multipliers_on_end', x); else fixed.multipliers.push(x);
    });
    switch (stat) {
      case 'atk': return buff({ stack_group: 'atk' });
      case 'def': return buff({ stack_group: 'def' });
      case 'atk+': return flat(v);
      case 'def+': fixed.multipliers.push({ name, slots: [slot], groups: ALL, multiplier: 1 + v / s.def, stack_group: 'def' }); return null;
      case 'dmg': return buff({ stack_group: 'dmg' });
      case 'ol': return buff({ stack_group: 'overlimit_dmg', kind: 'overlimit' });
      case 'n': case 'c': case 'e': case 'r': return buff({ stack_group: GROUP[stat], actions: PARTS[stat] });
      case 'el': case 'eltaken': {
        const foe = stat === 'eltaken';
        for (const el of o.el ?? [null]) buff({ name: `${name} ${el ?? ''}`, stack_group: 'elem_dmg', ...(el ? { element: el } : {}), ...(o.acts ? { actions: o.acts } : {}), ...(foe ? { slots: [1, 2, 3], groups: [...ALL, 'kibo'] } : o.kibo ? { groups: [...ALL, 'kibo'] } : {}) });
        return null;
      }
      case 'taken': return buff({ stack_group: 'dmg', slots: [1, 2, 3], groups: [...ALL, 'kibo'] });
      case 'kibo': return buff({ stack_group: 'dmg', groups: ['kibo'] });
      case 'crit': case 'cdmg': case 'olcrit': {
        const field = { crit: 'rate', cdmg: 'damage', olcrit: 'overlimit_rate' }[stat];
        if (at) each('crit_on_end', { slots, [field]: v / 100, ...(o.acts ? { actions: o.acts } : {}) });
        else if (o.acts) fixed.crits.push({ name, slots, [field]: v / 100, actions: o.acts });
        else s[stat] += v;
        return null;
      }
      case 'str+': case 'str': {
        const percent = () => (stat === 'str' ? v / 100 : v / party[slots[0] - 1].stats.overlimit_strength);
        if (!at && stat === 'str+') s.str += v;
        else if (at) { const item = { slots, percent: percent() }; if (stat === 'str+') (m.flat_str ??= []).push([name, v]); each('strength_on_end', item); } else fixed.strength.push({ name, slots, percent: percent() });
        return null;
      }
      case 'pierce': if (at) each('enemy_reductions_on_end', { kind: 'pierce', amount: v / 100, slots }); else fixed.reductions.push({ name, kind: 'pierce', amount: v / 100, slots }); return null;
      case 'defdown': each('enemy_reductions_on_end', { kind: 'defense', amount: v / 100 }); return null;
      case 'be': case 'bt':
        if (!m.stance) return null;
        for (const a of at ?? ['always']) (m.stance.break_eff ??= []).push({ name, trigger: a, pct: v, duration_s: o.d, slots: stat === 'bt' ? [1, 2, 3] : slots, series: stat === 'bt' ? 'target' : 'attacker', stack_cap: o.cap ?? 1, requires_mark_spend: o.spend });
        return null;
      case 'cut': { const row = m.stance?.actions?.[o.on]; if (row) for (const x of ['damage', 'mark', 'fallback']) if (row[x]) row[x] *= 1 + v / 100; return null; }
      case 'brk+': s.brk += v; return null;
      case 'en': for (const t of slots) energy[t - 1].pct += v; return null;
      case 'es': energy[i].cycle += v * cycleOf(entry); return null;
      case 'eo':
        for (const a of at) for (const t of slots) {
          if (a !== 'ultimate') energy[t - 1].cycle += v;
          else if (t === slot) energy[i].ult += v;
          else energy[t - 1].cycle += v * (src.party[i].actions.ultimate.every_rate ?? 1);
        }
        return null;
      case 'cd': cd[i] += v; return null;
      case 'cds': if (!o.needs || getSpec(m, o.needs)) cds[i] += v; return null;
      case 'charges': if (m.actions.e) m.actions.e.charges = v; return null;
      case 'mark': for (const a of at) push(getSpec(m, a), 'marks_gain', { pool: 'party', element: o.el, count: v }); return null;
      case 'hit': for (const a of at) { const x = getSpec(m, a); push(x, 'extra_hits_at_impact', { damage: (v / 100) * s.atk, element: x.element }); } return null;
      case 'holdcrit': case 'holddmg':
        for (const a of o.acts) {
          const x = getSpec(m, a);
          if (!x) continue;
          const base = { pool: 'party', elements: o.hold[0], minimum: o.hold[1] };
          if (stat === 'holdcrit') push(x, 'mark_hold_bonus', { ...base, crit_rate: v / 100 });
          else for (const el of new Set([x.element, ...(x.extra_hits_at_impact ?? []).map((y) => y.element)])) push(x, 'mark_hold_bonus', { ...base, element: el, multiplier: 1 + v / 100, stack_group: GROUP[{ e: 'e', ultimate: 'r', charged: 'c', normal: 'n' }[a]] });
        }
        return null;
      default: throw new Error(`모르는 효과: ${stat}`);
    }
  }

  function finish(m, i) {
    const s = stats[i]; const b = builds[i]; const slot = i + 1;
    if (s.atkPct) fixed.multipliers.push({ name: `${slot}번 영자 공격력`, slots: [slot], groups: ALL, multiplier: 1 + s.atkPct / 100, stack_group: 'atk', kind: null });
    if (s.defPct) fixed.multipliers.push({ name: `${slot}번 영자 방어력`, slots: [slot], groups: ALL, multiplier: 1 + s.defPct / 100, stack_group: 'def', kind: null });
    m.stats = { ...m.stats, attack: s.atk, overlimit_strength: s.str, overlimit_crit_rate: Math.min(1, s.olcrit / 100) };
    m.crit_base = { rate: Math.min(1, s.crit / 100), bonus_damage: s.cdmg / 100 };
    if (m.flat_str) { // 정수 초월 강도 버프는 마지막에 정해진 초월 강도에 견준 비율로 바꾼다
      for (const a of [...ACTIONS, 'enter']) for (const x of (a === 'enter' ? m.on_enter : getSpec(m, a))?.strength_on_end ?? []) { const f = m.flat_str.find(([n]) => n === x.name); if (f) x.percent = f[1] / s.str; }
      delete m.flat_str;
    }
    if (m.hidden_blade) {
      for (const a of ACTIONS.slice(0, 4)) { const x = getSpec(m, a); if (x) push(x, 'crit_on_end', { name: `${slot}번 숨겨진 칼날`, slots: [slot], duration_seconds: 15, damage: 0.035 * m.crit_base.rate, stack_cap: 10 }); }
      delete m.hidden_blade;
    }
    if (m.actions.e && (cd[i] || cds[i]) && m.actions.e.cooldown_seconds) m.actions.e.cooldown_seconds = Math.max(1, m.actions.e.cooldown_seconds * (1 - cd[i] / 100) - cds[i]);
    const old = baseStats(T, m.character_id, defaultBuild(T, m.character_id)).brk; const r = s.brk / old;
    if (r !== 1 && m.stance) {
      for (const [a, row] of Object.entries(m.stance.actions ?? {})) if (a !== 'kibo') for (const x of ['damage', 'mark', 'fallback']) if (row[x]) row[x] *= r;
      for (const p of m.stance.periodic ?? []) if (p.damage) p.damage *= r;
      for (const [a, spec] of m.coop ?? []) if (a === 'coop' && spec.stance_cut) spec.stance_cut *= r;
    }
    if (b.level !== 80 && m.level) m.level = b.level;
  }
}
