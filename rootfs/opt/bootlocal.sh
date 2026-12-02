#!/bin/sh
# auto-unlock: push /payload.bin into the NXP SDP controller, then power off.
say() { echo "[unlock] $*" >/dev/console 2>/dev/null; echo "[unlock] $*" >/dev/ttyS0 2>/dev/null; }
say "start"
for m in ehci-hcd ehci-pci ohci-hcd xhci-hcd usbhid hid-generic; do
    modprobe "$m" 2>/dev/null
done
last=""
i=0
while [ "$i" -lt 240 ]; do
    for h in /sys/class/hidraw/hidraw*; do
        [ -e "$h" ] || continue
        n=$(basename "$h")
        id=$(grep -i '^HID_ID=' "$h/device/uevent" 2>/dev/null)
        if [ "$n|$id" != "$last" ]; then say "see $n $id"; last="$n|$id"; fi
        case "$id" in
        *1FC9*0135*|*1fc9*0135*)
            cat /payload.bin > "/dev/$n"
            say "written to $n"
            sleep 3
            poweroff -f
            exit 0
            ;;
        esac
    done
    i=$((i+1))
    sleep 0.5
done
say "timeout, no 1fc9:0135 hidraw"
sleep 900
