# stadia-hab-unlock

Unlock the **Google Stadia Controller**'s secure boot (NXP HAB) from Windows,
Linux or macOS — with a 24 MB Linux VM that does the one thing the host OS
refuses to.

The controller's MCU ships with High Assurance Boot closed. The known SDP
overrun needs a **single 2047-byte HID report**, which Windows cannot send: its
HID stack validates every report against the report descriptor, and this device
declares 1024 bytes. Linux `hidraw` does not care. So instead of installing a
kernel driver or a WinUSB stack, this boots a stock **Tiny Core Linux 16.2**
in VirtualBox, hands it the controller through a USB filter, writes the payload
and powers itself off — 12 seconds, one button.

![the VM writes the payload, then the device reports FR Blank](docs/flow.svg)

> **This burns an eFuse. It is permanent and cannot be undone.**
> `FIELD_RETURN` puts the MCU into a "field return" state: unsigned firmware
> boots, SWD debugging works, HAB stays open forever. Only do this to a
> controller **you own**, and only if you actually need to flash custom
> firmware. There is no way back, and no warranty of any kind — see
> [LICENSE](LICENSE).

## Quick start

**Windows** (no Python needed)

1. Install [VirtualBox](https://www.virtualbox.org/wiki/Downloads) 7.x. The
   base package is enough — the Extension Pack only adds USB 2.0/3.0 and this
   controller is full-speed.
2. Download `unlock.iso` from [Releases](../../releases) and put it in `dist\`,
   or build it yourself (below).
3. Hold **Options (⋯, the three dots on the left)** while plugging the
   controller in over USB-C, until Windows lists **`SP Blank RT Family`**.
4. Run `run\unlock.bat`. Add `/dry` first if you just want to see the VM boot.

**Linux / macOS**

```sh
python3 build/build_iso.py            # -> dist/unlock.iso
python3 run/unlock.py --check         # is the controller in SDP mode?
python3 run/unlock.py                 # do it
```

Both launchers refuse to run if the controller is already `FR Blank`, and both
clean up the VM (poweroff + unregister) however they exit.

## How it works

```
isolinux ──▶ /boot/vmlinuz64 + corepure64.gz
                 │
                 ▼
        /etc/init.d/tc-config ──▶ /opt/bootsync.sh ──▶ /opt/bootlocal.sh &
                 │
                 ▼
   wait for /sys/class/hidraw/* with HID_ID=0003:00001FC9:00000135
                 │
                 ▼
        cat /payload.bin > /dev/hidrawN     ← 2047 bytes, one report
                 │
                 ▼
        sleep 3 ; poweroff -f
```

Everything is observable: the VM's serial port is redirected to a file
(`--uart1 0x3F8 4 --uartmode1 file`), and `bootlocal.sh` writes each step to
both `/dev/console` and `/dev/ttyS0`. A run looks like this:

```
[unlock] start
[unlock] see hidraw0 HID_ID=0003:00001FC9:00000135
[unlock] written to hidraw0
```

…and afterwards the controller enumerates as `FR Blank RT Family` instead of
`SP Blank RT Family`. Same VID/PID, different product string — that string is
the only user-visible proof the fuse blew.

### Why not just send it from the host?

| Approach | Result |
|---|---|
| WebHID / browser | **No.** Chrome validates against the descriptor: 1025-byte cap. |
| WebUSB | **No.** HID class interfaces are protected; `claimInterface` is refused. |
| WinUSB + libusb (Zadig) | Works, but replaces the device driver, the controller "disappears" from Windows, antivirus flags it. |
| QEMU + UsbDk | UsbDk is a pre-2021 kernel driver; signing/Win11 lifetime risk. |
| QEMU + WinUSB portable | Same driver swap, more false positives. |
| **VirtualBox USB filter** | **Yes.** Official signed installer, no driver swap, AV leaves it alone. |

The trade-off is one VirtualBox install. You need it exactly once per
controller — after the fuse is blown, every later firmware write goes through
WebHID like normal.

Details: [docs/why-a-vm.md](docs/why-a-vm.md).

## Build from source

The image is the official [Tiny Core Linux](http://tinycorelinux.net/) 16.2
`CorePure64` disc with three edits, applied by a script:

```sh
python3 -m pip install pycdlib
python3 build/build_iso.py
```

The builder downloads the upstream ISO (pinned by SHA-256), unpacks
`corepure64.gz`, replaces `/opt/bootlocal.sh`, adds `/payload.bin`, drops five
unused network/storage modules so the archive still fits in the space the
original occupies, shortens the isolinux timeout to 5 s, and writes the new
initramfs back **in place** so the El Torito boot record survives.

Builds are deterministic — same input, same bytes:

| Artifact | SHA-256 |
|---|---|
| `CorePure64-16.2.iso` (upstream) | `c954b2900fbbd38c2da156525819de8c80c4cc7a7ffde61a89b10f4a99985ebc` |
| `unlock.iso` | `6848953248b2d596d7ab0a804d5fdb8fea3eb32754d0f327aef745be7ee732e2` |
| `corepure64.gz` inside it | `3f8119cbb26b6c50f943435ce851fe852eaca3d94cb2e361fdd4e8d2d5e2d586` |
| `payload.bin` | `8b9e475ea73e49f7c1c587569f9cff2b859581c22de805b068f222032354a6ab` |

The initramfs hash is the interesting one: it is byte-identical to the image
that was field-tested on real hardware. Check any ISO against the recipe with:

```sh
python3 build/build_iso.py --verify dist/unlock.iso
```

## Repository layout

```
build/build_iso.py     reproducible builder + verifier, no binary blobs in git
payload/payload.bin    the 2047-byte SDP overrun payload (see payload/README.md)
rootfs/opt/bootlocal.sh  what runs inside the VM at boot
run/unlock.py          VirtualBox driver for Linux/macOS (and Windows with Python)
run/unlock.bat         same thing for Windows without Python
docs/                  design notes, the Windows-HID writeup, troubleshooting
```

## If it does not work

| Symptom | Meaning |
|---|---|
| `no 1fc9:0135 device` | Not in SDP mode. Hold **⋯** while plugging in; check for `SP Blank RT Family`. |
| stuck at "booting", no log lines | VirtualBox never got the USB device — another USB grabber (phone tools, VM software) or a hub in between. |
| `written to hidraw0` but still `SP Blank` | Payload accepted, fuse did not blow. Re-enter SDP mode and run again; check `payload.bin` against the hash above. |
| VM will not start | VirtualBox too old, or nested virtualization off. Try `run/unlock.py --dry-run` and read `%TEMP%\stadia-unlock\serial.log`. |

More: [docs/troubleshooting.md](docs/troubleshooting.md).

## Credits

- The exploit itself is **Thomas Hebb's** [nxp-sdp-overrun](https://codeberg.org/tchebb/nxp-sdp-overrun)
  — a 3-byte overflow in the BootROM's HID report buffer, and a genuinely good
  writeup. This repo only solves *getting the bytes out on Windows*.
- [Tiny Core Linux](http://tinycorelinux.net/) for a 24 MB distro that boots in
  five seconds and has `hidraw` built into the kernel.
- VirtualBox's USB filter driver, which is the one signed kernel component that
  will hand a HID device to userspace without a driver swap.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE) and [NOTICE](NOTICE) — the payload is
a derivative of GPL-3.0 code, so the whole thing is GPL-3.0.

中文说明见 [README.zh-CN.md](README.zh-CN.md)。
