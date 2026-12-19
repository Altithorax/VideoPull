(() => {
  'use strict';

  const UI = window.VideoPullUI;
  if (!UI) return;

  function getTweetUrlAndId(article) {
    // Prefer the permalink wrapping <time> (belongs to the main tweet, not a quoted tweet)
    const timeLinks = article.querySelectorAll('a[href*="/status/"]');
    for (const a of timeLinks) {
      if (a.querySelector('time')) {
        const href = a.getAttribute('href') || '';
        const match = href.match(/\/status\/(\d+)/);
        if (match) {
          return {
            tweetId: match[1],
            url: new URL(href.split('?')[0], window.location.origin).href
          };
        }
      }
    }

    // Fallback to any status link or current URL
    for (const a of timeLinks) {
      const href = a.getAttribute('href') || '';
      const match = href.match(/\/status\/(\d+)/);
      if (match) {
        return {
          tweetId: match[1],
          url: new URL(href.split('?')[0], window.location.origin).href
        };
      }
    }

    const pageMatch = window.location.pathname.match(/\/status\/(\d+)/);
    if (pageMatch) {
      return { tweetId: pageMatch[1], url: window.location.href };
    }
    return { tweetId: null, url: window.location.href };
  }

  function hasVideoInTweet(article) {
    return Boolean(
      article.querySelector('[data-testid="videoPlayer"]') ||
      article.querySelector('[data-testid="videoComponent"]') ||
      article.querySelector('video')
    );
  }

  function buildTwitterFallback(tweetId, article) {
    return async () => {
      const res = await UI.requestFromPageBridge('REQUEST_TWITTER_MEDIA', { tweetId });
      const videoQualities = [];
      let title = tweetId ? `twitter_${tweetId}` : 'twitter_video';

      if (res.ok && res.data && Array.isArray(res.data.variants)) {
        title = res.data.title || title;
        const seen = new Set();
        res.data.variants.forEach((v, idx) => {
          const height = v.height || 0;
          const kbps = v.bitrate ? Math.round(v.bitrate / 1000) : 0;
          const label = height ? `${height}p` : (kbps ? `${kbps} kbps` : `MP4 #${idx + 1}`);
          if (seen.has(label)) return;
          seen.add(label);
          videoQualities.push({
            id: `tw-${idx}`,
            url: v.url,
            height,
            width: v.width || 0,
            label,
            ext: 'mp4',
            note: kbps ? `${kbps} kbps` : '',
            direct: true
          });
        });
      }

      if (videoQualities.length === 0) {
        const videoEl = article.querySelector('video');
        if (videoEl && videoEl.src && videoEl.src.startsWith('http')) {
          videoQualities.push({
            id: 'tw-dom',
            url: videoEl.src,
            height: videoEl.videoHeight || 720,
            label: videoEl.videoHeight ? `${videoEl.videoHeight}p` : 'Vídeo MP4',
            ext: 'mp4',
            direct: true
          });
        }
      }

      if (videoQualities.length === 0) {
        return { ok: false };
      }

      return {
        ok: true,
        data: {
          title,
          platform: 'twitter',
          videoQualities,
          audioOptions: [],
          note: 'Modo Navegador: para baixar somente o áudio em MP3, inicie o servidor local (./server/start.sh).'
        }
      };
    };
  }

  function scanTweets() {
    const articles = document.querySelectorAll('article[data-testid="tweet"]');
    for (const article of articles) {
      if (!hasVideoInTweet(article)) continue;

      // Locate the tweet action bar (contains reply/retweet/like)
      const groups = article.querySelectorAll('div[role="group"]');
      const actionBar = groups.length > 0 ? groups[groups.length - 1] : null;
      if (!actionBar || actionBar.querySelector('.vp-tw-wrap')) continue;

      const wrap = document.createElement('div');
      wrap.className = 'vp-tw-wrap';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vp-tw-btn';
      btn.title = 'Baixar vídeo ou áudio (VideoPull)';
      btn.setAttribute('aria-label', 'Baixar vídeo ou áudio');
      btn.innerHTML = UI.DOWNLOAD_SVG;

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const { tweetId, url } = getTweetUrlAndId(article);
        UI.openMenu({
          anchorEl: btn,
          url,
          platform: 'twitter',
          getBrowserFallback: buildTwitterFallback(tweetId, article)
        });
      });

      wrap.appendChild(btn);
      actionBar.appendChild(wrap);
    }
  }

  let timer = null;
  function scheduleScan() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      scanTweets();
    }, 250);
  }

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  window.addEventListener('scroll', scheduleScan, { passive: true });
  scheduleScan();
})();
