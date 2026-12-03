/**
 * 把谷歌那个刷写页削成"只剩操作"，并在「解锁」这一步接管界面。
 *
 * 页面的骨架还是谷歌的（步骤条 + 说明 + 图 + 底部按钮），流程也还是它自己的：
 * 验证 → 解锁 → 下载 → 安装。这里做四件事：
 *
 *   1. 砍掉首页、选择页、条款弹窗、页脚、FAQ、法务，打开就是第一步；
 *   2. 步骤条改成我们实际在做的事：连接 / 解锁 / 刷写 / 完成；
 *   3. 「解锁」那一步把页面那张插图换成手柄状态卡：从 WebHID 读设备名，
 *      SP 开头 = 没解锁（调虚拟机烧熔丝），FR 开头 = 解锁过（直接去刷写）；
 *   4. 底部一条选固件的工具条，选中的镜像会替换页面本来要下载的文件。
 *
 * 只改自己的节点，不往页面的子节点序列里插东西——它是按下标写 DOM 的，
 * 插一个兄弟节点会让它的底部按钮栏写进我们的盒子里。
 */
(function () {
  "use strict";

  var ZH = (document.documentElement.lang || "").toLowerCase().indexOf("zh") === 0;
  var HID_FILTER = { vendorId: 0x1fc9, productId: 0x0135 };

  var S = {
    fw: ZH ? "固件" : "Firmware",
    empty: ZH ? "firmware 目录里没有 .bin，放一个进去或选本地文件" : "no .bin in firmware/ — drop one in, or pick a local file",
    loading: ZH ? "正在读取固件列表…" : "loading firmware…",
    pick: ZH ? "— 选择固件 —" : "— choose firmware —",
    local: ZH ? "＋ 选择本地固件…" : "＋ choose a local image…",
    localTag: ZH ? "本地" : "local",
    stock: ZH ? "原厂 Wi-Fi" : "stock Wi-Fi",
    bt: ZH ? "蓝牙固件" : "Bluetooth firmware",
    custom: ZH ? "自定义" : "custom",
    customHint: ZH ? "自定义镜像：照样走页面的刷写流程，只是写入的字节换成你选的这份" : "custom image: same flashing flow, the bytes written are the ones you picked",
    needPick: ZH ? "还没选固件：先在下面挑一个，再点「继续」" : "no image picked yet — choose one below, then press Continue",
    badFile: ZH ? "这个文件读不出来，换一个试试" : "could not read that file — try another",
    barHint: ZH ? "先在下面选一个固件 —— 这一步就要定下来，最后写进去的就是它" : "pick a firmware image below first — this is what gets written at the end",

    // 状态卡
    stTag: ZH ? "状态" : "status",
    stUnknown: ZH ? "还没读到" : "not read yet",
    stReading: ZH ? "正在读取…" : "reading…",
    stNone: ZH
      ? "Chrome 里没有这只手柄。确认线插好了、手柄在 SDP 模式（按住 ⋯ 插上，再按 ⋯、Assistant、A、Y），然后点「读取手柄状态」。"
      : "Chrome has no such device. Check the cable, put the controller in SDP mode (hold ⋯ while plugging in, then press ⋯, Assistant, A, Y), then press Read controller state.",
    stRead: ZH ? "读取手柄状态" : "Read controller state",
    stSp: ZH ? "没解锁（SP）—— 熔丝还没烧，得先解锁才能写非官方固件。" : "Not unlocked (SP) — the fuse is intact; unlock before writing unofficial firmware.",
    stFr: ZH ? "已解锁（FR）—— 不用再烧一次，直接进刷写。" : "Unlocked (FR) — nothing to burn, go straight to flashing.",
    stOther: ZH
      ? "这只手柄不在 DAP 模式（名字对不上）。先回上一步：拔线 → 按住 ⋯ 插上 → 按 ⋯、Assistant、A、Y，再点「读取手柄状态」。"
      : "This controller is not in DAP mode (the name does not match). Go back a step: unplug, hold ⋯ while plugging in, press ⋯, Assistant, A, Y, then read it again.",
    stJump: ZH ? "已解锁，正在进入刷写…" : "unlocked — moving on to flashing…",

    // 解锁
    uTag: ZH ? "不可逆" : "one-way",
    uTitle: ZH ? "解锁 HAB（烧断熔丝）" : "Unlock HAB (blow the fuse)",
    uLead: ZH
      ? "这一步真的会改变硬件状态，做完没有回头路。"
      : "This really does change the hardware, and there is no way back.",
    uPoints: ZH
      ? [
          "熔丝烧断后无法恢复：手柄不再校验 Google 签名，任何固件都能写进去，也没法变回出厂状态。",
          "需要 VirtualBox 7.x。没装的话脚本会直接退出，不会碰手柄。",
          "本机不能是虚拟机、云主机或远程桌面——VirtualBox 拿不到 USB 设备。",
          "解锁过程中不要拔线，也不要按手柄上的键。",
          "手柄必须先在 SDP 模式（设备 ID 1FC9:0135）。脚本最多等 150 秒，等不到就退出。",
          "解锁完要拔线重插、再进一次 SDP，才能继续刷固件。",
          "中途失败不会弄坏手柄，按上面三步重来一次即可。",
        ]
      : [
          "The fuse is permanent: the controller stops checking Google's signature, accepts any image, and cannot be returned to factory state.",
          "VirtualBox 7.x is required. Without it the script exits immediately and never touches the controller.",
          "This machine must not be a VM, a cloud host or a remote desktop — VirtualBox cannot take the USB device there.",
          "Do not unplug the cable or press anything on the controller while it runs.",
          "The controller must already be in SDP mode (device ID 1FC9:0135). The script waits up to 150 seconds.",
          "After unlocking, unplug and replug, then re-enter SDP before flashing.",
          "A failed run does not damage the controller — redo the three steps and try again.",
        ],
    uGo: ZH ? "开始解锁（启动虚拟机）" : "Unlock now (start the VM)",
    uRunning: ZH ? "正在运行虚拟机…" : "running the VM…",
    uLogEmpty: ZH ? "（还没有输出）" : "(no output yet)",
    uDone: ZH
      ? "解锁完成。拔线重插，重新进一次 SDP 模式，然后按页面上的「继续」刷固件。"
      : "Unlocked. Unplug and replug, re-enter SDP, then press Continue to flash.",
    uFail: ZH ? "解锁没有完成。" : "The unlock did not finish.",
    uConfirmTitle: ZH ? "确认烧断熔丝？" : "Blow the fuse?",
    uConfirmBody: ZH
      ? "这一步不可逆。熔丝一旦烧断，手柄就不再校验 Google 的签名，任何人都能往里写固件——包括你自己编译的。没有撤销，也没有办法恢复成出厂状态。"
      : "This cannot be undone. Once the fuse is blown the controller stops checking Google's signature and accepts any image, including one you built yourself. There is no undo and no way back to factory state.",
    uConfirmOk: ZH ? "我明白，开始解锁" : "I understand, unlock it",
    uConfirmNo: ZH ? "取消" : "Cancel",
    uClose: ZH ? "关闭" : "Close",
    uNext: ZH ? "继续 →" : "Continue →",
    uNoScript: ZH ? "服务器没找到 run/unlock.ps1，解锁不可用。" : "run/unlock.ps1 was not found on the server; unlocking is unavailable.",
    uBusy: ZH ? "已经有一个解锁在跑了，等它结束。" : "an unlock is already running — wait for it to finish.",

    // 环境
    envChecking: ZH ? "正在检查运行环境…" : "checking the environment…",
    envReady: ZH ? "unlock.iso 就绪" : "unlock.iso ready",
    envNoVbox: ZH
      ? "没检测到 VirtualBox —— 开始时会提示怎么装"
      : "VirtualBox not found — starting will tell you how to install it",
    envNoIso: ZH ? "缺少 unlock.iso" : "unlock.iso is missing",
    envNoScript: ZH ? "服务器上找不到 run/unlock.ps1" : "run/unlock.ps1 is not on the server",

    vboxTitle: ZH ? "先装 VirtualBox" : "Install VirtualBox first",
    vboxLead: ZH
      ? "解锁不在本机跑。脚本会临时建一台一次性虚拟机（256 MB 内存、没有网卡），把 unlock.iso 挂上去，写完载荷自动关机并删掉——你不需要手动导入镜像，也不用管虚拟机设置。"
      : "The unlock does not run on this machine. The script creates a throwaway VM (256 MB, no network), attaches unlock.iso, writes the payload, then powers it off and deletes it. You never import the image or touch the VM settings yourself.",
    vboxNeed: ZH
      ? "现在缺的是 VirtualBox。装 7.x 版本，安装时一路默认即可；装完回到这里点「我装好了」。"
      : "What is missing is VirtualBox. Install 7.x with the default options, come back and press “I've installed it”.",
    vboxLink: ZH ? "打开 VirtualBox 下载页" : "Open the VirtualBox download page",
    vboxRetry: ZH ? "我装好了，重新检查" : "I've installed it — check again",
    vboxLater: ZH ? "稍后再说" : "Later",

    isoTitle: ZH ? "缺少 unlock.iso" : "unlock.iso is missing",
    isoLead: ZH
      ? "解锁用的镜像没找到。把它放到 run/ 目录（和 unlock.ps1 放在一起），或者放到上一层的 dist/ 目录；也可以从 Releases 页面下载，或自己构建：python build/build_iso.py。"
      : "The unlock image was not found. Put it next to run/unlock.ps1, or in the dist/ folder above it. You can also download it from Releases, or build it: python build/build_iso.py.",
    isoOk: ZH ? "知道了" : "Got it",
  };

  var LOCAL = "__local__";

  /* ============================================================ 固件列表 */

  function kindOf(name) {
    var n = String(name || "").toLowerCase();
    if (n.indexOf("gotham") >= 0 || n.indexOf("ota.") === 0) return "stock";
    if (n.indexOf("bruce") >= 0) return "bt";
    return "custom";
  }

  function label(f) {
    var k = f.kind === "stock" ? S.stock : f.kind === "bt" ? S.bt : S.custom;
    var tag = f.local ? " · " + S.localTag : "";
    return "[" + k + tag + "] " + f.name;
  }

  var files = [];
  var current = null;
  var sel, hint, bar, spacer, fileInput, stage;

  // 页面取固件走 ./data/<name>；把它换成用户选中的文件。loader 不能动。
  function rewrite(url) {
    if (!current || typeof url !== "string") return url;
    if (url.indexOf("data/") < 0) return url;
    if (url.indexOf("flashloader") >= 0) return url;
    if (!/\.bin(\?|$)/.test(url)) return url;
    return current.url;
  }

  var xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    var args = Array.prototype.slice.call(arguments);
    args[1] = rewrite(url);
    return xhrOpen.apply(this, args);
  };

  if (window.fetch) {
    var rawFetch = window.fetch;
    window.fetch = function (input, init) {
      if (typeof input === "string") {
        input = rewrite(input);
      } else if (input && input.url) {
        var u = rewrite(input.url);
        if (u !== input.url) input = new Request(u, input);
      }
      return rawFetch.call(this, input, init);
    };
  }

  function setHint(text, warn) {
    hint.textContent = text || "";
    hint.style.display = text ? "block" : "none";
    hint.className = "fwbar-hint" + (warn ? " warn" : "");
  }

  function choose(name) {
    current = null;
    for (var i = 0; i < files.length; i++) {
      if (files[i].name === name) current = files[i];
    }
    window.__fwFile = current ? current.name : null;
    try {
      localStorage.setItem("stadia-fw-file", name || "");
    } catch (e) {}
    if (current && current.kind === "custom") setHint(S.customHint, false);
    else setHint(S.barHint, false);
  }

  function addLocalFile(file) {
    if (!file) return;
    if (!/\.(bin|img)$/i.test(file.name)) {
      setHint(S.badFile, true);
      return;
    }
    var entry = {
      name: file.name,
      size: file.size,
      kind: kindOf(file.name),
      local: true,
      url: URL.createObjectURL(file),
    };
    var replaced = false;
    for (var i = 0; i < files.length; i++) {
      if (files[i].name === entry.name) { files[i] = entry; replaced = true; break; }
    }
    if (!replaced) files.push(entry);
    fillSelect(entry.name);
  }

  function fillSelect(want) {
    sel.innerHTML = "";
    var ph = document.createElement("option");
    ph.value = "";
    ph.textContent = files.length ? S.pick : S.empty;
    sel.appendChild(ph);

    for (var i = 0; i < files.length; i++) {
      var o = document.createElement("option");
      o.value = files[i].name;
      o.textContent = label(files[i]);
      sel.appendChild(o);
    }

    var more = document.createElement("option");
    more.value = LOCAL;
    more.textContent = S.local;
    sel.appendChild(more);

    // 默认停在占位项：刷错固件代价太大，必须自己选一次。
    // 只有刷新列表时才保留已经选中的那个（want）。
    var pick = "";
    for (var j = 0; j < files.length; j++) if (files[j].name === want) pick = want;

    sel.value = pick;
    choose(pick);
  }

  var signature = "";

  function fetchList(initial) {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "api/firmware");
    xhr.onload = function () {
      var list = [];
      try {
        list = (JSON.parse(xhr.responseText).files || []).map(function (f) {
          f.kind = kindOf(f.name);
          f.url = "api/firmware/" + encodeURIComponent(f.name);
          return f;
        });
      } catch (e) {
        list = [];
      }
      var sig = list.map(function (f) { return f.name + ":" + f.size; }).join("|");
      if (!initial && sig === signature) return;
      signature = sig;

      var taken = {};
      for (var i = 0; i < list.length; i++) taken[list[i].name] = 1;
      var locals = files.filter(function (f) { return f.local && !taken[f.name]; });
      files = list.concat(locals);

      fillSelect(current ? current.name : "");
    };
    xhr.onerror = function () {
      if (initial) fillSelect("");
    };
    xhr.send();
  }

  /* ============================================================ 手柄状态 */

  var U = {
    step: -1,
    card: null,
    probe: "idle",     // idle | reading | none | sp | fr | other
    name: "",
    state: "idle",     // idle | running | done | failed
    code: null,
    error: null,
    lines: [],
    total: 0,
    timer: null,
    poll: null,
    jumped: false,
    habDone: false,
    env: null,        // { vbox, vboxVersion, iso, script } — 服务器报的环境
  };

  function currentStep() {
    var steps = document.querySelectorAll(".Step");
    for (var i = 0; i < steps.length; i++) {
      if (steps[i].classList.contains("active")) return i;
    }
    return -1;
  }

  function controllerIn(list) {
    for (var i = 0; i < (list || []).length; i++) {
      var d = list[i];
      if (d.vendorId === HID_FILTER.vendorId && d.productId === HID_FILTER.productId) return d;
    }
    return null;
  }

  function applyDevice(dev) {
    if (!dev) {
      U.probe = "none";
      U.name = "";
      renderCard();
      return;
    }
    U.name = dev.productName || "";
    var n = U.name.toUpperCase();
    if (n.indexOf("FR") === 0) U.probe = "fr";
    else if (n.indexOf("SP") === 0) U.probe = "sp";
    else U.probe = "other";
    renderCard();

    if (U.probe === "fr" && !U.jumped) {
      U.jumped = true;
      setTimeout(function () { if (!stage.hidden) forward(); }, 1600);
    }
  }

  function probeDevice() {
    if (!navigator.hid || !navigator.hid.getDevices) {
      U.probe = "none";
      renderCard();
      return;
    }
    U.probe = "reading";
    renderCard();
    navigator.hid.getDevices().then(function (list) {
      applyDevice(controllerIn(list));
    }, function () {
      U.probe = "none";
      renderCard();
    });
  }

  function requestDevice() {
    if (!navigator.hid || !navigator.hid.requestDevice) {
      U.probe = "none";
      renderCard();
      return;
    }
    U.probe = "reading";
    renderCard();
    navigator.hid.requestDevice({ filters: [HID_FILTER] }).then(function (list) {
      applyDevice(controllerIn(list));
    }, function () {
      U.probe = "none";
      renderCard();
    });
  }

  /** 点页面底部那一排里最右边那个按钮（就是它的「继续」）。 */
  function advance() {
    var bar = document.querySelector(".PanelBottomButtonBar__InnerContainer");
    if (!bar) return;
    var btns = bar.querySelectorAll("button");
    if (btns.length) btns[btns.length - 1].click();
  }

  /* ------------------------------------------------ 解锁 HAB 这一小步 */

  /** 上一步（进 DAP）点「继续」时先别放行，把 HAB 这一小步插进去。 */
  function showStage() {
    if (!stage) return;
    stage.hidden = false;
    if (!U.card) stage.appendChild(buildCard());
    renderCard();
    renderSteps();
    probeDevice();
    fetchEnv(function () { renderCard(); });
  }

  function hideStage() {
    if (stage) stage.hidden = true;
    renderSteps();
  }

  /** 放行：真的去点页面那个「继续」，进下一步刷写。 */
  function forward() {
    U.habDone = true;
    hideStage();
    advance();
  }

  function guardNext(e) {
    var t = e.target;
    var bar = t && t.closest ? t.closest(".PanelBottomButtonBar__InnerContainer") : null;
    if (!bar) return;
    // 只有最右边那个（继续）算，别的按钮不管
    var btns = bar.querySelectorAll("button");
    if (!btns.length || t.closest("button") !== btns[btns.length - 1]) return;

    // 第一步就把固件定下来：连手柄之前先知道要写什么，免得走到最后才发现没选
    if (U.step === 0 && !current) {
      e.stopImmediatePropagation();
      e.preventDefault();
      setHint(S.needPick, true);
      flashSelect();
      return;
    }

    // 「进 DAP」那一步点继续：先别放行，把 HAB 这一小步插进去
    if (U.step === 1 && !U.habDone && stage && stage.hidden) {
      e.stopImmediatePropagation();
      e.preventDefault();
      showStage();
      return;
    }

    // 刷写那一步：没选固件就不放行，否则页面会去下它自己那份
    if (U.step === 2 && !current) {
      e.stopImmediatePropagation();
      e.preventDefault();
      setHint(S.needPick, true);
      flashSelect();
    }
  }

  /** 没选固件时把下拉框闪一下，告诉人该点哪儿。 */
  function flashSelect() {
    if (!sel) return;
    sel.classList.add("need");
    if (sel.focus) sel.focus();
    clearTimeout(flashSelect.t);
    flashSelect.t = setTimeout(function () {
      sel.classList.remove("need");
    }, 2000);
  }

  /* ---------------------------------------------------------- 解锁流程 */

  function codeText(code) {
    if (code === 0) return S.uDone;
    if (code === 1) {
      return ZH
        ? "没等到设备，或者虚拟机没拿到它。确认手柄在 SDP 模式（1FC9:0135）后重来一次。"
        : "The controller never showed up, or the VM could not take it. Make sure it is in SDP mode (1FC9:0135) and retry.";
    }
    if (code === 2) {
      return ZH
        ? "环境不全：没找到 VirtualBox 7.x，或者 unlock.iso 不在 dist/ 里。"
        : "Missing pieces: VirtualBox 7.x was not found, or unlock.iso is not in dist/.";
    }
    if (code === 3) {
      return ZH
        ? "VirtualBox 建不出虚拟机，或者拒绝启动。看上面日志的最后几行。"
        : "VirtualBox could not create or start the VM. Check the last lines of the log.";
    }
    if (code === 4) {
      return ZH
        ? "载荷写进去了，但设备没有变成 FR Blank。重新进 SDP 再跑一次。"
        : "The payload went in, but the device is not FR Blank. Re-enter SDP and run it again.";
    }
    return S.uFail;
  }

  function buildCard() {
    var el = document.createElement("div");
    el.className = "fwcard";

    var row = document.createElement("div");
    row.className = "fwcard-row";
    row.innerHTML =
      '<span class="fwcard-tag"></span>' +
      '<span class="fwcard-name"></span>' +
      '<button type="button" class="fwcard-mini"></button>' +
      '<button type="button" class="fwcard-next"></button>' +
      '<button type="button" class="fwcard-close"></button>';
    row.querySelector(".fwcard-tag").textContent = S.stTag;
    row.querySelector(".fwcard-mini").textContent = S.stRead;
    row.querySelector(".fwcard-mini").addEventListener("click", requestDevice);
    row.querySelector(".fwcard-close").textContent = S.uClose;
    row.querySelector(".fwcard-close").addEventListener("click", hideStage);

    var verdict = document.createElement("p");
    verdict.className = "fwcard-verdict";

    var box = document.createElement("div");
    box.className = "fwcard-unlock";
    box.innerHTML =
      '<div class="fwcard-head"><span class="fwcard-warn"></span><h2 class="fwcard-title"></h2></div>' +
      '<p class="fwcard-lead"></p>' +
      '<p class="fwcard-env"></p>' +
      '<ul class="fwcard-list"></ul>' +
      '<div class="fwcard-actions">' +
      '<button type="button" class="fwcard-btn"></button>' +
      '<span class="fwcard-status"></span>' +
      "</div>" +
      '<pre class="fwcard-log"></pre>';
    box.querySelector(".fwcard-warn").textContent = S.uTag;
    box.querySelector(".fwcard-title").textContent = S.uTitle;
    box.querySelector(".fwcard-lead").textContent = S.uLead;
    var list = box.querySelector(".fwcard-list");
    for (var i = 0; i < S.uPoints.length; i++) {
      var li = document.createElement("li");
      li.textContent = S.uPoints[i];
      list.appendChild(li);
    }
    box.querySelector(".fwcard-btn").addEventListener("click", function () {
      if (U.state === "running") return;
      guardEnv(function () { askConfirm(startUnlock); });
    });
    row.querySelector(".fwcard-next").textContent = S.uNext;
    row.querySelector(".fwcard-next").addEventListener("click", forward);

    el.appendChild(row);
    el.appendChild(verdict);
    el.appendChild(box);

    U.card = el;
    return el;
  }

  function renderCard() {
    var el = U.card;
    if (!el || !document.body.contains(el)) return;
    var nameEl = el.querySelector(".fwcard-name");
    var mini = el.querySelector(".fwcard-mini");
    var verdict = el.querySelector(".fwcard-verdict");
    var box = el.querySelector(".fwcard-unlock");
    var go = el.querySelector(".fwcard-btn");
    var status = el.querySelector(".fwcard-status");
    var log = el.querySelector(".fwcard-log");

    el.className =
      "fwcard" +
      (U.probe === "fr" ? " unlocked" : "") +
      (U.state === "done" ? " ok" : U.state === "failed" ? " bad" : "");

    nameEl.textContent = U.name || (U.probe === "reading" ? S.stReading : S.stUnknown);
    mini.style.display = U.probe === "fr" ? "none" : "";

    var envEl = el.querySelector(".fwcard-env");
    if (envEl) {
      envEl.textContent = envText();
      var envBad = U.env && (!U.env.script || !U.env.vbox || !U.env.iso);
      envEl.className = "fwcard-env" + (envBad ? " warn" : "");
    }

    if (U.probe === "fr") verdict.textContent = U.jumped ? S.stJump : S.stFr;
    else if (U.probe === "sp") verdict.textContent = S.stSp;
    else if (U.probe === "other") verdict.textContent = S.stOther;
    else if (U.probe === "none") verdict.textContent = S.stNone;
    else verdict.textContent = "";

    // 解锁区只在「没解锁」的时候露出来；名字对不上说明还没进 DAP，别乱烧
    var showUnlock = U.probe === "sp" || U.state !== "idle";
    box.style.display = showUnlock ? "" : "none";

    var next = el.querySelector(".fwcard-next");
    next.style.display = U.probe === "fr" || U.state === "done" ? "" : "none";

    if (U.state === "running") {
      go.disabled = true;
      go.textContent = S.uRunning;
      status.textContent = "";
    } else if (U.state === "done") {
      go.disabled = false;
      go.textContent = S.uGo;
      status.textContent = codeText(0);
    } else if (U.state === "failed") {
      go.disabled = false;
      go.textContent = S.uGo;
      status.textContent = U.error || codeText(U.code);
    } else {
      go.disabled = false;
      go.textContent = S.uGo;
      status.textContent = "";
    }

    var body = U.lines.length ? U.lines.slice(-300).join("\n") : S.uLogEmpty;
    if (log.textContent !== body) {
      log.textContent = body;
      log.scrollTop = log.scrollHeight;
    }
    log.style.display = U.state === "idle" ? "none" : "block";
    renderSteps();
  }

  function pollUnlock() {
    if (U.timer) return;
    U.timer = setInterval(function () {
      var xhr = new XMLHttpRequest();
      xhr.open("GET", "api/unlock/status?since=" + U.total);
      xhr.onload = function () {
        var d = {};
        try { d = JSON.parse(xhr.responseText); } catch (e) { return; }
        if (d.lines && d.lines.length) {
          U.lines = U.lines.concat(d.lines);
          U.total = d.total;
        }
        if (!d.running) {
          clearInterval(U.timer);
          U.timer = null;
          U.code = d.code;
          U.error = d.error;
          U.state = d.code === 0 ? "done" : "failed";
        }
        renderCard();
      };
      xhr.send();
    }, 700);
  }

  function startUnlock() {
    U.state = "running";
    U.code = null;
    U.error = null;
    U.lines = [];
    U.total = 0;
    renderCard();

    var xhr = new XMLHttpRequest();
    xhr.open("POST", "api/unlock");
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.onload = function () {
      var d = {};
      try { d = JSON.parse(xhr.responseText); } catch (e) {}
      if (!d.ok) {
        U.state = "failed";
        U.error =
          d.error === "run/unlock.ps1 not found" ? S.uNoScript
          : d.error === "already running" ? S.uBusy
          : (d.error || S.uFail);
        renderCard();
        return;
      }
      pollUnlock();
    };
    xhr.onerror = function () {
      U.state = "failed";
      U.error = S.uFail;
      renderCard();
    };
    xhr.send("{}");
  }

  /* ------------------------------------------------------------ 运行环境 */

  function fetchEnv(cb) {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "api/unlock/env");
    xhr.onload = function () {
      try {
        U.env = JSON.parse(xhr.responseText);
      } catch (e) {
        U.env = null;
      }
      if (cb) cb(U.env);
    };
    xhr.onerror = function () {
      if (cb) cb(null);
    };
    xhr.send();
  }

  function envText() {
    if (!U.env) return S.envChecking;
    if (!U.env.script) return S.envNoScript;
    if (!U.env.vbox) return S.envNoVbox;
    if (!U.env.iso) return S.envNoIso;
    var v = String(U.env.vboxVersion || "").match(/^\d+\.\d+\.\d+/);
    return "VirtualBox" + (v ? " " + v[0] : "") + " · " + S.envReady;
  }

  /** 开始解锁之前先看服务器那边齐不齐；缺东西就弹窗讲清楚，别等脚本退出了才说。 */
  function guardEnv(onOk) {
    fetchEnv(function (env) {
      if (!env) { onOk(); return; }         // 服务器没回应，别把路堵死
      if (!env.script) {
        showNotice({ title: S.vboxTitle, body: [S.envNoScript], ok: S.isoOk });
        return;
      }
      if (!env.vbox) { noticeVbox(); return; }
      if (!env.iso) { noticeIso(); return; }
      onOk();
    });
  }

  function noticeVbox() {
    showNotice({
      title: S.vboxTitle,
      body: [S.vboxLead, S.vboxNeed],
      link: { text: S.vboxLink, href: "https://www.virtualbox.org/wiki/Downloads" },
      cancel: S.vboxLater,
      ok: S.vboxRetry,
      onOk: function () {
        // 装完再查一次；还缺就再弹，用户点「稍后再说」可以退出去
        guardEnv(function () { askConfirm(startUnlock); });
      },
    });
  }

  function noticeIso() {
    showNotice({ title: S.isoTitle, body: [S.isoLead], ok: S.isoOk });
  }

  /** 通用提示框：标题 + 若干段正文 + 可选链接 + 一到两个按钮。 */
  function showNotice(o) {
    var m = document.createElement("div");
    m.className = "fwmodal";
    m.innerHTML =
      '<div class="fwmodal-box" role="dialog" aria-modal="true">' +
      '<h3 class="fwmodal-title"></h3>' +
      '<div class="fwmodal-body"></div>' +
      '<div class="fwmodal-actions">' +
      '<button type="button" class="fwmodal-btn" data-act="no"></button>' +
      '<button type="button" class="fwmodal-btn primary" data-act="ok"></button>' +
      "</div></div>";

    m.querySelector(".fwmodal-title").textContent = o.title || "";
    var body = m.querySelector(".fwmodal-body");
    for (var i = 0; i < (o.body || []).length; i++) {
      var p = document.createElement("p");
      p.textContent = o.body[i];
      body.appendChild(p);
    }
    if (o.link) {
      var a = document.createElement("a");
      a.href = o.link.href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = o.link.text;
      body.appendChild(a);
    }

    var no = m.querySelector('[data-act="no"]');
    var ok = m.querySelector('[data-act="ok"]');
    if (o.cancel) no.textContent = o.cancel;
    else no.style.display = "none";
    ok.textContent = o.ok || "OK";

    function close() {
      if (m.parentNode) m.parentNode.removeChild(m);
      document.removeEventListener("keydown", onKey);
    }
    function onKey(e) {
      if (e.key === "Escape") close();
    }
    m.addEventListener("click", function (e) {
      var act = e.target && e.target.getAttribute && e.target.getAttribute("data-act");
      if (e.target === m || act === "no") close();
      if (act === "ok") { close(); if (o.onOk) o.onOk(); }
    });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(m);
    ok.focus();
  }

  function askConfirm(onOk) {
    var m = document.createElement("div");
    m.className = "fwmodal";
    m.innerHTML =
      '<div class="fwmodal-box" role="dialog" aria-modal="true">' +
      '<h3 class="fwmodal-title"></h3>' +
      '<p class="fwmodal-body"></p>' +
      '<div class="fwmodal-actions">' +
      '<button type="button" class="fwmodal-btn" data-act="no"></button>' +
      '<button type="button" class="fwmodal-btn danger" data-act="ok"></button>' +
      "</div></div>";
    m.querySelector(".fwmodal-title").textContent = S.uConfirmTitle;
    m.querySelector(".fwmodal-body").textContent = S.uConfirmBody;
    m.querySelector('[data-act="no"]').textContent = S.uConfirmNo;
    m.querySelector('[data-act="ok"]').textContent = S.uConfirmOk;

    function close() {
      if (m.parentNode) m.parentNode.removeChild(m);
      document.removeEventListener("keydown", onKey);
    }
    function onKey(e) {
      if (e.key === "Escape") close();
    }
    m.addEventListener("click", function (e) {
      var act = e.target && e.target.getAttribute && e.target.getAttribute("data-act");
      if (e.target === m || act === "no") close();
      if (act === "ok") { close(); onOk(); }
    });
    document.addEventListener("keydown", onKey);
    document.body.appendChild(m);
    m.querySelector('[data-act="ok"]').focus();
  }

  /* ============================================== 把谷歌的前后场去掉 */

  function visible(node) {
    return !!(node && node.offsetParent !== null);
  }

  function heroCta() {
    var cta = document.getElementById("main-call-to-action");
    return visible(cta) ? cta.querySelector('[jsaction*="selectBruce"]') || cta : null;
  }

  function choiceCard() {
    var probe = document.querySelector('[jsaction*="checkMode"]');
    if (!visible(probe)) return null;
    var btns = document.querySelectorAll('[jsaction*="selectBruce"]');
    for (var i = 0; i < btns.length; i++) {
      if (visible(btns[i])) return btns[i];
    }
    return null;
  }

  // 只在刚打开的头十几秒盯着首页/选择页，之后不再插手，免得和页面抢
  var flowUntil = Date.now() + 15000;

  function keepInFlow() {
    if (Date.now() > flowUntil) return;
    var target = heroCta() || choiceCard();
    if (!target) return;
    var now = Date.now();
    if (keepInFlow.last && now - keepInFlow.last < 600) return;
    keepInFlow.last = now;
    target.click();
  }

  /** 步骤条：我们自己画一条五步的（页面那条只有四步，藏起来留位置）。 */
  var stepsEl;

  function ensureSteps() {
    if (!stepsEl) {
      var labels = ZH
        ? ["连接", "解锁", "解锁 HAB", "刷写", "完成"]
        : ["Connect", "Unlock", "Unlock HAB", "Flash", "Done"];
      stepsEl = document.createElement("div");
      stepsEl.className = "fwsteps";
      for (var i = 0; i < labels.length; i++) {
        var d = document.createElement("div");
        d.className = "fwstep";
        d.innerHTML = '<span class="fwstep-label"></span><span class="fwstep-dot"></span>';
        d.querySelector(".fwstep-label").textContent = labels[i];
        stepsEl.appendChild(d);
      }
    }
    if (!document.body.contains(stepsEl)) document.body.appendChild(stepsEl);
  }

  function renderSteps() {
    if (!stepsEl) return;
    var s = [0, 0, 0, 0, 0]; // 0 待办 / 1 已完成 / 2 当前
    var step = U.step;
    if (step === 0) {
      s[0] = 2;
    } else if (step === 1) {
      s[0] = 1;
      var open = stage && !stage.hidden;
      if (!open) {
        s[1] = 2;                     // 还在进 DAP 那一步
      } else if (U.probe === "fr" || U.state === "done") {
        s[1] = 1; s[2] = 1;           // 烧过了 / 本来就烧过
      } else {
        s[1] = 1; s[2] = 2;           // 正在做 HAB 这一小步
      }
    } else if (step === 2) {
      s[0] = s[1] = s[2] = 1;
      s[3] = 2;
    } else if (step === 3) {
      s[0] = s[1] = s[2] = s[3] = 1;
      s[4] = 2;
    } else {
      return;
    }
    var nodes = stepsEl.children;
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].className =
        "fwstep" + (s[i] === 1 ? " done" : s[i] === 2 ? " active" : "");
    }
  }

  /** 「下载蓝牙模式更新」这个标题对不上我们在做的事。 */
  function renameHeading() {
    var h1 = document.querySelector("main h1");
    if (!h1) return;
    var t = h1.textContent.trim();
    var old = ZH ? "下载蓝牙模式更新" : "Download Bluetooth mode update";
    if (t === old) h1.textContent = ZH ? "刷入固件" : "Flash firmware";
  }

  /** 只跟步骤号：进 DAP 那一步（step 1）保持页面原样，HAB 等点了「继续」再弹。 */
  function syncStep() {
    var step = currentStep();
    if (step !== U.step) {
      var was = U.step;
      U.step = step;
      if (step === 1) { U.jumped = false; U.habDone = false; }
      if (was === 1 || step !== 1) hideStage();
    }
    document.body.dataset.fwStep = step >= 0 ? String(step) : "";
    renderSteps();
  }

  /** 卡片弹着的时候，隔两秒再看一眼手柄（插上/拔掉都能跟上）。 */
  function watchProbe() {
    if (U.poll) return;
    U.poll = setInterval(function () {
      if (!stage || stage.hidden) { clearInterval(U.poll); U.poll = null; return; }
      if (U.probe !== "none" && U.probe !== "other") return;
      if (!navigator.hid || !navigator.hid.getDevices) return;
      navigator.hid.getDevices().then(function (list) {
        var d = controllerIn(list);
        if (d) applyDevice(d);
      }, function () {});
    }, 2000);
  }

  /* ============================================================== 界面 */

  function buildBar() {
    bar = document.createElement("div");
    bar.className = "fwbar";
    bar.innerHTML =
      '<div class="fwbar-row">' +
      '<span class="fwbar-label"></span>' +
      '<select class="fwbar-select" id="fwbar-select"></select>' +
      '<span class="fwbar-gap"></span>' +
      '<select class="fwbar-select lang" id="fwbar-lang" aria-label="language">' +
      '<option value="index_zh.html">中文</option>' +
      '<option value="index.html">English</option>' +
      "</select>" +
      "</div>" +
      '<div class="fwbar-hint" style="display:none"></div>';
    document.body.appendChild(bar);

    spacer = document.createElement("div");
    spacer.className = "fwbar-spacer";
    spacer.setAttribute("aria-hidden", "true");
    document.body.appendChild(spacer);

    fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".bin,.img";
    fileInput.style.display = "none";
    document.body.appendChild(fileInput);
    fileInput.addEventListener("change", function () {
      addLocalFile(fileInput.files && fileInput.files[0]);
      fileInput.value = "";
    });

    bar.querySelector(".fwbar-label").textContent = S.fw;
    sel = bar.querySelector("#fwbar-select");
    hint = bar.querySelector(".fwbar-hint");
    var langSel = bar.querySelector("#fwbar-lang");
    langSel.value = ZH ? "index_zh.html" : "index.html";

    sel.addEventListener("change", function () {
      if (sel.value === LOCAL) {
        fileInput.click();
        sel.value = current ? current.name : "";
        return;
      }
      choose(sel.value);
    });
    langSel.addEventListener("change", function () {
      try {
        localStorage.setItem("stadia-flash-lang", langSel.value === "index_zh.html" ? "zh" : "en");
      } catch (e) {}
      location.href = langSel.value;
    });
  }

  /* ------------------------------------------------ 措辞：不再叫「蓝牙模式」 */

  // 这个页面原本是「把蓝牙模式刷进手柄」，而我们现在刷的是任意固件，所以把文案统一掉。
  // 直接改文本节点，不动混淆包，中英两版都覆盖；长串排在前面，最后那条兜底。
  var WORDING = ZH
    ? [
        ["Stadia 蓝牙模式", "Stadia 固件刷写"],
        ["正在下载蓝牙模式更新", "正在下载固件"],
        ["正在安装蓝牙模式更新", "正在写入固件"],
        ["手柄已进入蓝牙模式，可以配对其他蓝牙设备了。", "固件已经写完。"],
        ["手柄上的蓝牙模式已是最新版本", "手柄上的固件已是最新版本"],
        ["手柄上的蓝牙模式版本较旧", "手柄上的固件版本较旧"],
        ["手柄的蓝牙模式已是最新版本", "手柄的固件已是最新版本"],
        ["有新的蓝牙模式版本可用", "有新的固件可用"],
        ["下载蓝牙模式更新", "下载固件"],
        ["安装蓝牙模式", "写入固件"],
        ["重装蓝牙模式", "重写固件"],
        ["最新蓝牙模式已安装", "最新固件已写入"],
        ["把手柄上的蓝牙模式更新到最新版本", "把手柄上的固件更新到最新版本"],
        ["才能把手柄切换到蓝牙模式", "才能刷入固件"],
        ["开始把手柄切换到蓝牙模式", "开始刷入固件"],
        ["蓝牙模式", "固件刷写"],
      ]
    : [
        ["Stadia Bluetooth mode", "Stadia firmware flashing"],
        ["Downloading Bluetooth mode update", "Downloading firmware"],
        ["Installing Bluetooth mode update", "Writing firmware"],
        ["Bluetooth mode update", "firmware"],
        ["Bluetooth® mode", "firmware flashing"],
        ["Bluetooth mode", "firmware flashing"],
      ];

  function fixWording() {
    if (!document.body) return;

    // 标签页标题不在 body 里，单独抹一遍
    if (document.title) {
      var title = document.title;
      for (var t = 0; t < WORDING.length; t++) {
        if (title.indexOf(WORDING[t][0]) >= 0) title = title.split(WORDING[t][0]).join(WORDING[t][1]);
      }
      if (title !== document.title) document.title = title;
    }

    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentNode;
        if (!p || !n.nodeValue) return NodeFilter.FILTER_REJECT;
        var tag = p.nodeName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "TEXTAREA") return NodeFilter.FILTER_REJECT;
        // 工具条和弹层里是我们自己的新文案，不用再改
        if (p.closest && p.closest(".fwbar, .fwstage")) return NodeFilter.FILTER_REJECT;
        for (var i = 0; i < WORDING.length; i++) {
          if (n.nodeValue.indexOf(WORDING[i][0]) >= 0) return NodeFilter.FILTER_ACCEPT;
        }
        return NodeFilter.FILTER_REJECT;
      },
    });
    var hits = [];
    while (walker.nextNode()) hits.push(walker.currentNode);
    for (var j = 0; j < hits.length; j++) {
      var v = hits[j].nodeValue;
      for (var k = 0; k < WORDING.length; k++) {
        if (v.indexOf(WORDING[k][0]) >= 0) v = v.split(WORDING[k][0]).join(WORDING[k][1]);
      }
      if (v !== hits[j].nodeValue) hits[j].nodeValue = v;
    }
  }

  function ensureMounted() {
    if (!document.body.contains(bar)) document.body.appendChild(bar);
    if (!document.body.contains(spacer)) document.body.appendChild(spacer);
    if (!document.body.contains(fileInput)) document.body.appendChild(fileInput);
    if (!stage) {
      stage = document.createElement("div");
      stage.className = "fwstage";
      stage.hidden = true;
      // 点卡片外面 = 关掉，回到上一步
      stage.addEventListener("click", function (e) {
        if (e.target === stage) hideStage();
      });
    }
    if (!document.body.contains(stage)) document.body.appendChild(stage);
    ensureSteps();
    renameHeading();
    syncStep();
    renderSteps();
    fixWording();
  }

  var mounting = false;

  function scheduleMount() {
    if (mounting) return;
    mounting = true;
    setTimeout(function () {
      mounting = false;
      ensureMounted();
    }, 120);
  }

  function boot() {
    buildBar();
    window.scrollTo(0, 0);
    setTimeout(function () { window.scrollTo(0, 0); }, 400);
    setHint(S.loading, false);
    fetchList(true);
    setInterval(function () { fetchList(false); }, 3000);

    ensureMounted();
    new MutationObserver(scheduleMount).observe(document.body, {
      childList: true,
      subtree: true,
    });

    // 「进 DAP」那一步点继续时先拦住，把 HAB 这一小步插进去
    document.addEventListener("click", guardNext, true);

    keepInFlow();
    setInterval(keepInFlow, 900);

    // 页面会自己重渲染，把改过的文案写回去，所以隔一会儿再抹一遍
    setInterval(fixWording, 1500);

    adoptRunning();
  }

  // 刷新页面时如果上一次解锁还在跑，接着显示；已经跑完的旧结果不往新页面上搬
  function adoptRunning() {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "api/unlock/status?since=0");
    xhr.onload = function () {
      var d = {};
      try { d = JSON.parse(xhr.responseText); } catch (e) { return; }
      if (!d.running) return;
      U.state = "running";
      U.lines = d.lines || [];
      U.total = d.total || 0;
      renderCard();
      pollUnlock();
    };
    xhr.send();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
