(() => {
  'use strict';

  if (window.VideoPullUI) return;

  const CHANNEL = 'VIDEOPULL_BRIDGE';
  let shadowRoot = null;
  let menuEl = null;
  let toastContainer = null;
  let currentAnchor = null;
  let outsideClickHandler = null;
  let keydownHandler = null;

  const DOWNLOAD_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 3v12"/>
      <path d="M7 11l5 5 5-5"/>
      <path d="M5 20h14"/>
    </svg>
  `;

  const MUSIC_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M9 18V5l12-2v13"/>
      <circle cx="6" cy="18" r="3"/>
      <circle cx="18" cy="16" r="3"/>
    </svg>
  `;

  const VIDEO_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="2" y="4" width="20" height="16" rx="3"/>
      <polygon points="10 9 16 12 10 15 10 9" fill="currentColor" stroke="none"/>
    </svg>
  `;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!n || !Number.isFinite(n) || n <= 0) return '';
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function getQualityBadge(height) {
    if (height >= 2160) return { text: '4K', cls: 'badge-4k' };
    if (height >= 1440) return { text: '2K', cls: 'badge-2k' };
    if (height >= 720) return { text: 'HD', cls: 'badge-hd' };
    return { text: 'SD', cls: 'badge-sd' };
  }

  function ensureShadowHost() {
    if (shadowRoot && document.getElementById('videopull-shadow-host')) {
      return shadowRoot;
    }
    const host = document.createElement('div');
    host.id = 'videopull-shadow-host';
    host.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
    document.documentElement.appendChild(host);

    shadowRoot = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      * {
        box-sizing: border-box;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      }

      .vp-menu {
        position: fixed;
        pointer-events: auto;
        width: 316px;
        max-width: calc(100vw - 24px);
        max-height: min(500px, calc(100vh - 24px));
        display: flex;
        flex-direction: column;
        background: #14161f;
        color: #f4f5f9;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 14px;
        box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
        overflow: hidden;
        animation: vpFadeIn 0.14s ease-out;
        z-index: 2147483647;
      }

      @keyframes vpFadeIn {
        from { opacity: 0; transform: translateY(-4px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }

      .vp-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 10px;
        padding: 13px 14px 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: linear-gradient(135deg, rgba(79, 70, 229, 0.18), rgba(225, 48, 108, 0.1));
      }

      .vp-header-main {
        min-width: 0;
        flex: 1;
      }

      .vp-top-row {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-bottom: 4px;
      }

      .vp-brand {
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.3px;
        color: #c7d2fe;
      }

      .vp-mode-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 10.5px;
        font-weight: 600;
        padding: 2px 7px;
        border-radius: 999px;
      }

      .vp-mode-server {
        background: rgba(16, 185, 129, 0.16);
        color: #6ee7b7;
      }

      .vp-mode-browser {
        background: rgba(245, 158, 11, 0.16);
        color: #fcd34d;
      }

      .vp-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: currentColor;
      }

      .vp-title {
        font-size: 13px;
        font-weight: 600;
        color: #ffffff;
        line-height: 1.3;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: break-word;
      }

      .vp-close {
        width: 26px;
        height: 26px;
        border: none;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.07);
        color: #9ca3af;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .vp-close:hover {
        background: rgba(255, 255, 255, 0.15);
        color: #ffffff;
      }

      .vp-body {
        overflow-y: auto;
        padding: 10px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      .vp-body::-webkit-scrollbar {
        width: 6px;
      }

      .vp-body::-webkit-scrollbar-thumb {
        background: rgba(255, 255, 255, 0.18);
        border-radius: 3px;
      }

      .vp-section-title {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.6px;
        color: #9ca3af;
        padding: 2px 4px;
      }

      .vp-section-title svg {
        width: 14px;
        height: 14px;
        color: #818cf8;
      }

      .vp-section-title.audio svg {
        color: #f472b6;
      }

      .vp-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }

      .vp-option {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        width: 100%;
        padding: 9px 11px;
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.035);
        color: #f3f4f6;
        text-align: left;
        cursor: pointer;
        transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
      }

      .vp-option:hover {
        background: rgba(99, 102, 241, 0.18);
        border-color: rgba(129, 140, 248, 0.55);
      }

      .vp-option.audio-opt:hover {
        background: rgba(236, 72, 153, 0.18);
        border-color: rgba(244, 114, 182, 0.55);
      }

      .vp-option:active {
        transform: scale(0.985);
      }

      .vp-opt-left {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }

      .vp-opt-label {
        font-size: 13.5px;
        font-weight: 600;
        color: #ffffff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .vp-opt-sub {
        font-size: 11px;
        color: #9ca3af;
        margin-top: 1px;
      }

      .vp-opt-right {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      .vp-size {
        font-size: 11.5px;
        color: #a5b4fc;
        font-weight: 500;
      }

      .vp-badge {
        font-size: 10px;
        font-weight: 700;
        padding: 2px 5px;
        border-radius: 5px;
        letter-spacing: 0.3px;
      }

      .badge-4k { background: rgba(245, 158, 11, 0.25); color: #fcd34d; }
      .badge-2k { background: rgba(168, 85, 247, 0.25); color: #d8b4fe; }
      .badge-hd { background: rgba(59, 130, 246, 0.25); color: #93c5fd; }
      .badge-sd { background: rgba(156, 163, 175, 0.2); color: #d1d5db; }
      .badge-audio { background: rgba(236, 72, 153, 0.22); color: #f9a8d4; }

      .vp-dl-icon {
        width: 16px;
        height: 16px;
        color: #9ca3af;
      }

      .vp-option:hover .vp-dl-icon {
        color: #ffffff;
      }

      .vp-loading {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 26px 14px;
        gap: 10px;
        color: #cbd5e1;
        font-size: 13px;
        text-align: center;
      }

      .vp-spinner {
        width: 26px;
        height: 26px;
        border: 3px solid rgba(129, 140, 248, 0.25);
        border-top-color: #818cf8;
        border-radius: 50%;
        animation: vpSpin 0.75s linear infinite;
      }

      @keyframes vpSpin {
        to { transform: rotate(360deg); }
      }

      .vp-note {
        font-size: 11.5px;
        line-height: 1.4;
        color: #fde68a;
        background: rgba(245, 158, 11, 0.1);
        border: 1px solid rgba(245, 158, 11, 0.24);
        border-radius: 9px;
        padding: 8px 10px;
      }

      .vp-error {
        font-size: 12.5px;
        line-height: 1.45;
        color: #fecaca;
        background: rgba(239, 68, 68, 0.12);
        border: 1px solid rgba(239, 68, 68, 0.3);
        border-radius: 10px;
        padding: 10px 12px;
      }

      .vp-retry-btn {
        margin-top: 8px;
        padding: 6px 12px;
        border: none;
        border-radius: 7px;
        background: #4f46e5;
        color: #ffffff;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }

      .vp-retry-btn:hover {
        background: #6366f1;
      }

      /* Floating progress toasts */
      .vp-toast-stack {
        position: fixed;
        right: 18px;
        bottom: 18px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        pointer-events: none;
        z-index: 2147483647;
      }

      .vp-toast {
        pointer-events: auto;
        width: 300px;
        padding: 12px 14px;
        background: #14161f;
        color: #f8fafc;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 12px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
        animation: vpFadeIn 0.15s ease-out;
      }

      .vp-toast-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 6px;
      }

      .vp-toast-title {
        font-size: 12.5px;
        font-weight: 600;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .vp-toast-status {
        font-size: 11.5px;
        color: #94a3b8;
        margin-bottom: 6px;
      }

      .vp-progress-track {
        width: 100%;
        height: 5px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.1);
        overflow: hidden;
      }

      .vp-progress-bar {
        height: 100%;
        width: 10%;
        border-radius: 999px;
        background: linear-gradient(90deg, #6366f1, #ec4899);
        transition: width 0.25s ease;
      }

      .vp-toast.success .vp-progress-bar {
        background: #10b981;
      }

      .vp-toast.error .vp-progress-bar {
        background: #ef4444;
      }
    `;
    shadowRoot.appendChild(style);

    toastContainer = document.createElement('div');
    toastContainer.className = 'vp-toast-stack';
    shadowRoot.appendChild(toastContainer);

    return shadowRoot;
  }

  function createToast(title, initialStatus) {
    ensureShadowHost();
    const el = document.createElement('div');
    el.className = 'vp-toast';
    el.innerHTML = `
      <div class="vp-toast-head">
        <div class="vp-toast-title">${escapeHtml(title)}</div>
        <button class="vp-close" title="Fechar">&times;</button>
      </div>
      <div class="vp-toast-status">${escapeHtml(initialStatus)}</div>
      <div class="vp-progress-track"><div class="vp-progress-bar"></div></div>
    `;
    el.querySelector('.vp-close').addEventListener('click', () => el.remove());
    toastContainer.appendChild(el);

    const statusEl = el.querySelector('.vp-toast-status');
    const barEl = el.querySelector('.vp-progress-bar');

    return {
      update(statusText, percent, state) {
        if (statusText !== undefined) statusEl.textContent = statusText;
        if (typeof percent === 'number') {
          barEl.style.width = `${Math.max(4, Math.min(100, percent))}%`;
        }
        if (state) {
          el.classList.remove('success', 'error');
          el.classList.add(state);
        }
      },
      closeAfter(ms) {
        setTimeout(() => el.remove(), ms);
      }
    };
  }

  function closeMenu() {
    if (menuEl) {
      menuEl.remove();
      menuEl = null;
    }
    currentAnchor = null;
    if (outsideClickHandler) {
      document.removeEventListener('mousedown', outsideClickHandler, true);
      outsideClickHandler = null;
    }
    if (keydownHandler) {
      document.removeEventListener('keydown', keydownHandler, true);
      keydownHandler = null;
    }
  }

  function positionMenu(anchorEl) {
    if (!menuEl || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const menuWidth = 316;
    const estHeight = menuEl.offsetHeight || 360;
    const pad = 12;

    let left = rect.left;
    if (left + menuWidth > window.innerWidth - pad) {
      left = rect.right - menuWidth;
    }
    left = Math.max(pad, Math.min(left, window.innerWidth - menuWidth - pad));

    let top = rect.bottom + 8;
    if (top + estHeight > window.innerHeight - pad && rect.top - estHeight - 8 > pad) {
      top = rect.top - estHeight - 8;
    }
    top = Math.max(pad, Math.min(top, window.innerHeight - estHeight - pad));

    menuEl.style.left = `${Math.round(left)}px`;
    menuEl.style.top = `${Math.round(top)}px`;
  }

  function requestFromPageBridge(type, payload = {}, timeoutMs = 2000) {
    return new Promise((resolve) => {
      const requestId = `vp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      let settled = false;

      const onMsg = (event) => {
        if (event.source !== window) return;
        const data = event.data;
        if (!data || data.channel !== CHANNEL || data.direction !== 'to-content' || data.requestId !== requestId) {
          return;
        }
        settled = true;
        window.removeEventListener('message', onMsg);
        resolve(data);
      };

      window.addEventListener('message', onMsg);
      window.postMessage({ channel: CHANNEL, direction: 'to-page', requestId, type, ...payload }, '*');

      setTimeout(() => {
        if (!settled) {
          window.removeEventListener('message', onMsg);
          resolve({ ok: false, error: 'Tempo esgotado ao inspecionar a página.' });
        }
      }, timeoutMs);
    });
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { ok: false, error: 'Sem resposta da extensão.' });
          }
        });
      } catch (err) {
        resolve({ ok: false, error: String(err) });
      }
    });
  }

  async function runServerDownload(url, option, title, referer) {
    const label = option.type === 'audio' ? `Áudio ${option.audioFormat?.toUpperCase() || 'MP3'}` : option.label;
    const toast = createToast(`${title || 'Vídeo'} (${label})`, 'Iniciando no servidor local...');
    toast.update(undefined, 8);

    const startRes = await sendRuntimeMessage({
      action: 'START_SERVER_DOWNLOAD',
      payload: {
        url,
        type: option.type,
        height: option.height || null,
        formatId: option.formatId || null,
        audioFormat: option.audioFormat || 'mp3',
        referer: referer || null,
        title
      }
    });

    if (!startRes.ok || !startRes.jobId) {
      toast.update(startRes.error || 'Falha ao iniciar download.', 100, 'error');
      toast.closeAfter(6000);
      return;
    }

    const jobId = startRes.jobId;
    const poll = async () => {
      const res = await sendRuntimeMessage({ action: 'POLL_JOB', jobId });
      if (!res.ok) {
        toast.update(res.error || 'Erro durante o download.', 100, 'error');
        toast.closeAfter(6000);
        return;
      }

      if (res.status === 'ready') {
        toast.update('Download iniciado no navegador!', 100, 'success');
        toast.closeAfter(4000);
        return;
      }

      if (res.status === 'error') {
        toast.update(res.error || 'Falha ao processar mídia.', 100, 'error');
        toast.closeAfter(7000);
        return;
      }

      const pct = typeof res.progress === 'number' ? res.progress : 15;
      toast.update(res.message || `Processando... ${Math.round(pct)}%`, pct);
      setTimeout(poll, 550);
    };

    setTimeout(poll, 450);
  }

  async function runDirectDownload(option, title) {
    const toast = createToast(`${title || 'Vídeo'} (${option.label})`, 'Enviando download para o Chrome...');
    toast.update(undefined, 55);

    const res = await sendRuntimeMessage({
      action: 'TRIGGER_BROWSER_DOWNLOAD',
      payload: {
        url: option.url,
        filename: `${title || 'video'}_${option.label}`.replace(/\s+/g, '_'),
        ext: option.ext || 'mp4'
      }
    });

    if (res.ok) {
      toast.update('Download iniciado!', 100, 'success');
      toast.closeAfter(3500);
    } else {
      toast.update(res.error || 'Falha ao iniciar download.', 100, 'error');
      toast.closeAfter(6000);
    }
  }

  function renderMenuContent({ mode, data, url, referer, error, onRetry }) {
    if (!menuEl) return;
    const title = data?.title || 'Selecionar qualidade';
    const modeLabel = mode === 'server' ? 'Servidor Local' : 'Modo Navegador';
    const modeCls = mode === 'server' ? 'vp-mode-server' : 'vp-mode-browser';

    let bodyHtml = '';
    if (error) {
      bodyHtml = `
        <div class="vp-error">
          <div>${escapeHtml(error)}</div>
          <button class="vp-retry-btn" data-action="retry">Tentar novamente</button>
        </div>
      `;
    } else {
      const videos = Array.isArray(data?.videoQualities) ? data.videoQualities : [];
      const audios = Array.isArray(data?.audioOptions) ? data.audioOptions : [];

      if (videos.length > 0) {
        bodyHtml += `
          <div>
            <div class="vp-section-title">${VIDEO_SVG}<span>Vídeo</span></div>
            <div class="vp-list">
              ${videos
                .map((v, idx) => {
                  const badge = getQualityBadge(v.height || 0);
                  const sizeText = formatBytes(v.filesize);
                  const subParts = [(v.ext || 'mp4').toUpperCase()];
                  if (v.fps && v.fps > 35) subParts.push(`${Math.round(v.fps)}fps`);
                  if (v.note) subParts.push(v.note);
                  return `
                    <button class="vp-option" data-kind="video" data-idx="${idx}">
                      <div class="vp-opt-left">
                        <span class="vp-badge ${badge.cls}">${badge.text}</span>
                        <div>
                          <div class="vp-opt-label">${escapeHtml(v.label || `${v.height}p`)}</div>
                          <div class="vp-opt-sub">${escapeHtml(subParts.join(' · '))}</div>
                        </div>
                      </div>
                      <div class="vp-opt-right">
                        ${sizeText ? `<span class="vp-size">${escapeHtml(sizeText)}</span>` : ''}
                        <span class="vp-dl-icon">${DOWNLOAD_SVG}</span>
                      </div>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        `;
      }

      if (audios.length > 0) {
        bodyHtml += `
          <div>
            <div class="vp-section-title audio">${MUSIC_SVG}<span>Somente Áudio</span></div>
            <div class="vp-list">
              ${audios
                .map((a, idx) => {
                  const sizeText = formatBytes(a.filesize);
                  const extBadge = (a.audioFormat || a.ext || 'MP3').toUpperCase();
                  return `
                    <button class="vp-option audio-opt" data-kind="audio" data-idx="${idx}">
                      <div class="vp-opt-left">
                        <span class="vp-badge badge-audio">${escapeHtml(extBadge)}</span>
                        <div>
                          <div class="vp-opt-label">${escapeHtml(a.label || `Áudio ${extBadge}`)}</div>
                          ${a.sub ? `<div class="vp-opt-sub">${escapeHtml(a.sub)}</div>` : ''}
                        </div>
                      </div>
                      <div class="vp-opt-right">
                        ${sizeText ? `<span class="vp-size">${escapeHtml(sizeText)}</span>` : ''}
                        <span class="vp-dl-icon">${DOWNLOAD_SVG}</span>
                      </div>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        `;
      }

      if (videos.length === 0 && audios.length === 0) {
        bodyHtml += `
          <div class="vp-error">
            Nenhuma qualidade direta foi encontrada nesta página. Inicie o servidor local (<code>./server/start.sh</code>) para baixar vídeos protegidos ou em HD.
          </div>
        `;
      }

      if (data?.note) {
        bodyHtml += `<div class="vp-note">${escapeHtml(data.note)}</div>`;
      }
    }

    menuEl.innerHTML = `
      <div class="vp-header">
        <div class="vp-header-main">
          <div class="vp-top-row">
            <span class="vp-brand">VideoPull</span>
            ${mode ? `<span class="vp-mode-pill ${modeCls}"><span class="vp-dot"></span>${modeLabel}</span>` : ''}
          </div>
          <div class="vp-title" title="${escapeHtml(title)}">${escapeHtml(title)}</div>
        </div>
        <button class="vp-close" data-action="close" title="Fechar">&times;</button>
      </div>
      <div class="vp-body">${bodyHtml}</div>
    `;

    menuEl.querySelector('[data-action="close"]')?.addEventListener('click', closeMenu);
    menuEl.querySelector('[data-action="retry"]')?.addEventListener('click', () => {
      if (typeof onRetry === 'function') onRetry();
    });

    menuEl.querySelectorAll('.vp-option').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.kind;
        const idx = Number(btn.dataset.idx);
        const list = kind === 'audio' ? data.audioOptions : data.videoQualities;
        const opt = list?.[idx];
        if (!opt) return;
        closeMenu();

        if (opt.direct && opt.url) {
          runDirectDownload(opt, data.title);
        } else {
          runServerDownload(
            url,
            {
              type: kind === 'audio' ? 'audio' : 'video',
              height: opt.height,
              formatId: opt.formatId || opt.id,
              audioFormat: opt.audioFormat || opt.ext || 'mp3',
              label: opt.label
            },
            data.title,
            referer
          );
        }
      });
    });

    if (currentAnchor) {
      requestAnimationFrame(() => positionMenu(currentAnchor));
    }
  }

  async function openMenu({ anchorEl, url, referer, platform, getBrowserFallback }) {
    if (menuEl && currentAnchor === anchorEl) {
      closeMenu();
      return;
    }

    closeMenu();
    ensureShadowHost();
    currentAnchor = anchorEl;

    menuEl = document.createElement('div');
    menuEl.className = 'vp-menu';
    menuEl.innerHTML = `
      <div class="vp-header">
        <div class="vp-header-main">
          <div class="vp-top-row"><span class="vp-brand">VideoPull</span></div>
          <div class="vp-title">Analisando vídeo...</div>
        </div>
        <button class="vp-close" data-action="close" title="Fechar">&times;</button>
      </div>
      <div class="vp-body">
        <div class="vp-loading">
          <div class="vp-spinner"></div>
          <div>Buscando qualidades disponíveis...</div>
        </div>
      </div>
    `;
    shadowRoot.appendChild(menuEl);
    menuEl.querySelector('[data-action="close"]')?.addEventListener('click', closeMenu);
    positionMenu(anchorEl);

    outsideClickHandler = (e) => {
      const path = e.composedPath ? e.composedPath() : [];
      if (path.includes(menuEl) || path.includes(anchorEl)) return;
      closeMenu();
    };
    keydownHandler = (e) => {
      if (e.key === 'Escape') closeMenu();
    };
    document.addEventListener('mousedown', outsideClickHandler, true);
    document.addEventListener('keydown', keydownHandler, true);

    const load = async () => {
      const serverRes = await sendRuntimeMessage({
        action: 'FETCH_FORMATS',
        url,
        referer: referer || null,
        platform
      });

      if (!menuEl) return; // closed while loading

      if (serverRes.ok && serverRes.data) {
        renderMenuContent({ mode: 'server', data: serverRes.data, url, referer, onRetry: load });
        return;
      }

      // If local server is online and returned an actual extraction error, still allow fallback if available
      if (typeof getBrowserFallback === 'function') {
        try {
          const fallback = await getBrowserFallback();
          if (!menuEl) return;
          if (fallback && fallback.ok && fallback.data) {
            const note =
              fallback.data.note ||
              (serverRes.serverOffline
                ? 'Servidor local offline. Inicie ./server/start.sh para baixar todas as resoluções HD e converter áudio para MP3.'
                : null);
            renderMenuContent({
              mode: 'browser',
              data: { ...fallback.data, note },
              url,
              referer,
              onRetry: load
            });
            return;
          }
        } catch (_) {}
      }

      renderMenuContent({
        mode: serverRes.serverOffline ? 'browser' : 'server',
        data: { title: 'Não foi possível obter os formatos' },
        url,
        referer,
        error:
          serverRes.error ||
          'Servidor local offline e não foi possível extrair o vídeo diretamente do navegador. Inicie o servidor local com ./server/start.sh.',
        onRetry: load
      });
    };

    load();
  }

  window.VideoPullUI = {
    DOWNLOAD_SVG,
    openMenu,
    closeMenu,
    requestFromPageBridge,
    sendRuntimeMessage
  };
})();
