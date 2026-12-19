#!/usr/bin/env python3
"""
VideoPull Local Companion Server
Zero external Python dependencies (uses Python 3 stdlib + yt-dlp + ffmpeg).
Binds strictly to 127.0.0.1 for security and validates public HTTP(S) targets.
"""

import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.parse
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PORT = int(os.environ.get("VIDEOPULL_PORT", "17890"))

BLOCKED_HOST_SUFFIXES = (
    ".local",
    ".localhost",
    ".internal",
    ".lan",
    ".home",
    ".arpa",
)
ALLOWED_AUDIO_FORMATS = {"mp3", "m4a", "opus", "wav"}
ALLOWED_COOKIES_BROWSERS = {"chrome", "chromium", "brave", "firefox"}

TEMP_ROOT = Path(tempfile.gettempdir()) / "videopull_jobs"
TEMP_ROOT.mkdir(parents=True, exist_ok=True)

FORMAT_CACHE: dict[tuple[str, str, str], tuple[float, dict]] = {}
FORMAT_CACHE_TTL = 300.0  # 5 minutes
CACHE_LOCK = threading.Lock()

JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.Lock()
JOB_TTL = 900.0  # 15 minutes


def get_tool_versions() -> dict:
    yt_dlp_path = shutil.which("yt-dlp")
    ffmpeg_path = shutil.which("ffmpeg")
    yt_ver = None
    if yt_dlp_path:
        try:
            out = subprocess.check_output([yt_dlp_path, "--version"], text=True, timeout=5)
            yt_ver = out.strip()
        except Exception:
            yt_ver = "unknown"
    return {
        "yt_dlp": yt_ver,
        "yt_dlp_path": yt_dlp_path,
        "ffmpeg": bool(ffmpeg_path),
    }


def _is_public_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    return (
        ip.is_global
        and not ip.is_private
        and not ip.is_loopback
        and not ip.is_link_local
        and not ip.is_multicast
        and not ip.is_reserved
        and not ip.is_unspecified
    )


def validate_url(url: str) -> tuple[bool, str]:
    if not url or not isinstance(url, str):
        return False, "URL ausente."
    cleaned = url.strip()
    if len(cleaned) > 4096:
        return False, "URL muito longa."
    try:
        parsed = urllib.parse.urlparse(cleaned)
    except Exception:
        return False, "URL inválida."
    if parsed.scheme not in ("http", "https"):
        return False, "Apenas URLs HTTP/HTTPS são suportadas."
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        return False, "Host inválido."

    if host == "localhost" or any(host.endswith(suf) for suf in BLOCKED_HOST_SUFFIXES):
        return False, "Hosts locais ou privados não são permitidos."

    # Check if host is an IP literal
    try:
        ipaddress.ip_address(host)
        if not _is_public_ip(host):
            return False, "Endereços IP privados ou locais não são permitidos."
        return True, cleaned
    except ValueError:
        pass

    # Require a public-style FQDN with at least one dot
    if "." not in host:
        return False, "Domínio inválido."

    # Resolve DNS when available to prevent SSRF to private networks
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
        for info in infos:
            addr = info[4][0]
            if not _is_public_ip(addr):
                return False, "Destino aponta para rede privada ou local."
    except socket.gaierror:
        # DNS may be unavailable in offline environments; static checks above still apply
        pass

    return True, cleaned


def detect_platform(url: str) -> str:
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if "youtube.com" in host or "youtu.be" in host:
        return "youtube"
    if "instagram.com" in host:
        return "instagram"
    if "twitter.com" in host or host == "x.com" or host.endswith(".x.com"):
        return "twitter"
    if "reddit.com" in host or "redd.it" in host:
        return "reddit"
    return "web"


