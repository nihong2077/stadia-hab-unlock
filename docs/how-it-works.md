# How the image is put together

Everything here is derived from the official
`CorePure64-16.2.iso` (SHA-256 `c954b290…`). There is no forked distro and no
hand-edited binary in git — `build/build_iso.py` produces the whole thing from
the upstream disc plus three files in this repo.

## The three edits

| File | Change |
|---|---|
| `/opt/bootlocal.sh` | Replaced. The stock file is a 51-byte placeholder; ours is 892 bytes and does the actual work. |
| `/payload.bin` | Added at the initramfs root, 2047 bytes. |
| `/boot/isolinux/isolinux.cfg` | `timeout 300` → `timeout 5`, patched in place at the same length. |

Five kernel modules are dropped to make room:
`bnx2x`, `ice`, `mlx5_core`, `mlxsw_spectrum`, `cifs` — 1,829,805 bytes
uncompressed of network/storage drivers that a machine with no NIC will never
load. That is the entire reason the rebuilt archive can be written back over the
original's extents:

```
corepure64.gz  16,854,643 B  ->  15,265,504 B
```

## Why in place, and why the module list matters

`corepure64.gz` lives inside the El Torito boot image area. Rather than
rebuilding an ISO from scratch (and getting the boot catalog, the boot info
table or the hybrid MBR wrong), the builder uses pycdlib's `InPlaceEditor` to
overwrite the existing file's extents. That only works if the new file is **not
larger** than the old one — hence the module diet, and hence the hard failure in
the script if the archive ever grows.

`isolinux.cfg` gets a same-length patch (`timeout 300` → `timeout 5  `) so its
directory record never changes size either.

## Boot chain inside the guest

```
isolinux
  └─ /boot/vmlinuz64 + /boot/corepure64.gz
       └─ /init
            └─ /etc/init.d/tc-config
                 └─ /opt/bootsync.sh
                      └─ /opt/bootlocal.sh &     ← ours
```

`hidraw`, `usbhid`, `hid-generic` and `ehci_hcd` are **built into** the Tiny
Core kernel, so this works even before any module loading. The `modprobe` calls
in `bootlocal.sh` are belt-and-braces.

## What `bootlocal.sh` does

```sh
say "start"                                   # to /dev/console and /dev/ttyS0
for m in ehci-hcd ehci-pci ohci-hcd ... ; do modprobe "$m"; done
# poll for up to 120 s
for h in /sys/class/hidraw/hidraw*; do
    id=$(grep -i '^HID_ID=' "$h/device/uevent")   # HID_ID=0003:00001FC9:00000135
    ...
    cat /payload.bin > "/dev/$h"
    say "written to $h"
    sleep 3
    poweroff -f
done
```

It identifies the device by `HID_ID` rather than by guessing `hidraw0`, so a
host with other HID devices cannot send the payload to the wrong thing. If the
device never appears, it logs `timeout, no 1fc9:0135 hidraw` and then sleeps —
the VM stays alive so a late USB attach can still work, and the launcher kills
it at its own timeout.

## The serial console is the whole debugging story

The VM runs headless; there is no window to look at. Instead:

```
VBoxManage modifyvm <vm> --uart1 0x3F8 4 --uartmode1 file <path>
```

`bootlocal.sh` writes every line to both `/dev/console` and `/dev/ttyS0`, so the
launcher can tail the log and tell you exactly how far it got:

| Log | Meaning |
|---|---|
| *(nothing)* | The guest never reached `bootlocal.sh`: bad ISO, or the VM did not boot from it. |
| `[unlock] start` | The image is good; the script is running. |
| `[unlock] see hidraw0 HID_ID=…` | The USB filter worked and the controller is visible in the guest. |
| `[unlock] written to hidraw0` | The 2047 bytes went out. This is the point of no return. |
| `[unlock] timeout, no 1fc9:0135 hidraw` | The guest booted but never saw the device. |

## VM shape

| Setting | Value | Why |
|---|---|---|
| memory / cpus | 256 MB, 1 | Tiny Core runs in the initramfs; nothing is installed. |
| NIC / audio | none | No network, no attack surface, no drivers to load. |
| boot | DVD only | Cannot fall through to a disk. |
| USB | `--usb on` | The filter needs the USB controller. |
| USB 2.0 | `--usbehci on`, tolerated failure | Needs the Extension Pack; the controller is full-speed, so OHCI is fine. |
| USB filter | `1fc9:0135` | Grabs the controller the moment the guest starts. |
| UART | `0x3F8`, file | The only output channel. |

The VM is created, used, and `unregistervm --delete`d on every run. Nothing is
kept: no disk, no snapshot, no leftover machine in the VirtualBox list.

## Dry run

`run/unlock.py --dry-run` (or `unlock.bat /dry`) builds the VM **without** the
USB filter, waits for `[unlock] start`, and powers it off. It proves the image,
the VirtualBox install and the launcher all work, without going anywhere near an
eFuse.

## Reproducibility

Three things would otherwise make every build differ:

1. **gzip**: written with `mtime=0` at level 9, byte-identical to the image that
   was field-tested.
2. **cpio headers**: untouched members keep their original 110-byte header,
   name padding and inode numbers. The new `/payload.bin` member is synthesized
   deterministically (inode 1907, mtime 0).
3. **ISO volume descriptors**: pycdlib stamps the modification date with "now".
   The builder copies that 17-byte field back from the upstream ISO, so the only
   difference between two builds is nothing at all.

Result: two runs of `build_iso.py` produce the same SHA-256, and `--verify`
re-checks any ISO against the recipe (payload bytes, `bootlocal.sh`, the five
dropped modules, the 5-second timeout).
