# 固件刷写 / Firmware flasher

[中文](#中文) · [English](#english)

---

## 中文

解锁 HAB 之后，手柄就能接受自己签名的固件了。这个小页面负责把固件写进去：
一个下拉框选镜像，一个按钮连设备，一个按钮刷。走 WebHID，不用装驱动，也不用命令行工具。

界面本身是中英双语，右上角切换。

### 跑起来

```sh
python flash/serve.py
```

浏览器会打开 `http://127.0.0.1:8788/`。要用 **Chrome 或 Edge**（WebHID 只有它们支持）。
不用 Python 也可以，随便一个静态服务器都行，只要它能响应 `/api/firmware`——不行就手动
「从本地选择…」挑文件，那条路完全不经过服务端。

### 固件放哪

`flash/firmware/`。这个目录里的 `.bin` 不会进 git（固件是 Google 的，仓库不分发）。
文件名里带什么就认成什么：

| 文件名包含 | 认作 | 说明 |
|---|---|---|
| `gotham` 或 `ota.` 开头 | 原厂 Wi-Fi 固件 | 官方 OTA，刷完手柄回到 Wi-Fi 模式 |
| `bruce` | 蓝牙模式固件 | 官方蓝牙模式更新，刷完是 BLE 手柄 |
| 其他 | 自定义 | 你自己编译的镜像，照样能刷 |

来源见 [firmware/README.md](firmware/README.md)。PVT 和 DVT 别搞混——刷错机型的分区表，
手柄起不来（还能重刷，但要重新进 SDP）。

### 它做了什么

```
SDP（1FC9:0135）
  └─ 把 restricted_ivt_flashloader.bin 写进 0x20000000，跳到 0x20000400
flashloader（15A2:0073）
  ├─ 读 MCU / Flash 型号，按型号配 FlexSPI
  ├─ 按镜像自己的 build info 决定写 A 区还是 B 区
  ├─ 擦除分区 → 512 字节一帧写入 → 写 IVT → 改 slot 寄存器
  └─ 复位
```

协议和官方那个页面、以及 `uuu`/`flashloader.py` 那套完全一致：同一份 flashloader、
同一张分区表（A `0x60040000`、B `0x60840000`）。不同的是这里能选任意本地文件，
而且不用把固件传到别人的服务器上。

### 出问题了

页面底部有 **刷回原版固件**：它只是把 `gotham` 那份镜像选好、走同一条流程。
熔丝状态不受影响——HAB 开着不会因为刷回官方固件而关上。

刷不进去的时候，先回到刷写模式：拔线 → 按住 **⋯** 插上 → 依次按 **⋯、Assistant、A、Y**。
卡住出不来就拔着线长按 **Stadia** 键 4 秒强制关机，再开机、关机，重来一次。

---

## English

Once HAB is open the controller accepts firmware that is not signed by Google. This page
writes such an image into it: one dropdown to pick the file, one button to connect, one to
flash. It runs over WebHID, so there is no driver to install and no CLI to learn.

The UI is bilingual; switch with the buttons in the top-right corner.

### Run it

```sh
python flash/serve.py
```

The browser opens `http://127.0.0.1:8788/`. Use **Chrome or Edge** — WebHID is the only
thing they have in common with this page. Python is not strictly required: any static
server works, and if `/api/firmware` is missing you can always use *Choose a file…*, which
never touches the server side.

### Where the images go

`flash/firmware/`. The `.bin` files in there are not committed (they are Google's; this
repository does not redistribute them). The file name decides how it is labelled:

| Name contains | Treated as | Meaning |
|---|---|---|
| `gotham`, or starts with `ota.` | stock Wi-Fi firmware | official OTA; the controller goes back to Wi-Fi mode |
| `bruce` | Bluetooth-mode firmware | official BLE update |
| anything else | custom | your own build; it flashes the same way |

Sources are listed in [firmware/README.md](firmware/README.md). Do not mix up PVT and DVT —
a DVT image on a PVT unit lands in the wrong partition and it will not boot (recoverable, but
you have to re-enter SDP mode).

### What it does

```
SDP (1FC9:0135)
  └─ write restricted_ivt_flashloader.bin to 0x20000000, jump to 0x20000400
flashloader (15A2:0073)
  ├─ read MCU / flash id, configure FlexSPI for that part
  ├─ pick slot A or B from the image's own build info
  ├─ erase partition -> write in 512-byte frames -> write IVT -> set the slot register
  └─ reset
```

The protocol is the same one the official page and the `uuu`/`flashloader.py` toolchain use:
same flashloader, same partition table (A `0x60040000`, B `0x60840000`). The difference is
that you can pick any local file here, and nothing is uploaded anywhere.

### When it goes wrong

The bar at the bottom has **Restore stock firmware**: it selects the `gotham` image and runs
the same flow. The fuse is untouched — an open HAB stays open after flashing a stock image.

If it will not flash at all, get back into flashing mode first: unplug, hold **⋯** while
plugging in, then press **⋯, Assistant, A, Y** once each. Stuck there? With the cable out,
hold **Stadia** for 4 seconds to force it off, power on, power off, and try again.
