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
`/sys/bus/usb/devices` has only the root hubs. VirtualBox is failing to detach
the device from the host driver, so nothing ever reaches the guest.

Three tell-tale signs, all from the same cause:

- `VBoxManage list usbhost` shows **no `Product:` line** for the controller,
  even though every other device has one.
- Manual attach fails with `USB device ... is busy with a previous request`.
- `VBoxSVC.log` (in `%USERPROFILE%\.VirtualBox\`) contains
  `state 'CapturingForVM[Detach]'`.

#### Cause: a USB filter driver from security software

Antivirus / endpoint protection products register an **upper filter driver on the
whole USB device class** and inspect every device as it is attached. VirtualBox
asks that driver to release the device, the request never completes, and the
capture hangs in `CapturingForVM[Detach]` forever.

The driver name differs per product, so look for anything unexpected in the USB
class filters:

```powershell
$k = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{36fc9e60-c465-11cf-8056-444553540000}'
(Get-ItemProperty $k).UpperFilters
```

A clean Windows machine usually has nothing there (or only `usbstor`). Anything
else is a device monitor belonging to a security product — names containing
`devmon` or `usbflt` are the usual pattern. Confirm it is loaded:

```powershell
Get-CimInstance Win32_SystemDriver |
  Where-Object { $_.Name -like '*devmon*' } |
  Select-Object Name, State, StartMode
```

`usbipd` reports the same thing as `Unknown USB filter '<name>' may be
incompatible with this software`. **Exiting the tray icon is not enough** — the
kernel driver stays loaded (`State: Running`) and keeps blocking the detach.

Fix, in this order:

1. In the security software, turn off its **device control / USB device
   monitoring** feature, or add `1FC9:0135` to its trusted-device list. No reboot
   needed; the filter stops vetoing immediately.
2. **Unplug and replug the controller** while holding ⋯. This makes
   `VBoxUSBMon` throw away the stale device object that is still stuck in
   `CapturingForVM`.
3. Run the launcher again.

You know it worked when the passthrough is real — not merely "Captured":

```
Product:            FR Blank RT Family              <- string descriptors readable again
Manufacturer:       NXP SemiConductors Inc
Current State:      Captured
Address:            \\?\usb#vid_80ee&pid_cafe#...   <- VBox's virtual ID, i.e. detached from Windows
```

and the serial log reaches `see hidraw0 HID_ID=0003:00001FC9:00000135`.

If the feature cannot be turned off, stop the driver loading and reboot:

```powershell
sc.exe config <driver-name> start= disabled     # admin; back to start= boot
```

#### If no security software is involved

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
1. **The controller was not in SDP mode.** It has to be *plugged in while
   holding* the Options button (⋯, the left of the two dot-buttons). Windows
   should list it as `SP Blank RT Family`. If it lists as the normal controller
   name, unplug and try again.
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
