#!/usr/bin/env python3
"""Serve the flasher page on localhost.

The page is Google's own flasher UI, archived and localised (see make_zh.py);
this server only adds what the archive cannot know about: where the firmware
images live, and the two files that make the bottom bar work.

WebHID needs a secure context and ``fetch`` needs a real origin, so the page
cannot be opened from the filesystem.

    python flash/serve.py            # http://127.0.0.1:8788
    python flash/serve.py --port 9000 --no-browser
"""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

HERE = Path(__file__).resolve().parent
ROOT = HERE / "official"          # 页面本体（谷歌原版 + 中文版 + overlay）
FIRMWARE_DIR = HERE / "firmware"  # 用户放固件的地方
HASH_CACHE: dict[tuple[str, int, int], str] = {}

# Windows 的注册表把 .svg 报成 image/svg，Chrome 不认，必须自己钉住
MIME = {
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".bin": "application/octet-stream",
}


def sha256_of(path: Path) -> str:
    st = path.stat()
    key = (str(path), st.st_mtime_ns, st.st_size)
    hit = HASH_CACHE.get(key)
    if hit:
        return hit
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            digest.update(block)
    HASH_CACHE[key] = digest.hexdigest()
    return HASH_CACHE[key]


def list_firmware() -> list[dict]:
    if not FIRMWARE_DIR.is_dir():
        return []
    out = []
    for path in sorted(FIRMWARE_DIR.iterdir()):
        if not path.is_file() or path.suffix.lower() not in {".bin", ".img"}:
            continue
        out.append(
            {
                "name": path.name,
                "size": path.stat().st_size,
                "sha256": sha256_of(path),
            }
        )
    return out


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def guess_type(self, path):  # noqa: N802 (stdlib naming)
        suffix = Path(str(path)).suffix.lower()
        return MIME.get(suffix) or super().guess_type(path)

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self) -> None:  # noqa: N802
        route = urlparse(self.path).path

        if route == "/api/firmware":
            self._json({"files": list_firmware()})
            return

        if route.startswith("/api/firmware/"):
            self._serve_firmware(unquote(route[len("/api/firmware/"):]))
            return

        super().do_GET()

    def _json(self, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _serve_firmware(self, name: str) -> None:
        target = (FIRMWARE_DIR / name).resolve()
        if FIRMWARE_DIR.resolve() not in target.parents or not target.is_file():
            self.send_error(404, "no such firmware")
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(target.stat().st_size))
        self.end_headers()
        with target.open("rb") as fh:
            for block in iter(lambda: fh.read(1 << 20), b""):
                self.wfile.write(block)

    def log_message(self, fmt: str, *args) -> None:
        first = args[0] if args else ""
        if "/api/" in str(first):
            return
        super().log_message(fmt, *args)


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve the Stadia flasher page.")
    parser.add_argument("--port", type=int, default=8788)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    httpd = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = f"http://127.0.0.1:{args.port}/"
    print(f"[ok] flasher page  {url}")
    print(f"[ok] firmware dir  {FIRMWARE_DIR}")
    if not list_firmware():
        print("[!] that folder has no .bin yet -- drop the images you want to flash in there")
    print("     Ctrl+C to stop")

    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[ok] stopped")


if __name__ == "__main__":
    main()
