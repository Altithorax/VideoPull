#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Erro: python3 não encontrado." >&2
  exit 1
fi

if ! command -v yt-dlp >/dev/null 2>&1; then
  echo "Erro: yt-dlp não encontrado. Instale com: sudo apt install yt-dlp  (ou pip install yt-dlp)" >&2
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Aviso: ffmpeg não encontrado. Downloads HD (1080p/4K) e conversão MP3 podem falhar." >&2
fi

exec python3 "${SCRIPT_DIR}/server.py"