def sanitize_filename(name: str, ext: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", name or "video")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()[:110] or "video"
    ext_clean = re.sub(r"[^a-zA-Z0-9]", "", ext or "mp4").lower() or "mp4"
    return f"{cleaned}.{ext_clean}"


def build_base_ytdlp_cmd(cookies_browser: str | None, referer: str | None = None) -> list[str]:
    yt_dlp = shutil.which("yt-dlp")
    if not yt_dlp:
        raise RuntimeError("yt-dlp não encontrado no PATH do sistema.")
    cmd = [yt_dlp, "--no-playlist", "--no-warnings"]
    if cookies_browser and cookies_browser in ALLOWED_COOKIES_BROWSERS:
        cmd.extend(["--cookies-from-browser", cookies_browser])
    if referer:
        ok_ref, clean_ref = validate_url(referer)
        if ok_ref:
            cmd.extend(["--referer", clean_ref])
    return cmd


def _infer_height(fmt: dict) -> int | None:
    h = fmt.get("height")
    if h:
        try:
            return int(h)
        except (TypeError, ValueError):
            pass
    for field in ("format_note", "resolution", "format_id", "format"):
        val = str(fmt.get(field) or "")
        m = re.search(r"\b(\d{3,4})p\b", val, re.IGNORECASE)
        if m:
            return int(m.group(1))
        m2 = re.search(r"\b\d{3,4}x(\d{3,4})\b", val, re.IGNORECASE)
        if m2:
            return int(m2.group(1))
    return None


def extract_formats_info(url: str, cookies_browser: str | None, referer: str | None = None) -> dict:
    cache_key = (url, cookies_browser or "none", referer or "")
    now = time.time()
    with CACHE_LOCK:
        cached = FORMAT_CACHE.get(cache_key)
        if cached and (now - cached[0]) < FORMAT_CACHE_TTL:
            return cached[1]

    cmd = build_base_ytdlp_cmd(cookies_browser, referer)
    cmd.extend(["--dump-single-json", "--", url])

    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        timeout=45,
        check=False,
    )
    if proc.returncode != 0:
        err_msg = (proc.stderr or proc.stdout or "").strip().splitlines()
        last_line = err_msg[-1] if err_msg else "Falha ao analisar o vídeo com yt-dlp."
        raise RuntimeError(last_line)

    info = json.loads(proc.stdout)

    # Handle multi-video pages / galleries where yt-dlp returns a playlist object
    if info.get("_type") == "playlist" and not info.get("formats"):
        entries = [e for e in (info.get("entries") or []) if isinstance(e, dict)]
        if entries:
            first = entries[0]
            if not first.get("title") and info.get("title"):
                first["title"] = info["title"]
            info = first

    formats = info.get("formats") or []
    title = info.get("title") or info.get("fulltitle") or f"{detect_platform(url)}_video"
    uploader = info.get("uploader") or info.get("channel") or ""
    duration = info.get("duration")

    # Find best audio stream size estimate
    best_audio_bytes = 0
    best_audio_abr = 0.0
    for f in formats:
        acodec = f.get("acodec")
        vcodec = f.get("vcodec")
        if vcodec == "none" and acodec and acodec != "none":
            sz = f.get("filesize") or f.get("filesize_approx") or 0
            abr = float(f.get("abr") or f.get("tbr") or 0)
            if abr >= best_audio_abr:
                best_audio_abr = abr
                if sz:
                    best_audio_bytes = int(sz)

    # Group best video format per resolution height
    by_height: dict[int, dict] = {}
    for f in formats:
        vcodec = f.get("vcodec")
        # Explicitly audio-only format
        if vcodec == "none":
            continue
        height = _infer_height(f)
        width = f.get("width")
        if not height or height < 144:
            continue

        ext = (f.get("ext") or "mp4").lower()
        fps = float(f.get("fps") or 30)
        acodec = f.get("acodec")
        has_audio = acodec != "none"
        sz = int(f.get("filesize") or f.get("filesize_approx") or 0)
        tbr = float(f.get("tbr") or f.get("vbr") or 0)

        score = (
            (2 if ext == "mp4" else 1),
            (1 if has_audio else 0),
            fps,
            tbr,
        )
        existing = by_height.get(height)
        if existing is None or score > existing["_score"]:
            est_size = sz + (0 if has_audio else best_audio_bytes) if sz else None
            label = f"{height}p"
            if height >= 2160:
                label = f"{height}p (4K)"
            elif height >= 1440:
                label = f"{height}p (2K)"
            by_height[height] = {
                "_score": score,
                "id": f"h{height}",
                "height": height,
                "width": int(width) if width else None,
                "fps": round(fps) if fps else 30,
                "label": label,
                "ext": "mp4",
                "filesize": est_size,
                "hasAudio": True,
                "direct": False,
            }

    video_qualities = []
    for h in sorted(by_height.keys(), reverse=True):
        entry = dict(by_height[h])
        entry.pop("_score", None)
        video_qualities.append(entry)

    if not video_qualities:
        video_qualities.append({
            "id": "best",
            "height": None,
            "width": None,
            "fps": 30,
            "label": "Melhor qualidade disponível",
            "ext": "mp4",
            "filesize": info.get("filesize") or info.get("filesize_approx") or None,
            "hasAudio": True,
            "direct": False,
        })

    audio_options = [
        {
            "id": "audio-mp3",
            "label": "Somente Áudio (MP3)",
            "sub": "Alta qualidade · compatível com tudo",
            "audioFormat": "mp3",
            "ext": "mp3",
            "filesize": best_audio_bytes or None,
            "direct": False,
        },
        {
            "id": "audio-m4a",
            "label": "Somente Áudio (M4A)",
            "sub": "AAC original · mais rápido",
            "audioFormat": "m4a",
            "ext": "m4a",
            "filesize": best_audio_bytes or None,
            "direct": False,
        },
        {
            "id": "audio-opus",
            "label": "Somente Áudio (OPUS)",
            "sub": "Menor tamanho · alta fidelidade",
            "audioFormat": "opus",
            "ext": "opus",
            "filesize": best_audio_bytes or None,
            "direct": False,
        },
    ]

    result = {
        "ok": True,
        "title": title,
        "uploader": uploader,
        "duration": duration,
        "platform": detect_platform(url),
        "videoQualities": video_qualities,
        "audioOptions": audio_options,
    }

    with CACHE_LOCK:
        FORMAT_CACHE[cache_key] = (now, result)
    return result


