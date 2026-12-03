/**
 * 底部工具条：选固件、开始刷写、刷回原版。
 *
 * 页面本身是 Google 那套（SDP → flashloader → 擦写 → 复位），这里只做三件事：
 *   1. 把 /api/firmware 列进下拉框；
 *   2. 把页面要下载的固件请求改写到选中的文件（XHR / fetch 两个口都拦）；
 *   3. 点「开始刷写」时触发页面自己的入口动作（selectBruce / revertToGotham）。
 *
 * 不去改它的 DOM 结构，也不去改它的状态机——它一换屏，我们的条还在。
 */
(function () {
  "use strict";

  var ZH = (document.documentElement.lang || "").toLowerCase().indexOf("zh") === 0;

  var S = {
    fw: ZH ? "固件" : "Firmware",
    go: ZH ? "开始刷写" : "Flash",
    restore: ZH ? "刷回原版固件" : "Restore stock",
    lang: ZH ? "语言" : "Language",
    empty: ZH ? "firmware 目录里没有 .bin，放一个进去再刷新" : "no .bin in the firmware folder — drop one in and reload",
    loading: ZH ? "正在读取固件列表…" : "loading firmware…",
    nolang: ZH ? "中文" : "English",
    noStock: ZH ? "firmware 目录里没有原厂固件（文件名带 gotham 或 ota.）" : "no stock image in firmware/ (name containing gotham or ota.)",
    customHint: ZH ? "自定义镜像：会走蓝牙模式那条流程，页面文字仅供参考" : "custom image: runs the Bluetooth-mode flow; the wording on the page is only a guide",
    pick: ZH ? "— 选择固件 —" : "— choose firmware —",
    stock: ZH ? "原厂 Wi-Fi" : "stock Wi-Fi",
    bt: ZH ? "蓝牙模式" : "Bluetooth mode",
    custom: ZH ? "自定义" : "custom",
    size: ZH ? "" : "",
  };

  function kindOf(name) {
    var n = String(name || "").toLowerCase();
    if (n.indexOf("gotham") >= 0 || n.indexOf("ota.") === 0) return "stock";
    if (n.indexOf("bruce") >= 0) return "bt";
    return "custom";
  }

  function label(f) {
    var k = f.kind === "stock" ? S.stock : f.kind === "bt" ? S.bt : S.custom;
    return "[" + k + "] " + f.name;
  }

  var files = [];
  var current = null;
  var sel, btnGo, btnRestore, hint, bar, spacer;

  /* ------------------------------------------------------------ 网络改写 */

  // 页面取固件走 ./data/<name>；把它换成用户选中的文件。loader 不能动。
  function rewrite(url) {
    if (!current || typeof url !== "string") return url;
    if (url.indexOf("data/") < 0) return url;
    if (url.indexOf("flashloader") >= 0) return url;
    if (!/\.bin(\?|$)/.test(url)) return url;
    return "api/firmware/" + encodeURIComponent(current.name);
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
    btnRestore.disabled = false;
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

  function buildBar() {
    bar = document.createElement("div");
    bar.className = "fwbar";
    bar.innerHTML =
      '<div class="fwbar-row">' +
      '<span class="fwbar-label"></span>' +
      '<select class="fwbar-select" id="fwbar-select"></select>' +
      '<button class="fwbar-btn primary" id="fwbar-go" type="button"></button>' +
      '<span class="fwbar-gap"></span>' +
      '<button class="fwbar-btn" id="fwbar-restore" type="button"></button>' +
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

    bar.querySelector(".fwbar-label").textContent = S.fw;
    sel = bar.querySelector("#fwbar-select");
    btnGo = bar.querySelector("#fwbar-go");
    btnRestore = bar.querySelector("#fwbar-restore");
    hint = bar.querySelector(".fwbar-hint");
    var langSel = bar.querySelector("#fwbar-lang");

    btnGo.textContent = S.go;
    btnRestore.textContent = S.restore;
    langSel.value = ZH ? "index_zh.html" : "index.html";

    sel.addEventListener("change", function () {
      choose(sel.value);
    });
    btnGo.addEventListener("click", startFlow);
    btnRestore.addEventListener("click", function () {
      var stock = null;
      for (var i = 0; i < files.length; i++) if (files[i].kind === "stock") stock = files[i];
      if (!stock) {
        setHint(S.noStock, true);
        return;
      }
      sel.value = stock.name;
      choose(stock.name);
      fire("revertToGotham");
    });
    langSel.addEventListener("change", function () {
      try {
        localStorage.setItem("stadia-flash-lang", langSel.value === "index_zh.html" ? "zh" : "en");
      } catch (e) {}
      location.href = langSel.value;
    });
  }

  function fillSelect() {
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

    var saved = "";
    try {
      saved = localStorage.getItem("stadia-fw-file") || "";
    } catch (e) {}

    var pick = "";
    for (var j = 0; j < files.length; j++) if (files[j].name === saved) pick = saved;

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
    pruneLang();
  }

  function load() {
    buildBar();
    window.scrollTo(0, 0);
    setTimeout(function () { window.scrollTo(0, 0); }, 400);
    setHint(S.loading, false);
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "api/firmware");
    xhr.onload = function () {
      try {
        var data = JSON.parse(xhr.responseText);
        files = (data.files || []).map(function (f) {
          f.kind = kindOf(f.name);
          return f;
        });
      } catch (e) {
        files = [];
      }
      fillSelect();
    };
    xhr.onerror = function () {
      files = [];
      fillSelect();
    };
    xhr.send();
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

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { load(); watch(); });
  } else {
    load();
    watch();
  }
})();
