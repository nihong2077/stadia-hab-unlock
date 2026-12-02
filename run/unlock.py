#!/usr/bin/env python3
"""Write the SDP payload to a Stadia controller from a throwaway Linux VM.

This is the Windows driver for ``unlock.iso`` (it runs anywhere VirtualBox
does, but only Windows needs it -- on Linux, `run/send.sh` writes straight to
``/dev/hidrawN``). It creates a small VirtualBox VM, hands it the controller,
lets the VM push 2047 bytes into the NXP Serial Download Protocol endpoint and
power itself off, then reports what the device looks like afterwards.

    python run/unlock.py              # unlock for real
    python run/unlock.py --dry-run    # boot the VM without the device
    python run/unlock.py --check      # just report what is plugged in

Requires VirtualBox (the base package is enough; the Extension Pack only adds
USB 2.0/3.0, and this device is full-speed).
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DEFAULT_ISO = REPO / "dist" / "unlock.iso"
VM_NAME = "stadia-hab-unlock"

VENDOR_ID = "1fc9"
PRODUCT_ID = "0135"
SP_PRODUCT = "SP Blank RT Family"  # HAB closed, SDP mode
FR_PRODUCT = "FR Blank RT Family"  # FIELD_RETURN blown, HAB open

MARK_WRITTEN = "written to"
MARK_START = "[unlock] start"


def _hex_id(value: str) -> str:
    """'0x1fc9 (1FC9)' -> '1fc9'. VirtualBox decorates the numbers."""
    match = re.match(r"\s*0x([0-9a-f]+)", value, re.IGNORECASE)
    if match:
        return match.group(1).lower()
    return value.strip().lower().removeprefix("0x")


def windows_product_string() -> str:
    """Ask Windows for the USB product string.

    VirtualBox often cannot read it from this ROM (the listing then has no
    ``Product:`` line at all), but the PnP property always has it.
    """
    if os.name != "nt":
        return ""
    script = (
        "$ProgressPreference='SilentlyContinue';"
        "$d = Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -like "
        "'USB\\VID_1FC9&PID_0135*' } | Select-Object -First 1;"
        "if ($d) { (Get-PnpDeviceProperty -InstanceId $d.InstanceId "
        "-KeyName 'DEVPKEY_Device_BusReportedDeviceDesc').Data }"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True, text=True, timeout=20,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
    return lines[-1] if lines else ""



# --------------------------------------------------------------------------- #
# VirtualBox plumbing
# --------------------------------------------------------------------------- #


def find_vboxmanage() -> str:
    override = os.environ.get("VBOXMANAGE")
    candidates = [override] if override else []
    exe = "VBoxManage.exe" if os.name == "nt" else "VBoxManage"
    found = shutil.which("VBoxManage") or shutil.which(exe)
    candidates += [
        found,
        r"C:\Program Files\Oracle\VirtualBox\VBoxManage.exe",
        r"C:\Program Files (x86)\Oracle\VirtualBox\VBoxManage.exe",
        "/usr/bin/VBoxManage",
        "/usr/local/bin/VBoxManage",
        "/Applications/VirtualBox.app/Contents/MacOS/VBoxManage",
    ]
    for path in candidates:
        if path and Path(path).is_file():
            return path
    sys.exit(
        "VBoxManage not found. Install VirtualBox and re-run, or point VBOXMANAGE "
        "at the binary."
    )


class VBox:
    def __init__(self, exe: str) -> None:
        self.exe = exe

    def __call__(self, *args: str, check: bool = True, timeout: int = 120) -> str:
        proc = subprocess.run(
            [self.exe, *args],
            capture_output=True,
            text=True,
            timeout=timeout,
            # VirtualBox writes UTF-8, but the Windows console codepage is not it.
            encoding="utf-8",
            errors="replace",
        )
        if check and proc.returncode != 0:
            raise RuntimeError(
                f"VBoxManage {' '.join(args)} failed ({proc.returncode}):\n"
                f"{proc.stdout}{proc.stderr}"
            )
        return proc.stdout + proc.stderr

    # -- device state -------------------------------------------------- #

    def devices(self) -> list[dict[str, str]]:
        out = self("list", "usbhost")
        devices = []
        for block in out.split("\n\n"):
            if "VendorId" not in block:
                continue
            fields = {}
            for line in block.splitlines():
                if ":" in line:
                    key, _, value = line.partition(":")
                    fields[key.strip()] = value.strip()
            devices.append(fields)
        return devices

    def controller(self) -> tuple[str, str]:
        """Return (state, product string); state is 'sp', 'fr' or 'absent'."""
        for dev in self.devices():
            vendor = _hex_id(dev.get("VendorId", ""))
            product = _hex_id(dev.get("ProductId", ""))
            if vendor == VENDOR_ID and product == PRODUCT_ID:
                name = dev.get("Product", "").strip() or windows_product_string()
                return ("fr" if "FR Blank" in name else "sp"), name
        return "absent", ""

    # -- vm lifecycle --------------------------------------------------- #

    def destroy(self, name: str) -> None:
        self("controlvm", name, "poweroff", check=False)
        self("unregistervm", name, "--delete", check=False)


def build_vm(vbox: VBox, iso: Path, serial_log: Path, attach_device: bool) -> str:
    name = VM_NAME
    vbox.destroy(name)
    vbox("createvm", "--name", name, "--ostype", "Linux26_64", "--register")
    vbox(
        "modifyvm", name,
        "--memory", "256",
        "--cpus", "1",
        "--nic1", "none",
        "--audio-driver", "none",
        "--usb", "on",
        "--boot1", "dvd", "--boot2", "none", "--boot3", "none", "--boot4", "none",
    )
    # USB 2.0 needs the Extension Pack; this controller is full-speed, so
    # falling back to the built-in 1.1 controller is fine.
    vbox("modifyvm", name, "--usbehci", "on", check=False)
    vbox("modifyvm", name, "--uart1", "0x3F8", "4", "--uartmode1", "file", str(serial_log))
    vbox("storagectl", name, "--name", "IDE", "--add", "ide", "--controller", "PIIX4")
    vbox(
        "storageattach", name,
        "--storagectl", "IDE", "--port", "1", "--device", "0",
        "--type", "dvddrive", "--medium", str(iso),
    )
    if attach_device:
        vbox(
            "usbfilter", "add", "0", "--target", name,
            "--name", "NXP SDP", "--vendorid", VENDOR_ID, "--productid", PRODUCT_ID,
        )
    return name


# --------------------------------------------------------------------------- #
# reporting
# --------------------------------------------------------------------------- #


def say(message: str) -> None:
    print(message, flush=True)


def tail(path: Path) -> list[str]:
    try:
        return path.read_text(encoding="utf-8", errors="replace").replace("\r", "").splitlines()
    except OSError:
        return []


def run_vm(vbox: VBox, iso: Path, dry_run: bool, timeout: float) -> tuple[bool, list[str]]:
    log_dir = Path(tempfile.gettempdir()) / "stadia-unlock"
    log_dir.mkdir(parents=True, exist_ok=True)
    serial = log_dir / "serial.log"
    serial.unlink(missing_ok=True)

    name = build_vm(vbox, iso, serial, attach_device=not dry_run)
    lines = 0
    saw_start = False
    wrote = False
    deadline = time.monotonic() + timeout

    try:
        say("[*] starting the VM (headless); it writes and powers itself off")
        vbox("startvm", name, "--type", "headless")

        while time.monotonic() < deadline:
            time.sleep(0.5)
            current = tail(serial)
            for line in current[lines:]:
                if line.strip():
                    say(f"    {line}")
            lines = len(current)

            saw_start = saw_start or any(MARK_START in ln for ln in current)
            wrote = wrote or any(MARK_WRITTEN in ln for ln in current)

            if dry_run and saw_start:
                say("[ok] dry run: the image booted and started the unlock script")
                return True, current

            if name not in vbox("list", "runningvms", check=False):
                say("[*] the VM powered itself off")
                return wrote, current

            if wrote and not dry_run:
                # Give the controller a moment to re-enumerate before looking at it.
                time.sleep(3)
                if vbox.controller()[0] == "fr":
                    return True, current
    finally:
        vbox.destroy(name)

    say(f"[!] gave up after {timeout:.0f}s")
    return False, tail(serial)


def explain(state: str, wrote: bool) -> str:
    if state == "fr":
        return "HAB is open: the controller reports 'FR Blank RT Family'."
    if state == "sp" and wrote:
        return (
            "The payload was accepted but the fuse did not blow. Re-enter SDP mode "
            "and run again; if it keeps happening, check that payload.bin matches "
            "payload/payload.bin in this repo."
        )
    if state == "sp":
        return (
            "The controller is still in SDP mode but nothing was written. The VM "
            "probably never got the USB device -- see the log above."
        )
    return "No 1fc9:0135 device is visible. Press and hold the Options (three dots) button while plugging in."


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--iso", type=Path, default=DEFAULT_ISO)
    parser.add_argument("--dry-run", action="store_true",
                        help="boot the image without passing the device through")
    parser.add_argument("--check", action="store_true", help="only report the device state")
    parser.add_argument("--timeout", type=float, default=180.0, help="seconds to wait (default: 180)")
    args = parser.parse_args()

    vbox = VBox(find_vboxmanage())

    state, product = vbox.controller()
    if args.check:
        say(f"[*] controller: {state} ({product or 'not found'})")
        return 0

    if state == "absent":
        if not args.dry_run:
            sys.exit(explain(state, wrote=False))
    elif state == "fr":
        say("[ok] this controller is already unlocked; nothing to do")
        say("     (the FIELD_RETURN fuse is one-way -- do not run this twice)")
        return 0
    else:
        say(f"[*] found {product} in SDP mode")

    if not args.iso.is_file():
        sys.exit(f"missing {args.iso}; build it with build/build_iso.py")

    ok, log = run_vm(vbox, args.iso, args.dry_run, args.timeout)
    if args.dry_run:
        return 0 if ok else 1

    wrote = any(MARK_WRITTEN in line for line in log)
    state, product = vbox.controller()
    say("")
    say(f"[*] controller is now: {state} ({product or 'not found'})")
    say(("[ok] " if state == "fr" else "[!] ") + explain(state, wrote))
    return 0 if state == "fr" else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(130)
