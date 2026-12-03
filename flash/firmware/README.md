# 固件放这里 / Firmware goes here

这个目录里的 `*.bin` 不会提交到仓库（`.gitignore` 已排除）。仓库只带 loader，
不带任何 Google 固件。

`*.bin` in this folder is not committed (see `.gitignore`). The repository ships the
flashloader only, never Google's firmware.

---

## 中文

### 需要哪些

| 用途 | 文件名特征 | 说明 |
|---|---|---|
| 刷回原厂（Wi-Fi 模式） | `ota.*.gotham-pvt-*.bin` | 官方 OTA，页面底部的「刷回原版固件」找的就是它 |
| 蓝牙模式 | `bruce_pvt_a_prod_signed.bin` | 官方蓝牙模式更新，PVT 机型用这个 |
| 蓝牙模式（DVT 机型） | `bruce_dvt_a_stage_signed.bin` / `..._dev_signed.bin` | 只有 DVT 开发机才用 |

### 从哪来

- 官方 OTA 是 Google 当年放在 CDN 上的固件包，社区项目
  [stadia-controller-flasher](https://github.com/luigimannoni/stadia-controller-flasher)
  把文件名和哈希都整理下来了（`src/data/`）。本机的工作区里也有一份：
  `stadia-controller-flasher-0.x/src/data/`。
- 蓝牙模式固件同样来自那份整理（Google 在 2023 年通过官方页面推送过）。

仓库不提供下载链接，也不分发这些文件——它们是 Google 的二进制，不是本项目的产物。

### 校验

放进来之后，页面会显示每个文件的 SHA-256 前 16 位。对一下就知道拿的是不是同一份：

```
ota.316382.stable-channel.gotham-pvt-b.…bin   4.0 MB
bruce_pvt_a_prod_signed.bin                   1.0 MB
```

体积对不上就别刷。

---

## English

### What you need

| Purpose | Name pattern | Notes |
|---|---|---|
| Restore stock (Wi-Fi mode) | `ota.*.gotham-pvt-*.bin` | the official OTA; the *Restore stock firmware* button looks for this |
| Bluetooth mode | `bruce_pvt_a_prod_signed.bin` | official BLE update, for PVT units |
| Bluetooth mode (DVT units) | `bruce_dvt_a_stage_signed.bin` / `..._dev_signed.bin` | DVT development hardware only |

### Where they come from

- The official OTA packages are the images Google used to serve from its CDN. The
  [stadia-controller-flasher](https://github.com/luigimannoni/stadia-controller-flasher)
  project catalogued the file names and hashes (`src/data/`); there is also a local copy in
  this workspace at `stadia-controller-flasher-0.x/src/data/`.
- The Bluetooth-mode images come from the same catalogue (Google pushed them through the
  official page in 2023).

This repository links to nothing and redistributes nothing: those binaries are Google's,
not artefacts of this project.

### Verify

Once a file is in place the page shows the first 16 hex digits of its SHA-256. Compare them
to be sure you have the same image everyone else uses. If the size looks wrong, do not flash.
