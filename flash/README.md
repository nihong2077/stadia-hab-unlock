# 固件刷写 / Firmware flasher

[中文](#中文) · [English](#english)

---

## 中文

解锁 HAB 之后，手柄就能接受自己签名的固件了。这一页负责把固件写进去。

界面就是**谷歌当年那个刷写页面**（`stadia.google.com/controller/`）的本地存档，补了一套中文：
页面里的文案、步骤标题、按钮、条款弹窗全部译过，右上角／页脚可以中英切换。打开就落在第一步
「先把 Stadia 手柄插到电脑上」——前面那张首页、中间的「你想对 Stadia 手柄做什么」、条款弹窗
都替你点掉了。底部一条工具条用来选固件。

### 跑起来

```sh
python flash/serve.py
```

浏览器会打开 `http://127.0.0.1:8788/`。要用 **Chrome 或 Edge**（WebHID 只有它们支持）。
中文系统的浏览器会自动进中文页；也可以直接开 `http://127.0.0.1:8788/index_zh.html`。

### 底部那条工具条

| 控件 | 作用 |
|---|---|
| **固件** 下拉 | 列出 `flash/firmware/` 里的 `.bin`，标出是原厂 Wi-Fi、蓝牙模式还是自定义 |
| **＋ 选择本地固件…** | 下拉最后一项，从磁盘任意位置挑一个 `.bin` / `.img`，不用先拷进目录 |
| **开始刷写** | 按选中的固件类型触发页面对应的入口（蓝牙模式 / 刷回 Wi-Fi） |
| **语言** | 中文 / English |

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
| `bruce` | 蓝牙模式固件 | 官方蓝牙模式更新 |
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

有两处不完美，说明一下：

- **Chrome 设备选择框那几张截图还是英文的**。它们是谷歌按语言生成的 SVG
  （`Chrome_dialog_Verify_en-US.svg` 之类），没有中文版，我们只有英文的。
- **图标字体（Google Symbols）离线加载不到**，所以带图标的按钮只显示文字，
  `overlay.css` 里把会退化成 "schedule" 这类原文的图标位藏掉了。

### 出问题了

刷不进去先回到刷写模式：拔线 → 按住 **⋯** 插上 → 依次按 **⋯、Assistant、A、Y**。
卡住出不来就拔着线长按 **Stadia** 键 4 秒强制关机，再开机、关机，重来一次。

手柄是电池供电，拔线不等于断电。

---

## English

Once HAB is open the controller accepts firmware that is not signed by Google. This page
writes such an image into it.

The UI is **Google's own flasher page** (`stadia.google.com/controller/`), archived locally,
with a Chinese localisation added: every label, step heading, button and dialog is translated,
and you can switch languages from the footer. It opens straight on step one, "plug your
controller in" — the marketing front page, the "what do you want to do" screen and the terms
dialog in front of it are clicked through for you. A bar at the bottom picks the image.

### Run it

```sh
python flash/serve.py
```

The browser opens `http://127.0.0.1:8788/`. Use **Chrome or Edge** — WebHID is required.
Chinese browsers land on the Chinese page automatically; `index_zh.html` opens it directly.

### The bottom bar

| Control | What it does |
|---|---|
| **Firmware** | lists the `.bin` files in `flash/firmware/`, labelled stock / Bluetooth / custom |
| **＋ choose a local image…** | last entry in the list; pick a `.bin` / `.img` from anywhere on disk |
| **Flash** | triggers the page's matching entry point for that kind of image |
| **Language** | 中文 / English |

The selected image replaces whatever file the page was going to download. Everything else —
SDP → flashloader → erase → write → reset — is still the page's own code.

To go back to the stock Wi-Fi firmware, pick the `gotham` image (`ota.*.gotham-pvt-*.bin`)
from the same list; it runs the same flow and the fuse is untouched.

### Where the images go

`flash/firmware/`. Those `.bin` files are not committed (they are Google's). The file name
decides how it is labelled: `gotham` / `ota.*` is the stock Wi-Fi firmware, `bruce` is the
Bluetooth-mode update, anything else is treated as custom.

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

Two rough edges, stated plainly:

- **The Chrome device-picker screenshots stay English.** They are per-locale SVGs
  (`Chrome_dialog_Verify_en-US.svg` and friends); no Chinese version exists.
- **The Google Symbols icon font does not load offline**, so icon-only buttons show plain text;
  `overlay.css` hides the spots that would otherwise read "schedule" and the like.

### When it goes wrong

Get back into flashing mode: unplug, hold **⋯** while plugging in, then press **⋯, Assistant,
A, Y** once each. Stuck? With the cable out, hold **Stadia** for 4 seconds to force it off,
power on, power off, retry.

The controller runs on a battery — unplugging is not a power cycle.
