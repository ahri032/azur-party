// DPS 계산기 1단계: dps.json(측정기 결과)을 보여 주기만 한다. 재계산·입력은 다음 단계.
// ui.js를 불러오면 출처 문구와 함께, 실패한 그림(.pic-img)을 지우는 전역 처리도 같이 등록된다.
import { renderCredits, renderMeta, portrait, groupName } from './ui.js';
import { tip } from './shell.js';
import { fmt, valueOf, valueLabel, skillShare, act, bar } from './dps-values.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const sec = (n) => `${+Number(n).toFixed(2)}초`;

const EL = { fire: '불', water: '물', wood: '나무', wind: '바람', thunder: '번개', ice: '얼음', earth: '땅', light: '빛', dark: '어둠', none: '무' };
const GROUP = [['main', '메인 딜러'], ['allies', '동료'], ['kibo', '키보']];
const KO_ONLY = '<p class="hint ko-only-note">아래 자세한 기록은 한국어로만 있어요.</p>'; // 다른 언어에서만 보인다
const KIND = [['direct', '직접'], ['overlimit', '초월']];

const mark = (m) => `<span class="tag"><i class="gem el-${esc(EL[m.element] ? m.element : 'none')}" aria-hidden="true"></i>${m.pool === 'enemy' ? '실서 ' : ''}${esc(EL[m.element] ?? m.element)} ${esc(m.count)}</span>`;

// 같은 이유로 여러 번 빠진 행동은 한 줄로 묶어 "×n"으로 보여 준다.
function groupOmitted(list) {
  const m = new Map();
  for (const o of list) {
    const k = `${o.slot}|${o.action}|${o.kind ?? ''}|${o.reason}`;
    m.set(k, { ...o, n: (m.get(k)?.n ?? 0) + 1 });
  }
  return [...m.values()];
}

// 첫 순환이 끝나는 행: 처음 나온 칸으로 다시 돌아오는 지점. 남는 행이 적으면(10개 이하) 자르지 않는다.
function firstCycle(timeline) {
  const t = timeline ?? [];
  const left = t.findIndex((x) => x.slot !== t[0].slot);
  const back = left < 0 ? -1 : t.findIndex((x, i) => i > left && x.slot === t[0].slot);
  return back < 0 || t.length - back <= 10 ? t.length : back;
}

// 목록: 묶음별(기본) 또는 값 높은 순 한 줄. 묶음 안 최댓값 대비 막대(장식, 값은 글자로 있음).
function listHtml(scenarios, cur, sort) {
  const groups = sort === 'value' ? [['값 높은 순', scenarios.toSorted((a, b) => (valueOf(b) ?? -1) - (valueOf(a) ?? -1))]] : [...Map.groupBy(scenarios, (s) => s.group)];
  if (!scenarios.length) return '<p class="muted empty-state" role="status">맞는 계산 예시가 없어요. 메인 딜러 필터를 바꿔 보세요.</p>';
  return groups.map(([g, list], gi) => { const max = Math.max(...list.map((s) => valueOf(s) ?? 0)) || 1; return `<h3 id="g-${gi}" class="sc-group">${esc(groupName(g))}<span class="sc-column-label">화력 비교값</span></h3>
    <ul class="sc-items" aria-labelledby="g-${gi}">${list.map((s, i) => `<li><button type="button" class="sc-item" data-id="${esc(s.id)}" aria-pressed="${String(s.id) === cur}" aria-controls="sc-detail">
      ${sort === 'value' ? `<span class="sc-rank">${i + 1}<span class="vh">위</span></span>` : ''}
      <span class="sc-title">${esc(s.title)}</span>
      <span class="sc-party">${(s.party ?? []).map((p) => `${esc(p.name)}·${esc(p.kibo ?? '키보 없음')}`).join(' / ')}</span>
      <span class="sc-val">${valueOf(s) == null ? '<span class="muted">계산 안 됨</span>' : `<span class="${s.dps != null ? 'muted' : 'vh'}">${valueLabel(s)}</span><b>${fmt(valueOf(s))}</b>`}
        <i class="sc-meter" style="--w:${(((valueOf(s) ?? 0) / max) * 100).toFixed(1)}%" aria-hidden="true"></i></span>
    </button></li>`).join('')}</ul>`; }).join('');
}

