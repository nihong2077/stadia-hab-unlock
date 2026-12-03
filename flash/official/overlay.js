/**
 * 底部工具条：选固件、开始刷写。
 *
 * 页面本身是 Google 那套（SDP → flashloader → 擦写 → 复位），这里只做三件事：
 *   1. 跳过首页那张大 banner，直接落在「先把 Stadia 手柄插到电脑上」；
 *   2. 把 firmware 目录里的镜像列进下拉框，也允许临时挑一个本地文件；
 *   3. 把页面要下载的固件请求改写到选中的文件（XHR / fetch 两个口都拦）。
 *
 * 不去改它的 DOM 结构，也不去改它的状态机——它一换屏，我们的条还在。
 */
(function () {
  "use strict";

  var ZH = (document.documentElement.lang || "").toLowerCase().indexOf("zh") === 0;

  var S = {
    fw: ZH ? "固件" : "Firmware",
    go: ZH ? "开始刷写" : "Flash",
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
  };

  var LOCAL = "__local__";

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
  var sel, btnGo, hint, bar, spacer, fileInput;

  /* ------------------------------------------------------------ 网络改写 */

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

  /* ------------------------------------------------------------ 跳过首页 */

  // 前面三屏都是过场：首页「用蓝牙无线畅玩」→「你想对 Stadia 手柄做什么」→ 条款弹窗。
  // 替用户点掉，直接落在真正的第一步（插上手柄）。
  function visible(node) {
    return !!(node && node.offsetParent !== null);
  }

  function heroCta() {
    var cta = document.getElementById("main-call-to-action");
    return visible(cta) ? cta.querySelector('[jsaction*="selectBruce"]') || cta : null;
  }

  // 选择页 = 同时有「切蓝牙」和「检查模式」两张卡，首页和步骤页都没有这个组合
  function choiceCard() {
    var probe = document.querySelector('[jsaction*="checkMode"]');
    if (!visible(probe)) return null;
    var btns = document.querySelectorAll('[jsaction*="selectBruce"]');
    for (var i = 0; i < btns.length; i++) {
      if (visible(btns[i])) return btns[i];
    }
    return null;
  }

  function termsDialog() {
    var d = document.getElementById("active-dialog");
    if (!d || !d.open) return null;
    var title = d.querySelector("#active-dialog-title");
    var t = title ? title.textContent : "";
    if (t.indexOf("条款") < 0 && t.toLowerCase().indexOf("terms") < 0) return null;
    return d;
  }

  function acceptTerms() {
    var d = termsDialog();
    if (!d || d.dataset.fwDone) return;
    var cb = d.querySelector("#dialog-checkbox");
    var go = d.querySelector('[jsaction*="agreeToTerms"]');
    if (!cb || !go) return;
    d.dataset.fwDone = "1";
    if (!cb.checked) cb.click();
    setTimeout(function () {
      if (!go.disabled) go.click();
    }, 150);
  }

  function skipLanding() {
    var clicks = 0;
    var last = 0;
    var ticks = 0;
    var idle = 0;
    var t = setInterval(function () {
      ticks += 1;
      if (ticks > 75) { clearInterval(t); return; } // 最多 15 秒

      var target = heroCta() || choiceCard();
      var dialog = termsDialog();
      if (dialog) acceptTerms();

      if (!target && !dialog) {
        // 连续几次都看不到过场，说明已经到步骤页了
        if (++idle >= 5) clearInterval(t);
        return;
      }
      idle = 0;
      if (!target) return;

      var now = Date.now();
      if (now - last < 500 || clicks >= 3) return;   // 等它换屏，别连点
      last = now;
      clicks += 1;
      target.click();
    }, 200);
  }

  /* ------------------------------------------------------------ 触发动作 */

  // 页面用 Closure 的事件委托（document 上读 [jsaction]），动态元素同样能触发。
  function fire(action) {
    var b = document.createElement("button");
    b.setAttribute("jsaction", "click:" + action);
    b.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px";
    document.body.appendChild(b);
    b.click();
    setTimeout(function () {
      if (b.parentNode) b.parentNode.removeChild(b);
    }, 0);
  }

  function startFlow() {
    if (!current) return;
    if (current.kind === "stock") {
      fire("revertToGotham");
    } else {
      // 蓝牙模式和自定义都走蓝牙那条入口；首页有现成的 CTA，优先点它。
      var cta = document.getElementById("main-call-to-action");
      if (cta && cta.offsetParent !== null) cta.click();
      else fire("selectBruce");
    }
  }

  /* -------------------------------------------------------------- 界面 */

  function setHint(text, warn) {
    hint.textContent = text || "";
    hint.style.display = text ? "block" : "none";
    hint.className = "fwbar-hint" + (warn ? " warn" : "");
  }

  function syncButtons() {
    btnGo.disabled = !current;
    if (current && current.kind === "custom") setHint(S.customHint, false);
    else setHint("", false);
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
    syncButtons();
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
    // 同名就替换掉原来那条，免得列表里出现两个一样的名字（select 的 value 会撞）
    var replaced = false;
    for (var i = 0; i < files.length; i++) {
      if (files[i].name === entry.name) { files[i] = entry; replaced = true; break; }
    }
    if (!replaced) files.push(entry);
    fillSelect(entry.name);
  }

  function buildBar() {
    bar = document.createElement("div");
    bar.className = "fwbar";
    bar.innerHTML =
      '<div class="fwbar-row">' +
      '<span class="fwbar-label"></span>' +
      '<select class="fwbar-select" id="fwbar-select"></select>' +
      '<button class="fwbar-btn primary" id="fwbar-go" type="button"></button>' +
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
    btnGo = bar.querySelector("#fwbar-go");
    hint = bar.querySelector(".fwbar-hint");
    var langSel = bar.querySelector("#fwbar-lang");

    btnGo.textContent = S.go;
    langSel.value = ZH ? "index_zh.html" : "index.html";

    sel.addEventListener("change", function () {
      if (sel.value === LOCAL) {
        fileInput.click();
        sel.value = current ? current.name : "";
        return;
      }
      choose(sel.value);
    });
    btnGo.addEventListener("click", startFlow);
    langSel.addEventListener("change", function () {
      try {
        localStorage.setItem("stadia-flash-lang", langSel.value === "index_zh.html" ? "zh" : "en");
      } catch (e) {}
      location.href = langSel.value;
    });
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
    if (!pick) for (var j2 = 0; j2 < files.length; j2++) if (files[j2].name === saved) pick = saved;

    // 默认值别落在 DVT 的 dev 固件上：先找量产的 pvt/prod，再退到原厂。
    if (!pick) {
      var rank = function (f) {
        var n = f.name.toLowerCase();
        if (n.indexOf("pvt") >= 0 && n.indexOf("prod") >= 0) return 0;   // bruce_pvt_a_prod
        if (n.indexOf("gotham-pvt") >= 0) return 1;                      // 原厂 OTA
        if (n.indexOf("pvt") >= 0) return 2;
        if (f.kind === "bt") return 3;
        if (f.kind === "stock") return 4;
        return 5;
      };
      var best = -1;
      for (var k = 0; k < files.length; k++) {
        var r = rank(files[k]);
        if (best < 0 || r < best) { best = r; pick = files[k].name; }
      }
    }
    if (!pick && files.length) pick = files[0].name;

    sel.value = pick;
    choose(pick);
  }

  /** 页面自己会把页脚的语言下拉重渲染成 20 种（大部分文件我们已经不带），收成两种。 */
  function pruneLang() {
    var sel = document.getElementById("language-selector");
    if (!sel) return;
    var zh = /index_zh\.html$/.test(location.pathname);
    if (!(sel.options.length === 2 && sel.options[0].value === "index_zh.html")) {
      sel.innerHTML =
        '<option value="index_zh.html">中文</option><option value="index.html">English</option>';
    }
    sel.value = zh ? "index_zh.html" : "index.html";
  }

  /** 页面切屏时会重写容器，底条和占位块要能自己回来。 */
  function ensureMounted() {
    if (!document.body.contains(bar)) document.body.appendChild(bar);
    if (!document.body.contains(spacer)) document.body.appendChild(spacer);
    if (!document.body.contains(fileInput)) document.body.appendChild(fileInput);
    pruneLang();
  }

  /* ------------------------------------------------------------ 读列表 */

  // 往 firmware 目录里丢文件不用刷新页面：隔几秒对一次名字，变了就重建。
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

      // 本地临时文件要留着，不能被一次轮询冲掉；和目录重名的以目录为准
      var taken = {};
      for (var i = 0; i < list.length; i++) taken[list[i].name] = 1;
      var locals = files.filter(function (f) { return f.local && !taken[f.name]; });
      files = list.concat(locals);

      var keep = current ? current.name : "";
      fillSelect(keep);
    };
    xhr.onerror = function () {
      if (initial) fillSelect("");
    };
    xhr.send();
  }

  function load() {
    buildBar();
    window.scrollTo(0, 0);
    setTimeout(function () { window.scrollTo(0, 0); }, 400);
    setHint(S.loading, false);
    fetchList(true);
    setInterval(function () { fetchList(false); }, 3000);
  }

  function watch() {
    ensureMounted();
    new MutationObserver(ensureMounted).observe(document.body, { childList: true });
    // 页面渲染是异步的，头几百毫秒里多补几次
    var n = 0;
    var t = setInterval(function () {
      ensureMounted();
      if (++n > 20) clearInterval(t);
    }, 250);
  }

  function boot() {
    load();
    watch();
    skipLanding();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
