# payload.bin

2047 bytes. SHA-256 `8b9e475ea73e49f7c1c587569f9cff2b859581c22de805b068f222032354a6ab`.

This is the single HID report that reopens HAB. It is not something written by
hand — it is the output of Thomas Hebb's
[nxp-sdp-overrun](https://codeberg.org/tchebb/nxp-sdp-overrun) exploit, run in
its permanent mode:

```sh
git clone https://codeberg.org/tchebb/nxp-sdp-overrun
cd nxp-sdp-overrun
python3 -m pip install keystone-engine hidapi
python3 main.py --permanent -w ../payload.bin
sha256sum ../payload.bin     # 8b9e475e…
```

Byte 0 is `0xFF`: a report ID the BootROM does not expect, which is deliberate —
the payload is not a valid SDP command, it is a memory-corruption primitive.

## What is in it

Laid out as one 2047-byte report:

1. a forged `usb_device_struct_t` whose endpoint callbacks point a few kilobytes
   further in,
2. forged EHCI state plus fake controller registers that make the USB stack
   believe an endpoint has a completed transfer waiting,
3. position-independent shellcode that the callback lands on — it calls the
   BootROM's `enable_mpu()` workaround path, clears `OCOTP.SW_STICKY` and blows
   the `FIELD_RETURN` fuse.

Because the pointer being corrupted is only read by `sdp_usb_pump()` on the next
loop iteration, the transfer that carries the payload completes cleanly before
the corruption takes effect. That is why one report is enough, and why the
report has to be exactly 2047 bytes.

`--permanent` is the eFuse path. Without it, `main.py` patches the BootROM in
RAM and reopens HAB only for the current boot, which is useless here: the fuse
has to be blown once, from a machine that can send the report at all.

## Why a generated binary is committed

The generator cannot run on the machines this tool targets: it needs `hidapi`,
`keystone-engine` and — crucially — a HID stack that will send 2047 bytes, i.e.
not Windows. Keeping the artifact in the tree means users never have to build
it, and the hash above is the contract: `build/build_iso.py --verify` checks the
ISO against it, so a corrupted payload cannot ship silently.

If you regenerate it and the hash differs, do not assume the new file is better:
keystone versions and upstream commits change the shellcode. Check the
difference in the upstream repo first.

Note that some antivirus products delete `main.py` on execution
(HEUR:Trojan/Python.ShellLoader and friends). That is expected, unrelated to
this repo, and one more reason the finished artifact lives here.

## Licensing

`payload.bin` is a derivative work of GPL-3.0 code, which is why this whole
repository is GPL-3.0. See `../NOTICE`.
