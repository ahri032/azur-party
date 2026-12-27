// 장비 추천: 5칸(무기·옷·신발·장신구 2). 세트는 옷·신발·장신구 2개로 4세트, 무기는 세트 없음.
// 장비 자료: data/equipment_screens.json(사용자 게임 화면 사진) → data.json의 equipment.
import { KO_ELEMENT, analyzeDealer } from './engine.js';

const EL = Object.fromEntries(Object.entries(KO_ELEMENT).map(([k, v]) => [v, k]));
export const itemElement = (it) => { const w = it.main[0]?.[0] ?? ''; return w.startsWith('무속성') ? 'none' : EL[w.split(' ')[0]] ?? null; };

// 역할별 4세트 우선순위와 두 번째 주 능력치 선호. 규칙을 바꾸려면 이 표만 고친다.
// 세트 순서 = 장비 측정(tools/gear-measure.py → data/dps_gear_rank.json, 부분 DPS). 측정 후보도 이 표에서 읽는다.
// ponytail: 재연주의 장은 성결기 빈도 배율(파티 ×1.2·착용자 ×1.3)로만 잰 값. 쿨타임 세트는 여전히 DPS 0.
export const GEAR_RULES = {
  overlimit: { label: '각인 소모 딜러', why: '각인을 소모해 초월 피해를 주므로 초월 세트(측정: 별과 달의 소리 > 창공의 협주)', sets: ['별과 달의 소리', '창공의 협주'], stats: ['초월 강도', '공격력', '치명타 피해'] },
  crit: { label: '딜러', why: '각인 소모가 확인되지 않아 공격력·치명타 세트(측정: 고양된 순례 > 숨겨진 칼날)', sets: ['고양된 순례', '숨겨진 칼날', '파쇄의 칼날'], stats: ['치명타 피해', '공격력'] },
  healer: { label: '회복 동료', why: '아군 회복이 있어 치료받는 아군 공격력을 올리는 세트', sets: ['자비로운 치유', '방랑의 칼날', '재연주의 장'], stats: ['치료 보너스', '에너지 회복 증폭', '쿨타임 감소'] },
  support: { label: '동료', why: '파티 전체 피해를 올리는 세트(중간 시나리오 측정: 방랑의 칼날 > 재연주의 장 > 돌격의 패기)', sets: ['방랑의 칼날', '재연주의 장', '돌격의 패기', '틈새의 그림자', '파쇄의 칼날'], stats: ['에너지 회복 증폭', '쿨타임 감소', '공격력'] },
};

export function roleOf(data, slot, i) {
  if (i === 0) return analyzeDealer(data, slot.charId).needs.some((n) => n.kind !== 'hold') ? 'overlimit' : 'crit';
  // 회복 세트(자비로운 치유 4세트: "착용자가 치료 시전 시")는 캐릭터 본인 회복 스킬만 본다. 키보 회복은 제외
  // (사용자 지적 2026-12-04: 메이플은 회복 스킬이 없는데 회복 키보 때문에 회복 세트가 추천됨).
  const heals = data.effects.some((e) => e.effect === 'heal' && e.target !== 'self' && e.target !== 'equipped'
    && e.owner.kind === 'character' && e.owner.id === slot.charId);
  return heals ? 'healer' : 'support';
}

// 같은 속성 우선, 그다음 두 번째 능력치 선호 순.
const pick = (items, el, stats, n) => items
  .map((it) => ({ it, s: (itemElement(it) === el ? 100 : 0) - ((x) => (x < 0 ? 50 : x))(stats.indexOf(it.main[1]?.[0])) }))
  .sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.it);

// 수집된 장비로 4세트를 못 맞추는 세트 → 빠진 칸.
export function incompleteSets(eq) {
  return Object.keys(eq.sets).flatMap((name) => {
    const its = eq.items.filter((x) => x.set === name);
    const miss = [!its.some((x) => x.slot === 'armor') && '옷', !its.some((x) => x.slot === 'boots') && '신발',
      its.filter((x) => x.slot === 'accessory').length < 2 && '장신구'].filter(Boolean);
    return miss.length ? [{ name, missing: miss }] : [];
  });
}

