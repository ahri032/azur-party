(() => {
  const key = 'ap-theme';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  const scheme = document.querySelector('meta[name="color-scheme"]');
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
    // 라이트를 직접 골랐으면 휴대폰 브라우저의 강제 다크가 색을 바꾸지 않게 알립니다.
    scheme.content = { system: 'light dark', light: 'only light', dark: 'dark' }[preference];
    root.toggleAttribute('data-only-light', preference === 'light');
  }

  document.addEventListener('error', (event) => {
    if (event.target instanceof HTMLImageElement && event.target.closest('.home-party')) {
      event.target.remove();
    }
  }, true);
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('pagereveal', (event) => {
    const transition = event.viewTransition;
    if (!transition) return;
    // 사용자가 바로 조작하면 이전 화면의 잔상을 걷습니다.
    const interaction = new AbortController();
    const skip = () => transition.skipTransition();
    for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
      window.addEventListener(type, skip, { capture: true, passive: true, signal: interaction.signal });
    }
    const cleanup = () => interaction.abort();
    transition.finished.then(cleanup, cleanup);
    if (!matchMedia('(prefers-reduced-motion: no-preference) and (forced-colors: none)').matches) return;
    const from = window.navigation?.activation?.from?.url;
    const current = document.querySelector('.nav-item[aria-current="page"]');
    if (!from || !current) return;
    const previousPath = new URL(from).pathname;
    const previous = [...document.querySelectorAll('.nav-item')].find((link) => new URL(link.href).pathname === previousPath);
    if (!previous || previous === current) return;
    const start = previous.getBoundingClientRect();
    const end = current.getBoundingClientRect();
    if (!end.width) return;
    current.style.setProperty('--nav-x', `${start.left - end.left}px`);
    current.style.setProperty('--nav-y', `${start.bottom - end.bottom}px`);
    current.style.setProperty('--nav-scale', start.width / end.width);
    current.dataset.navMotion = '';
  });

  function setupScroll() {
    const bar = document.querySelector('.topbar');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const narrow = matchMedia('(max-width: 1023.98px)');
    const stickyResult = matchMedia('(min-width: 960px)');
    const hasResult = !!document.querySelector('.sim-out');
    const canHide = () => narrow.matches && !reduce.matches && !(hasResult && stickyResult.matches);
    let y = Math.max(0, scrollY), direction = 0, distance = 0, hold;
    const show = () => {
      bar.dataset.scrollImmediate = '';
      delete bar.dataset.scrollHidden;
      clearTimeout(hold);
      hold = setTimeout(() => { hold = undefined; }, 180);
      distance = 0;
    };
    // 앵커·포커스 이동은 끝까지 막대를 표시합니다.
    for (const event of ['hashchange', 'popstate', 'pageshow', 'ap:scroll-to']) addEventListener(event, show);
    document.addEventListener('focusin', show);
    document.addEventListener('click', (event) => {
      const link = event.target.closest?.('a[href^="#"]');
      if (link) show();
    }, true);
    for (const query of [reduce, narrow, stickyResult]) query.addEventListener('change', show);
    root.style.setProperty('--scroll-header', `${bar.offsetHeight}px`);
    if ('ResizeObserver' in window) {
      new ResizeObserver(([entry]) => {
        root.style.setProperty('--scroll-header', `${entry.borderBoxSize?.[0]?.blockSize ?? bar.offsetHeight}px`);
      }).observe(bar);
    }
    bar.dataset.scrollMotion = '';
    bar.toggleAttribute('data-scrolled', y > 8);
    addEventListener('scroll', () => {
      const next = Math.max(0, scrollY);
      const delta = next - y;
      if (!delta) return;
      y = next;
      const sign = Math.sign(delta);
      distance = sign === direction ? distance + delta : delta;
      direction = sign;
      bar.toggleAttribute('data-scrolled', y > 8);
      if (hold !== undefined || y <= 8 || !canHide() || bar.contains(document.activeElement)) {
        if (hold !== undefined || bar.hasAttribute('data-scroll-hidden')) show();
      } else if ((distance >= 14 && y > 48) || distance <= -8) {
        delete bar.dataset.scrollImmediate;
        bar.toggleAttribute('data-scroll-hidden', distance > 0);
      }
    }, { passive: true });
  }

  document.addEventListener('DOMContentLoaded', () => {
    setupScroll();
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
