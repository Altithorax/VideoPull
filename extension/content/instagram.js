(() => {
  'use strict';

  const UI = window.VideoPullUI;
  if (!UI) return;

  function extractShortcode(urlStr) {
    if (!urlStr) return null;
    const m = urlStr.match(/\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
  }

  function findPostUrlForElement(container) {
    if (container) {
      const links = container.querySelectorAll('a[href*="/reel/"], a[href*="/p/"], a[href*="/tv/"]');
      for (const a of links) {
        const href = a.getAttribute('href') || '';
        if (/\/(?:reel|p|tv)\/[A-Za-z0-9_-]+/.test(href)) {
          try {
            return new URL(href, window.location.origin).href;
          } catch (_) {}
        }
      }
    }
    if (/\/(?:reel|reels|p|tv)\/[A-Za-z0-9_-]+/.test(window.location.pathname)) {
      return window.location.href;
    }
    return window.location.href;
  }

  function buildInstagramFallback(url, videoEl) {
    return async () => {
      const shortcode = extractShortcode(url);
      const res = await UI.requestFromPageBridge('REQUEST_IG_MEDIA', { shortcode });
      const videoQualities = [];
      const audioOptions = [];
      let title = shortcode ? `instagram_${shortcode}` : 'instagram_video';

      if (res.ok && res.data) {
        title = res.data.title || title;
        const variants = Array.isArray(res.data.variants) ? res.data.variants : [];
        const seen = new Set();
        variants.forEach((v, idx) => {
          const height = v.height || 0;
          const label = height ? `${height}p` : `Qualidade ${idx + 1}`;
          if (seen.has(label)) return;
          seen.add(label);
          videoQualities.push({
            id: `ig-${idx}`,
            url: v.url,
            height,
            width: v.width || 0,
            label,
            ext: 'mp4',
            direct: true
          });
        });

        if (res.data.audioUrl) {
          audioOptions.push({
            id: 'ig-audio',
            url: res.data.audioUrl,
            label: 'Áudio original (M4A)',
            ext: 'm4a',
            audioFormat: 'm4a',
            direct: true
          });
        }
      }

      // Direct <video src="https://..."> fallback
      if (videoQualities.length === 0 && videoEl && videoEl.src && videoEl.src.startsWith('http')) {
        videoQualities.push({
          id: 'ig-dom',
          url: videoEl.src,
          height: videoEl.videoHeight || 720,
          width: videoEl.videoWidth || 0,
          label: videoEl.videoHeight ? `${videoEl.videoHeight}p` : 'Vídeo MP4',
          ext: 'mp4',
          direct: true
        });
      }

      if (videoQualities.length === 0 && audioOptions.length === 0) {
        return { ok: false };
      }

      return {
        ok: true,
        data: {
          title,
          platform: 'instagram',
          videoQualities,
          audioOptions,
          note:
            audioOptions.length === 0
              ? 'Modo Navegador: inicie o servidor local (./server/start.sh) para baixar somente o áudio em MP3.'
              : null
        }
      };
    };
  }

  function findOverlayHost(videoEl) {
    let el = videoEl.parentElement;
    for (let i = 0; i < 6 && el; i++) {
      const rect = el.getBoundingClientRect();
      if (rect.width >= 180 && rect.height >= 180) {
        const style = window.getComputedStyle(el);
        if (style.position === 'relative' || style.position === 'absolute') {
          return el;
        }
      }
      el = el.parentElement;
    }
    return videoEl.parentElement;
  }

  function scanInstagramVideos() {
    const videos = document.querySelectorAll('video');
    for (const video of videos) {
      const rect = video.getBoundingClientRect();
      if (rect.width < 150 || rect.height < 150) continue;

      const article = video.closest('article') || video.closest('div[role="dialog"]');
      const overlayHost = findOverlayHost(video);
      if (!overlayHost) continue;

      if (overlayHost.dataset.vpInjected === '1') continue;
      overlayHost.dataset.vpInjected = '1';

      const style = window.getComputedStyle(overlayHost);
      if (style.position === 'static') {
        overlayHost.style.position = 'relative';
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vp-ig-overlay-btn';
      btn.title = 'Baixar vídeo ou áudio (VideoPull)';
      btn.innerHTML = `${UI.DOWNLOAD_SVG}<span>Baixar</span>`;

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const url = findPostUrlForElement(article || overlayHost.parentElement);
        UI.openMenu({
          anchorEl: btn,
          url,
          platform: 'instagram',
          getBrowserFallback: buildInstagramFallback(url, video)
        });
      });

      // Prevent Instagram click-to-mute/pause from firing on mousedown/pointerdown
      btn.addEventListener('mousedown', (e) => e.stopPropagation());
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());

      overlayHost.appendChild(btn);
    }
  }

  let timer = null;
  function scheduleScan() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      scanInstagramVideos();
    }, 300);
  }

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('scroll', scheduleScan, { passive: true });
  scheduleScan();
})();