// 캐릭터마다 어떤 스킬이 피해를 냈는지. 키보 특수기는 장착한 캐릭터 줄에 따로 적는다.
function shareHtml(s) {
  const { total, rows } = skillShare(s.timeline);
  if (!rows.length) return '';
  const bySlot = [...Map.groupBy(rows, (r) => r.slot)].sort((a, b) => a[0] - b[0]);
  const top = rows[0].share;
  return `<h3>캐릭터·스킬별 피해 비율 ${tip(`계산한 피해만의 비율이에요. 막대는 가장 큰 스킬을 기준으로 그렸어요.${Math.abs(total / (s.damage || total) - 1) > 0.01 ? ' 전투 시작 준비 구간의 피해도 들어 있어 위의 총 피해와 합이 조금 달라요.' : ''}`)}</h3><div class="shares" data-scroll-reveal>${bySlot.map(([slot, list]) => `<section><h4>${esc(list[0].who)} <b>${list.reduce((n, r) => n + r.share, 0).toFixed(1)}%</b> <span class="small muted">${esc(slot)}번 · 키보 포함</span></h4>
    <ul>${list.map((r) => `<li><span>${esc(act(r.action))}</span> <b>${r.share.toFixed(1)}%</b><i class="sc-meter${r.action === 'kibo' ? ' seg-kibo-meter' : ''}" style="--w:${((r.share / top) * 100).toFixed(1)}%" aria-hidden="true"></i></li>`).join('')}</ul></section>`).join('')}</div>`;
}

