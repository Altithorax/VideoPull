'use strict';

const DEFAULT_SETTINGS = {
  serverUrl: 'http://127.0.0.1:17890',
  mode: 'auto', // 'auto' | 'server' | 'browser'
  audioFormat: 'mp3', // 'mp3' | 'm4a' | 'opus' | 'wav'
  cookiesBrowser: 'none' // 'none' | 'chrome' | 'chromium' | 'brave' | 'firefox'
};

async function getSettings() {
  const stored = await chrome.storage.local.get('videopullSettings');
  return { ...DEFAULT_SETTINGS, ...(stored.videopullSettings || {}) };
}

async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...partial };
  if (next.serverUrl) {
    next.serverUrl = next.serverUrl.trim().replace(/\/+$/, '');
  }
  await chrome.storage.local.set({ videopullSettings: next });
  return next;
}

function sanitizeFilename(name, fallbackExt = 'mp4') {
  const cleaned = String(name || 'video')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const base = cleaned || 'video';
  if (/\.[a-z0-9]{2,5}$/i.test(base)) {
    return base;
  }
  return `${base}.${fallbackExt}`;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function checkServerHealth(customUrl) {
  const settings = await getSettings();
  const baseUrl = (customUrl || settings.serverUrl).replace(/\/+$/, '');
  try {
    const res = await fetchWithTimeout(`${baseUrl}/health`, { method: 'GET' }, 1800);
    if (!res.ok) {
      return { online: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    return {
      online: Boolean(data.ok),
      ytDlp: data.yt_dlp || null,
      ffmpeg: Boolean(data.ffmpeg),
      serverUrl: baseUrl
    };
  } catch (err) {
    return { online: false, error: err?.name === 'AbortError' ? 'timeout' : String(err) };
  }
}

async function fetchFormatsFromServer(url, referer) {
  const settings = await getSettings();
  if (settings.mode === 'browser') {
    return { ok: false, serverDisabled: true };
  }

  const baseUrl = settings.serverUrl;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/formats`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url,
          referer: referer || null,
          cookiesBrowser: settings.cookiesBrowser
        })
      },
      40000
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        serverOnline: true,
        error: data.error || `Erro do servidor (HTTP ${res.status})`
      };
    }
    return { ok: true, source: 'server', data, settings };
  } catch (err) {
    return {
      ok: false,
      serverOffline: true,
      error: err?.name === 'AbortError' ? 'Tempo esgotado ao consultar o servidor local.' : 'Servidor local indisponível.'
    };
  }
}

async function startServerDownload(payload) {
  const settings = await getSettings();
  const baseUrl = settings.serverUrl;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/prepare`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: payload.url,
          type: payload.type, // 'video' | 'audio'
          height: payload.height || null,
          formatId: payload.formatId || null,
          audioFormat: payload.audioFormat || settings.audioFormat || 'mp3',
          referer: payload.referer || null,
          cookiesBrowser: settings.cookiesBrowser
        })
      },
      10000
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Erro ao iniciar download (HTTP ${res.status})` };
    }
    return { ok: true, jobId: data.jobId };
  } catch (err) {
    return { ok: false, error: 'Não foi possível conectar ao servidor local.' };
  }
}

async function pollServerJob(jobId) {
  const settings = await getSettings();
  const baseUrl = settings.serverUrl;
  try {
    const res = await fetchWithTimeout(`${baseUrl}/api/job/${encodeURIComponent(jobId)}`, { method: 'GET' }, 5000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }

    if (data.status === 'ready' && data.fileUrl) {
      const fullFileUrl = data.fileUrl.startsWith('http') ? data.fileUrl : `${baseUrl}${data.fileUrl}`;
      const filename = sanitizeFilename(data.filename || 'video', data.ext || 'mp4');
      try {
        const downloadId = await chrome.downloads.download({
          url: fullFileUrl,
          filename,
          saveAs: false
        });
        return { ok: true, ...data, downloadId };
      } catch (dlErr) {
        return { ok: false, error: `Falha ao salvar arquivo no Chrome: ${dlErr.message || dlErr}` };
      }
    }

    return { ok: true, ...data };
  } catch (err) {
    return { ok: false, error: 'Conexão perdida com o servidor local.' };
  }
}

async function triggerBrowserDownload({ url, filename, ext }) {
  if (!url) {
    return { ok: false, error: 'URL de mídia inválida.' };
  }
  try {
    const safeName = sanitizeFilename(filename || 'video', ext || 'mp4');
    const downloadId = await chrome.downloads.download({
      url,
      filename: safeName,
      saveAs: false
    });
    return { ok: true, downloadId };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.action) return false;

  (async () => {
    switch (message.action) {
      case 'GET_SETTINGS': {
        const settings = await getSettings();
        sendResponse({ ok: true, settings });
        break;
      }
      case 'SAVE_SETTINGS': {
        const settings = await saveSettings(message.settings || {});
        sendResponse({ ok: true, settings });
        break;
      }
      case 'CHECK_SERVER': {
        const health = await checkServerHealth(message.serverUrl);
        sendResponse({ ok: true, ...health });
        break;
      }
      case 'FETCH_FORMATS': {
        const result = await fetchFormatsFromServer(message.url, message.referer);
        sendResponse(result);
        break;
      }
      case 'START_SERVER_DOWNLOAD': {
        const result = await startServerDownload(message.payload || {});
        sendResponse(result);
        break;
      }
      case 'POLL_JOB': {
        const result = await pollServerJob(message.jobId);
        sendResponse(result);
        break;
      }
      case 'TRIGGER_BROWSER_DOWNLOAD': {
        const result = await triggerBrowserDownload(message.payload || {});
        sendResponse(result);
        break;
      }
      default:
        sendResponse({ ok: false, error: `Ação desconhecida: ${message.action}` });
    }
  })();

  return true;
});
