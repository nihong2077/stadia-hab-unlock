#!/usr/bin/env python3
"""Generate the Chinese copy of the archived flasher page.

Google shipped this page as one HTML file plus one JS bundle per locale, and
there is no Chinese bundle (Stadia was never sold in mainland China). So this
script produces one, from ``i18n-zh.json``:

    app_combined.js      -> app_combined__zh.js
    index.html           -> index_zh.html

It also patches ``index.html`` once: the language picker is cut down to the two
languages that exist here, the auto-redirect only understands zh/en, and the
firmware bar (``overlay.js``) is included.

Run it again after editing the dictionary:  python flash/make_zh.py
"""

from __future__ import annotations

import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
PAGE = HERE / "official"
DICT = json.loads((HERE / "i18n-zh.json").read_text(encoding="utf-8"))

# 只替换真正的文案：跳过键名、图标名、语言名和内部标记
SKIP_KEYS = {"_note"}

ZH = {k: v for k, v in DICT.items() if k not in SKIP_KEYS}


def norm(text: str) -> str:
    """nbsp 和普通空格视为同一个字符，两侧空白去掉。"""
    return text.replace("\u00a0", " ").strip()


LOOKUP = {norm(k): v for k, v in ZH.items()}

def enc(text: str) -> str:
    """按 JS/JSON 的转义规则编码成字面量内部形式（不含两侧引号）。"""
    return json.dumps(text, ensure_ascii=True)[1:-1]


def translate_bundle(src: Path, dst: Path) -> tuple[int, list[str]]:
    """逐条把英文文案换成中文。

    不用"扫描所有字符串再解析"那套：混淆包里有不成对的引号（正则字面量、
    单引号里的双引号），扫描会错位。这里按转义后的字面量做正则替换，
    空格位置允许是普通空格或 \u00a0（原页面大量用 nbsp 排版）。
    """
    text = src.read_text(encoding="utf-8")
    hits = 0
    missed: list[str] = []

    for en, zh in ZH.items():
        # re.escape 在部分版本里会把空格转成 "\\ "，两种形态都要吃掉
        body = re.sub(r"\\? ", lambda _m: r"(?: |\\u00a0|\u00a0)", re.escape(enc(en)))
        pattern = re.compile('"' + body + '"')
        if pattern.search(text):
            text = pattern.sub(lambda _m: '"' + enc(zh) + '"', text)
            hits += 1
        else:
            missed.append(en)

    dst.write_text(text, encoding="utf-8")
    return hits, missed


LANG_OPTIONS = (
    '<option value="index_zh.html">中文</option>'
    '<option value="index.html" selected>English</option>'
)

REDIRECT = """<script>(function(){try{
var here=(location.pathname.split("/").pop()||"index.html");
if(here!=="index.html")return;
var s=localStorage.getItem("stadia-flash-lang");
var zh=s?s==="zh":(navigator.language||"").toLowerCase().indexOf("zh")===0;
if(zh)location.replace("index_zh.html"+location.search);
}catch(e){}})();</script>"""


def patch_english(html: str) -> str:
    # 1) 语言下拉只留中文 / English
    html = re.sub(
        r'<select id="language-selector".*?</select>',
        '<select id="language-selector" class="LanguageSelect" '
        'jsaction="change:languageSelected" aria-label="Select language">'
        + LANG_OPTIONS
        + "</select>",
        html,
        flags=re.S,
    )

    # 2) 自动跳转只认 zh/en
    if "supportedLanguageMap" in html:
        html = re.sub(
            r"<script>\{const supportedLanguageMap.*?</script>", REDIRECT, html, flags=re.S
        )
    else:
        html = re.sub(
            r"<script>\(function\(\)\{try\{.*?</script>", REDIRECT, html, count=1, flags=re.S
        )

    # 3) 带上固件选择条
    if "overlay.js" not in html:
        html = html.replace(
            '<link rel="stylesheet" href="app.css">',
            '<link rel="stylesheet" href="app.css"><link rel="stylesheet" href="overlay.css">',
            1,
        )
        html = html.replace(
            '<script src="app_combined.js"></script>',
            '<script src="app_combined.js"></script><script src="overlay.js"></script>',
            1,
        )
    return html


