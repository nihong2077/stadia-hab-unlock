# 固件刷写 / Firmware flasher

[中文](#中文) · [English](#english)

---

## 中文

解锁 HAB 之后，手柄就能接受自己签名的固件了。这一页负责把熔丝烧掉、把固件写进去。

界面是**谷歌当年那个刷写页面**（`stadia.google.com/controller/`）的本地存档，补了一套中文，
然后削到只剩操作：首页、中间那张「你想对 Stadia 手柄做什么」、条款弹窗、页脚、常见问题、
法务声明全部去掉，打开就是第一步。步骤条也换成我们自己的五步：**连接 → 解锁 → 解锁 HAB → 刷写 → 完成**。

### 跑起来

```sh
python flash/serve.py
```

浏览器会打开 `http://127.0.0.1:8788/`。要用 **Chrome 或 Edge**（WebHID 只有它们支持）。
中文系统的浏览器会自动进中文页；也可以直接开 `http://127.0.0.1:8788/index_zh.html`。

服务同时负责调起解锁脚本，所以它得能看见 `run/unlock.ps1`（仓库布局里就在上一层）。
找不到时启动那行会打印 `[!] run/unlock.ps1 not found`，页面上的解锁按钮会直接报错。

### 第三步：解锁 HAB（在「进 DAP」那一步点继续之后）

前两步还是谷歌原来的样子：插上手柄验证、拔线按住 **⋯** 插上再按那四个键进 DAP（SDP，
`1FC9:0135`）。点这一步的「继续」时先不往下走，而是弹出 HAB 的弹层，从 Chrome 里读手柄：

| 读到的名字 | 含义 | 弹层做什么 |
|---|---|---|
| `SP …` | 熔丝还在，没解锁 | 展开解锁区（警告 + 告诫 + 按钮 + 日志） |
| `FR …` | 已经解锁过 | 一行绿的「已解锁」，1.6 秒后自动进下一步，也可以直接点「继续」 |
| 其它名字 | 还没进 DAP | 提示回上一步做那三步，不给解锁按钮 |
| 读不到 | 没插、或没给过权限 | 提示先按三步进 DAP，再点「读取手柄状态」 |

没权限时点「读取手柄状态」会弹 Chrome 的设备列表，选那只手柄就行。弹层开着的时候每两秒
自己再看一眼，插上/拔掉都能跟上。点「关闭」或者点弹层外面，就退回上一步。

点「开始解锁」时，服务先查一遍环境（`GET /api/unlock/env`：VirtualBox、`unlock.iso`、
`run/unlock.ps1`），缺东西当场弹窗讲清楚，不会等脚本跑起来才报错：

| 缺什么 | 弹窗 |
|---|---|
| VirtualBox | 「先装 VirtualBox」+ 官方下载页链接；装完点「我装好了，重新检查」再查一遍 |
| `unlock.iso` | 告诉你放 `run/` 或 `dist/`，或从 Releases 下载 |
| `run/unlock.ps1` | 服务器上找不到脚本，解锁不可用 |

环境齐了才过不可逆的确认弹窗，然后服务起子进程跑 `run/unlock.ps1`：脚本自己建虚拟机、
把 `unlock.iso` 挂上去、等设备、写载荷、烧熔丝，用完关机并把虚拟机删掉——**不需要手动导入镜像，
也不用碰虚拟机设置**。串口输出实时回到卡片上的日志框。看到「解锁完成」之后拔线重插、
**重新进一次 SDP**，再按页面上的「继续」刷固件。

卡片里写清了代价：熔丝烧断不可逆、要装 VirtualBox 7.x、本机不能是虚拟机/远程桌面、
过程中别拔线别按键。退出码和卡片上给的提示是对应的：

| 退出码 | 含义 | 卡片上的话 |
|---|---|---|
| 0 | 写完，或者本来就已解锁 | 解锁完成，去刷固件 |
| 1 | 没等到设备 / 虚拟机没拿到 | 确认手柄在 SDP 模式后重来 |
| 2 | 缺 VirtualBox 或 `unlock.iso` | 环境不全 |
| 3 | 虚拟机建不出来 / 启动被拒 | 看日志最后几行 |
| 4 | 载荷写了但没变成 FR Blank | 重进 SDP 再跑一次 |

`unlock.iso` 按 `run/unlock.ps1` 的查找顺序找：脚本同目录、上一层的 `dist/`、仓库根目录。

### 底部那条工具条

| 控件 | 作用 |
|---|---|
| **固件** 下拉 | 列出 `flash/firmware/` 里的 `.bin`，标出是原厂 Wi-Fi、蓝牙固件还是自定义 |
| **＋ 选择本地固件…** | 下拉最后一项，从磁盘任意位置挑一个 `.bin` / `.img`，不用先拷进目录 |
| **语言** | 中文 / English |

下拉**默认停在「— 选择固件 —」**，不预选。第一步点「继续」时如果还没选，会停在这一步、
把下拉框闪一下并提示先选——免得走到最后才发现要写的东西没定。

选中的固件会替换掉页面本来要下载的那个文件——页面照旧走它自己的
SDP → flashloader → 擦写 → 复位，只是字节换成了你选的那份。

想回官方 Wi-Fi 固件，就在下拉里选 `gotham` 那份（`ota.*.gotham-pvt-*.bin`），
它和别的镜像一样走这条流程。熔丝状态不受影响。

### 固件放哪

`flash/firmware/`。这个目录里的 `.bin` 不会进 git（固件是 Google 的，仓库不分发）。
文件名决定它被认成什么：

| 文件名包含 | 认作 | 说明 |
|---|---|---|
| `gotham` 或 `ota.` 开头 | 原厂 Wi-Fi 固件 | 官方 OTA，想回 Wi-Fi 模式就选它 |
| `bruce` | 蓝牙固件 | 官方蓝牙固件 |
| 其他 | 自定义 | 你自己编译的镜像，照样能刷 |

目录里的文件是**每次打开页面现读的**：丢一个进去，三秒内下拉框里就会出现，不用重启服务，
也不用刷新页面。文件太多就删掉不要的，列表只认 `.bin` / `.img`。

来源和校验见 [firmware/README.md](firmware/README.md)。PVT 和 DVT 别搞混。

### 中文是怎么来的

谷歌没有发布过中文包（存档里 20 种语言，没有中文），字符串又是编进混淆包里的，
没有可替换的 i18n 表。所以这里的做法是：

- `i18n-zh.json` —— 一份英中对照表（189 条）；
- `make_zh.py` —— 拿它生成 `official/app_combined__zh.js` 和 `official/index_zh.html`。

改词典之后重新跑一次就行：

```sh
python flash/make_zh.py
```

同一个脚本还做一件事：把「接受服务条款」那个弹窗短路掉。原版进流程前会先弹条款，
同意之后才走 `X.Ca=!0; rm()`；补丁让 `oi()` 直接做这两步，页面上不会出现任何协议文本。
补丁作用在 `official/app_combined.js` 上，中文包是从它翻出来的，所以两边都干净。

有两处不完美，说明一下：

- **Chrome 设备选择框那几张插图是英文的**。它们按语言分文件（`Chrome_dialog_Verify_en-US.svg`
  之类），存档里没有中文版。中文页会按 `<html lang>` 去请求 `…_zh-CN.svg`，`serve.py`
  遇到这种 404 就拿 `_en-US` 那张顶上。
- **那张「Chrome 设备列表」演示图被整个藏掉了**（`img[src*="Chrome_dialog"]`）：它讲的是
  谷歌自己的界面，还带 `stadia.google.com` 字样，跟我们要做的操作没关系。手柄、按键、
  插线那些演示图都照常显示。
- **图标字体（Google Symbols）离线加载不到**，所以带图标的按钮只显示文字，
  `overlay.css` 里把会退化成 "schedule" 这类原文的图标位藏掉了。

页面本来是「把蓝牙模式刷进手柄」，而这里刷的是任意固件，所以 `overlay.js` 把页面上所有
「蓝牙模式」的说法统一换成「固件刷写」／「刷入固件」，标签页标题也改成「Stadia 固件刷写」。
「刷写」那一步的标题同样从「下载蓝牙模式更新」改成「刷入固件」。

### 出问题了

刷不进去先回到刷写模式：拔线 → 按住 **⋯** 插上 → 依次按 **⋯、Assistant、A、Y**。
卡住出不来就拔着线长按 **Stadia** 键 4 秒强制关机，再开机、关机，重来一次。

手柄是电池供电，拔线不等于断电。

---

## English

Once HAB is open the controller accepts firmware that is not signed by Google. This page blows
the fuse and writes the image.

The UI is **Google's own flasher page** (`stadia.google.com/controller/`), archived locally,
localised to Chinese, then cut down to operations only: the front page, the "what do you want to
do" screen, the terms dialog, the footer, the FAQ and the legal text are all gone. The stepper now
reads **Connect → Unlock → Unlock HAB → Flash → Done**.

### Run it

```sh
python flash/serve.py
```

The browser opens `http://127.0.0.1:8788/`. Use **Chrome or Edge** — WebHID is required.
Chinese browsers land on the Chinese page automatically; `index_zh.html` opens it directly.

The server also starts the unlock script, so it must be able to see `run/unlock.ps1` (in the repo
layout that is one level up). When it cannot, startup prints `[!] run/unlock.ps1 not found` and the
unlock button reports the error.

### Step three: unlock HAB (after Continue on the DAP step)

The first two stages are still Google's own: plug the controller in and verify it, then unplug, hold
**⋯** while plugging in and press the four keys to enter DAP (SDP, `1FC9:0135`). Pressing
**Continue** there does not advance yet — it opens the HAB overlay, which reads the controller out
of Chrome:

| Name read back | Meaning | What the overlay does |
|---|---|---|
| `SP …` | fuse intact, not unlocked | opens the unlock section (warning, caveats, button, log) |
| `FR …` | already unlocked | one green line, moves on by itself after 1.6 s, or press Continue |
| anything else | not in DAP yet | tells you to redo the three steps; no unlock button |
| nothing | unplugged, or never granted | tells you to enter DAP first, then press *Read controller state* |

If permission has not been granted, that button opens Chrome's device list — pick the controller.
While the overlay is open it re-checks every two seconds, so plugging the controller in updates it.
*Close*, or a click outside the card, goes back to the previous step.

**Unlock now** first asks the server what is installed (`GET /api/unlock/env`: VirtualBox,
`unlock.iso`, `run/unlock.ps1`). Missing pieces are reported in a dialog up front, not after the
script has already started:

| Missing | Dialog |
|---|---|
| VirtualBox | *Install VirtualBox first*, with the official download link; after installing, press *I've installed it — check again* |
| `unlock.iso` | tells you to put it in `run/` or `dist/`, or grab it from Releases |
| `run/unlock.ps1` | the script is not on the server; unlocking is unavailable |

With everything in place it goes through a one-way confirmation dialog, then the server spawns
`run/unlock.ps1`: the script creates the throwaway VM, attaches `unlock.iso`, waits for the device,
writes the payload and burns the fuse, then powers the VM off and deletes it. **You never import the
image or touch the VM settings yourself.** The serial log streams into the card. When it says
unlocked, unplug, replug, **re-enter SDP**, then press **Continue** to flash.

The card spells out the cost: the fuse is permanent, VirtualBox 7.x is required, the machine must
not be a VM or remote desktop, and nothing may be unplugged while it runs. Exit codes map to what
the card tells you:

| Code | Meaning | What the card says |
|---|---|---|
| 0 | written, or already unlocked | unlocked — go flash |
| 1 | no device / the VM never got it | check SDP mode and retry |
| 2 | VirtualBox or `unlock.iso` missing | environment incomplete |
| 3 | VM could not be created or started | read the last log lines |
| 4 | payload written but not FR Blank | re-enter SDP and run again |

`unlock.iso` is looked up the way `run/unlock.ps1` looks for it: next to the script, then `dist/`,
then the repo root.

### The bottom bar

| Control | What it does |
|---|---|
| **Firmware** | lists the `.bin` files in `flash/firmware/`, labelled stock / Bluetooth / custom |
| **＋ choose a local image…** | last entry in the list; pick a `.bin` / `.img` from anywhere on disk |
| **Language** | 中文 / English |

The list **starts on “— choose firmware —”**, nothing pre-selected. Pressing Continue on step one
without a choice keeps you there, flashes the dropdown and says so — better than finding out at the
end that nothing was picked.

The selected image replaces whatever file the page was going to download. Everything else —
SDP → flashloader → erase → write → reset — is still the page's own code. Pick an image, then
press **Continue** on the page.

To go back to the stock Wi-Fi firmware, pick the `gotham` image (`ota.*.gotham-pvt-*.bin`)
from the same list; it runs the same flow and the fuse is untouched.

### Where the images go

`flash/firmware/`. Those `.bin` files are not committed (they are Google's). The file name
decides how it is labelled: `gotham` / `ota.*` is the stock Wi-Fi firmware, `bruce` is the
Bluetooth firmware, anything else is treated as custom.

The folder is re-read every time the page loads — drop a file in and it shows up in the list
within three seconds, no restart and no reload. Only `.bin` / `.img` are listed.

Sources and hashes: [firmware/README.md](firmware/README.md). Do not mix up PVT and DVT.

### How the Chinese version was made

Google never shipped a Chinese bundle (20 locales, no `zh`), and the strings are compiled into
an obfuscated bundle with no runtime i18n table. So:

- `i18n-zh.json` holds the English → Chinese table (189 entries);
- `make_zh.py` generates `official/app_combined__zh.js` and `official/index_zh.html` from it.

Re-run it after editing the dictionary:

```sh
python flash/make_zh.py
```

The same script also short-circuits the "Accept the Terms of Service" dialog. The stock page shows
it before entering the flow and only then runs `X.Ca=!0; rm()`; the patch makes `oi()` do exactly
that, so no agreement text ever reaches the page. The patch is applied to
`official/app_combined.js`, and the Chinese bundle is translated from it — both stay clean.

Two rough edges, stated plainly:

- **The Chrome device-picker illustrations stay English.** They are per-locale SVGs
  (`Chrome_dialog_Verify_en-US.svg` and friends) and the archive has no Chinese one. The Chinese
  page asks for `…_zh-CN.svg` because of `<html lang>`, so `serve.py` falls back to the `_en-US`
  file on that 404.
- **That "Chrome device list" demo image is hidden outright** (`img[src*="Chrome_dialog"]`): it is
  Google's own UI, complete with `stadia.google.com`, and has nothing to do with what you do here.
  The controller, button and cable illustrations still show.
- **The Google Symbols icon font does not load offline**, so icon-only buttons show plain text;
  `overlay.css` hides the spots that would otherwise read "schedule" and the like.

The page was written for "flash Bluetooth mode into the controller", but here the image can be
anything, so `overlay.js` replaces every "Bluetooth mode" on the page with "firmware flashing"
and the tab title with "Stadia firmware flashing". The Flash step's heading becomes "Flash
firmware" too.

### When it goes wrong

Get back into flashing mode: unplug, hold **⋯** while plugging in, then press **⋯, Assistant,
A, Y** once each. Stuck? With the cable out, hold **Stadia** for 4 seconds to force it off,
power on, power off, retry.

The controller runs on a battery — unplugging is not a power cycle.
