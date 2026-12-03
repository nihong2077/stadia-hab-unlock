#!/usr/bin/env python3
"""Serve the flasher page on localhost.

The page is Google's own flasher UI, archived and localised (see make_zh.py),
stripped down to the operational steps by overlay.js. This server adds the two
things the archive cannot know about:

  * where the firmware images live;
  * how to run the HAB unlock (run/unlock.ps1) and stream its output back.

WebHID needs a secure context and ``fetch`` needs a real origin, so the page
cannot be opened from the filesystem.

    python flash/serve.py            # http://127.0.0.1:8788
    python flash/serve.py --port 9000 --no-browser
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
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

UNLOCK_SCRIPT_CANDIDATES = (
    HERE.parent / "run" / "unlock.ps1",
    HERE.parent / "unlock.ps1",
    HERE / "unlock.ps1",
)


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


def find_unlock_script() -> Path | None:
    for cand in UNLOCK_SCRIPT_CANDIDATES:
        if cand.is_file():
            return cand
    return None


VBOX_CANDIDATES = (
    Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Oracle" / "VirtualBox" / "VBoxManage.exe",
    Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Oracle" / "VirtualBox" / "VBoxManage.exe",
)


def find_vbox() -> Path | None:
    for cand in VBOX_CANDIDATES:
        if cand.is_file():
            return cand
    found = shutil.which("VBoxManage.exe") or shutil.which("VBoxManage")
    return Path(found) if found else None


def find_iso() -> Path | None:
    """Same lookup order as run/unlock.ps1."""
    cands = [
        HERE.parent / "run" / "unlock.iso",
        HERE.parent / "dist" / "unlock.iso",
        HERE.parent / "unlock.iso",
        Path.cwd() / "unlock.iso",
    ]
    for cand in cands:
        if cand.is_file():
            return cand
    return None


def environment() -> dict:
    """What the page needs before it offers the unlock button."""
    vbox = find_vbox()
    version = None
    if vbox:
        try:
            out = subprocess.run(
                [str(vbox), "--version"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=10,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) if os.name == "nt" else 0,
            )
            version = (out.stdout or "").strip() or None
        except (OSError, subprocess.SubprocessError):
            version = None
    iso = find_iso()
    return {
        "vbox": vbox is not None,
        "vboxPath": str(vbox) if vbox else None,
        "vboxVersion": version,
        "iso": iso is not None,
        "isoPath": str(iso) if iso else None,
        "script": find_unlock_script() is not None,
    }


class UnlockJob:
    """One run of run/unlock.ps1, with its output kept for the page to poll."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.proc: subprocess.Popen | None = None
        self.lines: list[str] = []
        self.code: int | None = None
        self.error: str | None = None
        self.running = False

    def snapshot(self, since: int = 0) -> dict:
        with self._lock:
            lines = self.lines[since:]
            return {
                "running": self.running,
                "code": self.code,
                "error": self.error,
                "lines": lines,
                "total": len(self.lines),
            }

    def start(self, dry_run: bool) -> str | None:
        """Returns an error string, or None when the run was started."""
        with self._lock:
            if self.running:
                return "already running"
            script = find_unlock_script()
            if not script:
                return "run/unlock.ps1 not found"

            self.lines = []
            self.code = None
            self.error = None
            self.running = True

            extra = " -DryRun" if dry_run else ""
            # -Command 而不是 -File：只有这样才能先把控制台输出编码钉成 UTF-8，
            # 否则中文会按 GBK 出来，页面上就是乱码。
            inner = (
                "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; "
                f"& '{script}'{extra}"
            )
            cmd = [
                "powershell.exe",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                inner,
            ]
            flags = 0
            if os.name == "nt":
                flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)

            try:
                self.proc = subprocess.Popen(
                    cmd,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    stdin=subprocess.DEVNULL,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    bufsize=1,
                    creationflags=flags,
                )
            except OSError as exc:  # powershell.exe missing, etc.
                self.running = False
                self.error = str(exc)
                self.code = -1
                return str(exc)

            threading.Thread(target=self._pump, args=(self.proc,), daemon=True).start()
            return None

    def _pump(self, proc: subprocess.Popen) -> None:
        assert proc.stdout is not None
        for line in proc.stdout:
            text = line.rstrip("\r\n")
            if not text.strip():
                continue
            with self._lock:
                self.lines.append(text)
        proc.wait()
        with self._lock:
            self.code = proc.returncode
            self.running = False


JOB = UnlockJob()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def guess_type(self, path):  # noqa: N802 (stdlib naming)
        suffix = Path(str(path)).suffix.lower()
        return MIME.get(suffix) or super().guess_type(path)

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    # ------------------------------------------------------------- routing --

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        route = parsed.path

        if route == "/api/firmware":
            self._json({"files": list_firmware()})
            return

        if route == "/api/unlock/env":
            self._json(environment())
            return

        if route == "/api/unlock/status":
            since = 0
            for part in parsed.query.split("&"):
                if part.startswith("since="):
                    try:
                        since = int(part[6:])
                    except ValueError:
                        since = 0
            self._json(JOB.snapshot(since))
            return

        if route.startswith("/api/firmware/"):
            self._serve_firmware(unquote(route[len("/api/firmware/"):]))
            return

        # 页面按 <html lang> 拼图名（Chrome_dialog_Verify_zh-CN.svg），存档里只有
        # en-US 那几张，中文页就全变成破图。缺哪张就拿英文那张顶上。
        if route.startswith("/assets/") and route.endswith(".svg"):
            target = (ROOT / unquote(route.lstrip("/"))).resolve()
            if ROOT.resolve() in target.parents and not target.is_file():
                alt = re.sub(r"_[A-Za-z]{2}(?:-[A-Za-z0-9]+)?\.svg$", "_en-US.svg", route)
                if alt != route:
                    self.path = alt

        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        route = urlparse(self.path).path
        if route != "/api/unlock":
            self.send_error(404)
            return

        # 只接受本站页面发来的请求：别的网页偷偷 POST 过来也跑不了脚本。
        origin = self.headers.get("Origin")
        if origin and not self._same_origin(origin):
            self.send_error(403, "cross-origin request")
            return

        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8") or "{}")
        except (ValueError, UnicodeDecodeError):
            payload = {}

        error = JOB.start(bool(payload.get("dryRun")))
        if error:
            self._json({"ok": False, "error": error}, status=409)
            return
        self._json({"ok": True})

    def _same_origin(self, origin: str) -> bool:
        host = self.headers.get("Host") or ""
        return origin in {f"http://{host}", f"https://{host}"}

    def _json(self, payload: dict, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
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
    script = find_unlock_script()
    print(f"[ok] unlock script {script}" if script else "[!] run/unlock.ps1 not found -- HAB unlock disabled")
    print("     Ctrl+C to stop")

    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[ok] stopped")


if __name__ == "__main__":
    main()
