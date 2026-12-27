// 보유 목록 링크, 백업 파일, 요약 글. 화면과 저장소를 모르는 순수 함수만 둔다(ui.js가 쓴다).
const MAX_SAVED = 30;
const text = (x, n) => (typeof x === 'string' ? x.trim().slice(0, n) : '');

// 저장한 파티 목록을 읽는다. 지금 없는 캐릭터·키보가 든 파티(valid가 거짓)와 같은 파티의 중복은 버린다.
export function cleanSaved(list, valid) {
  const seen = new Set(), out = [];
  for (const x of Array.isArray(list) ? list : []) {
    if (typeof x?.key !== 'string' || !valid(x.key)) continue;
    const purpose = x.purpose === 'field' ? 'field' : 'boss';
    const id = `${x.key}#${purpose}`;
    if (seen.has(id) || out.length >= MAX_SAVED) continue;
    seen.add(id);
    out.push({ key: x.key, purpose, name: text(x.name, 40), memo: text(x.memo, 200) });
  }
  return out;
}
export const savedFull = (list) => list.length >= MAX_SAVED;

// 보유 목록 링크: c(캐릭터) k(키보) g(키운 캐릭터) t(조율 "id-단계"). 모두 가졌으면 "*".
// 가진 것만 적으므로 나중에 캐릭터가 늘어도 가진 것으로 잘못 읽지 않는다("*" 제외).
export function ownedHash({ ownedChars, ownedKibo, grown, constellation }, allChars, allKibo) {
  const pack = (own, all) => (all.every((id) => own.includes(id)) ? '*' : own.join('.'));
  const q = new URLSearchParams({ c: pack(ownedChars, allChars), k: pack(ownedKibo, allKibo) });
  if (grown.length) q.set('g', grown.join('.'));
  const tune = Object.entries(constellation);
  if (tune.length) q.set('t', tune.map(([id, n]) => `${id}-${n}`).join('.'));
  return q.toString();
}
// 읽지 못하면 null. 모르는 ID는 버리고, 캐릭터가 하나도 남지 않으면 잘못된 링크로 본다.
export function parseOwned(q, allChars, allKibo) {
  if (!q.has('c') || !q.has('k')) return null;
  const read = (v, all) => (v === '*' ? [...all] : [...new Set(v.split('.'))].map((x) => all.find((id) => String(id) === x)).filter((x) => x != null));
  const ownedChars = read(q.get('c'), allChars);
  if (!ownedChars.length) return null;
  const constellation = {};
  for (const x of (q.get('t') ?? '').split('.')) {
    const [id, n] = x.split('-');
    if (allChars.some((c) => String(c) === id) && /^[1-6]$/.test(n)) constellation[id] = +n;
  }
  return { ownedChars, ownedKibo: read(q.get('k'), allKibo), grown: read(q.get('g') ?? '', allChars), constellation };
}

export const makeBackup = (state, date) => JSON.stringify({ app: 'ap-builder', version: 1, date, state }, null, 1);
// 이 사이트의 백업이 아니면 null. 안의 값은 화면이 시작할 때 다시 검사한다.
export function readBackup(json) {
  let x;
  try { x = JSON.parse(json); } catch { return null; }
  const ok = x?.app === 'ap-builder' && x.version === 1 && x.state && typeof x.state === 'object' && !Array.isArray(x.state);
  return ok && Array.isArray(x.state.ownedChars) && Array.isArray(x.state.ownedKibo) ? x.state : null;
}

// members: [{ name, kibo }] 칸 순서. facts: 한 줄로 이어 붙일 문구.
export const partySummary = ({ purpose, members, facts, url }) => [
  `[아주프 파티] ${purpose === 'field' ? '필드' : '보스전'}`,
  ...members.map((m, i) => `${i ? `${i + 1}번` : '딜러'} ${m.name} / 키보 ${m.kibo ?? '없음'}`),
  facts.join(' · '), url,
].join('\n');
