# Troubleshooting

## Read the serial log first

Every failure mode is visible in the guest's serial output. The launchers stream
it live; the raw file is at `%TEMP%\stadia-unlock\serial.log` (`unlock.bat`
writes to `%TEMP%\stadia-unlock.log` instead).

| Log | Meaning | Fix |
|---|---|---|
| empty | Guest never booted, or booted something else | Check the ISO hash; make sure VirtualBox boots the DVD first |
| `[unlock] start` only | Guest is up, no controller visible | USB passthrough failed — see below |
| `see hidraw0 HID_ID=0003:00001FC9:00000135` then nothing | Found it, but the write hung | Usually a bad cable/hub; try a direct port |
| `written to hidraw0` | Payload delivered | If the device still says `SP Blank`, see "fuse did not blow" |
| `timeout, no 1fc9:0135 hidraw` | 120 s without the device | The controller was not in SDP mode when the VM started |

### "Captured", but the guest never sees it

Log stops after `[unlock] start`, `VBoxManage list usbhost` says
`Current State: Captured`, Windows still lists the device, and the guest's
`/sys/bus/usb/devices` has only the root hubs.

The tell is one missing line in the listing:

```
VendorId:           0x1fc9 (1FC9)
ProductId:          0x0135 (0135)
Manufacturer:       NXP SemiConductors Inc
Product:            FR Blank RT Family      <- absent when this happens
Current State:      Captured
```

Every other device on the host has a `Product:` line. When this one does not,
VirtualBox cannot open it either, so it never gets detached from Windows and
never reaches the guest. A manual `controlvm ... usbattach` then fails with
`busy with a previous request`, and `VBoxSVC.log` shows
`state 'CapturingForVM[Detach]'`.

This is a **bad enumeration on the controller side**, not a host problem, and
not a driver conflict. It survives restarting VirtualBox and `VBoxSVC`, because
the stale device object lives in the `VBoxUSBMon` kernel driver.

#### Fix

1. **Redo the SDP sequence**: unplug the cable; hold ⋯ while plugging it back
   in, then release; press ⋯, Assistant, A and Y once each. That is what clears
   it, and it is the only thing that reliably did.
2. If that is not enough, **unplug the cable first**, then **power the controller
   off**: hold the Stadia button for about four seconds until the light goes out,
   wait a few seconds, press it once to power on, power off again, and repeat the
   sequence from the top. Unplugging is not a power cycle — the battery keeps the
   MCU running and preserves the half-finished USB state, which is why the
   buttons have to be pressed while the cable is out.

Check before running the launcher again:

```
Product:            FR Blank RT Family              <- readable again
Current State:      Captured                        <- and actually taken over
Address:            \\?\usb#vid_80ee&pid_cafe#...   <- VBox's virtual ID, i.e. detached from Windows
```

The serial log should then reach `see hidraw0 HID_ID=0003:00001FC9:00000135`.

#### What it is not

Tested on the same machine with antivirus running and its USB device monitoring
**enabled**: the controller passed through normally, `hidraw0` appeared in the
guest, and the payload was written. Security software is not the cause — do not
disable it on account of this tool.

#### If it still fails

Two quick controls separate the remaining cases:

- A **full-speed** HID device (a wireless mouse receiver, say) on the same port
  passes through fine → the VM, the filter and the image are all working.
- A **high-speed** device (a webcam) also fails, with the Extension Pack
  installed → this host's VirtualBox cannot attach high-speed devices at all.
  That is a host/USB-controller problem, not something the image can fix.

Workarounds: a port directly on the motherboard rather than a hub or front
panel, a different cable, or another machine. `--dry-run` still verifies
everything on the software side.

## The guest never sees the controller

In order of likelihood:
1. **The controller was not in SDP mode.** It takes three steps, in this order:
   unplug the cable; hold **⋯** (the three dots on the left) while plugging it
   back in, then release; then press each of **⋯, Assistant, A, Y** once.
   It should then appear as `SP Blank RT Family` (`1FC9:0135`). If it shows up
   under its normal name, the key sequence did not take — unplug and start over.
   Stuck in SDP and unable to get out? **Unplug the cable first**, then hold the
   centre **Stadia** button for about four seconds to force it off, press it once
   to power on, power off again, and repeat from the top.
2. **Something else grabbed the USB device.** Phone managers, ADB, another
   hypervisor, a USB monitor, a controller remapper (DS4Windows, XOutput,
   Steam Input). Quit them; the VirtualBox filter needs an exclusive claim.
3. **A hub or dock is in the way.** Some hubs re-enumerate devices in a way the
   filter misses. Use a direct port on the machine.
4. **No USB controller in the VM.** Confirm with
   `VBoxManage showvminfo <vm> | findstr USB`. If `--usbehci on` failed because
   the Extension Pack is missing, that is fine — OHCI 1.1 is enough for a
   full-speed device — but the VM still needs `--usb on`.
5. **VirtualBox itself is unhappy.** `E_ACCESSDENIED` / "The object is not
   ready" means the launching process cannot talk to `VBoxSVC` (common when a
   service or a low-integrity process starts it). Run the launcher from a normal
   terminal as your own user.

## "written to" appeared, but the controller still says SP Blank

The payload was accepted but the fuse did not blow. Three things to check:

1. **Was it really the right report?** Compare `payload/payload.bin` against
   `8b9e475ea73e49f7c1c587569f9cff2b859581c22de805b068f222032354a6ab`. A single
   wrong byte turns this into a no-op write.
2. **Try again.** The device sometimes re-enumerates mid-write; a second run
   from a clean SDP entry usually lands.
3. **Check the ordering.** The payload must be written while the BootROM still
   has `FIELD_RETURN` unlocked, i.e. during the SDP session that started when you
   plugged in. If the launcher took minutes to get to the write (slow USB
   passthrough handshake), start over.

## It says the controller is already FR Blank

That is success. `FIELD_RETURN` is one-way, and the launcher refuses to run
again on purpose: there is nothing left to blow, and writing 2047 bytes into a
device that already booted into field-return mode is pointless risk.

From here on, firmware writes are ordinary WebHID flashing of an unsigned
image.

## VirtualBox will not start the VM

- **`VT-x/AMD-V is not available`** — nested virtualization is disabled (this
  happens inside other VMs). Enable it, or run on the host.
- **`Extension Pack` errors** — you do not need it. The launcher passes
  `--usbehci on` and ignores the failure.
- **`Cannot register the DVD image`** — the ISO path has a character VirtualBox
  dislikes, or the file is still being written. Use `--iso` to point at an
  ASCII path.

## The build fails

| Error | Cause |
|---|---|
| `pycdlib is required` | `python3 -m pip install pycdlib` |
| `rebuilt initramfs does not fit in place` | You edited `bootlocal.sh` to be much larger, or `payload.bin` changed. Drop another module in `DROP_MODULES`, or shrink the script. |
| `expected 2 volume descriptors, patched 0` | The base image is not the expected `CorePure64-16.2.iso`; check its SHA-256. |
| `checksum mismatch` while downloading | The mirror is stale or serving an HTML error page. Delete `build/CorePure64-16.2.iso` and retry; the script tries tinycorelinux.net and a mirror in turn. |

## Is my controller bricked?

No — but let us be precise about what this does:

- It **permanently opens** secure boot on that MCU. That is the intent, and it
  is not reversible.
- It does **not** touch the firmware. A failed run leaves the controller exactly
  as it was, in SDP mode, ready to try again.
- If a later firmware write goes wrong, the controller can be recovered by
  flashing the stock image over WebHID — the bootloader is not what gets
  modified here.
