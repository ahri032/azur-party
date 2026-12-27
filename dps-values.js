export const valueOf = (s) => s.dps ?? s.modeled_dps;
export const valueLabel = (s) => s.dps != null ? 'DPS' : '화력 비교값';
// 행동 기록을 칸·행동별 피해로 모은다. 큰 순서이고 피해 0은 뺀다. share는 기록 전체 피해에 대한 비율(%).
export function skillShare(timeline) {
  const m = new Map();
  let total = 0;
  for (const t of timeline ?? []) {
    if (!(t.damage > 0)) continue;
    const k = `${t.slot}|${t.action}`;
    if (!m.has(k)) m.set(k, { slot: t.slot, who: t.who, action: t.action, damage: 0 });
    m.get(k).damage += t.damage;
    total += t.damage;
  }
  return { total, rows: [...m.values()].map((r) => ({ ...r, share: (r.damage / total) * 100 })).sort((a, b) => b.damage - a.damage) };
}
export const fmt = (n) => Math.round(n).toLocaleString('ko-KR');
const ACTION = { e: '성명기', ultimate: '성결기', kibo: '키보 특수', charged: '강공격', normal: '일반 공격', swap_out: '퇴장 교대기', swap_in: '입장 교대기', swap: '교대', delayed_marks: '지연 각인', coop: '협동기', coop_kibo: '키보 협동기', periodic: '설치물·소환물', stance_break: '자세 파괴', wait: '기다림' };
export const act = (a) => ACTION[a] ?? a;
const pct = (part, total) => (total > 0 ? (part / total) * 100 : 0);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// 막대: 비율을 CSS 폭으로만 그린다. 글자 범례가 같은 값을 읽어 주므로 막대는 장식(aria-hidden).
export function bar(title, parts, total) {
  const rows = parts.filter(([, , v]) => v > 0);
  return `<div class="bar-block"><h4>${esc(title)}</h4>
    <div class="bar" aria-hidden="true">${rows.map(([k, , v]) => `<span class="seg-${k}" style="width:${pct(v, total).toFixed(2)}%"></span>`).join('')}</div>
    <ul class="legend">${parts.map(([k, label, v]) => `<li><i class="sw seg-${k}" aria-hidden="true"></i>${esc(label)} <b>${fmt(v ?? 0)}</b> <span class="muted">${pct(v ?? 0, total).toFixed(1)}%</span></li>`).join('')}</ul></div>`;
}