function detailHtml(s) {
  const omitted = groupOmitted(s.omitted ?? []);
  const remaining = Object.entries(s.remaining ?? {}).filter(([, n]) => n > 0);
  const total = s.damage ?? 0;
  return `<header class="sc-head">
      <p class="muted small">${esc(groupName(s.group))}</p>
      <h2 id="detail-title" tabindex="-1">${esc(s.title)}</h2>
      <button type="button" class="sc-back link-btn">계산 예시 목록으로</button>
    </header>
    <div class="d-mems">${(s.party ?? []).map((p) => `<div class="d-mem">
      ${portrait('char', p.charId, p.name, 'none', 'round lg', true)}<b>${esc(p.name)}</b><span class="small muted">${esc(p.slot)}번${p.slot === 1 ? ' · 딜러' : ''}</span>
      <span class="d-kibo">${p.kiboId != null ? portrait('kibo', p.kiboId, p.kibo, 'none', 'square xs') : ''}<span>${esc(p.kibo ?? '키보 없음')}</span></span></div>`).join('')}</div>

    <dl class="stats">
      <div><dt>${valueLabel(s)}${s.dps == null ? ` ${tip('일부 행동의 피해를 계산하지 못해, 계산된 피해만으로 나눈 값이에요. 실제보다 낮게 나와요.')}` : ''}</dt><dd class="big">${valueOf(s) != null ? fmt(valueOf(s)) : '—'}</dd></div>
      <div><dt>총 피해</dt><dd>${fmt(total)}</dd></div>
      <div><dt>전투 시간</dt><dd>${esc(sec(s.duration))}</dd></div>
    </dl>

    <details class="fold">
      <summary>계산 가정과 빠진 효과 <span class="muted small">가정 ${s.assumptions?.length ?? 0} · 미반영 ${s.unmodeled?.length ?? 0} · 누락 ${s.omitted?.length ?? 0}</span></summary>
      <h3>가정 <span class="muted small">${s.assumptions?.length ?? 0}개</span></h3>
      ${s.assumptions?.length ? `${KO_ONLY}<ul lang="ko" data-no-i18n>${s.assumptions.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : '<p class="muted small">없음</p>'}
      <h3>계산에 넣지 못한 효과 <span class="muted small">${s.unmodeled?.length ?? 0}개</span></h3>
      ${s.unmodeled?.length ? `<ul lang="ko" data-no-i18n>${s.unmodeled.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : '<p class="muted small">없음</p>'}
      <h3>피해가 빠진 행동 <span class="muted small">${s.omitted?.length ?? 0}건</span></h3>
      ${omitted.length ? `<ul lang="ko" data-no-i18n>${omitted.map((o) => `<li><b>${esc(o.slot)}번 ${esc(act(o.action))}</b>${o.n > 1 ? ` ×${o.n}` : ''} — ${esc(o.reason)}</li>`).join('')}</ul>` : '<p class="muted small">없음</p>'}
      <p class="small">적 기준: 방어력 ${esc(s.enemy?.defense ?? '—')} · 저항 ${s.enemy?.resistance != null ? `${esc(+(s.enemy.resistance * 100).toFixed(1))}%` : '—'}</p>
    </details>

    <h3>피해 내역</h3>
    <div class="bars" data-scroll-reveal>
      ${bar('누가 넣었나', GROUP.map(([k, l]) => [k, l, s.by_group?.[k] ?? 0]), total)}
      ${bar('어떤 피해인가', KIND.map(([k, l]) => [k, l, s.by_kind?.[k] ?? 0]), total)}
    </div>
    ${shareHtml(s)}

    <details class="fold">
    <summary>행동 타임라인 <span class="muted small">${s.timeline?.length ?? 0}개 행동</span></summary>
    <table class="tl">
      <thead><tr><th scope="col">칸</th><th scope="col">캐릭터</th><th scope="col">행동</th><th scope="col">시간</th><th scope="col">피해</th><th scope="col">초월</th><th scope="col">얻은 각인</th><th scope="col">쓴 각인</th></tr></thead>
      <tbody>${(s.timeline ?? []).map((t, i) => `<tr${i >= firstCycle(s.timeline) ? ' hidden' : ''}>
        <td data-l="칸">${esc(t.slot)}번</td>
        <td data-l="캐릭터">${esc(t.who)}</td>
        <td data-l="행동">${esc(act(t.action))}</td>
        <td data-l="시간" class="num">${esc(+Number(t.start).toFixed(2))}→${esc(+Number(t.end).toFixed(2))}초</td>
        <td data-l="피해" class="num">${t.damage == null ? '—' : fmt(t.damage)}</td>
        <td data-l="초월" class="num">${t.overlimit ? fmt(t.overlimit) : '—'}</td>
        <td data-l="얻은 각인">${t.gained?.length ? `<span class="tags">${t.gained.map(mark).join('')}</span>` : '<span class="muted">—</span>'}</td>
        <td data-l="쓴 각인">${t.spent?.length ? `<span class="tags">${t.spent.map(mark).join('')}</span>` : '<span class="muted">—</span>'}</td>
      </tr>`).join('')}</tbody>
    </table>
    ${firstCycle(s.timeline) < (s.timeline?.length ?? 0) ? `<button type="button" class="tl-more">첫 순환만 보여요. 나머지 ${s.timeline.length - firstCycle(s.timeline)}개 행동 보기</button>` : ''}
    <h3>남은 각인</h3>
    ${remaining.length ? `<span class="tags">${remaining.map(([element, count]) => mark({ element, count })).join('')}</span>` : '<p class="muted small">없음</p>'}
    </details>`;
}

async function main() {
  await window.I18N?.ready;
  const version = fetch('data.json').then((r) => (r.ok ? r.json() : null)).then((d) => d?.version).catch(() => null);
  version.then((date) => renderCredits($('credits'), date));
  let data;
  try {
    const r = await fetch('dps.json');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    data = await r.json();
  } catch (err) {
    $('dps').innerHTML = `<p class="panel error" role="alert">계산 예시를 불러오지 못했어요. 새로고침해 보세요.</p>`;
    console.error(err);
    return;
  }
  renderMeta($('meta'), await version, data);
  const scenarios = data.scenarios ?? [];
  const byId = new Map(scenarios.map((s) => [String(s.id), s]));

  if (data.errors?.length) {
    const foot = $('dps-foot');
    foot.innerHTML = `<h3>건너뛴 시나리오 ${data.errors.length}개</h3><ul>${data.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
    foot.hidden = false;
  }

  if (!scenarios.length) {
    $('sc-body').innerHTML = '<p class="muted empty-state" role="status">계산 예시가 없어요.</p>';
    $('sc-detail').hidden = true;
    return;
  }

  const fromHash = () => { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; } }; // 깨진 주소면 첫 시나리오
  let cur = byId.has(fromHash()) ? fromHash() : String(scenarios[0].id);
  let renderedExample;
  const show = (id, focus) => {
    const detail = $('sc-detail');
    cur = id;
    $('sc-list').querySelectorAll('.sc-item').forEach((b) => b.setAttribute('aria-pressed', b.dataset.id === id));
    const folds = [...detail.querySelectorAll('details.fold')].map((d) => d.open); // 시나리오를 바꿔도 펼침 유지
    detail.toggleAttribute('data-example-enter', renderedExample !== id);
    detail.innerHTML = detailHtml(byId.get(id));
    detail.hidden = false;
    detail.querySelectorAll('details.fold').forEach((d, i) => { d.open = folds[i] ?? false; });
    renderedExample = id;
    if (focus) $('detail-title').focus();
  };
  // 정렬·메인 딜러 필터(B5)
  const dealers = [...new Set(scenarios.map((s) => s.party?.[0]?.name).filter(Boolean))];
  $('sc-dealer').innerHTML = '<option value="">전체</option>' + dealers.map((n) => `<option>${esc(n)}</option>`).join('');
  const scList = $('sc-list');
  const scBody = $('sc-body');
  const updateListFade = () => {
    scList.parentElement.classList.toggle('more-scenarios', scList.scrollHeight - scList.clientHeight - scList.scrollTop > 1);
  };
  scList.addEventListener('scroll', updateListFade, { passive: true });
  const listObserver = new ResizeObserver(updateListFade);
  listObserver.observe(scList);
  listObserver.observe(scBody);
  const renderList = () => {
    const d = $('sc-dealer').value;
    const sort = $('sc-sort').value;
    $('sc-scale').dataset.tip = sort === 'value'
      ? '묶음마다 가정이 달라서 순위는 참고만 해 주세요. 막대는 목록의 가장 높은 값을 기준으로 표시해요.'
      : '막대는 각 묶음의 가장 높은 값을 기준으로 표시해요.';
    const shown = scenarios.filter((s) => !d || s.party?.[0]?.name === d);
    scBody.innerHTML = listHtml(shown, cur, sort);
    updateListFade();
    // 필터로 지금 시나리오가 빠지면 목록 첫 행으로 선택·상세·주소를 맞춘다(입력 포커스는 필터에 그대로).
    // 결과가 없으면 이전 상세가 남지 않게 숨긴다.
    const first = scBody.querySelector('.sc-item')?.dataset.id;
    if (!first) { $('sc-detail').hidden = true; return; }
    if (!shown.some((s) => String(s.id) === cur)) {
      history.pushState(null, '', `#${encodeURIComponent(first)}`); // 새 기록: 뒤로 가기로 필터 전 시나리오에 돌아옴
      show(first, false);
    } else if ($('sc-detail').hidden) show(cur, false);
  };
  $('sc-tools').addEventListener('change', renderList);
  $('sc-tools').hidden = false;
  $('sc-scale').hidden = false;
  $('sc-detail').hidden = false; // 바로 아래 show가 그리므로 renderList에서 한 번 더 그리지 않게
  renderList();
  show(cur, byId.has(fromHash())); // 링크로 들어오면 상세 제목으로 바로 이동
  // 주소로 고른 시나리오가 지금 딜러 필터에서 빠져 있으면 필터를 「전체」로 돌려 목록과 상세를 맞춘다.
  const showFromHash = (id) => {
    if (!scBody.querySelector(`.sc-item[data-id="${CSS.escape(id)}"]`)) { $('sc-dealer').value = ''; cur = id; renderList(); }
    show(id, true);
  };

  $('sc-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    if (b.dataset.id === cur) {
      $('detail-title').focus();
      return;
    }
    history.pushState(null, '', `#${encodeURIComponent(b.dataset.id)}`); // 시나리오 선택마다 기록을 남겨 뒤로 가기로 이전 시나리오로
    show(b.dataset.id, true);
  });
  $('sc-detail').addEventListener('click', (e) => {
    const more = e.target.closest('.tl-more');
    if (more) {
      const rows = [...$('sc-detail').querySelectorAll('.tl tr[hidden]')];
      rows.forEach((row) => { row.hidden = false; });
      more.remove();
      if (rows[0]) { rows[0].tabIndex = -1; rows[0].focus({ preventScroll: true }); }
      return;
    }
    if (e.target.closest('.sc-back')) {
      (scBody.querySelector('[aria-pressed="true"]') ?? $('sc-list-title')).focus();
    }
  });
  // 뒤로·앞으로 가기와 해시 링크: 주소의 시나리오(없으면 첫 시나리오)로 목록·상세를 맞춘다.
  // #main 같은 본문 이동 주소는 시나리오가 아니므로 건드리지 않는다.
  const syncHash = () => { if (document.getElementById(fromHash())) return; const id = byId.has(fromHash()) ? fromHash() : String(scenarios[0].id); if (id !== cur) showFromHash(id); };
  addEventListener('popstate', syncHash);
  addEventListener('hashchange', syncHash);
}

main().catch((err) => { $('dps').innerHTML = `<p class="panel error" role="alert">화면을 그리지 못했어요. 새로고침해 보세요.</p>`; console.error(err); });
