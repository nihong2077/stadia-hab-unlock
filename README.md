# stadia-hab-unlock

[中文](#中文) · [English](#english)

Unlock the Google Stadia Controller's secure boot (NXP HAB) from Windows, by
working around the two things Windows will not do: send a 2047-byte HID report,
and run the unlock payload without the antivirus eating it. / 用一台 24 MB 的
Linux 虚拟机解开 Stadia 手柄的安全启动（NXP HAB），绕开 Windows 的两道坎：
发不出 2047 字节的 HID 报文，以及解锁脚本会被杀毒软件判成病毒。

![虚拟机写完载荷后设备变成 FR Blank](docs/flow.svg)

---

## 中文

给 **Google Stadia 手柄**解开安全启动（NXP HAB）。在 Windows 上有两道坎，
这个项目存在的全部理由就是同时绕开它们：

**坎一 · 长报文发不出去。** 解锁要一次性写入 **2047 字节**的 HID 报告。Windows 的
HID 协议栈按报告描述符校验长度，而这颗芯片只声明 1024 字节（`OutputReportByteLength`
= 1025），所以宿主机上——浏览器 WebHID、WebUSB、普通 HID 库——**一个都发不出去**。
这不是权限问题，是协议栈写死的行为。

**坎二 · 解锁脚本被杀毒软件判成病毒。** 那段 SDP overrun 载荷的宿主侧脚本（Python
或打包后的可执行文件），落地就会被启发式引擎拦下：删文件、隔离、或者直接拒绝执行
（`HEUR:Trojan/Python.ShellLoader` 这一类）。要求每个用户先去加白名单，等于没做。
详见 [payload/README.md](payload/README.md)。

**一台 24 MB 的虚拟机同时解决这两件事：**

- guest 里是 Linux 的 `hidraw`，**不看描述符长度**，2047 字节照发；
- 载荷和脚本都在 guest 里跑，**宿主的杀毒软件扫不到它**。

用完虚拟机自己关机，宿主机上什么都不留。所以这台虚拟机不是"为了方便"，
是这个方案在 Windows 上唯一能成立的形式。

**实测状态**：已在真实手柄上跑通整条链路 —— Windows 抓设备、VirtualBox 交付、
guest 里出现 `hidraw0`、串口输出 `written to hidraw0`。唯一没有复现过的，是
「`SP` 变成 `FR`」这个熔丝跳变本身（手上只有已解锁的设备，而熔丝不可逆、不能反着验）。
踩到的坑都写进 [docs/troubleshooting.md](docs/troubleshooting.md) 了。

> **这一步烧的是 eFuse，永久不可逆。**
> `FIELD_RETURN` 会把 MCU 变成「field return」状态：可以启动未签名固件、SWD 可调试、
> HAB 永久打开。只对**你自己拥有**的手柄做，而且只在确实要刷自制固件时才做。
> 没有回头路，也没有任何担保，见 [LICENSE](LICENSE)。

### 快速开始

**Windows**（不需要 Python，双击就行）

1. 装 [VirtualBox](https://www.virtualbox.org/wiki/Downloads) 7.x。基础包就够 ——
   Extension Pack 只是加 USB 2.0/3.0。
2. 从 [Releases](../../releases) 下 `stadia-hab-unlock-win.zip`，解压到一个**空文件夹**，
   里面已经带了 `unlock.iso`。或者自己构建（见下）。
3. 双击 `unlock.bat`，按屏幕提示配合。**手柄要先切到 SDP 模式**，方法见下一节。

其余全是自动的：找 VirtualBox、等设备、开虚拟机、写完关机、报告结果、清理虚拟机。
**已经解锁过的手柄它会直接告诉你"没什么可做的"然后退出**，不会重复烧熔丝。

### 进入 SDP 模式

![按这四个键](docs/sdp-keys.svg)

1. 把线**拔掉**。
2. 按住 **⋯**（左侧那颗三个点），插上 USB-C，然后松手。
3. 再依次按一下这四个键：**⋯、Assistant、A、Y**（上图蓝色标记的四个）。

成功后设备名会变成 `SP Blank RT Family`，VID:PID 为 `1FC9:0135`。
装好 VirtualBox 的前提下，`unlock.bat /dry` 之外可以用设备管理器确认。

**卡在这个状态出不来怎么办**：**先把线拔掉**，再长按中间的 **Stadia** 键约 4 秒强制关机；
然后按一下开机、再关机，回到第 1 步重来。手柄是电池供电，**拔线不等于断电**，
所以顺序按错之后，光拔插是回不到正常状态的。

两条命令行用法：

```
unlock.bat           真的烧
unlock.bat /dry      只启动虚拟机，不碰设备（验证环境用）
```

**Linux**（不需要虚拟机）

```sh
sudo sh run/send.sh
```

Linux 的 `hidraw` 本来就不看描述符长度，一句 `cat /payload.bin > /dev/hidraw0` 就够了，
所以这台虚拟机只是 Windows 的必需品，不是这套方案的必需品。macOS 走 `IOHIDDevice`
也有同样能力，本仓库未附脚本。

Windows 上还有 `run/unlock.py`（需要 Python），和 `unlock.bat` 行为一致，方便脚本化。
所有启动器在成功失败后都会把虚拟机 poweroff + unregister 掉，不留后台进程。

### 它是怎么跑的

```
isolinux ──▶ /boot/vmlinuz64 + corepure64.gz
                 │
                 ▼
        /etc/init.d/tc-config ──▶ /opt/bootsync.sh ──▶ /opt/bootlocal.sh &
                 │
                 ▼
   等 /sys/class/hidraw/* 里出现 HID_ID=0003:00001FC9:00000135
                 │
                 ▼
        cat /payload.bin > /dev/hidrawN     ← 2047 字节，一次报告
                 │
                 ▼
        sleep 3 ; poweroff -f
```

全程可观测：虚拟机的串口被重定向到文件（`--uart1 0x3F8 4 --uartmode1 file`），
`bootlocal.sh` 同时往 `/dev/console` 和 `/dev/ttyS0` 打日志。一次成功的运行长这样：

```
[unlock] start
[unlock] see hidraw0 HID_ID=0003:00001FC9:00000135
[unlock] written to hidraw0
```

之后手柄枚举成 `FR Blank RT Family`，不再是 `SP Blank RT Family`。VID/PID 不变，
产品字符串是熔丝烧断的唯一外部证据。12 秒一次，每支手柄只需要做一次。

#### 为什么不在宿主机上直接发

| 方案 | 结论 |
|---|---|
| WebHID / 浏览器 | **不行。** Chrome 按描述符校验，封顶 1025 字节。 |
| WebUSB | **不行。** HID 类接口属于受保护接口类，`claimInterface` 直接被拒。 |
| WinUSB + libusb（Zadig） | 能发，但要换设备驱动，换完设备在 Windows 里「消失」；这种组合本身也更容易被杀软重点照顾。 |
| QEMU + UsbDk | UsbDk 是 2021 年前的内核驱动，签名时效和 Win11 兼容有风险。 |
| QEMU + WinUSB 便携包 | 同样要换驱动，误报率更高。 |
| **VirtualBox USB 过滤器** | **可以。** 随官方签名安装器一起装，不换驱动；载荷只存在于 guest 的 ramdisk 里，宿主杀软**根本看不到它**。 |

代价是一次安装 VirtualBox。熔丝烧断之后，后面每次刷固件都走正常的 WebHID 通道。
细节见 [docs/why-a-vm.md](docs/why-a-vm.md)。

### 从源码构建

镜像是官方 [Tiny Core Linux](http://tinycorelinux.net/) 16.2 `CorePure64` 光盘加
三处改动，由一个脚本完成：

```sh
python3 -m pip install pycdlib
python3 build/build_iso.py
```

脚本会下载上游 ISO（SHA-256 固定）、解开 `corepure64.gz`、替换 `/opt/bootlocal.sh`、
加入 `/payload.bin`、删掉五个用不到的网卡/存储模块（让新档案塞得回原位置）、
把 isolinux 等待从 30 秒改成 5 秒，然后把新 initramfs **原地写回**，保住 El Torito
引导记录。

构建是可复现的 —— 同样输入，同样字节：

| 产物 | SHA-256 |
|---|---|
| `CorePure64-16.2.iso`（上游） | `c954b2900fbbd38c2da156525819de8c80c4cc7a7ffde61a89b10f4a99985ebc` |
| `unlock.iso` | `6848953248b2d596d7ab0a804d5fdb8fea3eb32754d0f327aef745be7ee732e2` |
| 里面的 `corepure64.gz` | `3f8119cbb26b6c50f943435ce851fe852eaca3d94cb2e361fdd4e8d2d5e2d586` |
| `payload.bin` | `8b9e475ea73e49f7c1c587569f9cff2b859581c22de805b068f222032354a6ab` |

其中 initramfs 的哈希最值得看：它和当初在真机上实测通过的那份**逐字节相同**。
校验任意一份 ISO 是否符合配方：

```sh
python3 build/build_iso.py --verify dist/unlock.iso
```

### 仓库结构

```
build/build_iso.py       可复现构建 + 校验，git 里不放二进制
payload/payload.bin      2047 字节的 SDP overrun 载荷（来历见 payload/README.md）
rootfs/opt/bootlocal.sh  虚拟机里开机执行的那段脚本
run/unlock.bat           双击入口，调 unlock.ps1（Windows 免 Python 的主路径）
run/unlock.ps1           向导本体：找 VBox/镜像、等设备、查过滤驱动、跑、清理
run/unlock.py            VirtualBox 驱动（需要 Python，适合脚本化）
run/send.sh              Linux 宿主机原生路径，不用虚拟机
docs/                    设计说明、Windows HID 那堵墙、排错
```

### 排错了看这里

| 现象 | 含义 |
|---|---|
| `no 1fc9:0135 device` | 没进 SDP 模式。按 [进入 SDP 模式](#进入-sdp-模式) 的三步重来一遍（拔线 → 按住 ⋯ 插上松手 → 按 ⋯、Assistant、A、Y）。 |
| 卡在启动、日志一行都没有 | VirtualBox 没抢到设备：别经过 USB Hub，关掉其他会抓 USB 的软件。 |
| 日志停在 `[unlock] start`，guest 里没有设备 | 若 `list usbhost` 里这台没有 `Product:` 行，说明这次枚举异常，VBox 打不开它。按 [进入 SDP 模式](#进入-sdp-模式) 重来一遍即可恢复；仍不行就长按 Stadia 键关机再试。 |
| 重来后还是不行 | 宿主机 USB 通道问题：有些机器上 VBox 挂不上高速设备。换机箱后面板直连的口、换根线再试。 |
| `written to hidraw0` 但还是 `SP Blank` | 载荷进去了但熔丝没烧断。重新进 SDP 再跑一次；对照哈希确认 `payload.bin` 没被改。 |
| 虚拟机起不来 | VirtualBox 版本太老或没开嵌套虚拟化。先跑 `--dry-run`，日志在 `%TEMP%\stadia-unlock\serial.log`。 |

更细的：[docs/troubleshooting.md](docs/troubleshooting.md)。

### 致谢与许可

- 漏洞本身是 **Thomas Hebb** 的 [nxp-sdp-overrun](https://codeberg.org/tchebb/nxp-sdp-overrun)：
  BootROM 的 HID 报告缓冲区偏移了 3 字节，以及一份写得很清楚的报告。这个仓库只解决
  *怎么在 Windows 上把字节发出去*。
- [Tiny Core Linux](http://tinycorelinux.net/)：24 MB 的发行版，五秒开机，`hidraw`
  还是编进内核的。
- VirtualBox 的 USB 过滤器驱动：唯一一个愿意在不换驱动的前提下把 HID 设备交给用户态的
  已签名内核组件。

GPL-3.0-or-later。见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE) —— 载荷是 GPL-3.0 代码的
衍生物，所以整个仓库都是 GPL-3.0。

---

## English

Unlock the **Google Stadia Controller**'s secure boot (NXP HAB) from Windows, by
working around the two things Windows will not do.

The controller's MCU ships with High Assurance Boot closed. There are two walls
in the way on Windows, and this project exists to get around both at once:

**Wall one — the report cannot be sent.** The known SDP overrun needs a **single
2047-byte HID report**. Windows validates every report against the report
descriptor, and this chip declares 1024 bytes (`OutputReportByteLength` = 1025).
So from the host — WebHID in a browser, WebUSB, any HID library — it simply
cannot go out. That is not a permissions problem, it is the stack.

**Wall two — the payload gets flagged.** The host-side script that drives the
overrun (Python, or a packed executable) trips heuristic engines the moment it
lands: deleted, quarantined, or refused outright (`HEUR:Trojan/Python.ShellLoader`
and friends). Telling every user to whitelist it first is not a distribution
plan. See [payload/README.md](payload/README.md).

**One 24 MB VM solves both:**

- the guest has Linux `hidraw`, which **never looks at the descriptor** — 2047
  bytes go out as 2047 bytes;
- the payload and its driver run **inside the guest**, where the host's
  antivirus cannot see them.

The VM powers itself off and leaves nothing behind on the host. It is not a
convenience wrapper — on Windows it is the only form this technique takes.

**Verified**: v1.0.1 has been run end-to-end on a real controller — Windows
captures it, VirtualBox hands it over, the guest creates `hidraw0`, and the
serial log prints `written to hidraw0`. The one thing *not* reproduced is the
`SP` → `FR` fuse transition itself (only an already-unlocked unit was available,
and the fuse is irreversible). Everything that tripped us up is in
[docs/troubleshooting.md](docs/troubleshooting.md).

> **This burns an eFuse. It is permanent and cannot be undone.**
> `FIELD_RETURN` puts the MCU into a "field return" state: unsigned firmware
> boots, SWD debugging works, HAB stays open forever. Only do this to a
> controller **you own**, and only if you actually need to flash custom
> firmware. There is no way back, and no warranty of any kind — see
> [LICENSE](LICENSE).

### Quick start

**Windows** (no Python, one double-click)

1. Install [VirtualBox](https://www.virtualbox.org/wiki/Downloads) 7.x. The base
   package is enough — the Extension Pack only adds USB 2.0/3.0.
2. Download `stadia-hab-unlock-win.zip` from [Releases](../../releases) and
   unzip it into an **empty folder**; `unlock.iso` is already inside. Or build
   it yourself (below).
3. Double-click `unlock.bat` and follow what it asks. **The controller has to be
   in SDP mode first** — see the next section.

Everything else is automatic: finding VirtualBox, waiting for the device,
booting the VM, reporting the result and cleaning up. **An already-unlocked
controller is detected and the script exits** without touching the fuse.

### Entering SDP mode

![Press these four keys](docs/sdp-keys.svg)

1. **Unplug** the cable.
2. Hold **⋯** (the three dots on the left) while plugging the USB-C cable in,
   then release it.
3. Press each of these four keys once: **⋯, Assistant, A, Y** (marked blue above).

The device then enumerates as `SP Blank RT Family`, VID:PID `1FC9:0135`.

**If it gets stuck in that mode**: **unplug the cable first**, then hold the
centre **Stadia** button for about four seconds to force it off; press it once
to power on, power off again, and start over from step 1. The controller runs on
a battery, so **unplugging alone is not a power cycle** — once the key sequence
has gone wrong, pulling the plug will not bring it back to normal on its own.

Command-line use:

```
unlock.bat           burn it
unlock.bat /dry      boot the VM only, never touches the device
```

**Linux** (no VM needed)

```sh
sudo sh run/send.sh
```

Linux `hidraw` never looked at the descriptor, so a plain
`cat payload.bin > /dev/hidraw0` is enough — the VM is a Windows necessity, not a
necessity of the technique. macOS can do the same through `IOHIDDevice`; no
script is shipped for it.

On Windows `run/unlock.py` (needs Python) does the same job as `unlock.bat`, for
scripting. Every launcher refuses to run if the controller is already `FR Blank`,
and cleans up the VM (poweroff + unregister) however it exits.

### How it works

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
the only user-visible proof the fuse blew. Twelve seconds, once per controller.

#### Why not just send it from the host?

| Approach | Result |
|---|---|
| WebHID / browser | **No.** Chrome validates against the descriptor: 1025-byte cap. |
| WebUSB | **No.** HID class interfaces are protected; `claimInterface` is refused. |
| WinUSB + libusb (Zadig) | Works, but replaces the device driver, the controller "disappears" from Windows afterwards, and that combination draws far more scrutiny from AV heuristics. |
| QEMU + UsbDk | UsbDk is a pre-2021 kernel driver; signing/Win11 lifetime risk. |
| QEMU + WinUSB portable | Same driver swap, more false positives. |
| **VirtualBox USB filter** | **Yes.** Official signed installer, no driver swap — and the payload only ever exists on the guest's ramdisk, so the host's antivirus **never sees it at all**. |

The trade-off is one VirtualBox install. You need it exactly once per
controller — after the fuse is blown, every later firmware write goes through
WebHID like normal. Details: [docs/why-a-vm.md](docs/why-a-vm.md).

### Build from source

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

### Repository layout

```
build/build_iso.py       reproducible builder + verifier, no binary blobs in git
payload/payload.bin      the 2047-byte SDP overrun payload (see payload/README.md)
rootfs/opt/bootlocal.sh  what runs inside the VM at boot
run/unlock.bat           double-click entry point, calls unlock.ps1
run/unlock.ps1           the wizard: finds VBox/image, waits for the device,
                         checks USB filter drivers, runs the VM, cleans up
run/unlock.py            VirtualBox driver (needs Python; good for scripting)
run/send.sh              native Linux host path, no VM involved
docs/                    design notes, the Windows-HID writeup, troubleshooting
```

### If it does not work

| Symptom | Meaning |
|---|---|
| `no 1fc9:0135 device` | Not in SDP mode. Redo [entering SDP mode](#entering-sdp-mode): unplug, hold ⋯ while plugging in, then press ⋯, Assistant, A, Y. |
| stuck at "booting", no log lines | VirtualBox never got the USB device — another USB grabber (phone tools, VM software) or a hub in between. |
| log stops after `[unlock] start` | If `list usbhost` has no `Product:` line for this device, that enumeration went wrong and VirtualBox cannot open it. Redo [entering SDP mode](#entering-sdp-mode) — that clears it. If it still fails, hold the Stadia button to power it off, then try again. |
| still nothing after that | Host USB trouble: on some machines VirtualBox cannot attach high-speed devices at all. Try a port directly on the motherboard, or another cable. |
| `written to hidraw0` but still `SP Blank` | Payload accepted, fuse did not blow. Re-enter SDP mode and run again; check `payload.bin` against the hash above. |
| VM will not start | VirtualBox too old, or nested virtualization off. Try `--dry-run` and read `%TEMP%\stadia-unlock\serial.log`. |

More: [docs/troubleshooting.md](docs/troubleshooting.md).

### Credits and license

- The exploit itself is **Thomas Hebb's** [nxp-sdp-overrun](https://codeberg.org/tchebb/nxp-sdp-overrun)
  — a 3-byte overflow in the BootROM's HID report buffer, and a genuinely good
  writeup. This repo only solves *getting the bytes out on Windows*.
- [Tiny Core Linux](http://tinycorelinux.net/) for a 24 MB distro that boots in
  five seconds and has `hidraw` built into the kernel.
- VirtualBox's USB filter driver, which is the one signed kernel component that
  will hand a HID device to userspace without a driver swap.

GPL-3.0-or-later. See [LICENSE](LICENSE) and [NOTICE](NOTICE) — the payload is a
derivative of GPL-3.0 code, so the whole thing is GPL-3.0.