def build_zh_page(html: str) -> str:
    # 先护住 script，别把 JS 当正文翻
    scripts: list[str] = []

    def stash(m: re.Match) -> str:
        scripts.append(m.group(0))
        return f"@@SCRIPT{len(scripts) - 1}@@"

    body = re.sub(r"<script.*?</script>", stash, html, flags=re.S)

    # 正文文本节点
    def repl(m: re.Match) -> str:
        raw = m.group(1)
        zh = LOOKUP.get(norm(raw))
        if not zh:
            return m.group(0)
        lead = raw[: len(raw) - len(raw.lstrip())]
        tail = raw[len(raw.rstrip()):]
        return ">" + lead + zh + tail + "<"

    body = re.sub(r">([^<>]+)<", repl, body)

    for i, s in enumerate(scripts):
        body = body.replace(f"@@SCRIPT{i}@@", s)

    body = body.replace('<html lang="en-US">', '<html lang="zh-CN">')
    body = body.replace("<title>Stadia Bluetooth mode</title>", "<title>Stadia 蓝牙模式</title>")
    body = body.replace(
        'content="Switch your Stadia Controller to Bluetooth mode to keep gaming wirelessly '
        'on your favorite devices and services after Stadia shuts down"',
        'content="把手柄切换到蓝牙模式，Stadia 关停之后仍能无线畅玩"',
    )
    body = body.replace('src="app_combined.js"', 'src="app_combined__zh.js"')
    body = body.replace(
        '<option value="index_zh.html">中文</option><option value="index.html" selected>English</option>',
        '<option value="index_zh.html" selected>中文</option><option value="index.html">English</option>',
    )
    return body


def strip_terms_dialog(text: str) -> str:
    """把「接受服务条款」那个弹窗整个短路掉。

    oi() 是「进入流程」的入口，原版先弹条款，用户点了同意才走
    ``X.Ca=!0; rm()``（也就是 agreeToTerms 那两行）。这里直接做同样的事：
    页面上不再出现任何谷歌协议文本，也没有可点的同意按钮。
    """
    old = "function oi(a,b){pi(a,b.qa)}"
    new = "function oi(a,b){X.Ca=!0;rm()}"
    if old in text:
        return text.replace(old, new)
    return text


def main() -> None:
    en_html = (PAGE / "index.html").read_text(encoding="utf-8")
    patched = patch_english(en_html)
    if patched != en_html:
        (PAGE / "index.html").write_text(patched, encoding="utf-8")
        print("[ok] index.html patched (language picker, redirect, overlay)")

    en_js = PAGE / "app_combined.js"
    src = strip_terms_dialog(en_js.read_text(encoding="utf-8"))
    if src != en_js.read_text(encoding="utf-8"):
        en_js.write_text(src, encoding="utf-8")
        print("[ok] app_combined.js patched (terms dialog skipped)")

    hits, missed = translate_bundle(en_js, PAGE / "app_combined__zh.js")
    print(f"[ok] app_combined__zh.js: {hits}/{len(ZH)} strings translated")
    if missed:
        print(f"[!] not found in the bundle ({len(missed)}):")
        for m in missed[:10]:
            print("    -", m[:80])

    zh_html = build_zh_page((PAGE / "index.html").read_text(encoding="utf-8"))
    (PAGE / "index_zh.html").write_text(zh_html, encoding="utf-8")
    print("[ok] index_zh.html written")

    # 还残留的英文正文，列出来便于补词典
    left = []
    for m in re.finditer(r">([^<>]+)<", re.sub(r"<script.*?</script>", "", zh_html, flags=re.S)):
        t = m.group(1).strip()
        if len(t) > 24 and re.search(r"[A-Za-z]{4}", t) and not re.match(r"^[\w.-]+$", t):
            left.append(t)
    if left:
        print(f"[!] {len(left)} text nodes still English:")
        for t in left[:12]:
            print("    -", t[:90])


if __name__ == "__main__":
    main()
