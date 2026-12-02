#!/usr/bin/env python3
"""Rebuild ``unlock.iso`` from the official Tiny Core Linux image.

The unlocker is a stock Tiny Core disc with three small edits:

1. ``/opt/bootlocal.sh`` replaced with our script (runs at boot, writes the
   payload, powers the machine off),
2. ``/payload.bin`` added to the initramfs,
3. five unused network/storage kernel modules dropped so the rebuilt
   ``corepure64.gz`` fits back into the space the original occupies, and the
   boot menu timeout shortened from 30 s to 5 s.

Everything else — kernel, isolinux, boot catalog — is byte-for-byte the
official image. The rebuilt initramfs is written back *in place*, which keeps
the El Torito boot record intact.

Usage::

    pip install pycdlib
    python build/build_iso.py                 # -> dist/unlock.iso
    python build/build_iso.py --verify dist/unlock.iso
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import re
import shutil
import sys
import urllib.request
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

BASE_NAME = "CorePure64-16.2.iso"
BASE_SHA256 = "c954b2900fbbd38c2da156525819de8c80c4cc7a7ffde61a89b10f4a99985ebc"
BASE_URLS = (
    "http://tinycorelinux.net/16.x/x86_64/release/" + BASE_NAME,
    "https://mirrors.dotsrc.org/tinycorelinux/16.x/x86_64/release/" + BASE_NAME,
)

#: Kernel modules we do not need in a machine with no network card. Dropping
#: them frees ~1.8 MB of uncompressed initramfs, which is what makes the
#: edited archive small enough to overwrite the original in place.
DROP_MODULES = (
    "lib/modules/6.12.11-tinycore64/kernel/drivers/net/ethernet/broadcom/bnx2x/bnx2x.ko.gz",
    "lib/modules/6.12.11-tinycore64/kernel/drivers/net/ethernet/intel/ice/ice.ko.gz",
    "lib/modules/6.12.11-tinycore64/kernel/drivers/net/ethernet/mellanox/mlx5/core/mlx5_core.ko.gz",
    "lib/modules/6.12.11-tinycore64/kernel/drivers/net/ethernet/mellanox/mlxsw/mlxsw_spectrum.ko.gz",
    "lib/modules/6.12.11-tinycore64/kernel/fs/smb/client/cifs.ko.gz",
)

INITRAMFS_RR = "/boot/corepure64.gz"
ISOLINUX_RR = "/boot/isolinux/isolinux.cfg"
BOOT_TIMEOUT = 5

NEWC = b"070701"
CPIO_HEADER_LEN = 110


# --------------------------------------------------------------------------- #
# cpio (newc)
# --------------------------------------------------------------------------- #


@dataclass
class Entry:
    """One cpio member, kept verbatim so untouched files stay identical."""

    name: str
    header: bytes  # the 110-byte header exactly as found
    name_raw: bytes  # NUL-terminated name bytes
    name_pad: bytes  # padding after the name
    body: bytes

    @property
    def record(self) -> bytes:
        return self.header + self.name_raw + self.name_pad + self.body + _pad4(len(self.body))

    def with_body(self, body: bytes) -> "Entry":
        return Entry(self.name, _set_size(self.header, len(body)), self.name_raw, self.name_pad, body)


def _pad_len(n: int) -> int:
    return (4 - n % 4) % 4


def _pad4(n: int) -> bytes:
    return b"\0" * _pad_len(n)


def _field(header: bytes, index: int) -> int:
    start = 6 + index * 8
    return int(header[start : start + 8], 16)


def _set_size(header: bytes, size: int) -> bytes:
    buf = bytearray(header)
    buf[6 + 6 * 8 : 6 + 7 * 8] = f"{size:08X}".encode()
    return bytes(buf)


def parse_cpio(raw: bytes) -> list[Entry]:
    entries: list[Entry] = []
    off = 0
    while off + CPIO_HEADER_LEN <= len(raw):
        if raw[off : off + 6] != NEWC:
            raise ValueError(f"not a newc archive at offset {off}")
        name_len = _field(raw[off : off + CPIO_HEADER_LEN], 11)
        size = _field(raw[off : off + CPIO_HEADER_LEN], 6)
        name = raw[off + CPIO_HEADER_LEN : off + CPIO_HEADER_LEN + name_len - 1].decode()
        name_end = CPIO_HEADER_LEN + name_len
        pad = _pad_len(name_end)
        body_start = off + name_end + pad
        entries.append(
            Entry(
                name=name,
                header=raw[off : off + CPIO_HEADER_LEN],
                name_raw=raw[off + CPIO_HEADER_LEN : off + name_end],
                name_pad=raw[off + name_end : body_start],
                body=raw[body_start : body_start + size],
            )
        )
        off = body_start + size + _pad_len(size)
        if name == "TRAILER!!!":
            break
    if not entries or entries[-1].name != "TRAILER!!!":
        raise ValueError("archive has no TRAILER!!! member")
    return entries


def add_payload_entry(entries: list[Entry], payload: bytes) -> list[Entry]:
    """Insert /payload.bin just before the trailer, like a fresh cpio member."""
    trailer = entries[-1]
    name = b"payload.bin\0"
    name_len = len(name)
    header = bytearray(NEWC)
    for value in (
        1907,  # inode: right after the last real file in the stock image
        0o100644,  # mode
        0,  # uid
        0,  # gid
        1,  # nlink
        0,  # mtime (0 keeps the build reproducible)
        len(payload),
        0,  # devmajor
        0,  # devminor
        0,  # rdevmajor
        0,  # rdevminor
        name_len,
        0,  # check
    ):
        header += f"{value:08X}".encode()
    entry = Entry("payload.bin", bytes(header), name, b"\0" * _pad_len(CPIO_HEADER_LEN + name_len), payload)
    return entries[:-1] + [entry, trailer]


def build_initramfs(base_gz: bytes, bootlocal: bytes, payload: bytes) -> bytes:
    entries = parse_cpio(gzip.decompress(base_gz))
    out: list[Entry] = []
    seen_bootlocal = False
    for entry in entries:
        if entry.name in DROP_MODULES:
            continue
        if entry.name == "opt/bootlocal.sh":
            seen_bootlocal = True
            out.append(entry.with_body(bootlocal))
        else:
            out.append(entry)
    if not seen_bootlocal:
        raise ValueError("base initramfs has no /opt/bootlocal.sh")
    out = add_payload_entry(out, payload)
    raw = b"".join(e.record for e in out)
    return gzip.compress(raw, 9, mtime=0)


# --------------------------------------------------------------------------- #
# ISO
# --------------------------------------------------------------------------- #


def _pycdlib():
    try:
        import pycdlib
    except ImportError:  # pragma: no cover
        sys.exit("pycdlib is required: python -m pip install pycdlib")
    return pycdlib


def read_iso_member(iso, rr_path: str) -> bytes:
    import io

    buf = io.BytesIO()
    iso.get_file_from_iso_fp(buf, rr_path=rr_path)
    return buf.getvalue()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def patch_isolinux(cfg: str) -> str:
    """Shorten the boot menu timeout without changing the file's length."""
    match = re.search(r"^timeout\s+(\d+)\s*$", cfg, re.MULTILINE)
    if not match:
        raise ValueError("isolinux.cfg has no timeout line")
    original = match.group(0)
    new = f"timeout {BOOT_TIMEOUT}"
    if len(new) > len(original):
        raise ValueError("timeout line is too short to patch in place")
    return cfg[: match.start()] + new.ljust(len(original)) + cfg[match.end() :]


