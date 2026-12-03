/**
 * 界面层：固件列表、语言切换、进度与日志。
 *
 * 协议全在 flash.js（SDP → flashloader → 擦写 → 复位），这里只负责把
 * 选中的固件字节交给它，并把回调翻译成人看得懂的状态。
 */

/* ------------------------------------------------------------------ 文案 */

const I18N = {
  zh: {
    title: "Stadia 固件刷写",
    subtitle: "把选好的固件写进手柄 · 走 WebHID，不用装驱动",
    "s1.title": "选择固件",
    "s1.hint": "列表来自 flash/firmware 目录；也可以直接从磁盘挑一个 .bin。",
    "s1.pick": "从本地选择…",
    "s2.title": "连接手柄",
    "s2.hint": "手柄要先进 SDP 模式（1FC9:0135），已经在 flashloader（15A2:0073）也能直接接上。",
    "s2.btn": "选择设备",
    "s2.idle": "未连接",
    "s3.title": "刷入",
    "s3.hint": "刷写过程中不要拔线。整个过程通常 1–3 分钟，擦除占八成时间。",
    "s3.btn": "开始刷写",
    "rb.title": "出问题了？",
    "rb.hint": "刷回原厂固件可以把手柄恢复成 Wi-Fi 模式，熔丝状态不受影响。",
    "rb.btn": "刷回原版固件",
    "rc.summary": "刷不进去 / 刷完没反应，怎么回到刷写模式",
    "rc.1": "把线拔掉。",
    "rc.2": "按住 ⋯（左侧三个点）插上 USB-C，然后松手。",
    "rc.3": "依次按一下 ⋯、Assistant、A、Y。设备名会变成 SP Blank RT Family（1FC9:0135）。",
    "rc.4": "卡住出不来：拔着线长按 Stadia 键约 4 秒强制关机，再按一下开机、关机，回到第 1 步。",
    "rc.note": "手柄是电池供电，拔线不等于断电，所以按键要在拔着线的状态下按。",

    "fw.empty": "firmware 目录里没有 .bin —— 放一个进去，或者用「从本地选择…」",
    "fw.placeholder": "— 选择固件 —",
    "fw.local": "本地文件：{name}",
    "kind.stock": "原厂 Wi-Fi",
    "kind.bt": "蓝牙模式",
    "kind.custom": "自定义",
    "meta.line": "{kind} · {size} · sha256 {sha}",
    "meta.nosha": "{kind} · {size} · 本地文件，未计算哈希",

    "state.idle": "未连接",
    "state.sdp": "已连接 · SDP",
    "state.fl": "已连接 · flashloader",
    "state.working": "刷写中",
    "state.done": "完成",
    "state.error": "出错",
    "state.nohid": "此浏览器不支持 WebHID",

    "go.busy": "刷写中…",
    "go.pickfl": "选择 flashloader 并继续",
    "go.needfw": "先选一个固件",

    "err.nohid": "这个浏览器没有 WebHID，请用 Chrome 或 Edge 打开 http://127.0.0.1 上的这个页面。",
    "err.nofw": "还没选固件。",
    "err.fetch": "读取固件失败：{msg}",
    "err.needfl": "手柄已经切到 flashloader，但浏览器还没拿到它。点「选择 flashloader 并继续」，在弹出的列表里选 15A2:0073。",
    "err.flash": "刷写失败：{msg}",
    "ok.flash": "刷写完成（{part}）。拔线，手柄会自己重启。",

    "rb.none": "firmware 目录里没有原厂固件（文件名带 gotham 或 ota.）。把原厂 .bin 放进去，或用「从本地选择…」挑它，再点开始。",
    "rb.confirm": "确认刷回原厂固件？这会覆盖手柄上的当前固件。",
    "log.ready": "就绪。",
    "log.selected": "已选：{name}",
    "log.connect": "正在打开设备选择框…",
    "log.connected": "接上 {stage}（{pid}）",
    "log.nofl": "已切到 flashloader，等你在弹窗里选它。",
  },
  en: {
    title: "Stadia Firmware Flasher",
    subtitle: "Write a firmware image to the controller · over WebHID, no drivers",
    "s1.title": "Choose firmware",
    "s1.hint": "The list comes from flash/firmware; you can also pick any .bin from disk.",
    "s1.pick": "Choose a file…",
    "s2.title": "Connect the controller",
    "s2.hint": "The controller has to be in SDP mode (1FC9:0135); a device already in the flashloader (15A2:0073) works too.",
    "s2.btn": "Select device",
    "s2.idle": "not connected",
    "s3.title": "Flash",
    "s3.hint": "Do not unplug while flashing. Usually 1–3 minutes, with erasing taking about 80% of it.",
    "s3.btn": "Start flashing",
    "rb.title": "Something went wrong?",
    "rb.hint": "Restoring the stock image puts the controller back into Wi-Fi mode; the fuse state is untouched.",
    "rb.btn": "Restore stock firmware",
    "rc.summary": "It will not flash / nothing happens afterwards — how to get back into flashing mode",
    "rc.1": "Unplug the cable.",
    "rc.2": "Hold ⋯ (the three dots on the left) while plugging the USB-C cable in, then release it.",
    "rc.3": "Press ⋯, Assistant, A and Y once each. The device then shows up as SP Blank RT Family (1FC9:0135).",
    "rc.4": "Stuck there: with the cable out, hold Stadia for about 4 s to force it off, press once to power on, power off, and start over.",
    "rc.note": "The controller runs on a battery, so unplugging is not a power cycle — press the buttons with the cable out.",

    "fw.empty": "No .bin in the firmware folder — drop one in, or use \"Choose a file…\"",
    "fw.placeholder": "— choose firmware —",
    "fw.local": "Local file: {name}",
    "kind.stock": "stock Wi-Fi",
    "kind.bt": "Bluetooth mode",
    "kind.custom": "custom",
    "meta.line": "{kind} · {size} · sha256 {sha}",
    "meta.nosha": "{kind} · {size} · local file, hash not computed",

    "state.idle": "not connected",
    "state.sdp": "connected · SDP",
    "state.fl": "connected · flashloader",
    "state.working": "flashing",
    "state.done": "done",
    "state.error": "error",
    "state.nohid": "this browser has no WebHID",

    "go.busy": "flashing…",
    "go.pickfl": "Pick the flashloader and continue",
    "go.needfw": "choose firmware first",

    "err.nohid": "This browser has no WebHID. Open this page in Chrome or Edge at http://127.0.0.1.",
    "err.nofw": "No firmware selected yet.",
    "err.fetch": "Cannot read the firmware: {msg}",
    "err.needfl": "The controller switched to the flashloader but this page has no handle yet. Click \"Pick the flashloader and continue\" and choose 15A2:0073.",
    "err.flash": "Flashing failed: {msg}",
    "ok.flash": "Done ({part}). Unplug the cable; the controller restarts on its own.",

    "rb.none": "No stock image in the firmware folder (name containing gotham or ota.). Put the stock .bin there, or pick it with \"Choose a file…\", then start.",
    "rb.confirm": "Restore the stock firmware? This overwrites what is on the controller now.",
    "log.ready": "Ready.",
    "log.selected": "Selected: {name}",
    "log.connect": "Opening the device picker…",
    "log.connected": "attached {stage} ({pid})",
    "log.nofl": "Switched to the flashloader; pick it in the dialog.",
  },
};

