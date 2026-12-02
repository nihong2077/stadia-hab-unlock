# HAB 解锁：一台 24 MB 的 Linux，双击就跑

给 **Google Stadia 手柄** 解开安全启动（NXP HAB）。Windows 的 HID 协议栈
按报告描述符校验长度（这台设备只声明 1024 字节数据），而解锁要一次写入
**2047 字节**，所以宿主机上（包括浏览器）发不出去。Linux 的 `hidraw` 不看
描述符长度，写多少字节就下发多少字节。

于是这个方案的核心就一句话：**开一台 24 MB 的 Tiny Core Linux，把设备交给它，
写完关机。**

![虚拟机写完载荷后设备变成 FR Blank](docs/flow.svg)

> **这一步烧的是 eFuse，永久不可逆。**
> `FIELD_RETURN` 会把 MCU 变成「field return」状态：可以启动未签名固件、
> SWD 可调试、HAB 永久打开。只对**你自己拥有**的手柄做，而且只在确实要刷
> 自制固件时才做。没有回头路，也没有任何担保，见 [LICENSE](LICENSE)。

## 快速开始

**Windows**（不需要装 Python）

1. 装 [VirtualBox](https://www.virtualbox.org/wiki/Downloads) 7.x。基础包就够 ——
   Extension Pack 只是加 USB 2.0/3.0，而这台设备是 full-speed。
2. 从 [Releases](../../releases) 下 `unlock.iso` 放进 `dist\`，或者自己构建（见下）。
3. **按住三个点（⋯，左侧那颗 Options）** 把手柄插上 USB-C，直到 Windows 里
   出现 **`SP Blank RT Family`**。
4. 双击 `run\unlock.bat`。只想看虚拟机能不能起来，加 `/dry`。

**Linux / macOS**

```sh
python3 build/build_iso.py            # 生成 dist/unlock.iso
python3 run/unlock.py --check         # 手柄在 SDP 模式吗？
python3 run/unlock.py                 # 开干
```

两个启动器都会先判断：已经是 `FR Blank` 就直接退出（不重复烧），并且无论
成功失败都会把虚拟机 poweroff + unregister 掉，不留后台进程。

## 它是怎么跑的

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
产品字符串是熔丝烧断的唯一外部证据。

### 为什么不在宿主机上直接发

| 方案 | 结论 |
|---|---|
| WebHID / 浏览器 | **不行。** Chrome 按描述符校验，封顶 1025 字节。 |
| WebUSB | **不行。** HID 类接口属于受保护接口类，`claimInterface` 直接被拒。 |
| WinUSB + libusb（Zadig） | 能发，但要换设备驱动，换完设备在 Windows 里「消失」，杀软容易拦。 |
| QEMU + UsbDk | UsbDk 是 2021 年前的内核驱动，签名时效和 Win11 兼容有风险。 |
| QEMU + WinUSB 便携包 | 同样要换驱动，误报率更高。 |
| **VirtualBox USB 过滤器** | **可以。** 随官方签名安装器一起装，不换驱动，杀软放行。 |

代价是一次安装 VirtualBox。每支手柄只付一次 —— 熔丝烧断之后，后面每次刷固件
都走正常的 WebHID 通道。

细节：[docs/why-a-vm.md](docs/why-a-vm.md)。

## 从源码构建

镜像是官方 [Tiny Core Linux](http://tinycorelinux.net/) 16.2 `CorePure64` 光盘
加三处改动，由一个脚本完成：

```sh
python3 -m pip install pycdlib
python3 build/build_iso.py
```

脚本会下载上游 ISO（SHA-256 固定）、解开 `corepure64.gz`、替换
`/opt/bootlocal.sh`、加入 `/payload.bin`、删掉五个用不到的网卡/存储模块
（让新档案塞得回原位置）、把 isolinux 等待从 30 秒改成 5 秒，然后把新
initramfs **原地写回**，保住 El Torito 引导记录。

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

## 仓库结构

```
build/build_iso.py       可复现构建 + 校验，git 里不放二进制
payload/payload.bin      2047 字节的 SDP overrun 载荷（来历见 payload/README.md）
rootfs/opt/bootlocal.sh  虚拟机里开机执行的那段脚本
run/unlock.py            VirtualBox 驱动（Linux/macOS，Windows 装了 Python 也能用）
run/unlock.bat           Windows 免 Python 版
docs/                    设计说明、Windows HID 那堵墙、排错
```

## 排错了看这里

| 现象 | 含义 |
|---|---|
| `no 1fc9:0135 device` | 没进 SDP 模式。**按住 ⋯** 再插线，确认设备名是 `SP Blank RT Family`。 |
| 卡在启动、日志一行都没有 | VirtualBox 没抢到设备：别经过 USB Hub，关掉其他会抓 USB 的软件（手机助手、其他虚拟机）。 |
| `written to hidraw0` 但还是 `SP Blank` | 载荷进去了但熔丝没烧断。重新进 SDP 再跑一次；对照上面的哈希确认 `payload.bin` 没被改。 |
| 虚拟机起不来 | VirtualBox 版本太老或没开嵌套虚拟化。先跑 `run/unlock.py --dry-run`，日志在 `%TEMP%\stadia-unlock\serial.log`。 |

更细的：[docs/troubleshooting.md](docs/troubleshooting.md)。

## 致谢

- 漏洞本身是 **Thomas Hebb** 的 [nxp-sdp-overrun](https://codeberg.org/tchebb/nxp-sdp-overrun)：
  BootROM 的 HID 报告缓冲区偏移了 3 字节，以及一份写得很清楚的报告。这个仓库只解决
  *怎么在 Windows 上把字节发出去*。
- [Tiny Core Linux](http://tinycorelinux.net/)：24 MB 的发行版，五秒开机，`hidraw`
  还是编进内核的。
- VirtualBox 的 USB 过滤器驱动：唯一一个愿意在不换驱动的前提下把 HID 设备交给
  用户态的已签名内核组件。

## 许可证

GPL-3.0-or-later。见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE) —— 载荷是 GPL-3.0
代码的衍生物，所以整个仓库都是 GPL-3.0。

English: [README.md](README.md)。
