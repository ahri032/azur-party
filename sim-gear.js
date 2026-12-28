// 직접 계산 화면의 장비 반영: tools/gear-measure.py apply_gear()의 이식본(같은 가정). 값 비교는 tools/meter.test.mjs.
// 화면은 강화·품질·초월까지 넣는 sim-build.js를 쓴다. 이 파일의 applyGear는 측정기와 값이 같은지 보는 테스트의 기준이고, 화면에서는 usableSets만 쓴다.
// 장비 수치는 도감 기본값(강화 +0, 초월 0성). 5칸 자동 선택은 파티 빌더와 같은 recommendGear를 쓴다.
import { KO_ELEMENT } from './engine.js';
import { recommendGear, incompleteSets } from './gear.js';

const CN = { fire: '火', water: '水', wood: '木', wind: '风', thunder: '雷', ice: '冰', earth: '地', light: '光', dark: '暗' };
const KO_CN = { 무속성: '无', ...Object.fromEntries(Object.entries(KO_ELEMENT).map(([k, v]) => [v, CN[k]])) };
const TWO = { '공격력 +10%': 'atk', '초월 강도 +120pt': 'str', '초월 치명타율 +8%': 'olc', '치명타율 +8%': 'crit' };
const TWO_VALUE = { atk: 10, str: 120, olc: 8, crit: 8 };
const ALL = ['main', 'allies'];
const HEAL_ACTION = { 성명기: 'e', 성결기: 'ultimate' };
// 4세트가 피해에 닿지 않아 2세트까지만 반영하는 세트를 화면에 알리기 위한 목록
const FOUR = new Set(['고양된 순례', '별과 달의 소리', '창공의 협주', '돌격의 패기', '방랑의 칼날', '재연주의 장', '숨겨진 칼날', '파쇄의 칼날', '자비로운 치유']);

export const usableSets = (data) => { const no = new Set(incompleteSets(data.equipment).map((x) => x.name)); return Object.keys(data.equipment.sets).filter((s) => !no.has(s)); };

