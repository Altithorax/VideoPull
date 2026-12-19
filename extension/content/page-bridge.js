(() => {
  'use strict';

  if (window.__VIDEOPULL_BRIDGE_LOADED__) return;
  window.__VIDEOPULL_BRIDGE_LOADED__ = true;

  const CHANNEL = 'VIDEOPULL_BRIDGE';
  const twitterCache = new Map(); // tweetId -> { title, author, variants: [] }
  const instagramCache = new Map(); // shortcodeOrPk -> { title, author, variants: [], audioUrl }

  function parseResolutionFromUrl(url) {
    if (!url) return { width: 0, height: 0 };
    const match = url.match(/\/(\d{2,4})x(\d{2,4})\//);
    if (match) {
      return { width: parseInt(match[1], 10), height: parseInt(match[2], 10) };
    }
    return { width: 0, height: 0 };
  }

  function extractTwitterMediaFromJson(node, visited = new WeakSet()) {
    if (!node || typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        extractTwitterMediaFromJson(node[i], visited);
      }
      return;
    }

    // Tweet object shape in Twitter/X GraphQL
    const legacy = node.legacy || node;
    const tweetId = node.rest_id || legacy.id_str;
    const mediaList =
      legacy?.extended_entities?.media ||
      legacy?.entities?.media ||
      node?.extended_entities?.media;

    if (tweetId && Array.isArray(mediaList)) {
      for (const media of mediaList) {
        const variants = media?.video_info?.variants;
        if (!Array.isArray(variants) || variants.length === 0) continue;

        const mp4s = variants
          .filter((v) => v && v.url && v.content_type === 'video/mp4')
          .map((v) => {
            const dim = parseResolutionFromUrl(v.url);
            const height = dim.height || 0;
            const width = dim.width || 0;
            const quality = Math.min(width, height) || height || width;
            return {
              url: v.url,
              bitrate: v.bitrate || 0,
              width,
              height,
              quality,
              ext: 'mp4'
            };
          })
          .sort((a, b) => (b.height - a.height) || (b.bitrate - a.bitrate));

        if (mp4s.length > 0) {
          const screenName =
            node?.core?.user_results?.result?.legacy?.screen_name ||
            node?.core?.user_results?.result?.core?.screen_name ||
            '';
          const rawText = (legacy.full_text || '')
            .replace(/https?:\/\/t\.co\/\S+/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          const title = rawText
            ? (screenName ? `${screenName} - ${rawText}` : rawText)
            : (screenName ? `twitter_${screenName}_${tweetId}` : `twitter_${tweetId}`);

          twitterCache.set(String(tweetId), {
            tweetId: String(tweetId),
            title: title.slice(0, 110),
            author: screenName,
            variants: mp4s
          });
        }
      }
    }

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const val = node[keys[i]];
      if (val && typeof val === 'object') {
        extractTwitterMediaFromJson(val, visited);
      }
    }
  }

  function extractDashAudioUrl(dashXml) {
    if (!dashXml || typeof dashXml !== 'string') return null;
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(dashXml, 'application/xml');
      const sets = Array.from(doc.querySelectorAll('AdaptationSet'));
      for (const set of sets) {
        const mime = (set.getAttribute('mimeType') || '').toLowerCase();
        const contentType = (set.getAttribute('contentType') || '').toLowerCase();
        if (mime.startsWith('audio/') || contentType === 'audio') {
          const reps = Array.from(set.querySelectorAll('Representation'));
          reps.sort((a, b) => Number(b.getAttribute('bandwidth') || 0) - Number(a.getAttribute('bandwidth') || 0));
          for (const rep of reps) {
            const baseUrl = rep.querySelector('BaseURL')?.textContent?.trim();
            if (baseUrl && baseUrl.startsWith('http')) {
              return baseUrl;
            }
          }
        }
      }
    } catch (_) {
      // ignore XML parse error
    }
    return null;
  }

  function extractInstagramMediaFromJson(node, visited = new WeakSet()) {
    if (!node || typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        extractInstagramMediaFromJson(node[i], visited);
      }
      return;
    }

    const code = node.code || node.shortcode;
    const pk = node.pk || node.id;
    const videoVersions = Array.isArray(node.video_versions) ? node.video_versions : null;
    const directVideoUrl = typeof node.video_url === 'string' ? node.video_url : null;

    if ((code || pk) && (videoVersions?.length || directVideoUrl)) {
      const variants = [];
      const seenUrls = new Set();

      if (videoVersions) {
        for (const v of videoVersions) {
          if (v && v.url && !seenUrls.has(v.url)) {
            seenUrls.add(v.url);
            variants.push({
              url: v.url,
              width: Number(v.width || 0),
              height: Number(v.height || 0),
              ext: 'mp4'
            });
          }
        }
      }
      if (directVideoUrl && !seenUrls.has(directVideoUrl)) {
        seenUrls.add(directVideoUrl);
        variants.push({
          url: directVideoUrl,
          width: Number(node.dimensions?.width || node.original_width || 0),
          height: Number(node.dimensions?.height || node.original_height || 0),
          ext: 'mp4'
        });
      }

      variants.sort((a, b) => (b.height - a.height) || (b.width - a.width));

      const username = node.user?.username || node.owner?.username || '';
      const caption =
        node.caption?.text ||
        node.edge_media_to_caption?.edges?.[0]?.node?.text ||
        '';
      const cleanCaption = caption.replace(/\s+/g, ' ').trim();
      const title = cleanCaption
        ? (username ? `${username} - ${cleanCaption}` : cleanCaption)
        : (username ? `instagram_${username}_${code || pk}` : `instagram_${code || pk}`);

      const audioUrl = extractDashAudioUrl(node.video_dash_manifest);
      const entry = {
        code: code ? String(code) : null,
        pk: pk ? String(pk) : null,
        title: title.slice(0, 110),
        author: username,
        variants,
        audioUrl
      };

      if (code) instagramCache.set(String(code), entry);
      if (pk) instagramCache.set(String(pk), entry);
    }

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const val = node[keys[i]];
      if (val && typeof val === 'object') {
        extractInstagramMediaFromJson(val, visited);
      }
    }
  }

  function inspectJsonPayload(urlStr, text) {
    if (!text || text.length < 20) return;
    const host = window.location.hostname;
    try {
      const isTwitter = host.includes('twitter.com') || host.includes('x.com');
      const isInstagram = host.includes('instagram.com');
      if (isTwitter && (urlStr.includes('/graphql/') || urlStr.includes('/i/api/') || text.includes('video_info'))) {
        if (!text.includes('video_info')) return;
        const json = JSON.parse(text);
        extractTwitterMediaFromJson(json);
      } else if (
        isInstagram &&
        (urlStr.includes('/graphql') || urlStr.includes('/api/v1/') || text.includes('video_versions') || text.includes('video_url'))
      ) {
        if (!text.includes('video_versions') && !text.includes('video_url')) return;
        const json = JSON.parse(text);
        extractInstagramMediaFromJson(json);
      }
    } catch (_) {
      // Not valid JSON or partial response
    }
  }

  // Non-invasive fetch hook
  const host = window.location.hostname;
  if (host.includes('twitter.com') || host.includes('x.com') || host.includes('instagram.com')) {
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (...args) {
        const urlStr = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
        const promise = origFetch.apply(this, args);
        promise
          .then((response) => {
            if (!response || !response.ok) return;
            const ct = response.headers?.get('content-type') || '';
            if (ct.includes('json') || ct.includes('javascript') || urlStr.includes('graphql')) {
              response
                .clone()
                .text()
                .then((txt) => inspectJsonPayload(urlStr, txt))
                .catch(() => {});
            }
          })
          .catch(() => {});
        return promise;
      };
    }

    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__vpUrl = typeof url === 'string' ? url : String(url || '');
      return origOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...args) {
      this.addEventListener('load', function () {
        try {
          if (this.responseType === '' || this.responseType === 'text') {
            inspectJsonPayload(this.__vpUrl || '', this.responseText);
          }
        } catch (_) {}
      });
      return origSend.apply(this, args);
    };
  }

  function scanInstagramDomScripts() {
    try {
      const scripts = document.querySelectorAll('script[type="application/json"]');
      for (const s of scripts) {
        const text = s.textContent || '';
        if (text.includes('video_versions') || text.includes('video_url')) {
          try {
            extractInstagramMediaFromJson(JSON.parse(text));
          } catch (_) {}
        }
      }
    } catch (_) {}
  }

  function getYouTubeFormatsFromPage(requestedVideoId) {
    let playerResponse = null;
    try {
      const moviePlayer = document.getElementById('movie_player');
      if (moviePlayer && typeof moviePlayer.getPlayerResponse === 'function') {
        const resp = moviePlayer.getPlayerResponse();
        if (resp && (!requestedVideoId || resp?.videoDetails?.videoId === requestedVideoId)) {
          playerResponse = resp;
        }
      }
    } catch (_) {}

    if (!playerResponse) {
      try {
        const shortsPlayer = document.getElementById('shorts-player');
        if (shortsPlayer && typeof shortsPlayer.getPlayerResponse === 'function') {
          const resp = shortsPlayer.getPlayerResponse();
          if (resp && (!requestedVideoId || resp?.videoDetails?.videoId === requestedVideoId)) {
            playerResponse = resp;
          }
        }
      } catch (_) {}
    }

    if (!playerResponse && window.ytInitialPlayerResponse) {
      const resp = window.ytInitialPlayerResponse;
      if (!requestedVideoId || resp?.videoDetails?.videoId === requestedVideoId) {
        playerResponse = resp;
      }
    }

    if (!playerResponse || !playerResponse.streamingData) {
      return { ok: false, error: 'Não foi possível ler os streams do player. Inicie o servidor local para suporte completo ao YouTube.' };
    }

    const details = playerResponse.videoDetails || {};
    const title = details.title || document.title.replace(/\s*-\s*YouTube$/, '') || 'youtube_video';
    const streaming = playerResponse.streamingData;
    const muxedFormats = Array.isArray(streaming.formats) ? streaming.formats : [];
    const adaptiveFormats = Array.isArray(streaming.adaptiveFormats) ? streaming.adaptiveFormats : [];

    const videoQualities = [];
    const seenVideoKeys = new Set();

    // Progressive formats (video + audio together)
    for (const f of muxedFormats) {
      if (!f.url) continue;
      const height = Number(f.height || 0);
      const mime = (f.mimeType || '').split(';')[0];
      const ext = mime.includes('webm') ? 'webm' : 'mp4';
      const key = `mux-${height}-${ext}`;
      if (seenVideoKeys.has(key)) continue;
      seenVideoKeys.add(key);
      videoQualities.push({
        id: String(f.itag || key),
        url: f.url,
        height,
        width: Number(f.width || 0),
        fps: Number(f.fps || 30),
        label: f.qualityLabel || (height ? `${height}p` : 'Padrão'),
        ext,
        filesize: Number(f.contentLength || 0) || null,
        hasAudio: true,
        direct: true
      });
    }

    // Audio-only adaptive streams
    const audioOptions = [];
    const seenAudio = new Set();
    for (const f of adaptiveFormats) {
      if (!f.url) continue;
      const mime = (f.mimeType || '').toLowerCase();
      if (!mime.startsWith('audio/')) continue;
      const ext = mime.includes('mp4') ? 'm4a' : (mime.includes('webm') ? 'webm' : 'audio');
      const bitrate = Math.round((Number(f.averageBitrate || f.bitrate || 0)) / 1000);
      const key = `${ext}-${bitrate}`;
      if (seenAudio.has(key)) continue;
      seenAudio.add(key);
      audioOptions.push({
        id: String(f.itag || key),
        url: f.url,
        ext,
        bitrate,
        label: ext === 'm4a'
          ? `Áudio M4A${bitrate ? ` (${bitrate} kbps)` : ''}`
          : `Áudio WebM/Opus${bitrate ? ` (${bitrate} kbps)` : ''}`,
        filesize: Number(f.contentLength || 0) || null,
        direct: true
      });
    }

    audioOptions.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    videoQualities.sort((a, b) => (b.height || 0) - (a.height || 0));

    return {
      ok: true,
      data: {
        title,
        uploader: details.author || '',
        platform: 'youtube',
        videoQualities,
        audioOptions: audioOptions.slice(0, 3),
        note: 'Modo Navegador: o YouTube restringe resoluções HD (720p/1080p/4K) e conversão MP3. Inicie o servidor local para liberar todas as qualidades com áudio.'
      }
    };
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.channel !== CHANNEL || msg.direction !== 'to-page') return;

    const reply = (payload) => {
      window.postMessage(
        {
          channel: CHANNEL,
          direction: 'to-content',
          requestId: msg.requestId,
          ...payload
        },
        '*'
      );
    };

    if (msg.type === 'REQUEST_YT_FORMATS') {
      reply(getYouTubeFormatsFromPage(msg.videoId));
    } else if (msg.type === 'REQUEST_TWITTER_MEDIA') {
      const entry = twitterCache.get(String(msg.tweetId || '')) || null;
      reply({ ok: Boolean(entry), data: entry });
    } else if (msg.type === 'REQUEST_IG_MEDIA') {
      if (!instagramCache.has(String(msg.shortcode || ''))) {
        scanInstagramDomScripts();
      }
      let entry = msg.shortcode ? instagramCache.get(String(msg.shortcode)) : null;
      if (!entry && instagramCache.size === 1) {
        entry = Array.from(instagramCache.values())[0];
      }
      reply({ ok: Boolean(entry), data: entry });
    }
  });
})();
