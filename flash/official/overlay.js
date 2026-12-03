/**
 * 把谷歌那个刷写页削成"只剩操作"，并在第一步挂上 HAB 解锁。
 *
 * 页面的骨架还是谷歌的（步骤条 + 说明 + 手柄图 + 底部按钮），流程也还是它自己的：
 * 连上手柄 → 选固件 → 写入 → 复位。这里做四件事：
 *
 *   1. 砍掉首页、选择页、条款弹窗、页脚、FAQ、法务声明，打开就是第一步；
 *   2. 把步骤条改成我们实际在做的事（连接 / 解锁 / 刷写 / 完成）；
 *   3. 在第一步插一块「解锁 HAB」面板：警告、告诫、调起虚拟机、实时日志；
 *   4. 底部一条选固件的工具条，选中的镜像会替换页面本来要下载的文件。
 *
 * 不去改它的状态机——它一换屏，我们的东西自己回来。
 */
(function () {
  "use strict";

  var ZH = (document.documentElement.lang || "").toLowerCase().indexOf("zh") === 0;

  var S = {
    fw: ZH ? "固件" : "Firmware",
    lang: ZH ? "语言" : "Language",
    empty: ZH ? "firmware 目录里没有 .bin，放一个进去或选本地文件" : "no .bin in firmware/ — drop one in, or pick a local file",
    loading: ZH ? "正在读取固件列表…" : "loading firmware…",
    pick: ZH ? "— 选择固件 —" : "— choose firmware —",
    local: ZH ? "＋ 选择本地固件…" : "＋ choose a local image…",
    localTag: ZH ? "本地" : "local",
    stock: ZH ? "原厂 Wi-Fi" : "stock Wi-Fi",
    bt: ZH ? "蓝牙模式" : "Bluetooth mode",
    custom: ZH ? "自定义" : "custom",
    customHint: ZH ? "自定义镜像：会走蓝牙模式那条流程，页面上的步骤文字仅供参考" : "custom image: runs the Bluetooth-mode flow; the page's wording is only a guide",
    badFile: ZH ? "这个文件读不出来，换一个试试" : "could not read that file — try another",
    barHint: ZH ? "选好固件，再按页面上的「继续」开始写入" : "pick an image, then press Continue on the page",

    uTag: ZH ? "不可逆" : "one-way",
    uTitle: ZH ? "解锁 HAB（烧断熔丝）" : "Unlock HAB (blow the fuse)",
    uLead: ZH
      ? "要写非官方固件，先得把手柄的 HAB 熔丝烧断。这一步真的会改变硬件状态，做完没有回头路。"
      : "Writing unofficial firmware means blowing the controller's HAB fuse first. This really does change the hardware, and there is no way back.",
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
    uNoScript: ZH ? "服务器没找到 run/unlock.ps1，解锁不可用。" : "run/unlock.ps1 was not found on the server; unlocking is unavailable.",
    uBusy: ZH ? "已经有一个解锁在跑了，等它结束。" : "an unlock is already running — wait for it to finish.",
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
  var sel, hint, bar, spacer, fileInput;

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
    // 同名就替换掉原来那条，免得 select 的 value 撞车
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

    var saved = "";
    try {
      saved = localStorage.getItem("stadia-fw-file") || "";
    } catch (e) {}

    var pick = "";
    for (var j = 0; j < files.length; j++) if (files[j].name === want) pick = want;
    if (!pick) for (var k = 0; k < files.length; k++) if (files[k].name === saved) pick = saved;

    // 默认值别落在 DVT 的 dev 固件上：先找量产的 pvt/prod，再退到原厂。
    if (!pick) {
      var rank = function (f) {
        var n = f.name.toLowerCase();
        if (n.indexOf("pvt") >= 0 && n.indexOf("prod") >= 0) return 0;
        if (n.indexOf("gotham-pvt") >= 0) return 1;
        if (n.indexOf("pvt") >= 0) return 2;
        if (f.kind === "bt") return 3;
        if (f.kind === "stock") return 4;
        return 5;
      };
      var best = -1;
      for (var m = 0; m < files.length; m++) {
        var r = rank(files[m]);
        if (best < 0 || r < best) { best = r; pick = files[m].name; }
      }
    }
    if (!pick && files.length) pick = files[0].name;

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

      // 本地临时文件要留着，不能被轮询冲掉；和目录重名的以目录为准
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

  /* ========================================================== 解锁 HAB */

  var U = {
    state: "idle",     // idle | running | done | failed
    code: null,
    error: null,
    lines: [],
    total: 0,
    timer: null,
    panel: null,
  };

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

  function buildPanel() {
    var el = document.createElement("div");
    el.className = "fwunlock";

    var head = document.createElement("div");
    head.className = "fwunlock-head";
    head.innerHTML = '<span class="fwunlock-tag"></span><h2 class="fwunlock-title"></h2>';
    head.querySelector(".fwunlock-tag").textContent = S.uTag;
    head.querySelector(".fwunlock-title").textContent = S.uTitle;

    var lead = document.createElement("p");
    lead.className = "fwunlock-lead";
    lead.textContent = S.uLead;

    var list = document.createElement("ul");
    list.className = "fwunlock-list";
    for (var i = 0; i < S.uPoints.length; i++) {
      var li = document.createElement("li");
      li.textContent = S.uPoints[i];
      list.appendChild(li);
    }

    var actions = document.createElement("div");
    actions.className = "fwunlock-actions";
    var go = document.createElement("button");
    go.type = "button";
    go.className = "fwunlock-btn";
    go.textContent = S.uGo;
    go.addEventListener("click", function () {
      if (U.state === "running") return;
      askConfirm(startUnlock);
    });
    var status = document.createElement("span");
    status.className = "fwunlock-status";
    actions.appendChild(go);
    actions.appendChild(status);

    var log = document.createElement("pre");
    log.className = "fwunlock-log";

    el.appendChild(head);
    el.appendChild(lead);
    el.appendChild(list);
    el.appendChild(actions);
    el.appendChild(log);

    U.panel = el;
    return el;
  }

  function renderUnlock() {
    var el = U.panel;
    if (!el || !document.body.contains(el)) return;
    var go = el.querySelector(".fwunlock-btn");
    var status = el.querySelector(".fwunlock-status");
    var log = el.querySelector(".fwunlock-log");

    el.className = "fwunlock " + (U.state === "done" ? "ok" : U.state === "failed" ? "bad" : "");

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
  }

  function ensureUnlockPanel() {
    var verify = document.querySelector('[jsaction*="verifyController"]');
    if (!verify) return;
    var grid = verify.closest(".MainContentContainer");
    if (!grid) return;

    // 只能挂在最后一个：页面是按下标写自己的子节点的，插在中间会把它的
    // 底部按钮栏挤到我们身上（内容被覆盖成空盒子）。位置交给 CSS 的 order。
    var broken = U.panel && (grid.contains(U.panel) ? U.panel.childElementCount === 0 : true);
    if (!U.panel || broken || !grid.contains(U.panel)) {
      if (U.panel && U.panel.parentNode) U.panel.parentNode.removeChild(U.panel);
      grid.appendChild(buildPanel());
    }
    renderUnlock();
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
        renderUnlock();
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
    renderUnlock();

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
        renderUnlock();
        return;
      }
      pollUnlock();
    };
    xhr.onerror = function () {
      U.state = "failed";
      U.error = S.uFail;
      renderUnlock();
    };
    xhr.send("{}");
  }

  /** 自己的确认框，样式跟着页面走，不用谷歌那个带条款的。 */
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

  // 选择页 = 同时有「切蓝牙」和「检查模式」两张卡
  function choiceCard() {
    var probe = document.querySelector('[jsaction*="checkMode"]');
    if (!visible(probe)) return null;
    var btns = document.querySelectorAll('[jsaction*="selectBruce"]');
    for (var i = 0; i < btns.length; i++) {
      if (visible(btns[i])) return btns[i];
    }
    return null;
  }

  // 页面偶尔会回到首页（比如它自己的返回），一直盯着，见到就点进去
  function keepInFlow() {
    var target = heroCta() || choiceCard();
    if (!target) return;
    var now = Date.now();
    if (keepInFlow.last && now - keepInFlow.last < 600) return;
    keepInFlow.last = now;
    target.click();
  }

  /** 步骤条换成我们真正在做的事。 */
  function relabelSteps() {
    var labels = ZH ? ["连接", "解锁", "刷写", "完成"] : ["Connect", "Unlock", "Flash", "Done"];
    var nodes = document.querySelectorAll(".StepLabel");
    if (nodes.length !== labels.length) return;
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].textContent !== labels[i]) nodes[i].textContent = labels[i];
    }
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

    // 给底部条让出位置：不动 body 的 padding（那会把顶部导航顶出视口），
    // 只在文档末尾放一个等高的占位块。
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

  function ensureMounted() {
    if (!document.body.contains(bar)) document.body.appendChild(bar);
    if (!document.body.contains(spacer)) document.body.appendChild(spacer);
    if (!document.body.contains(fileInput)) document.body.appendChild(fileInput);
    relabelSteps();
    ensureUnlockPanel();
  }

  // 监听整棵子树，自己的写入也会触发回调，所以合并成一次，避免自己踩自己
  var mounting = false;

  function scheduleMount() {
    if (mounting) return;
    mounting = true;
    setTimeout(function () {
      mounting = false;
      ensureMounted();
    }, 30);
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
      renderUnlock();
      pollUnlock();
    };
    xhr.send();
  }

  function boot() {
    buildBar();
    window.scrollTo(0, 0);
    setTimeout(function () { window.scrollTo(0, 0); }, 400);
    setHint(S.loading, false);
    fetchList(true);
    setInterval(function () { fetchList(false); }, 3000);

    ensureMounted();
    // 页面换屏是替换子树，不监听 subtree 就收不到
    new MutationObserver(scheduleMount).observe(document.body, {
      childList: true,
      subtree: true,
    });

    keepInFlow();
    setInterval(keepInFlow, 900);

    adoptRunning();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
