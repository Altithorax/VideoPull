(() => {
  'use strict';

  const UI = window.VideoPullUI;
  if (!UI) return;

  function getWatchVideoId() {
    try {
      const u = new URL(window.location.href);
      if (u.pathname === '/watch') return u.searchParams.get('v');
      const m = u.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{6,})/);
      if (m) return m[1];
    } catch (_) {}
    return null;
  }

  async function getYouTubeFallback() {
    const videoId = getWatchVideoId();
    return UI.requestFromPageBridge('REQUEST_YT_FORMATS', { videoId });
  }

  function injectWatchButton() {
    if (window.location.pathname !== '/watch') return;

    const container =
      document.querySelector('ytd-watch-metadata #actions #top-level-buttons-computed') ||
      document.querySelector('#actions-inner #top-level-buttons-computed') ||
      document.querySelector('ytd-menu-renderer.ytd-watch-metadata #top-level-buttons-computed');

    if (!container) return;
    if (container.querySelector('.vp-yt-btn')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vp-yt-btn';
    btn.title = 'Baixar vídeo ou áudio (VideoPull)';
    btn.innerHTML = `${UI.DOWNLOAD_SVG}<span>Baixar</span>`;

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      UI.openMenu({
        anchorEl: btn,
        url: window.location.href,
        platform: 'youtube',
        getBrowserFallback: getYouTubeFallback
      });
    });

    container.appendChild(btn);
  }

  function injectShortsButton() {
    if (!window.location.pathname.startsWith('/shorts/')) return;

    const activeReel =
      document.querySelector('ytd-reel-video-renderer[is-active]') ||
      document.querySelector('ytd-reel-video-renderer');
    if (!activeReel) return;

    const actions =
      activeReel.querySelector('#actions.ytd-reel-player-overlay-renderer') ||
      activeReel.querySelector('reel-action-bar-view-model') ||
      activeReel.querySelector('#actions');

    if (!actions || actions.querySelector('.vp-yt-shorts-wrap')) return;

    const wrap = document.createElement('div');
    wrap.className = 'vp-yt-shorts-wrap';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vp-yt-shorts-btn';
    btn.title = 'Baixar Short ou áudio (VideoPull)';
    btn.innerHTML = UI.DOWNLOAD_SVG;

    const label = document.createElement('span');
    label.className = 'vp-yt-shorts-label';
    label.textContent = 'Baixar';

    wrap.appendChild(btn);
    wrap.appendChild(label);

    wrap.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      UI.openMenu({
        anchorEl: btn,
        url: window.location.href,
        platform: 'youtube',
        getBrowserFallback: getYouTubeFallback
      });
    });

    actions.prepend(wrap);
  }

  let scheduled = false;
  function scheduleScan() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      injectWatchButton();
      injectShortsButton();
    });
  }

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('yt-navigate-finish', () => {
    UI.closeMenu();
    scheduleScan();
    setTimeout(scheduleScan, 600);
  });
  window.addEventListener('yt-page-data-updated', scheduleScan);
  window.addEventListener('popstate', scheduleScan);

  scheduleScan();
})();
