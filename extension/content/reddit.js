(() => {
  'use strict';

  const UI = window.VideoPullUI;
  if (!UI) return;

  function findVideoDeep(root) {
    if (!root) return null;
    const direct = root.querySelector?.('video');
    if (direct) return direct;
    if (root.shadowRoot) {
      const inShadow = findVideoDeep(root.shadowRoot);
      if (inShadow) return inShadow;
    }
    const children = root.querySelectorAll?.('shreddit-player, shreddit-player-2, shreddit-async-loader') || [];
    for (const el of children) {
      if (el.shadowRoot) {
        const found = findVideoDeep(el.shadowRoot);
        if (found) return found;
      }
    }
    return null;
  }

  function extractRedditFallback(postEl, title) {
    return async () => {
      const videoQualities = [];
      const seen = new Set();

      const player = postEl.querySelector('shreddit-player, shreddit-player-2');
      const packagedRaw = player?.getAttribute('packaged-media-json');
      if (packagedRaw) {
        try {
          const parsed = JSON.parse(packagedRaw);
          const perms = parsed?.playbackMp4s?.permutations || [];
          for (const p of perms) {
            const src = p?.source;
            if (!src?.url) continue;
            const h = Number(src.dimensions?.height || 0);
            const w = Number(src.dimensions?.width || 0);
            const label = h ? `${h}p` : 'MP4';
            if (seen.has(label)) continue;
            seen.add(label);
            videoQualities.push({
              id: `rd-${h || videoQualities.length}`,
              url: src.url,
              height: h,
              width: w,
              label,
              ext: 'mp4',
              direct: true
            });
          }
        } catch (_) {}
      }

      const playerSrc = player?.getAttribute('src');
      if (videoQualities.length === 0 && playerSrc && playerSrc.startsWith('http') && !playerSrc.includes('.m3u8')) {
        videoQualities.push({
          id: 'rd-src',
          url: playerSrc,
          height: 720,
          label: 'Vídeo MP4',
          ext: 'mp4',
          direct: true
        });
      }

      if (videoQualities.length === 0) {
        const video = findVideoDeep(postEl);
        const src = video?.currentSrc || video?.src || '';
        if (src.startsWith('http')) {
          videoQualities.push({
            id: 'rd-dom',
            url: src,
            height: video.videoHeight || 720,
            label: video.videoHeight ? `${video.videoHeight}p` : 'Vídeo MP4',
            ext: 'mp4',
            direct: true
          });
        }
      }

      videoQualities.sort((a, b) => (b.height || 0) - (a.height || 0));

      if (videoQualities.length === 0) {
        return { ok: false };
      }

      return {
        ok: true,
        data: {
          title: title || document.title || 'reddit_video',
          platform: 'reddit',
          videoQualities,
          audioOptions: [],
          note: 'Modo Navegador: o Reddit separa vídeo e áudio em streams DASH. Inicie o servidor local (./server/start.sh) para baixar vídeo com áudio e extrair MP3.'
        }
      };
    };
  }

  function isVideoShredditPost(post) {
    const postType = (post.getAttribute('post-type') || '').toLowerCase();
    const contentHref = (post.getAttribute('content-href') || '').toLowerCase();
    if (postType.includes('video') || contentHref.includes('v.redd.it')) return true;
    return Boolean(
      post.querySelector('shreddit-player, shreddit-player-2, shreddit-async-loader[bundlename*="player"], video')
    );
  }

  function scanShredditPosts() {
    const posts = document.querySelectorAll('shreddit-post');
    for (const post of posts) {
      if (!isVideoShredditPost(post)) continue;

      const mediaContainer =
        post.querySelector('[slot="post-media-container"]') ||
        post.querySelector('shreddit-player, shreddit-player-2')?.parentElement ||
        post;

      if (!mediaContainer) continue;
      const existing = mediaContainer.querySelector(':scope > .vp-reddit-overlay-btn');
      if (existing) continue;

      const style = window.getComputedStyle(mediaContainer);
      if (style.position === 'static') {
        mediaContainer.style.position = 'relative';
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vp-ig-overlay-btn vp-reddit-overlay-btn';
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
        const permalink = post.getAttribute('permalink');
        const url = permalink
          ? new URL(permalink, window.location.origin).href
          : window.location.href;
        const title = post.getAttribute('post-title') || document.title;

        UI.openMenu({
          anchorEl: btn,
          url,
          platform: 'reddit',
          getBrowserFallback: extractRedditFallback(post, title)
        });
      });

      mediaContainer.appendChild(btn);
    }
  }

  function scanOldRedditPosts() {
    const things = document.querySelectorAll('.thing.link');
    for (const thing of things) {
      const dataUrl = (thing.getAttribute('data-url') || '').toLowerCase();
      const hasPlayer = Boolean(
        dataUrl.includes('v.redd.it') ||
        thing.querySelector('.reddit-video-player-root, video')
      );
      if (!hasPlayer) continue;

      const buttonsBar = thing.querySelector('ul.flat-list.buttons');
      if (!buttonsBar || buttonsBar.querySelector('.vp-old-reddit-item')) continue;

      const li = document.createElement('li');
      li.className = 'vp-old-reddit-item';

      const a = document.createElement('a');
      a.href = '#';
      a.textContent = 'baixar vídeo/áudio';
      a.style.cssText = 'color:#6366f1;font-weight:bold;';

      a.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const permalink = thing.getAttribute('data-permalink');
        const url = permalink
          ? new URL(permalink, window.location.origin).href
          : window.location.href;
        const title = thing.querySelector('a.title')?.textContent?.trim() || 'reddit_video';

        UI.openMenu({
          anchorEl: a,
          url,
          platform: 'reddit',
          getBrowserFallback: extractRedditFallback(thing, title)
        });
      });

      li.appendChild(a);
      buttonsBar.appendChild(li);
    }
  }

  let timer = null;
  function scheduleScan() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      scanShredditPosts();
      scanOldRedditPosts();
    }, 300);
  }

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('scroll', scheduleScan, { passive: true });
  scheduleScan();
})();
