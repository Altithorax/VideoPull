# VideoPull — Extensão Chrome para YouTube, Instagram, Twitter/X, Reddit e Web

Extensão para Google Chrome (Manifest V3) que adiciona um botão **Baixar** diretamente nos vídeos do **YouTube** (vídeos normais e Shorts), **Instagram** (feed, Reels e posts), **Twitter / X**, **Reddit** e outros sites da web com players de vídeo HTML5. Ao clicar, abre um menu flutuante com as qualidades de vídeo disponíveis e opções para baixar **somente o áudio** (`MP3`, `M4A`, `OPUS`).

## Estrutura do Projeto

- `extension/` — Extensão do Google Chrome (Manifest V3), pronta para carregar sem etapa de build.
- `server/` — Servidor local companion em Python (sem dependências externas de pip) usando `yt-dlp` e `ffmpeg` para suportar todas as resoluções HD/4K com áudio combinado e extração de áudio em MP3/M4A/OPUS.

## Como instalar (ou atualizar) no Google Chrome

1. Abra o Google Chrome e acesse `chrome://extensions/`.
2. Ative o **Modo do desenvolvedor** no canto superior direito.
3. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta `extension/` (se já estiver instalada, clique no ícone de **Recarregar** na extensão).

## Como iniciar o servidor local (recomendado)

O servidor local permite baixar **qualquer resolução (incluindo 1080p, 2K e 4K com áudio)** nos sites suportados pelo `yt-dlp`, além de converter e baixar **somente o áudio em MP3, M4A ou OPUS**.

No terminal, execute:

```bash
./server/start.sh
```

O servidor inicia em `http://127.0.0.1:17890` (apenas acesso local, com proteção contra endereços internos/privados). Clique no ícone do **VideoPull** na barra do Chrome para confirmar o status **Servidor local conectado**.

> **Modo Navegador (fallback):** Se o servidor local estiver desligado, a extensão continua funcionando em modo navegador para streams diretos detectados na página.

## Como usar

- **YouTube**: clique no botão **Baixar** na barra de ações abaixo do vídeo (ou na coluna lateral em Shorts).
- **Instagram**: clique no botão **Baixar** exibido no canto superior direito de qualquer vídeo ou Reel.
- **Twitter / X**: clique no ícone de download na barra de ações de qualquer tweet com vídeo.
- **Reddit**: clique no botão **Baixar** no canto superior direito dos vídeos (ou em `baixar vídeo/áudio` no Old Reddit).
- **Outros sites da web**: o botão **Baixar** aparece automaticamente no canto superior direito dos players de vídeo detectados na página (e você também pode usar o botão **Carregar qualidades desta página** no popup da extensão).
- **Menu do botão**: escolha a resolução de vídeo desejada (ex.: `1080p`, `720p`, `480p`, `360p`) ou clique em uma opção na seção **Somente Áudio** (`MP3`, `M4A`, `OPUS`).

## Vídeos que exigem login

Se algum post ou vídeo exigir autenticação, clique no ícone da extensão na barra do Chrome, selecione seu navegador em **Cookies do navegador** e salve.
