(() => {
  const key = 'ap-theme';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  // 주소창 색 = 상단 막대 색(라이트 DAK.GG 기반, 다크 OP.GG 기반). style.css의 --chrome과 같은 값입니다.
  const chrome = { light: '#161618', dark: '#2f61c9' };
  let preference = 'system';
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'light' || saved === 'dark') preference = saved;
    localStorage.removeItem('ap-skin'); // 비교용 시안(커밋 3d86bb8) 선택값이 남아 있으면 지웁니다.
  } catch { /* 저장소를 쓸 수 없어도 테마는 전환합니다. */ }

  function apply() {
    const theme = preference === 'system' ? (system.matches ? 'dark' : 'light') : preference;
    root.dataset.theme = theme;
    meta.content = chrome[theme];
  }

  document.addEventListener('error', (event) => {
    if (event.target instanceof HTMLImageElement && event.target.closest('.home-party')) {
      event.target.remove();
    }
  }, true);
  apply();
  system.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    const select = document.getElementById('theme');
    select.value = preference;
    select.addEventListener('change', () => {
      preference = select.value;
      // 라이트↔다크를 짧게 교차 페이드합니다. 지원하지 않거나 움직임 줄이기면 바로 바꿉니다.
      const fade = document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (fade) document.startViewTransition(apply); else apply();
      try { localStorage.setItem(key, preference); } catch { /* 현재 화면에는 적용된 상태입니다. */ }
    });
  });
})();
