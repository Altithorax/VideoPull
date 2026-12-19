(() => {
  'use strict';

  const UI = window.VideoPullUI;
  if (!UI) return;

  const videoButtons = new WeakMap(); // videoEl -> buttonEl

  function collectVideos(root, out = []) {
    if (!root) return out;
    const direct = root.querySelectorAll?.('video') || [];
    for (const v of direct) out.push(v);

    const all = root.querySelectorAll?.('*') || [];
    for (let i = 0; i < all.length; i++) {
      const sr = all[i].shadowRoot;
      if (sr) collectVideos(sr, out);
    }
    return out;
  }

  function isQualifyingVideo(video) {
    if (!video || !video.isConnected) return false;
    if (video.getAttribute('aria-hidden') === 'true') return false;
    if (video.closest('header, nav, footer')) return false;

    const rect = video.getBoundingClientRect();
    if (rect.width < 220 || rect.height < 130) return false;

    // Skip short decorative background loops with no controls
    if (
      video.muted &&
      video.loop &&
      !video.controls &&
      Number.isFinite(video.duration) &&
      video.duration > 0 &&
      video.duration < 8
    ) {
      return false;
    }

    return true;
  }

  function getDirectSources(video) {
    const sources = [];
    const seen = new Set();

    const add = (url, label, height) => {
      if (!url || typeof url !== 'string') return;
      if (!url.startsWith('http://') && !url.startsWith('https://')) return;
      if (url.includes('.m3u8') || url.includes('.mpd')) return;
      if (seen.has(url)) return;
      seen.add(url);
      const extMatch = url.match(/\.(mp4|webm|mov|m4v)(?:[?#]|$)/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
      const inferredH = height || Number((label || '').match(/(\d{3,4})p/i)?.[1] || 0);
      sources.push({
        id: `web-${sources.length}`,
        url,
        height: inferredH,
        label: label || (inferredH ? `${inferredH}p` : `Vídeo ${ext.toUpperCase()}`),
        ext,
        direct: true
      });
    };

    const sourceEls = video.querySelectorAll('source');
    for (const s of sourceEls) {
      const src = s.src || s.getAttribute('src') || '';
      const lbl =
        s.getAttribute('label') ||
        s.getAttribute('title') ||
        s.getAttribute('res') ||
        s.getAttribute('data-res') ||
        s.getAttribute('size') ||
        '';
      const h = Number((lbl || '').match(/(\d{3,4})/)?.[1] || 0);
      add(src, h ? `${h}p` : lbl, h);
    }

    const cur = video.currentSrc || video.src || '';
    if (cur) {
      const h = video.videoHeight || 0;
      add(cur, h ? `${h}p` : 'Vídeo MP4', h);
    }

    sources.sort((a, b) => (b.height || 0) - (a.height || 0));
    return sources;
  }

  function findOverlayHost(video) {
    let el = video.parentElement;
    let best = video.parentElement;
    for (let i = 0; i < 4 && el && el !== document.body && el !== document.documentElement; i++) {
      const rect = el.getBoundingClientRect();
      if (rect.width >= 220 && rect.height >= 130 && rect.height <= window.innerHeight * 1.4) {
        const style = window.getComputedStyle(el);
        if (style.position === 'relative' || style.position === 'absolute') {
          return el;
        }
        best = el;
      }
      el = el.parentElement;
    }
    return best;
  }

  function buildTargetForVideo(video, totalVideosOnPage) {
    const directSources = getDirectSources(video);
    const pageUrl = window.location.href;

    // On multi-video pages (e.g., galleries/albums with multiple independent clips),
    // target the specific video's direct URL with page Referer so the user downloads
    // the exact clip they clicked on while still supporting server audio extraction.
    if (totalVideosOnPage > 1 && directSources.length > 0) {
      return {
        url: directSources[0].url,
        referer: pageUrl,
        directSources
      };
    }

    // On single-video watch pages or MSE/HLS blob players, pass the page URL so
    // the local server extractor can list every available resolution + audio tracks.
    return {
      url: pageUrl,
      referer: null,
      directSources
    };
  }

  function buildGenericFallback(video) {
    return async () => {
      const sources = getDirectSources(video);
      if (sources.length === 0) {
        return { ok: false };
      }
      return {
        ok: true,
        data: {
          title: (document.title || 'video').trim().slice(0, 110),
          platform: 'web',
          videoQualities: sources,
          audioOptions: [],
          note: 'Modo Navegador: inicie o servidor local (./server/start.sh) para listar todas as qualidades e baixar somente o áudio em MP3.'
        }
      };
    };
  }

  function scanGenericVideos() {
    const allVideos = collectVideos(document);
    const qualifying = allVideos.filter(isQualifyingVideo);
    if (qualifying.length === 0) return;

    for (const video of qualifying) {
      const existingBtn = videoButtons.get(video);
      if (existingBtn && existingBtn.isConnected) continue;

      const host = findOverlayHost(video);
      if (!host) continue;

      // Avoid duplicating inside the exact same host for the same player
      if (host.querySelector(':scope > .vp-generic-overlay-btn')) continue;

      const style = window.getComputedStyle(host);
      if (style.position === 'static') {
        host.style.position = 'relative';
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vp-generic-overlay-btn';
      btn.title = 'Baixar vídeo ou áudio (VideoPull)';
      btn.innerHTML = `${UI.DOWNLOAD_SVG}<span>Baixar</span>`;

      const stop = (e) => {
        e.stopPropagation();
      };
      btn.addEventListener('mousedown', stop);
      btn.addEventListener('pointerdown', stop);
      btn.addEventListener('mouseup', stop);

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const currentQualifying = collectVideos(document).filter(isQualifyingVideo);
        const target = buildTargetForVideo(video, currentQualifying.length);
        UI.openMenu({
          anchorEl: btn,
          url: target.url,
          referer: target.referer,
          platform: 'web',
          getBrowserFallback: buildGenericFallback(video)
        });
      });

      host.appendChild(btn);
      videoButtons.set(video, btn);
    }
  }

  let timer = null;
  function scheduleScan() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      scanGenericVideos();
    }, 450);
  }

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('scroll', scheduleScan, { passive: true });
  document.addEventListener('play', scheduleScan, true);
  document.addEventListener('loadedmetadata', scheduleScan, true);

  scheduleScan();
  setTimeout(scheduleScan, 1500);
})();
