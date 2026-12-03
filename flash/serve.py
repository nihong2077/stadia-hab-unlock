#!/usr/bin/env python3
"""Serve the flasher UI on localhost.

WebHID needs a secure context, and reading firmware over ``fetch`` needs a real
origin, so the page cannot simply be opened from the filesystem. This is a
stdlib-only server: static files plus two JSON/file endpoints for the firmware
folder.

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

ROOT = Path(__file__).resolve().parent
FIRMWARE_DIR = ROOT / "firmware"
HASH_CACHE: dict[tuple[str, int, int], str] = {}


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

    def do_GET(self) -> None:  # noqa: N802 (stdlib naming)
        route = urlparse(self.path).path

        if route == "/api/firmware":
            self._json({"files": list_firmware()})
            return

        if route.startswith("/api/firmware/"):
            self._serve_firmware(unquote(route[len("/api/firmware/") :]))
            return

        super().do_GET()

    def _json(self, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _serve_firmware(self, name: str) -> None:
        # Never trust the name: resolve and check it stays inside firmware/.
        target = (FIRMWARE_DIR / name).resolve()
        if FIRMWARE_DIR.resolve() not in target.parents or not target.is_file():
            self.send_error(404, "no such firmware")
            return
        size = target.stat().st_size
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "force-cache")
        self.end_headers()
        with target.open("rb") as fh:
            for block in iter(lambda: fh.read(1 << 20), b""):
                self.wfile.write(block)

    def log_message(self, fmt: str, *args) -> None:
        if "/api/" in (args[0] if args else ""):
            return
        super().log_message(fmt, *args)


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve the Stadia flasher UI.")
    parser.add_argument("--port", type=int, default=8788)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    mimetypes.add_type("application/javascript", ".js")

    httpd = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = f"http://127.0.0.1:{args.port}/"
    print(f"[ok] flasher UI on {url}")
    print(f"[ok] firmware folder: {FIRMWARE_DIR}")
    if not list_firmware():
        print("[!] no .bin in that folder yet -- drop the images you want to flash in there")
    print("     Ctrl+C to stop")

    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[ok] stopped")


if __name__ == "__main__":
    main()
