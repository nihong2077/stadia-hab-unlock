# Why a VM is the only way in on Windows

## The one-sentence version

The unlock has to do two things Windows will not allow: push **2047 bytes in a
single HID output report** (the host stack refuses anything longer than the
descriptor's 1024 + 1), and run a payload that **antivirus deletes on sight**.
A twelve-second Linux guest does both without asking the host for permission.

## Wall one: the report cannot be sent

Windows will not send a report longer than the device's report descriptor says
it can be (1024 + 1 report-ID byte = 1025). Linux `hidraw` forwards whatever you
write. So we borrow a Linux kernel for twelve seconds.

## Wall two: the payload gets flagged

Handing someone a Python script (or a packed `.exe`) that forges kernel
structures and overwrites a pointer in the BootROM is, from an antivirus'
point of view, indistinguishable from handing them a loader. Static and
behavioural engines both go for it — the usual verdict is a
`HEUR:Trojan/Python.ShellLoader`-style family, and the file is deleted or
quarantined before it runs:

```
Note that some antivirus products delete `main.py` on execution
(HEUR:Trojan/Python.ShellLoader and friends).
                                        — payload/README.md
```

Whitelisting an unsigned shellcode loader is a non-starter as a distribution
strategy: it trains users to click through exactly the dialog they should not,
and half of them will not find the setting. Running the payload inside a guest
sidesteps the question — the host's scanner never sees the file, because the
file only exists on a ramdisk that is destroyed with the VM.

## Where the number comes from

The Stadia controller's MCU runs NXP's BootROM, which exposes **Serial Download
Protocol** over USB HID at `1FC9:0135`. Thomas Hebb's
[nxp-sdp-overrun](https://codeberg.org/tchebb/nxp-sdp-overrun) abuses a
three-byte overflow in the BootROM's 2048-byte `sdp_hid_request` buffer: the
report payload is copied to offset 3 instead of 0, so the low three bytes of the
`usb_device_struct_t` pointer in the next global get overwritten. The header,
the forged structures and the shellcode all have to arrive in **one** report of
`0x7FF` = 2047 bytes, report ID `0xFF`, because the corruption takes effect
immediately after the transfer completes.

The device's HID report descriptor declares a 1024-byte output report (the
BootROM's own buffer is 2048, but it never advertises more than 1024). Every
mainstream HID stack treats that as a hard limit:

| Layer | Behaviour with a 2047-byte report |
|---|---|
| Windows `hidusb` + `HidD_SetOutputReport` | `ERROR_INVALID_PARAMETER`; the IOCTL length is checked against `OutputReportByteLength`. |
| Windows `WriteFile` on a HID handle | Same check, same failure. |
| Chrome WebHID | Validates against the descriptor it parsed; rejects the report before it reaches the device. |
| Chrome WebUSB | `claimInterface` on a HID-class interface is refused: class `0x03` is protected. |
| Linux `hidraw` | `write()` sends up to `HID_MAX_BUFFER_SIZE` (16384) and does not consult the descriptor. |
| macOS IOHIDDevice | `setReport` with a longer buffer: works in practice, but the APIs are awkward and the device may need `kIOHIDOptionsTypeSeizeDevice`. |

Only the last two are viable, and only Linux is scriptable enough to bake into
an image.

## The options that were actually tried

| Approach | Verdict |
|---|---|
| WebHID from the existing flashing page | Report capped at 1025 bytes. Dead end — this is the reason the whole VM exists. |
| WebUSB | Blocked: HID class interfaces are on Chrome's protected list. |
| WebUSB + a WinUSB-bound device (Zadig) | Works, but requires replacing the driver. Afterwards the controller no longer appears as a normal HID device on that machine, which is a poor trade for a tool you hand to strangers. |
| WSL2 + usbipd | Needs WSL2, `usbipd-win`, a kernel with USB/IP, admin rights, and a reboot or two. The audience for a one-shot unlock will not do this. |
| QEMU + UsbDk | UsbDk is a kernel driver whose last meaningful release predates 2021; its signature lifetime and Windows 11 compatibility are a liability, and QEMU itself is frequently flagged. |
| QEMU + portable WinUSB stack | Same driver swap as Zadig, packaged differently, more false positives. |
| **VirtualBox USB filter** | Ships with an Oracle-signed installer, hands the device to a guest without touching the host driver, and `VBoxManage` drives it entirely from the command line. |

The cost is a 170 MB VirtualBox install. Since the fuse only needs blowing once
per controller, and every later firmware write goes through WebHID like normal,
that trade is worth it.

## What the VM actually does with the device

VirtualBox's USB filter (`--vendorid 1fc9 --productid 0135`) claims the device
the moment the guest boots. The host driver is detached for the duration — which
is exactly what makes this work, because the HIDClass driver's length check is
no longer in the path. Inside the guest, `usbhid` binds, `hidraw` exposes
`/dev/hidraw0`, and `bootlocal.sh` does:

```sh
cat /payload.bin > /dev/hidraw0
```

One `write()` of 2047 bytes. The BootROM overflows, the shellcode runs before
`BootROM` locks `FIELD_RETURN`, and the eFuse is blown.

Then the guest powers off, VirtualBox releases the device, and Windows
re-enumerates it — now calling itself `FR Blank RT Family`.

## When you do not need any of this

- **Linux host**: skip the VM. `sudo sh run/send.sh` (or literally
  `cat payload.bin > /dev/hidraw0`) does the same thing natively. The VM is a
  Windows necessity, not a necessity of the technique.
- **macOS host**: `IOHIDDeviceSetReport` with a 2047-byte buffer does the same
  thing; there is no script for it here, but the VM also works.
- **A controller that is already `FR Blank`**: nothing to do. The fuse is
  one-way; re-running the payload is pointless.
- **Any firmware write after the unlock**: normal WebHID flashing. HAB being
  open is what makes the unsigned image boot, not what makes it writable.