def fetch_base(dest: Path) -> Path:
    if dest.is_file():
        if sha256(dest.read_bytes()) == BASE_SHA256:
            return dest
        print(f"[!] {dest} does not match the expected hash, re-downloading")
    dest.parent.mkdir(parents=True, exist_ok=True)
    last_error: Exception | None = None
    for url in BASE_URLS:
        try:
            print(f"[*] downloading {url}")
            with urllib.request.urlopen(url, timeout=60) as resp, dest.open("wb") as fh:
                shutil.copyfileobj(resp, fh)
            if sha256(dest.read_bytes()) != BASE_SHA256:
                raise ValueError("checksum mismatch")
            return dest
        except Exception as exc:  # noqa: BLE001 - try the next mirror
            last_error = exc
            print(f"[!] {exc}")
    sys.exit(f"could not download {BASE_NAME}: {last_error}")


def freeze_volume_timestamps(out: Path, base: Path) -> None:
    """Keep the source image's volume-descriptor timestamp.

    pycdlib stamps the modified volume descriptors with the current time, which
    would make every build differ. Copying the field back from the official
    image keeps the output deterministic: two builds, same bytes.
    """
    base_bytes = base.read_bytes()
    data = bytearray(out.read_bytes())
    patched = 0
    for sector in range(16, 64):
        off = sector * 2048
        if data[off + 1 : off + 6] != b"CD001":
            continue
        if data[off] not in (1, 2):  # primary and supplementary descriptors only
            continue
        # ISO9660: creation date at 813, modification date at 830 (17 bytes each)
        data[off + 830 : off + 847] = base_bytes[off + 830 : off + 847]
        patched += 1
    if patched != 2:
        raise ValueError(f"expected 2 volume descriptors, patched {patched}")
    out.write_bytes(bytes(data))


