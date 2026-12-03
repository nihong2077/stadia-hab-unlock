# stadia-hab-unlock

[中文](#中文) · [English](#english)

---

## 中文

在 Windows 上给 **Google Stadia 手柄**解开安全启动（NXP HAB），然后把固件刷进去——
一台 24 MB 的虚拟机负责过前面那道墙，剩下的事在一个本地网页里做完。

### 为什么要做这个项目

在 Windows 上直接做这件事，有两道坎，哪一道都足以让方案走不通。

**坎一 · 2047 字节的报文发不出去。**

解锁要一次性写入 **2047 字节**的 HID 报告。Windows 的 HID 协议栈会按报告描述符
校验长度，而这颗芯片只声明 1024 字节（`OutputReportByteLength` = 1025）。所以
宿主机上——浏览器 WebHID、WebUSB、普通 HID 库——**一个都发不出去**。这不是权限
问题，是协议栈写死的行为。Linux 的 `hidraw` 不看描述符，写多少字节就下发多少字节。

**坎二 · 解锁脚本会被杀毒软件判成病毒。**

驱动这次 overrun 的宿主侧脚本（Python 或打包后的可执行文件），落地就会被启发式
引擎拦下：删文件、隔离，或者直接拒绝执行（`HEUR:Trojan/Python.ShellLoader` 这一类）。
让每个用户先去加白名单，等于没做——而且是在训练用户无视本来该看的弹窗。
（见 [payload/README.md](payload/README.md)）

**一台 24 MB 的虚拟机同时解决这两件：**

- guest 里是 Linux 的 `hidraw`，**不看描述符长度**，2047 字节照发；
- 载荷和脚本都只在 guest 的 ramdisk 里存在，**宿主的杀毒软件根本看不到它**。

用完虚拟机自己关机，宿主机上什么都不留。所以这台虚拟机不是"为了方便"，
而是这个方案在 Windows 上唯一能成立的形式。

### 它现在做两件事

这个仓库最早只解决「解锁」：把熔丝烧断，让手柄接受未签名固件。后来把刷固件也接了进来——
解锁完总得写点什么，而谷歌当年那个刷写页面已经下线了。

| | 做什么 | 怎么跑 | 需要什么 |
|---|---|---|---|
| **解锁 HAB** | 烧断熔丝，一只手柄只做一次 | `unlock.bat`，或在网页里点「开始解锁」 | VirtualBox 7.x + `unlock.iso` |
| **刷固件** | 把任意镜像写进手柄，可反复 | `python flash/serve.py`，浏览器里走五步 | Chrome / Edge（WebHID） |

两件事在网页里是接上的：**连接 → 解锁 → 解锁 HAB → 刷写 → 完成**。手柄已经是 `FR`
（解锁过）的话，HAB 那一步读完设备名就放行，直接去刷。

### 先说清楚：这一步不可逆

烧的是 eFuse，写完没有回头路。`FIELD_RETURN` 会把 MCU 变成「field return」状态：
可以启动未签名固件、SWD 可调试、HAB 永久打开。只对**你自己拥有**的手柄做，
而且只在确实要刷自制固件时才做。见 [LICENSE](LICENSE)。

### 快速开始

1. 装 [VirtualBox](https://www.virtualbox.org/wiki/Downloads) 7.x。基础包就够。
2. 从 [Releases](../../releases) 下 `stadia-hab-unlock-win.zip`，解压到**空文件夹**。
   镜像已经在里面，不用构建、不用装 Python。
3. 双击 `unlock.bat`。
4. 手柄先按下面两步进入 SDP 模式，然后跟着屏幕上的提示走。

> 想接着把固件也刷了，解锁完之后跑 `python flash/serve.py`（只用标准库），
> 浏览器打开 `http://127.0.0.1:8788`，见下面「刷固件」。

#### 第一步 · 按住 ⋯，插上数据线

![按住左侧那颗三个点，再插线](docs/sdp-step1.svg)

按住手柄左侧那颗 **⋯**（三个点），把 USB-C 线插进顶部，**然后松手**。

> 旁边那颗 **≡**（三个横杠）不要按。按错它不会坏，但进不了刷写模式。

#### 第二步 · 依次按四个键

![按 ⋯、Assistant、A、Y](docs/sdp-step2.svg)

依次按一下这四个键：**⋯**、**Assistant**、**A**、**Y**。

完成后设备名会变成 `SP Blank RT Family`，VID:PID 为 `1FC9:0135`。
已经解锁过的手柄叫 `FR Blank RT Family`，程序会识别出来并直接退出，不会重复烧。

#### 卡在这个状态出不来

**先把线拔掉**，再长按中间的 **Stadia** 键约 4 秒强制关机；然后按一下开机、
再关机，回到第一步重来。

手柄是电池供电，**拔线不等于断电**——所以按键要在拔着线的状态下按，顺序反了没用。

### 它会做什么

```
Windows                          VirtualBox guest (Tiny Core 16.2)       手柄
───────                          ─────────────────────────────────       ────
unlock.bat
  ├─ 找 VBoxManage / unlock.iso
  ├─ 等 1FC9:0135 出现 ────────▶  USB 过滤器把设备直通给 guest
  │                                tc-config ─▶ bootlocal.sh
  │                                  等 hidraw 出现
  │                                  cat /payload.bin > /dev/hidrawN
  │                                  sleep 3 ; poweroff -f
  ├─ 读串口日志 ───────────────◀  [unlock] written to hidraw0
  └─ 删掉虚拟机                     （不到 12 秒）
```

全程可观测：串口被重定向到文件（`--uart1 0x3F8 4 --uartmode1 file`），
`bootlocal.sh` 同时往 `/dev/console` 和 `/dev/ttyS0` 打日志。一次成功的运行长这样：

```
[unlock] start
[unlock] see hidraw0 HID_ID=0003:00001FC9:00000135
[unlock] written to hidraw0
```

之后手柄枚举成 `FR Blank RT Family`。VID/PID 不变，产品字符串是熔丝状态唯一的外部证据。

命令行还有两个入口：

```
unlock.bat           真的烧
unlock.bat /dry      只启动虚拟机，不接管设备（验证环境用）
```

Linux 不需要虚拟机，`sudo sh run/send.sh` 就行——它的 `hidraw` 本来就没有长度限制。
macOS 走 `IOHIDDevice` 也可以，本仓库未附脚本。

### 为什么不用别的办法

| 方案 | 结论 |
|---|---|
| WebHID / 浏览器 | **不行。** 按描述符校验，封顶 1025 字节。 |
| WebUSB | **不行。** HID 类接口属于受保护接口类，`claimInterface` 直接被拒。 |
| WinUSB + libusb（Zadig） | 能发，但要换设备驱动，换完设备在 Windows 里「消失」；这种组合本身也更容易被杀软重点照顾。 |
| QEMU + UsbDk | UsbDk 是 2021 年前的内核驱动，签名时效和 Win11 兼容有风险。 |
| QEMU + WinUSB 便携包 | 同样要换驱动，误报率更高。 |
| **VirtualBox USB 过滤器** | **可以。** 官方签名安装包，不换驱动；载荷只存在于 guest 的 ramdisk 里，宿主杀软根本看不到它。 |

代价是一次安装 VirtualBox。熔丝烧断之后，后面每次刷固件都走正常的 WebHID 通道。
细节见 [docs/why-a-vm.md](docs/why-a-vm.md)。

### 刷固件（网页）

熔丝烧断之后，写固件走正常的 WebHID，不需要虚拟机。仓库带了谷歌当年那个刷写页面的本地存档：

```sh
python flash/serve.py        # http://127.0.0.1:8788
```

只用 Python 标准库，不用装依赖；浏览器要 **Chrome 或 Edge**（WebHID 只有它们支持）。

页面被削到只剩操作：首页、「你想做什么」选择页、条款弹窗、页脚、FAQ、法务声明全去掉，
打开就是第一步。步骤条换成自己的五步 **连接 → 解锁 → 解锁 HAB → 刷写 → 完成**。

- **连接 / 解锁**：还是谷歌原来的图文演示——插上手柄验证，然后拔线、按住 **⋯** 插上、
  依次按 **⋯、Assistant、A、Y** 进 DAP。
- **解锁 HAB**：在这一步点「继续」时才弹出。页面从 Chrome 读手柄名：`SP` 开头说明熔丝还在，
  当场把虚拟机调起来烧掉；`FR` 开头说明已经解锁过，直接放行。烧之前有「不可逆」弹窗和一份
  代价清单，虚拟机的串口日志实时回到页面上。没装 VirtualBox 会先弹窗给下载链接，装完点
  「我装好了，重新检查」再查一遍；`unlock.iso` 缺失也会单独提示。
- **刷写**：写进去的就是底部下拉里选的那一份。

选固件：

- 下拉默认停在「**— 选择固件 —**」，不预选；第一步点「继续」时还没选，就停在原地、闪一下
  下拉框并提示先选。
- `flash/firmware/` 里的 `.bin` 自动列出来（丢一个进去三秒内出现，不用重启服务）；
  最后一项「＋ 选择本地固件…」可以从磁盘任意位置挑，不用先拷进去。
- 选中的文件会替换页面本来要下载的那个镜像，流程还是页面自己的
  SDP → flashloader → 擦写 → 复位。

所以原厂 Wi-Fi、蓝牙模式、**自己改过的镜像**（比如把服务器地址改到局域网的那种补丁固件）
都走同一条路。细节和译法见 [flash/README.md](flash/README.md)。

### 从源码构建

镜像是官方 [Tiny Core Linux](http://tinycorelinux.net/) 16.2 `CorePure64` 光盘加三处改动，
由一个脚本完成：

```sh
python3 -m pip install pycdlib
python3 build/build_iso.py
```

脚本会下载上游 ISO（SHA-256 固定）、解开 `corepure64.gz`、替换 `/opt/bootlocal.sh`、
加入 `/payload.bin`、删掉五个用不到的网卡/存储模块（让新档案塞得回原位置）、
把 isolinux 等待从 30 秒改成 5 秒，然后把新 initramfs **原地写回**，保住 El Torito 引导记录。

构建是可复现的——同样输入，同样字节：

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
run/unlock.bat           双击入口，调 unlock.ps1
run/unlock.ps1           启动器本体：找 VBox/镜像、等设备、跑、清理
run/unlock.py            VirtualBox 驱动（需要 Python，适合脚本化）
run/send.sh              Linux 宿主机原生路径，不用虚拟机
flash/                   刷固件：谷歌页面的本地存档 + 中文化 + 选固件 + 环境检查
docs/                    设计说明、Windows HID 那堵墙、排错、两张按键图
```

### 排错了看这里

| 现象 | 含义 |
|---|---|
| `no 1fc9:0135 device` | 没进 SDP 模式。把上面「第一步」「第二步」重做一遍。 |
| 日志停在 `[unlock] start`，guest 里没有设备 | 若 `list usbhost` 里这台没有 `Product:` 行，说明这次枚举异常，VBox 打不开它。重新进一次 SDP 就能恢复。 |
| 重来后还是不行 | 宿主机 USB 通道问题：有些机器上 VBox 挂不上高速设备。换机箱后面板直连的口、换根线再试。 |
| 卡在启动、日志一行都没有 | VirtualBox 没抢到设备：别经过 USB Hub，关掉其他会抓 USB 的软件。 |
| `written to hidraw0` 但还是 `SP Blank` | 载荷进去了但熔丝没烧断。重新进 SDP 再跑一次；对照哈希确认 `payload.bin` 没被改。 |
| 虚拟机起不来 | VirtualBox 版本太老或没开嵌套虚拟化。先跑 `/dry`，日志在 `%TEMP%\stadia-unlock.log`。 |
| 网页点「开始解锁」说没装 VirtualBox | 装 7.x 后点「我装好了，重新检查」。本机不能是虚拟机、云主机或远程桌面，VirtualBox 在那里拿不到 USB。 |
| 网页里点「继续」不动 | 第一步就要选固件：底部下拉默认是「— 选择固件 —」，没选会拦下并提示。 |

更细的：[docs/troubleshooting.md](docs/troubleshooting.md)。

### 致谢与许可

- 漏洞本身是 **Thomas Hebb** 的 [nxp-sdp-overrun](https://codeberg.org/tchebb/nxp-sdp-overrun)：
  BootROM 的 HID 报告缓冲区偏移了 3 字节，以及一份写得很清楚的报告。这个仓库只解决
  *怎么在 Windows 上把字节发出去、还不被杀软拦*。
- [Tiny Core Linux](http://tinycorelinux.net/)：24 MB 的发行版，五秒开机，`hidraw` 还编进了内核。
- VirtualBox 的 USB 过滤器驱动：唯一一个愿意在不换驱动的前提下把 HID 设备交给用户态的
  已签名内核组件。

GPL-3.0-or-later。见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)——载荷是 GPL-3.0 代码的衍生物，
所以整个仓库都是 GPL-3.0。

---

## English

Unlock the **Google Stadia Controller**'s secure boot (NXP HAB) from Windows, then
flash firmware into it — a 24 MB virtual machine gets you past the wall, and a local
web page does the rest.

### Why this project exists

Doing it directly on Windows runs into two walls, either of which is enough to
stop you.

**Wall one · the 2047-byte report cannot be sent.**

The unlock has to push **2047 bytes** in a single HID output report. Windows
validates every report against the report descriptor, and this chip declares
1024 bytes (`OutputReportByteLength` = 1025). So from the host — WebHID in a
browser, WebUSB, any HID library — **nothing goes out**. That is not a
permissions problem, it is the stack. Linux `hidraw` never looks at the
descriptor: you write 2047 bytes, 2047 bytes go down the wire.

**Wall two · the payload gets flagged as a virus.**

The host-side script that drives the overrun (Python, or a packed executable)
trips heuristic engines on arrival: deleted, quarantined, or refused outright
(`HEUR:Trojan/Python.ShellLoader` and friends). Asking every user to whitelist
it first is not a distribution plan — it just trains them to click through the
one dialog they should read. (See [payload/README.md](payload/README.md).)

**One 24 MB VM answers both:**

- the guest has Linux `hidraw`, which **ignores the descriptor** and sends 2047
  bytes as 2047 bytes;
- the payload and its driver exist only on the guest's ramdisk, so the **host's
  antivirus never sees them at all**.

The VM powers itself off and leaves nothing behind. It is not a convenience
wrapper — on Windows it is the only workable form of this technique.

### Two jobs now

This repository started as an unlock: blow the fuse so the controller accepts
unsigned firmware. Flashing moved in later — once the fuse is gone you have to
write *something*, and Google's flasher page is long gone.

| | What it does | How | Needs |
|---|---|---|---|
| **Unlock HAB** | blows the fuse, once per controller | `unlock.bat`, or the button on the web page | VirtualBox 7.x + `unlock.iso` |
| **Flash firmware** | writes any image, as often as you like | `python flash/serve.py`, five stages in the browser | Chrome / Edge (WebHID) |

On the page they are one path: **Connect → Unlock → Unlock HAB → Flash → Done**.
If the controller is already `FR` (unlocked), the HAB stage reads the name and lets
you straight through.

### Before anything else: this is irreversible

It burns an eFuse. `FIELD_RETURN` puts the MCU into a "field return" state:
unsigned firmware boots, SWD debugging works, HAB stays open forever. Do it only
to a controller **you own**, and only if you actually intend to flash custom
firmware. See [LICENSE](LICENSE).

### Quick start

1. Install [VirtualBox](https://www.virtualbox.org/wiki/Downloads) 7.x. The base
   package is enough.
2. Download `stadia-hab-unlock-win.zip` from [Releases](../../releases) and unzip
   it into an **empty folder**. The image is inside — no build, no Python.
3. Double-click `unlock.bat`.
4. Put the controller into SDP mode (two steps below), then follow the screen.

> To go on and flash firmware, run `python flash/serve.py` (standard library only)
> and open `http://127.0.0.1:8788` — see *Flashing firmware* below.

#### Step 1 · hold ⋯ and plug the cable in

![Hold the three-dot button, then plug in](docs/sdp-step1.svg)

Hold **⋯** (the three dots on the left) while plugging the USB-C cable into the
top of the controller, **then release it**.

> The **≡** key next to it (three horizontal bars) is not the one. Pressing it
> does no harm, but it will not get you into flashing mode.

#### Step 2 · press four keys

![Press ⋯, Assistant, A and Y](docs/sdp-step2.svg)

Press each of **⋯**, **Assistant**, **A**, **Y** once.

The device then enumerates as `SP Blank RT Family`, VID:PID `1FC9:0135`. An
already-unlocked controller shows up as `FR Blank RT Family`; the launcher
recognises it and exits without touching the fuse.

#### If it gets stuck in that mode

**Unplug the cable first**, then hold the centre **Stadia** button for about four
seconds to force it off. Press it once to power on, power off again, and start
over from step 1.

The controller runs on a battery, so **unplugging alone is not a power cycle** —
press the buttons with the cable out, or the sequence will not take.

### What it actually does

```
Windows                          VirtualBox guest (Tiny Core 16.2)       Controller
───────                          ─────────────────────────────────       ──────────
unlock.bat
  ├─ find VBoxManage / unlock.iso
  ├─ wait for 1FC9:0135 ───────▶  USB filter hands the device to the guest
  │                                tc-config ─▶ bootlocal.sh
  │                                  wait for hidraw
  │                                  cat /payload.bin > /dev/hidrawN
  │                                  sleep 3 ; poweroff -f
  ├─ read the serial log ──────◀  [unlock] written to hidraw0
  └─ unregister the VM            (under 12 seconds)
```

Everything is observable: the serial port is redirected to a file
(`--uart1 0x3F8 4 --uartmode1 file`) and `bootlocal.sh` logs to both
`/dev/console` and `/dev/ttyS0`. A successful run looks like this:

```
[unlock] start
[unlock] see hidraw0 HID_ID=0003:00001FC9:00000135
[unlock] written to hidraw0
```

The controller then enumerates as `FR Blank RT Family`. VID/PID stay the same;
the product string is the only external evidence that the fuse is blown.

Two command-line entry points:

```
unlock.bat           burn it
unlock.bat /dry      boot the VM only, never touches the device
```

Linux does not need the VM at all: `sudo sh run/send.sh`. Its `hidraw` has no
length limit to begin with. macOS can do the same through `IOHIDDevice`; no
script is shipped.

### Why not something simpler

| Approach | Result |
|---|---|
| WebHID / browser | **No.** Validated against the descriptor: 1025-byte cap. |
| WebUSB | **No.** HID class interfaces are protected; `claimInterface` is refused. |
| WinUSB + libusb (Zadig) | Works, but replaces the device driver, the controller "disappears" from Windows afterwards, and that combination draws far more scrutiny from AV heuristics. |
| QEMU + UsbDk | UsbDk is a pre-2021 kernel driver; signing/Win11 lifetime risk. |
| QEMU + WinUSB portable | Same driver swap, more false positives. |
| **VirtualBox USB filter** | **Yes.** Official signed installer, no driver swap — and the payload only ever exists on the guest's ramdisk, so the host's antivirus never sees it. |

The price is one VirtualBox install, needed exactly once per controller. After
the fuse is blown, every later firmware write goes through WebHID as usual.
Details: [docs/why-a-vm.md](docs/why-a-vm.md).

### Flashing firmware (web page)

With the fuse blown, writing firmware is a plain WebHID job — no VM involved. This
repository ships Google's own flasher page, archived and localised:

```sh
python flash/serve.py        # http://127.0.0.1:8788
```

Standard library only, no dependencies; the browser must be **Chrome or Edge**
(WebHID). The page is cut down to operations: the front page, the "what do you want
to do" screen, the terms dialog, the footer, the FAQ and the legal text are gone, so
it opens on step one. The stepper is our own five stages:
**Connect → Unlock → Unlock HAB → Flash → Done**.

- **Connect / Unlock** are still Google's illustrated instructions: plug in and
  verify, then unplug, hold **⋯** while plugging in, press **⋯, Assistant, A, Y**.
- **Unlock HAB** opens when you press *Continue* there. The page reads the
  controller's name out of Chrome: `SP` means the fuse is intact and it starts the VM
  right there; `FR` means it is already unlocked and you go straight on. Burning sits
  behind a one-way dialog and a list of what it costs, with the VM's log streaming
  back. If VirtualBox is missing you get a dialog with the download link and a
  re-check button first; a missing `unlock.iso` is reported the same way.
- **Flash** writes exactly the image picked in the dropdown at the bottom.

Picking the image:

- the list starts on **“— choose firmware —”**, nothing pre-selected; pressing
  Continue on step one without a choice keeps you there, flashes the dropdown and
  says so;
- every `.bin` in `flash/firmware/` is listed automatically (drop one in and it shows
  up within three seconds, no restart), and **＋ choose a local image…** takes one
  from anywhere on disk without copying it first;
- the chosen file replaces whatever the page was going to download; the flow —
  SDP → flashloader → erase → write → reset — is still the page's own.

So stock Wi-Fi, Bluetooth mode, and **images you patched yourself** (say, a build
that points the controller at a server on your LAN) all go through the same path.
Details and the localisation setup: [flash/README.md](flash/README.md).

### Build from source

The image is the official [Tiny Core Linux](http://tinycorelinux.net/) 16.2
`CorePure64` disc with three changes, applied by one script:

```sh
python3 -m pip install pycdlib
python3 build/build_iso.py
```

It downloads the upstream ISO (SHA-256 pinned), unpacks `corepure64.gz`, replaces
`/opt/bootlocal.sh`, adds `/payload.bin`, drops five unused network/storage
modules (so the new archive fits back in place), cuts the isolinux timeout from
30 s to 5 s, and writes the new initramfs **in place**, preserving the El Torito
boot record.

The build is reproducible — same input, same bytes:

| Artefact | SHA-256 |
|---|---|
| `CorePure64-16.2.iso` (upstream) | `c954b2900fbbd38c2da156525819de8c80c4cc7a7ffde61a89b10f4a99985ebc` |
| `unlock.iso` | `6848953248b2d596d7ab0a804d5fdb8fea3eb32754d0f327aef745be7ee732e2` |
| its `corepure64.gz` | `3f8119cbb26b6c50f943435ce851fe852eaca3d94cb2e361fdd4e8d2d5e2d586` |
| `payload.bin` | `8b9e475ea73e49f7c1c587569f9cff2b859581c22de805b068f222032354a6ab` |

The initramfs hash is the interesting one: it matches, byte for byte, the image
that was verified on real hardware. To check any ISO against the recipe:

```sh
python3 build/build_iso.py --verify dist/unlock.iso
```

### Repository layout

```
build/build_iso.py       reproducible builder + verifier; no blobs in git
payload/payload.bin      the 2047-byte SDP overrun (provenance: payload/README.md)
rootfs/opt/bootlocal.sh  what runs inside the guest at boot
run/unlock.bat           double-click entry point, calls unlock.ps1
run/unlock.ps1           the launcher: finds VBox/image, waits, runs, cleans up
run/unlock.py            VirtualBox driver (needs Python; good for scripting)
run/send.sh              native Linux host path, no VM involved
flash/                   flasher: archived Google page, Chinese localisation, image picker, env check
docs/                    design notes, the Windows HID wall, troubleshooting, key diagrams
```

### If it does not work

| Symptom | Meaning |
|---|---|
| `no 1fc9:0135 device` | Not in SDP mode. Redo step 1 and step 2 above. |
| log stops after `[unlock] start` | If `list usbhost` has no `Product:` line for this device, that enumeration went wrong and VirtualBox cannot open it. Re-enter SDP mode; that clears it. |
| still nothing after that | Host USB trouble: on some machines VirtualBox cannot attach high-speed devices at all. Try a port directly on the motherboard, or another cable. |
| stuck at "booting", no log lines | VirtualBox never got the device — another USB grabber, or a hub in between. |
| `written to hidraw0` but still `SP Blank` | Payload accepted, fuse did not blow. Re-enter SDP mode and run again; check `payload.bin` against the hash. |
| VM will not start | VirtualBox too old, or nested virtualization off. Try `/dry`; the log is `%TEMP%\stadia-unlock.log`. |
| *Unlock now* says VirtualBox is missing | Install 7.x and press *I've installed it — check again*. The machine must not be a VM, a cloud host or a remote desktop; VirtualBox cannot take the USB device there. |
| *Continue* does nothing on the page | The image has to be picked on step one: the dropdown starts on “— choose firmware —” and the page holds you there until you choose. |

More: [docs/troubleshooting.md](docs/troubleshooting.md).

### Credits and license

- The bug itself is **Thomas Hebb**'s
  [nxp-sdp-overrun](https://codeberg.org/tchebb/nxp-sdp-overrun): a three-byte
  overflow in the BootROM's HID report buffer, plus a very clear write-up. This
  repository only solves *how to get the bytes out on Windows without the
  antivirus eating them*.
- [Tiny Core Linux](http://tinycorelinux.net/): 24 MB, boots in five seconds, and
  `hidraw` is built into the kernel.
- VirtualBox's USB filter driver: the only signed kernel component that will
  hand a HID device to userspace without replacing its driver.

GPL-3.0-or-later. See [LICENSE](LICENSE) and [NOTICE](NOTICE) — the payload is a
derivative of GPL-3.0 code, so the whole repository is GPL-3.0.