/** sets: 칸별 세트 이름 또는 null(장비 없음). table: sim/gear.json. 돌려줌: { scenario, notes, loadout } */
export function applyGear(data, table, scn, sets) {
  const party = scn.party.map((m) => ({ ...m, stats: { ...m.stats }, actions: { ...m.actions }, swap: [...m.swap] }));
  const fixed = Object.fromEntries(['multipliers', 'reductions', 'strength'].map((k) => [k, [...(scn.static_effects?.[k] ?? [])]]));
  const notes = [];
  const worn = sets.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  const loadout = recommendGear(data, party.map((m) => ({ charId: m.character_id, kiboId: m.kibo_id })), sets);
  const push = (m, a, key, item) => { if (m.actions[a]) m.actions[a] = { ...m.actions[a], [key]: [...(m.actions[a][key] ?? []), item] }; };
  for (const i of worn) {
    const m = party[i]; const g = loadout[i]; const slot = i + 1; const set = g.set; const tag = `${slot}번 ${set}`;
    const items = [g.weapon, g.armor, g.boots, ...g.accs];
    let atk = 0; let strength = 0; let crit = 0; let critDmg = 0; let olCrit = 0;
    const elem = {}; const levels = {};
    for (const it of items) {
      for (const [stat, val] of it.main) {
        const v = parseFloat(val);
        if (stat.includes('피해 증폭')) { const e = KO_CN[stat.split(' ')[0]]; elem[e] = (elem[e] ?? 0) + v; }
        else if (stat === '공격력') atk += v;
        else if (stat === '초월 강도') strength += v;
        else if (stat === '치명타 피해') critDmg += v;
      }
      for (const [name, lv] of Object.entries(table.special[it.name] ?? {})) levels[name] = (levels[name] ?? 0) + lv;
    }
    for (const [name, lv] of Object.entries(levels)) {
      const v = table.levels[name]?.[Math.min(lv, 10) - 1];
      if (v == null) continue;
      if (name === '기세 누적') atk += (v / m.stats.attack) * 100;
      else if (name === '초월 강도') strength += v;
      else if (name === '초월 치명타율') olCrit += v;
    }
    const two = TWO[data.equipment.sets[set][2]];
    if (two === 'atk') atk += TWO_VALUE.atk;
    else if (two === 'str') strength += TWO_VALUE.str;
    else if (two === 'olc') olCrit += TWO_VALUE.olc;
    else if (two === 'crit') crit += TWO_VALUE.crit;
    if (set === '고양된 순례') { atk += 12; notes.push(`${tag}: 자세가 파괴된 적을 맞힐 때의 공격력 +8%는 빠졌어요`); }
    else if (set === '별과 달의 소리') {
      fixed.strength.push({ name: tag, percent: 0.16, slots: [slot] });
      fixed.reductions.push({ name: tag, kind: 'pierce', amount: 0.08, slots: [slot] });
    } else if (set === '창공의 협주') {
      for (const a of Object.keys(m.actions)) if (m.actions[a].marks_spend?.length) push(m, a, 'multipliers_on_end', { name: tag, multiplier: 1.08, duration_seconds: 15, slots: [slot], groups: ALL, stack_group: 'overlimit_dmg', kind: 'overlimit', requires_mark_spend: true });
    } else if (set === '돌격의 패기') push(m, 'ultimate', 'multipliers_on_end', { name: tag, multiplier: 1.2, duration_seconds: 30, slots: [1, 2, 3], groups: ALL, stack_group: 'overlimit_dmg', kind: 'overlimit' });
    else if (set === '방랑의 칼날') push(m, 'e', 'multipliers_on_end', { name: tag, multiplier: 1.25, duration_seconds: 30, slots: [1, 2, 3], groups: ALL, stack_group: 'elem_dmg' });
    else if (set === '재연주의 장') {
      party.forEach((p, k) => { const u = p.actions.ultimate; if (u?.every_rate != null) p.actions.ultimate = { ...u, every_rate: Math.min(1, u.every_rate * (k === i ? 1.3 : 1.2)) }; });
    } else if (set === '숨겨진 칼날') {
      for (const a of ['e', 'ultimate', 'charged', 'normal']) push(m, a, 'crit_on_end', { slots: [slot], duration_seconds: 15, damage: 0.035 * Math.min(1, 0.05 + crit / 100) });
    } else if (set === '파쇄의 칼날') {
      for (const a of ['charged', 'normal']) push(m, a, 'multipliers_on_end', { name: tag, multiplier: 1.025, duration_seconds: 30, slots: [1, 2, 3], groups: ALL, stack_group: 'dmg' });
      if (i) notes.push(`${tag}: 동료는 일반 공격과 강공격을 하지 않아 4세트가 발동하지 않아요`);
    } else if (set === '자비로운 치유') {
      const heal = data.effects.find((e) => e.effect === 'heal' && e.target !== 'self' && e.target !== 'equipped' && e.owner.kind === 'character' && e.owner.id === m.character_id);
      const buff = { name: tag, multiplier: 1.15, duration_seconds: 30, slots: [1, 2, 3], groups: ALL, stack_group: 'atk' };
      if (heal?.skill === '성휴기' && m.swap[0]) m.swap[1] = { ...m.swap[1], multipliers_on_end: [...(m.swap[1].multipliers_on_end ?? []), buff] };
      else if (heal && m.actions[HEAL_ACTION[heal.skill]]) push(m, HEAL_ACTION[heal.skill], 'multipliers_on_end', buff);
      else notes.push(`${tag}: 이 캐릭터의 회복 스킬이 순환에 없어 4세트가 빠졌어요`);
    }
    if (!FOUR.has(set)) notes.push(`${tag}: 4세트 효과는 피해 계산에 닿지 않아요`);
    m.stats.overlimit_strength += strength;
    m.stats.overlimit_crit_rate = Math.min(1, (m.stats.overlimit_crit_rate ?? 0) + olCrit / 100);
    const base = m.crit_base ?? scn.crit_base;
    m.crit_base = { rate: Math.min(1, base.rate + crit / 100), bonus_damage: base.bonus_damage + critDmg / 100 };
    if (atk) fixed.multipliers.push({ name: `${slot}번 장비 공격력`, multiplier: 1 + atk / 100, slots: [slot], groups: ALL, stack_group: 'atk' });
    for (const [e, v] of Object.entries(elem)) fixed.multipliers.push({ name: `${slot}번 장비 ${e} 피해`, multiplier: 1 + v / 100, slots: [slot], groups: ALL, element: e, stack_group: 'elem_dmg' });
  }
  return { scenario: { ...scn, party, static_effects: fixed }, notes, loadout: loadout.map((g, i) => (sets[i] ? g : null)) };
}