def build(base: Path, out: Path, payload: Path, bootlocal: Path) -> None:
    pycdlib = _pycdlib()

    payload_bytes = payload.read_bytes()
    bootlocal_bytes: str | bytes = bootlocal.read_text(encoding="utf-8")
    # initramfs scripts must be LF-only; a CRLF shebang makes the shell refuse.
    bootlocal_bytes = bootlocal_bytes.replace("\r\n", "\n").encode()

    # Work on a copy: pycdlib writes any in-place edit back to the file it opened,
    # and the official image must stay pristine for the next build.
    out.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(base, out)

    iso = pycdlib.PyCdlib()
    iso.open(str(out))
    try:
        base_gz = read_iso_member(iso, INITRAMFS_RR)
        cfg = read_iso_member(iso, ISOLINUX_RR).decode()
    finally:
        iso.close()

    new_gz = build_initramfs(base_gz, bootlocal_bytes, payload_bytes)
    print(f"[*] initramfs {len(base_gz):,} -> {len(new_gz):,} bytes")
    if len(new_gz) > len(base_gz):
        sys.exit("rebuilt initramfs does not fit in place; drop more modules")

    new_cfg = patch_isolinux(cfg).encode()
    if len(new_cfg) != len(cfg):
        sys.exit("isolinux.cfg length changed, in-place patching would break")

    with pycdlib.InPlaceEditor(str(out)) as editor:
        editor.modify_file(io.BytesIO(new_gz), len(new_gz), rr_path=INITRAMFS_RR)
        editor.modify_file(io.BytesIO(new_cfg), len(new_cfg), rr_path=ISOLINUX_RR)

    freeze_volume_timestamps(out, base)

    print(f"[ok] wrote {out}")
    print(f"     size   {out.stat().st_size:,}")
    print(f"     sha256 {sha256(out.read_bytes())}")


def verify(iso_path: Path, payload: Path, bootlocal: Path) -> int:
    pycdlib = _pycdlib()
    iso = pycdlib.PyCdlib()
    iso.open(str(iso_path))
    problems: list[str] = []
    try:
        entries = {e.name: e for e in parse_cpio(gzip.decompress(read_iso_member(iso, INITRAMFS_RR)))}
        got = entries.get("payload.bin")
        if got is None:
            problems.append("/payload.bin missing from initramfs")
        elif got.body != payload.read_bytes():
            problems.append("/payload.bin content does not match payload/payload.bin")
        script = entries.get("opt/bootlocal.sh")
        want = bootlocal.read_text(encoding="utf-8").replace("\r\n", "\n").encode()
        if script is None:
            problems.append("/opt/bootlocal.sh missing")
        elif script.body != want:
            problems.append("/opt/bootlocal.sh does not match rootfs/opt/bootlocal.sh")
        for name in DROP_MODULES:
            if name in entries:
                problems.append(f"{name} should have been dropped")
        cfg = read_iso_member(iso, ISOLINUX_RR).decode()
        if f"timeout {BOOT_TIMEOUT}" not in cfg:
            problems.append(f"isolinux timeout is not {BOOT_TIMEOUT}s")
    finally:
        iso.close()

    for line in problems:
        print(f"[-] {line}")
    if problems:
        return 1
    print(f"[ok] {iso_path.name}: payload, bootlocal, dropped modules and timeout all as expected")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", type=Path, default=ROOT / "build" / BASE_NAME,
                        help="official CorePure64 image (downloaded if absent)")
    parser.add_argument("--out", type=Path, default=ROOT / "dist" / "unlock.iso")
    parser.add_argument("--payload", type=Path, default=ROOT / "payload" / "payload.bin")
    parser.add_argument("--bootlocal", type=Path, default=ROOT / "rootfs" / "opt" / "bootlocal.sh")
    parser.add_argument("--verify", type=Path, metavar="ISO",
                        help="check an existing unlock.iso against the recipe and exit")
    args = parser.parse_args()

    if args.verify:
        return verify(args.verify, args.payload, args.bootlocal)

    base = fetch_base(args.base)
    build(base, args.out, args.payload, args.bootlocal)
    return verify(args.out, args.payload, args.bootlocal)


if __name__ == "__main__":
    raise SystemExit(main())