// 4세트가 안 될 때: 역할 순서에서 2칸 이상 되는 첫 세트를 먼저 끼우고(2세트 효과) 나머지 칸을 채운다. 없는 칸은 비워 둔다.
function fillPieces(g, items, el, rule) {
  const best = (slot, n, set) => pick(items.filter((x) => x.slot === slot && (set == null || x.set === set)), el, rule.stats, n);
  const count = (set) => best('armor', 1, set).length + best('boots', 1, set).length + best('accessory', 2, set).length;
  const partial = rule.sets.find((s) => count(s) >= 2) ?? null;
  const fill = (slot, n) => { const a = partial ? best(slot, n, partial) : []; return [...a, ...best(slot, n + a.length).filter((x) => !a.includes(x))].slice(0, n); };
  [g.armor = null] = fill('armor', 1);
  [g.boots = null] = fill('boots', 1);
  g.accs = fill('accessory', 2);
  g.partial = partial;
  g.offElement = g.accs.filter((a) => itemElement(a) !== el).length;
}

// 가진 장비만 남긴 장비 자료. own: 장비 이름 목록(null이면 전부).
export const ownedGear = (eq, own) => (own ? { ...eq, items: eq.items.filter((x) => own.includes(x.name)) } : eq);

// sets: 칸별 세트를 정해 줄 때(측정 스크립트의 비교안). 없으면 역할 규칙 순서대로 고른다.
// own: 가진 장비 이름 목록. 4세트를 못 맞추면 2세트(partial)를 맞추고 남은 칸은 속성·능력치가 맞는 것으로 채운다.
export function recommendGear(data, slots, sets = null, own = null) {
  const eq = data.equipment && ownedGear(data.equipment, own);
  if (!eq) return [];
  const used = new Set(); // 같은 세트를 두 명이 겹치지 않게
  const taken = new Set(); // 같은 장비(무기 등)를 두 명에게 주지 않게
  const out = [];
  // 딜러 → 3번(먼저 행동) → 2번 순으로 고른다. 측정(gear-measure)도 방랑의 칼날을 3번에 둔다.
  for (const i of [0, ...[...slots.keys()].slice(1).reverse()]) {
    const slot = slots[i];
    const c = data.characters.find((x) => x.id === slot.charId);
    const el = c.elements[0] ?? 'none';
    const role = roleOf(data, slot, i);
    const rule = GEAR_RULES[role];
    const blocked = new Set(incompleteSets({ ...eq, items: eq.items.filter((x) => !taken.has(x)) }).map((x) => x.name)); // 앞 사람이 가져간 장비는 빼고 본다
    const set = sets ? sets[i] : rule.sets.find((s) => !blocked.has(s) && !used.has(s)) ?? null;
    if (set) used.add(set);
    const of = (slotName) => eq.items.filter((x) => x.slot === slotName && x.set === set && !taken.has(x));
    const weapon = pick(eq.items.filter((x) => x.slot === 'weapon' && !taken.has(x)), el, rule.stats, 1)[0] ?? null;
    const accs = set ? pick(of('accessory'), el, rule.stats, 2) : [];
    const g = { charId: slot.charId, element: el, role, label: rule.label, why: rule.why, set, setText: set ? eq.sets[set] : null,
      weapon, armor: set ? of('armor')[0] ?? null : null, boots: set ? of('boots')[0] ?? null : null, accs,
      offElement: accs.filter((a) => itemElement(a) !== el).length };
    if (!set && own) fillPieces(g, eq.items.filter((x) => !taken.has(x)), el, rule);
    for (const it of [g.weapon, g.armor, g.boots, ...g.accs]) if (it) taken.add(it);
    out[i] = g;
  }
  return out;
}
