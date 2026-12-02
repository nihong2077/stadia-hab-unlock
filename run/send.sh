#!/bin/sh
# Native Linux path: write the payload straight into the controller's hidraw node.
#
#   sudo sh run/send.sh                 # uses ../payload/payload.bin
#   sudo sh run/send.sh /path/to.bin
#
# This needs no VirtualBox -- Linux hidraw forwards a 2047-byte write as-is,
# which is the whole reason the VM exists on Windows. See docs/why-a-vm.md.
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
BIN=${1:-$HERE/../payload/payload.bin}

if [ "$(id -u)" -ne 0 ]; then
    exec sudo -- sh "$0" "$@"
fi

[ -f "$BIN" ] || { echo "[x] missing payload: $BIN" >&2; exit 1; }
SIZE=$(wc -c < "$BIN")
if [ "$SIZE" -ne 2047 ]; then
    echo "[x] payload is $SIZE bytes, expected 2047" >&2
    exit 1
fi

# The HID stack usually loads itself on plug-in; asking again is harmless.
for m in ehci-hcd ehci-pci ohci-hcd xhci-hcd usbhid hid-generic; do
    modprobe "$m" 2>/dev/null || true
done

find_dev() {
    for h in /sys/class/hidraw/hidraw*; do
        [ -e "$h" ] || continue
        if grep -qi 'HID_ID=0003:00001FC9:00000135' "$h/device/uevent" 2>/dev/null; then
            echo "/dev/$(basename "$h")"
            return 0
        fi
    done
    return 1
}

DEV=""
i=0
while [ "$i" -lt 20 ]; do
    DEV=$(find_dev) || DEV=""
    [ -n "$DEV" ] && break
    i=$((i + 1))
    sleep 0.5
done

if [ -z "$DEV" ]; then
    echo "[x] no 1fc9:0135 hidraw device" >&2
    echo "    Enter SDP mode: unplug, hold ... (three dots, left) while plugging" >&2
    echo "    in, then press ..., Assistant, A and Y once each." >&2
    echo "    It should then show up as 'SP Blank RT Family'." >&2
    ls /dev/hidraw* 2>/dev/null || true
    exit 1
fi

echo "[*] device: $DEV"
cat "$BIN" > "$DEV"
echo "[*] wrote $SIZE bytes; the controller is re-enumerating"
sleep 3
echo "[*] done. It should now identify as 'FR Blank RT Family'."
echo "    This burned the FIELD_RETURN eFuse -- it is one-way."