def cleanup_old_jobs():
    now = time.time()
    expired = []
    with JOBS_LOCK:
        for jid, job in list(JOBS.items()):
            if now - job.get("created_at", now) > JOB_TTL:
                expired.append((jid, job.get("dir")))
                JOBS.pop(jid, None)
    for _, jdir in expired:
        if jdir and Path(jdir).exists():
            shutil.rmtree(jdir, ignore_errors=True)


def run_download_job(
    job_id: str,
    url: str,
    dl_type: str,
    height: int | None,
    audio_format: str,
    cookies_browser: str | None,
    referer: str | None = None,
):
    job_dir = TEMP_ROOT / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    out_template = str(job_dir / "%(title).90s.%(ext)s")

    try:
        cmd = build_base_ytdlp_cmd(cookies_browser, referer)
        cmd.extend([
            "--playlist-items",
            "1",
            "--newline",
            "--progress-template",
            "download:VP_PROG %(progress._percent_str)s",
            "-o",
            out_template,
        ])

        if dl_type == "audio":
            fmt = audio_format if audio_format in ALLOWED_AUDIO_FORMATS else "mp3"
            cmd.extend([
                "-f",
                "bestaudio/best",
                "-x",
                "--audio-format",
                fmt,
                "--audio-quality",
                "0",
            ])
        else:
            if height and isinstance(height, int) and 144 <= height <= 4320:
                selector = (
                    f"bestvideo[height<={height}][ext=mp4]+bestaudio[ext=m4a]/"
                    f"bestvideo[height<={height}]+bestaudio/"
                    f"best[height<={height}][ext=mp4]/"
                    f"best[height<={height}]/best"
                )
            else:
                selector = "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best[ext=mp4]/best"
            cmd.extend([
                "-f",
                selector,
                "--merge-output-format",
                "mp4",
            ])

        cmd.extend(["--", url])

        with JOBS_LOCK:
            JOBS[job_id]["status"] = "downloading"
            JOBS[job_id]["message"] = "Baixando mídia..."
            JOBS[job_id]["progress"] = 5

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )

        last_lines: list[str] = []
        assert proc.stdout is not None
        for raw_line in proc.stdout:
            line = raw_line.strip()
            if not line:
                continue
            last_lines.append(line)
            if len(last_lines) > 12:
                last_lines.pop(0)

            if line.startswith("VP_PROG "):
                m = re.search(r"(\d+(?:\.\d+)?)\s*%", line)
                if m:
                    pct = float(m.group(1))
                    scaled = min(90.0, max(5.0, pct * 0.88))
                    with JOBS_LOCK:
                        JOBS[job_id]["progress"] = round(scaled, 1)
                        JOBS[job_id]["message"] = f"Baixando... {int(round(pct))}%"
            elif "[Merger]" in line or "[ExtractAudio]" in line or "ffmpeg" in line.lower():
                with JOBS_LOCK:
                    JOBS[job_id]["progress"] = 94
                    JOBS[job_id]["message"] = (
                        "Convertendo áudio com ffmpeg..."
                        if dl_type == "audio"
                        else "Combinando vídeo e áudio (MP4)..."
                    )

        ret = proc.wait()
        if ret != 0:
            err_detail = last_lines[-1] if last_lines else "yt-dlp retornou erro."
            raise RuntimeError(err_detail)

        files = [
            p for p in job_dir.iterdir()
            if p.is_file() and not p.name.endswith((".part", ".ytdl", ".temp"))
        ]
        if not files:
            raise RuntimeError("Arquivo final não foi gerado pelo yt-dlp.")

        target_file = max(files, key=lambda p: p.stat().st_size)
        ext = target_file.suffix.lstrip(".") or ("mp3" if dl_type == "audio" else "mp4")
        clean_name = sanitize_filename(target_file.stem, ext)

        with JOBS_LOCK:
            JOBS[job_id].update({
                "status": "ready",
                "progress": 100,
                "message": "Pronto para baixar!",
                "filepath": str(target_file),
                "filename": clean_name,
                "ext": ext,
                "fileUrl": f"/api/file/{job_id}",
            })
    except Exception as exc:
        with JOBS_LOCK:
            JOBS[job_id].update({
                "status": "error",
                "progress": 100,
                "error": str(exc),
                "message": str(exc),
            })


class VideoPullHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        ts = time.strftime("%H:%M:%S")
        print(f"[{ts}] {self.address_string()} - {fmt % args}", flush=True)

    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status_code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0 or length > 65536:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        cleanup_old_jobs()
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/health":
            tools = get_tool_versions()
            self._send_json(200, {
                "ok": bool(tools["yt_dlp_path"]),
                "yt_dlp": tools["yt_dlp"],
                "ffmpeg": tools["ffmpeg"],
                "host": HOST,
                "port": PORT,
            })
            return

        m_job = re.fullmatch(r"/api/job/([0-9a-f]{32})", path)
        if m_job:
            job_id = m_job.group(1)
            with JOBS_LOCK:
                job = JOBS.get(job_id)
                snapshot = dict(job) if job else None
            if not snapshot:
                self._send_json(404, {"ok": False, "error": "Download não encontrado ou expirado."})
                return
            snapshot.pop("filepath", None)
            snapshot.pop("dir", None)
            self._send_json(200, {"ok": True, **snapshot})
            return

        m_file = re.fullmatch(r"/api/file/([0-9a-f]{32})", path)
        if m_file:
            job_id = m_file.group(1)
            with JOBS_LOCK:
                job = JOBS.get(job_id)
                filepath = job.get("filepath") if job else None
                filename = job.get("filename") if job else None

            if not filepath or not Path(filepath).is_file():
                self._send_json(404, {"ok": False, "error": "Arquivo não encontrado."})
                return

            fpath = Path(filepath)
            file_size = fpath.stat().st_size
            ascii_name = filename.encode("ascii", "ignore").decode("ascii") or f"video{fpath.suffix}"
            encoded_name = urllib.parse.quote(filename or ascii_name)

            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(file_size))
            self.send_header(
                "Content-Disposition",
                f'attachment; filename="{ascii_name}"; filename*=UTF-8\'\'{encoded_name}',
            )
            self.end_headers()

            with fpath.open("rb") as fh:
                while True:
                    chunk = fh.read(65536)
                    if not chunk:
                        break
                    try:
                        self.wfile.write(chunk)
                    except BrokenPipeError:
                        break
            return

        self._send_json(404, {"ok": False, "error": "Rota não encontrada."})

    def do_POST(self):
        cleanup_old_jobs()
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json_body()
        except Exception:
            self._send_json(400, {"ok": False, "error": "JSON inválido."})
            return

        if path == "/api/formats":
            valid, url_or_err = validate_url(body.get("url", ""))
            if not valid:
                self._send_json(400, {"ok": False, "error": url_or_err})
                return
            cookies = body.get("cookiesBrowser")
            if cookies not in ALLOWED_COOKIES_BROWSERS:
                cookies = None
            referer = body.get("referer")
            if referer and not isinstance(referer, str):
                referer = None
            try:
                data = extract_formats_info(url_or_err, cookies, referer)
                self._send_json(200, data)
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)})
            return

        if path == "/api/prepare":
            valid, url_or_err = validate_url(body.get("url", ""))
            if not valid:
                self._send_json(400, {"ok": False, "error": url_or_err})
                return

            dl_type = "audio" if body.get("type") == "audio" else "video"
            height = body.get("height")
            if height is not None:
                try:
                    height = int(height)
                except (TypeError, ValueError):
                    height = None
            audio_format = str(body.get("audioFormat") or "mp3").lower()
            if audio_format not in ALLOWED_AUDIO_FORMATS:
                audio_format = "mp3"
            cookies = body.get("cookiesBrowser")
            if cookies not in ALLOWED_COOKIES_BROWSERS:
                cookies = None
            referer = body.get("referer")
            if referer and not isinstance(referer, str):
                referer = None

            job_id = uuid.uuid4().hex
            with JOBS_LOCK:
                JOBS[job_id] = {
                    "jobId": job_id,
                    "status": "queued",
                    "progress": 2,
                    "message": "Na fila...",
                    "created_at": time.time(),
                    "dir": str(TEMP_ROOT / job_id),
                }

            worker = threading.Thread(
                target=run_download_job,
                args=(job_id, url_or_err, dl_type, height, audio_format, cookies, referer),
                daemon=True,
            )
            worker.start()

            self._send_json(200, {"ok": True, "jobId": job_id})
            return

        self._send_json(404, {"ok": False, "error": "Rota não encontrada."})


def main():
    tools = get_tool_versions()
    print("=" * 56)
    print("  VideoPull — Servidor Local Companion")
    print("=" * 56)
    print(f"  URL     : http://{HOST}:{PORT}")
    print(f"  yt-dlp  : {tools['yt_dlp'] or 'NÃO ENCONTRADO'}")
    print(f"  ffmpeg  : {'OK' if tools['ffmpeg'] else 'NÃO ENCONTRADO'}")
    print("  Pressione Ctrl+C para encerrar.")
    print("=" * 56, flush=True)

    server = ThreadingHTTPServer((HOST, PORT), VideoPullHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrando servidor VideoPull...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