// 语言优先级：?lang= > 上次选择 > 浏览器语言
const urlLang = new URLSearchParams(location.search).get("lang");
let lang = (urlLang === "zh" || urlLang === "en")
  ? urlLang
  : (localStorage.getItem("stadia-flash-lang")
    || ((navigator.language || "").toLowerCase().startsWith("zh") ? "zh" : "en"));

function t(key, vars) {
  const s = (I18N[lang] && I18N[lang][key]) || I18N.zh[key] || key;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s;
}

/** flash.js 用它把日志和错误做成双语。 */
window.__L = (zh, en) => (lang === "zh" ? zh : en);

/* ------------------------------------------------------------------ 元素 */

const $ = (id) => document.getElementById(id);
const fwSel = $("fw"), fileInput = $("file"), fwMeta = $("fwMeta");
const btnPick = $("pick"), btnConnect = $("connect"), statePill = $("state");
const btnGo = $("go"), pctPill = $("pct"), barFill = $("barFill"), logBox = $("log");
const btnRollback = $("rollback");

let firmware = [];      // [{name, size, sha256, kind}]
let current = null;     // {name, kind, size, sha256, bytes?}
let busy = false;
let needFlashloader = false;

/* ------------------------------------------------------------------ 工具 */

const fmtSize = (n) => {
  if (!n) return "0 B";
  if (n > 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";
  return Math.round(n / 1024) + " KB";
};

function kindOf(name) {
  const n = name.toLowerCase();
  if (n.includes("gotham") || n.startsWith("ota.")) return "stock";
  if (n.includes("bruce")) return "bt";
  return "custom";
}

function log(line) {
  logBox.hidden = false;
  logBox.textContent += (logBox.textContent ? "\n" : "") + line;
  logBox.scrollTop = logBox.scrollHeight;
}

function setState(text, cls) {
  statePill.textContent = text;
  statePill.className = "pill" + (cls ? " " + cls : "");
}

function setBusy(on) {
  busy = on;
  btnConnect.disabled = on;
  btnRollback.disabled = on;
  btnPick.disabled = on;
  fwSel.disabled = on;
  btnGo.disabled = on || !current;
  btnGo.textContent = on ? t("go.busy") : (needFlashloader ? t("go.pickfl") : t("s3.btn"));
}

/* ------------------------------------------------------------------ 渲染 */

function renderFirmware() {
  const prev = current && current.name;
  fwSel.innerHTML = "";

  const ph = document.createElement("option");
  ph.value = "";
  ph.textContent = t("fw.placeholder");
  fwSel.appendChild(ph);

  for (const f of firmware) {
    const o = document.createElement("option");
    o.value = f.name;
    o.textContent = `[${t("kind." + f.kind)}] ${f.name}`;
    fwSel.appendChild(o);
  }

  if (current && current.local) {
    const o = document.createElement("option");
    o.value = "__local__";
    o.textContent = t("fw.local", { name: current.name });
    fwSel.appendChild(o);
    fwSel.value = "__local__";
  } else if (prev) {
    fwSel.value = prev;
  }

  if (!firmware.length && !current) {
    fwMeta.textContent = t("fw.empty");
  }
}

function renderMeta() {
  if (!current) { fwMeta.textContent = firmware.length ? "" : t("fw.empty"); return; }
  const size = fmtSize(current.size);
  fwMeta.textContent = current.sha256
    ? t("meta.line", { kind: t("kind." + current.kind), size, sha: current.sha256.slice(0, 16) + "…" })
    : t("meta.nosha", { kind: t("kind." + current.kind), size });
}

function applyLang() {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  for (const el of document.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const b of document.querySelectorAll(".lang button")) {
    b.classList.toggle("on", b.dataset.lang === lang);
  }
  renderFirmware();
  renderMeta();
  if (!busy) {
    btnGo.textContent = needFlashloader ? t("go.pickfl") : t("s3.btn");
    if (!current) btnGo.disabled = true;
  }
  if (!statePill.dataset.kind) setState(t("state.idle"));
}

/* ------------------------------------------------------------------ 数据 */

async function loadFirmwareList() {
  try {
    const r = await fetch("api/firmware", { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const data = await r.json();
    firmware = (data.files || []).map((f) => ({ ...f, kind: kindOf(f.name) }));
  } catch (_) {
    firmware = [];
  }
  renderFirmware();
  renderMeta();
}

function selectFromList(name) {
  const f = firmware.find((x) => x.name === name);
  if (!f) { current = null; renderMeta(); btnGo.disabled = true; return; }
  current = { ...f, local: false };
  renderMeta();
  btnGo.disabled = busy;
  log(t("log.selected", { name: f.name }));
}

async function pickLocalFile() {
  fileInput.value = "";
  fileInput.click();
}

async function onFileChosen() {
  const f = fileInput.files && fileInput.files[0];
  if (!f) return;
  const bytes = new Uint8Array(await f.arrayBuffer());
  current = { name: f.name, kind: kindOf(f.name), size: bytes.length, sha256: null, bytes, local: true };
  renderFirmware();
  renderMeta();
  btnGo.disabled = busy;
  log(t("log.selected", { name: f.name }));
}

/** 按需取字节：列表里的固件到点才下载，避免一进页面就拉几十 MB。 */
async function currentBytes() {
  if (!current) throw new Error(t("err.nofw"));
  if (current.bytes) return current.bytes;
  const r = await fetch("api/firmware/" + encodeURIComponent(current.name), { cache: "force-cache" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const bytes = new Uint8Array(await r.arrayBuffer());
  current.bytes = bytes;
  current.size = bytes.length;
  return bytes;
}

/* ------------------------------------------------------------------ 动作 */

async function connect() {
  if (!navigator.hid) {
    setState(t("state.nohid"), "err");
    log(t("err.nohid"));
    return null;
  }
  log(t("log.connect"));
  try {
    const picked = await navigator.hid.requestDevice({
      filters: [
        { vendorId: 0x1fc9, productId: 0x0135 },
        { vendorId: 0x15a2, productId: 0x0073 },
      ],
    });
    const dev = picked && picked[0];
    if (!dev) { setState(t("state.idle")); return null; }
    const isFl = dev.vendorId === 0x15a2;
    statePill.dataset.kind = isFl ? "fl" : "sdp";
    setState(t(isFl ? "state.fl" : "state.sdp"), "ok");
    log(t("log.connected", {
      stage: isFl ? "flashloader" : "SDP",
      pid: (dev.vendorId.toString(16) + ":" + dev.productId.toString(16)).toUpperCase(),
    }));
    return dev;
  } catch (err) {
    setState(t("state.idle"));
    log(String((err && err.message) || err));
    return null;
  }
}

async function start() {
  if (busy || !current) return;
  let bytes;
  try {
    bytes = await currentBytes();
  } catch (err) {
    log(t("err.fetch", { msg: String((err && err.message) || err) }));
    return;
  }

  needFlashloader = false;
  setBusy(true);
  setState(t("state.working"), "warn");
  pctPill.hidden = false;
  pctPill.textContent = "0%";
  barFill.style.width = "0%";
  logBox.textContent = "";
  log(t("log.ready"));

  const onProgress = (p, label) => {
    const pct = Math.max(0, Math.min(100, Math.round(p * 100)));
    barFill.style.width = pct + "%";
    pctPill.textContent = pct + "%" + (label ? " · " + label : "");
  };

  const res = await window.FLASHER.flash({ bytes, onLog: log, onProgress });

  if (res.ok) {
    setState(t("state.done"), "ok");
    pctPill.textContent = "100%";
    barFill.style.width = "100%";
    log(t("ok.flash", { part: res.partition }));
  } else if (res.need === "flashloader") {
    needFlashloader = true;
    setState(t("state.error"), "warn");
    log(t("err.needfl"));
  } else {
    setState(t("state.error"), "err");
    log(t("err.flash", { msg: res.error }));
  }
  setBusy(false);
}

/** 刷写时手柄已经切到 flashloader，但这一页没句柄：补一次授权再接着刷。 */
async function continueWithFlashloader() {
  const picked = await window.FLASHER.pickFlashloader();
  if (!picked.ok) { log(picked.error); return; }
  log(t("log.nofl"));
  needFlashloader = false;
  setBusy(true);
  setState(t("state.working"), "warn");
  const bytes = await currentBytes();
  const res = await window.FLASHER.flash({
    flDevice: picked.device,
    bytes,
    onLog: log,
    onProgress: (p, label) => {
      const pct = Math.round(p * 100);
      barFill.style.width = pct + "%";
      pctPill.textContent = pct + "%" + (label ? " · " + label : "");
    },
  });
  if (res.ok) {
    setState(t("state.done"), "ok");
    log(t("ok.flash", { part: res.partition }));
  } else {
    setState(t("state.error"), "err");
    log(t("err.flash", { msg: res.error }));
  }
  setBusy(false);
}

async function rollback() {
  const stock = firmware.find((f) => f.kind === "stock");
  if (!stock) {
    log(t("rb.none"));
    return;
  }
  if (!window.confirm(t("rb.confirm"))) return;
  fwSel.value = stock.name;
  selectFromList(stock.name);
  await start();
}

/* ------------------------------------------------------------------ 绑定 */

for (const b of document.querySelectorAll(".lang button")) {
  b.addEventListener("click", () => {
    lang = b.dataset.lang;
    localStorage.setItem("stadia-flash-lang", lang);
    applyLang();
  });
}

fwSel.addEventListener("change", () => {
  if (fwSel.value === "__local__") return;
  if (!fwSel.value) { current = null; renderMeta(); btnGo.disabled = true; return; }
  selectFromList(fwSel.value);
});

btnPick.addEventListener("click", pickLocalFile);
fileInput.addEventListener("change", onFileChosen);

btnConnect.addEventListener("click", async () => {
  const dev = await connect();
  if (dev) btnGo.disabled = busy || !current;
});

btnGo.addEventListener("click", () => {
  if (needFlashloader) continueWithFlashloader();
  else start();
});

btnRollback.addEventListener("click", rollback);

/* -------------------------------------------------------------------- 启动 */

(async function boot() {
  applyLang();
  btnGo.disabled = true;

  if (!navigator.hid) {
    setState(t("state.nohid"), "err");
    btnConnect.disabled = true;
    return;
  }

  await loadFirmwareList();

  // 之前授权过的手柄：不用点按钮也能认出来。
  try {
    const known = await navigator.hid.getDevices();
    const dev = known.find((d) =>
      (d.vendorId === 0x1fc9 && d.productId === 0x0135) ||
      (d.vendorId === 0x15a2 && d.productId === 0x0073));
    if (dev) {
      const isFl = dev.vendorId === 0x15a2;
      statePill.dataset.kind = isFl ? "fl" : "sdp";
      setState(t(isFl ? "state.fl" : "state.sdp"), "ok");
    }
  } catch (_) { /* 没授权过就等用户点 */ }
})();
