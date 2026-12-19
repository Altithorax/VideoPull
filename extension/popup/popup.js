'use strict';

const $ = (id) => document.getElementById(id);

function sendMsg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(res || { ok: false });
      }
    });
  });
}

function detectPlatform(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const h = parsed.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1') return null;
    if (h.includes('youtube.com') || h.includes('youtu.be')) return 'YouTube';
    if (h.includes('instagram.com')) return 'Instagram';
    if (h.includes('twitter.com') || h === 'x.com' || h.endsWith('.x.com')) return 'Twitter / X';
    if (h.includes('reddit.com') || h.includes('redd.it')) return 'Reddit';
    return 'Web';
  } catch (_) {}
  return null;
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!n || n <= 0) return '';
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

async function checkServer(serverUrl) {
  const dot = $('statusDot');
  const title = $('statusTitle');
  const sub = $('statusSub');
  const help = $('offlineHelp');

  dot.className = 'dot checking';
  title.textContent = 'Verificando servidor local...';

  const res = await sendMsg({ action: 'CHECK_SERVER', serverUrl });
  if (res.online) {
    dot.className = 'dot online';
    title.textContent = 'Servidor local conectado';
    const parts = [];
    if (res.ytDlp) parts.push(`yt-dlp ${res.ytDlp}`);
    if (res.ffmpeg) parts.push('ffmpeg OK');
    sub.textContent = parts.join(' · ') || res.serverUrl;
    help.classList.add('hidden');
  } else {
    dot.className = 'dot offline';
    title.textContent = 'Servidor local offline (Modo Navegador)';
    sub.textContent = 'YouTube HD e MP3 requerem o servidor local';
    help.classList.remove('hidden');
  }
}

async function loadSettings() {
  const res = await sendMsg({ action: 'GET_SETTINGS' });
  if (res.ok && res.settings) {
    $('modeSelect').value = res.settings.mode || 'auto';
    $('audioFormatSelect').value = res.settings.audioFormat || 'mp3';
    $('cookiesSelect').value = res.settings.cookiesBrowser || 'none';
    $('serverUrlInput').value = res.settings.serverUrl || 'http://127.0.0.1:17890';
    await checkServer(res.settings.serverUrl);
  } else {
    await checkServer();
  }
}

async function setupCurrentTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs?.[0];
  const platform = detectPlatform(tab?.url);
  if (!platform) return;

  $('quickTabCard').classList.remove('hidden');
  $('tabPlatform').textContent = platform;

  $('analyzeTabBtn').addEventListener('click', async () => {
    const box = $('quickResults');
    box.classList.remove('hidden');
    box.innerHTML = '<div class="quick-msg">Buscando qualidades disponíveis...</div>';

    const res = await sendMsg({ action: 'FETCH_FORMATS', url: tab.url, platform: platform.toLowerCase() });
    if (!res.ok || !res.data) {
      box.innerHTML = `<div class="quick-msg">${res.error || 'Inicie o servidor local ou clique no botão Baixar diretamente no vídeo.'}</div>`;
      return;
    }

    const { title, videoQualities = [], audioOptions = [] } = res.data;
    box.innerHTML = '';

    const trigger = async (type, opt) => {
      box.innerHTML = `<div class="quick-msg">Preparando download (${opt.label})...</div>`;
      const start = await sendMsg({
        action: 'START_SERVER_DOWNLOAD',
        payload: {
          url: tab.url,
          type,
          height: opt.height || null,
          formatId: opt.formatId || opt.id || null,
          audioFormat: opt.audioFormat || opt.ext || 'mp3',
          title
        }
      });
      if (!start.ok) {
        box.innerHTML = `<div class="quick-msg">Erro: ${start.error}</div>`;
        return;
      }
      const poll = async () => {
        const st = await sendMsg({ action: 'POLL_JOB', jobId: start.jobId });
        if (!st.ok) {
          box.innerHTML = `<div class="quick-msg">Erro: ${st.error}</div>`;
          return;
        }
        if (st.status === 'ready') {
          box.innerHTML = '<div class="quick-msg" style="color:#6ee7b7">Download iniciado no Chrome!</div>';
          return;
        }
        if (st.status === 'error') {
          box.innerHTML = `<div class="quick-msg" style="color:#fca5a5">${st.error}</div>`;
          return;
        }
        box.innerHTML = `<div class="quick-msg">${st.message || 'Processando...'} (${Math.round(st.progress || 0)}%)</div>`;
        setTimeout(poll, 600);
      };
      setTimeout(poll, 450);
    };

    for (const v of videoQualities) {
      const btn = document.createElement('button');
      btn.className = 'quick-opt';
      const sz = formatBytes(v.filesize);
      btn.innerHTML = `<span>🎬 ${v.label} (${(v.ext || 'mp4').toUpperCase()})</span><span>${sz}</span>`;
      btn.addEventListener('click', () => trigger('video', v));
      box.appendChild(btn);
    }

    for (const a of audioOptions) {
      const btn = document.createElement('button');
      btn.className = 'quick-opt audio';
      const sz = formatBytes(a.filesize);
      btn.innerHTML = `<span>🎵 ${a.label}</span><span>${sz}</span>`;
      btn.addEventListener('click', () => trigger('audio', a));
      box.appendChild(btn);
    }
  });
}

$('saveBtn').addEventListener('click', async () => {
  const settings = {
    mode: $('modeSelect').value,
    audioFormat: $('audioFormatSelect').value,
    cookiesBrowser: $('cookiesSelect').value,
    serverUrl: $('serverUrlInput').value.trim() || 'http://127.0.0.1:17890'
  };
  await sendMsg({ action: 'SAVE_SETTINGS', settings });
  const fb = $('saveFeedback');
  fb.textContent = 'Configurações salvas!';
  fb.classList.remove('hidden');
  setTimeout(() => fb.classList.add('hidden'), 2200);
  await checkServer(settings.serverUrl);
});

$('refreshBtn').addEventListener('click', () => {
  checkServer($('serverUrlInput').value.trim());
});

$('copyCmdBtn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText('./server/start.sh');
    $('copyCmdBtn').textContent = 'Copiado!';
    setTimeout(() => ($('copyCmdBtn').textContent = 'Copiar'), 1500);
  } catch (_) {}
});

loadSettings();
setupCurrentTab();
