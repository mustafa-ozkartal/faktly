#!/usr/bin/env python3
"""Builds the Faktly website into docs/ (served by GitHub Pages).

    python3 build.py                 # uses BASE_URL below
    SITE_BASE=https://faktly.app/ python3 build.py

Texts live in content/<lang>.py, shared assets in src/assets/. Screenshots
and icons are made from the app's store graphics (../faktly/store/graphics)
when that folder is present; otherwise the copies in src/img/ are used.
"""

import ast
import html
import importlib.util
import json
import os
import re
import shutil
from urllib.parse import quote

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "docs")
APP = os.path.normpath(os.path.join(ROOT, "..", "faktly"))
BASE_URL = os.environ.get("SITE_BASE", "https://mustafa-ozkartal.github.io/faktly/")
if not BASE_URL.endswith("/"):
    BASE_URL += "/"

PACKAGE = "com.faktly.invoice"
PRIVACY_URL = "https://mustafa-ozkartal.github.io/faktly-legal/privacy.html"
TERMS_URL = "https://mustafa-ozkartal.github.io/faktly-legal/terms.html"
SUPPORT_EMAIL = "owneagle.games0@gmail.com"
# Google Search Console ownership check for the site root (URL-prefix property).
GOOGLE_SITE_VERIFICATION = "XGSWxKf8EBBAubbOSYES1wYPnSSFie6-kWuMuZQhp78"
YEAR = 2026

ALL_LANGS = ["en", "de", "es", "fr", "it", "nl", "pt", "tr"]
# SITE_LANGS=en,de builds only some languages, for a quick look while editing.
LANGS = [l for l in os.environ.get("SITE_LANGS", ",".join(ALL_LANGS)).split(",") if l]
NAMES = {
    "en": "English", "de": "Deutsch", "es": "Español", "fr": "Français",
    "it": "Italiano", "nl": "Nederlands", "pt": "Português", "tr": "Türkçe",
}
HREFLANG = {"pt": "pt-BR"}
PLAY_HL = {"pt": "pt_BR"}
OG_LOCALE = {
    "en": "en_US", "de": "de_DE", "es": "es_ES", "fr": "fr_FR",
    "it": "it_IT", "nl": "nl_NL", "pt": "pt_BR", "tr": "tr_TR",
}
CURRENCY = {"epc": "EUR", "pix": "BRL", "upi": "INR"}
FILENAME = {"epc": "sepa-qr-code", "pix": "pix-qr-code", "upi": "upi-qr-code"}
TOOL_ORDER = ["epc", "pix", "upi"]
# Screenshot numbers (1–7) shown in the hero, the gallery and the tool promo.
HERO_SHOT = 1
GALLERY_SHOTS = [2, 3, 4, 5, 6, 7]
PROMO_SHOT = 1


def french_spacing(value, key=""):
    """Non-breaking spaces before : ; ? ! and inside « », as French typesetting wants."""
    if isinstance(value, dict):
        return {k: french_spacing(v, k) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return type(value)(french_spacing(v, key) for v in value)
    if not isinstance(value, str) or key == "slug":
        return value
    for a, b in ((" :", "\u00a0:"), (" ;", "\u202f;"), (" ?", "\u202f?"), (" !", "\u202f!"),
                 ("« ", "«\u00a0"), (" »", "\u00a0»")):
        value = value.replace(a, b)
    return re.sub(r"(\d) (\d)", "\\1\u202f\\2", value)


def check_keys(reference, other, where):
    """Every language needs the same keys as English (tools may differ)."""
    problems = []
    for key, value in reference.items():
        if key not in other:
            problems.append(f"{where}.{key} missing")
        elif isinstance(value, dict) and key != "tools":
            problems += check_keys(value, other[key], f"{where}.{key}")
    return problems


def load_content():
    content = {}
    for lang in ALL_LANGS:
        path = os.path.join(ROOT, "content", f"{lang}.py")
        spec = importlib.util.spec_from_file_location(f"content_{lang}", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        content[lang] = french_spacing(module.T) if lang == "fr" else module.T
    problems = []
    for lang in ALL_LANGS:
        problems += check_keys({k: v for k, v in content["en"].items() if k != "tools"},
                               content[lang], lang)
        for key, tool in content[lang]["tools"].items():
            problems += check_keys({k: v for k, v in content["en"]["tools"][key].items()
                                    if k not in ("hints", "strings", "locale")}, tool, f"{lang}.tools.{key}")
            if len(tool["meta_desc"]) > 165:
                print(f"warning: {lang} {key} meta_desc has {len(tool['meta_desc'])} characters")
        if len(content[lang]["home"]["meta_desc"]) > 165:
            print(f"warning: {lang} home meta_desc has {len(content[lang]['home']['meta_desc'])} characters")
    if problems:
        raise SystemExit("Content problems:\n" + "\n".join(problems))
    return content


def load_captions():
    """Screenshot captions from the app's graphics script, used as alt text."""
    path = os.path.join(APP, "tool", "make_store_graphics.py")
    if not os.path.exists(path):
        return {}
    tree = ast.parse(open(path, encoding="utf-8").read())
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id == "CAPTIONS" for t in node.targets
        ):
            return ast.literal_eval(node.value)
    return {}


# --- Paths --------------------------------------------------------------------

def home_path(lang):
    return "" if lang == "en" else f"{lang}/"


def tool_path(lang, key, content):
    return content[lang]["tools"][key]["slug"]


def rel(from_path, to_path):
    """Relative link from one page directory to another ("" is the root)."""
    depth = from_path.count("/")
    return "../" * depth + to_path if (depth or to_path) else "./"


def absolute(path):
    return BASE_URL + path


def play_url(lang, medium):
    referrer = f"utm_source=website&utm_medium={medium}&utm_campaign={lang}"
    hl = PLAY_HL.get(lang, lang)
    return (f"https://play.google.com/store/apps/details?id={PACKAGE}&hl={hl}"
            f"&referrer={quote(referrer, safe='')}")


# --- Images -------------------------------------------------------------------

def build_images():
    """Copies or creates the images in docs/img."""
    src_img = os.path.join(ROOT, "src", "img")
    graphics = os.path.join(APP, "store", "graphics")
    if os.path.isdir(graphics):
        from PIL import Image

        os.makedirs(src_img, exist_ok=True)
        icon = Image.open(os.path.join(graphics, "icon-512.png")).convert("RGBA")
        for size, name in [(32, "favicon-32.png"), (180, "apple-touch-icon.png"),
                           (192, "icon-192.png"), (96, "logo-96.png")]:
            icon.resize((size, size), Image.LANCZOS).save(os.path.join(src_img, name), optimize=True)
        for lang in LANGS:
            target = os.path.join(src_img, lang)
            os.makedirs(target, exist_ok=True)
            for n in range(1, 8):
                shot = Image.open(os.path.join(graphics, lang, f"{n}.png")).convert("RGB")
                shot.resize((540, 960), Image.LANCZOS).save(
                    os.path.join(target, f"{n}.webp"), "WEBP", quality=82, method=6)
            feature = Image.open(os.path.join(graphics, lang, "feature-graphic.png")).convert("RGB")
            feature.save(os.path.join(target, "og.jpg"), "JPEG", quality=86, optimize=True, progressive=True)
    if not os.path.isdir(src_img):
        raise SystemExit("No images: neither ../faktly/store/graphics nor src/img exists")
    shutil.copytree(src_img, os.path.join(OUT, "img"))


# --- Icons --------------------------------------------------------------------

def svg(paths, view="0 0 24 24"):
    return (f'<svg viewBox="{view}" fill="none" stroke="currentColor" stroke-width="1.9" '
            f'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{paths}</svg>')


ICONS = {
    "bolt": svg('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'),
    "swap": svg('<path d="M4 7h13l-3-3M20 17H7l3 3"/>'),
    "qr": svg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>'
              '<rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>'),
    "coins": svg('<ellipse cx="9" cy="7" rx="6" ry="3"/><path d="M3 7v5c0 1.7 2.7 3 6 3s6-1.3 6-3V7"/>'
                 '<path d="M9 18c1 .6 2.4 1 4 1 3.3 0 6-1.3 6-3v-5c0-1.4-1.8-2.5-4.3-2.9"/>'),
    "chart": svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
    "lock": svg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    "globe": svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
    "shield": svg('<path d="M12 3 4 6v6c0 4.5 3.4 8.2 8 9 4.6-.8 8-4.5 8-9V6z"/><path d="m9 12 2 2 4-4"/>'),
    "download": svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
    "euro": svg('<path d="M17 6.5A7 7 0 1 0 17 17.5M4 10h9M4 14h9"/>'),
    "pix": svg('<path d="m12 3 9 9-9 9-9-9z"/><path d="m8 12 4-4 4 4-4 4z"/>'),
    "rupee": svg('<path d="M6 4h12M6 9h12M9 4c6 0 6 10 0 10H6l8 7"/>'),
}
TOOL_ICON = {"epc": "euro", "pix": "pix", "upi": "rupee"}


# --- Page parts ---------------------------------------------------------------

def esc(text):
    return html.escape(str(text), quote=True)


def play_button(lang, content, medium, small=False):
    c = content[lang]["common"]
    if small:
        return (f'<a class="btn btn-primary btn-sm btn-top" href="{esc(play_url(lang, medium))}" '
                f'rel="noopener">{esc(c["play_short"])}</a>')
    return (f'<a class="btn btn-play" href="{esc(play_url(lang, medium))}" rel="noopener">'
            f'{ICONS["download"]}<span><small>{esc(c["play_pre"])}</small>Google Play</span></a>')


def head(lang, content, path, title, description, alternates, json_ld, image):
    hreflangs = "\n".join(
        f'<link rel="alternate" hreflang="{HREFLANG.get(l, l)}" href="{esc(absolute(p))}">'
        for l, p in alternates.items()
    )
    if "en" in alternates:
        hreflangs += f'\n<link rel="alternate" hreflang="x-default" href="{esc(absolute(alternates["en"]))}">'
    up = rel(path, "")
    return f"""<!DOCTYPE html>
<html lang="{HREFLANG.get(lang, lang)}" data-lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{esc(absolute(path))}">
{hreflangs}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Faktly">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(description)}">
<meta property="og:url" content="{esc(absolute(path))}">
<meta property="og:image" content="{esc(absolute(image))}">
<meta property="og:locale" content="{OG_LOCALE[lang]}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#2f5bea">
<meta name="google-site-verification" content="{GOOGLE_SITE_VERIFICATION}">
<link rel="icon" type="image/png" sizes="32x32" href="{up}img/favicon-32.png">
<link rel="apple-touch-icon" href="{up}img/apple-touch-icon.png">
<link rel="stylesheet" href="{up}assets/style.css">
<script type="application/ld+json">{json.dumps(json_ld, ensure_ascii=False)}</script>
</head>
<body>
<a class="skip" href="#main">{esc(content[lang]["common"]["skip"])}</a>"""


def header(lang, content, path, alternates, medium):
    c = content[lang]["common"]
    up = rel(path, "")
    items = []
    for l in LANGS:
        target = alternates.get(l, home_path(l))
        current = ' aria-current="page"' if l == lang else ""
        items.append(f'<li><a href="{rel(path, target)}" hreflang="{HREFLANG.get(l, l)}" '
                     f'lang="{HREFLANG.get(l, l)}"{current}>{NAMES[l]}</a></li>')
    tools_href = rel(path, home_path(lang)) + "#tools" if path != home_path(lang) else "#tools"
    suggest_texts = {l: content[l]["common"]["suggest"] for l in LANGS}
    page_langs = {l: rel(path, p) for l, p in alternates.items()}
    return f"""
<div class="suggest" id="suggest" hidden><div class="wrap"><p><span data-text></span> <a href="#"></a></p><button type="button" aria-label="{esc(c["close"])}">×</button></div></div>
<header class="top"><div class="wrap">
<a class="logo" href="{rel(path, home_path(lang))}"><img src="{up}img/logo-96.png" alt="" width="34" height="34">Faktly</a>
<nav aria-label="{esc(c["nav_label"])}">
<a class="tools-link" href="{tools_href}">{esc(c["nav_tools"])}</a>
<details class="lang"><summary aria-label="{esc(c["lang"])}">{ICONS["globe"].replace('<svg', '<svg width="18" height="18"')} {lang.upper()}</summary><ul>{"".join(items)}</ul></details>
{play_button(lang, content, medium, small=True)}
</nav></div></header>
<script type="application/json" id="page-langs">{json.dumps({"pages": page_langs, "texts": suggest_texts}, ensure_ascii=False)}</script>"""


def footer(lang, content, path):
    c = content[lang]["common"]
    tools = content[lang]["tools"]
    tool_items = "".join(
        f'<li><a href="{rel(path, tools[k]["slug"])}">{esc(tools[k]["nav_label"])}</a></li>'
        for k in TOOL_ORDER if k in tools
    )
    up = rel(path, "")
    return f"""
<footer><div class="wrap">
<div><a class="logo" href="{rel(path, home_path(lang))}"><img src="{up}img/logo-96.png" alt="" width="34" height="34">Faktly</a>
<p style="margin-top:10px">{esc(c["footer_about"])}</p>
<p>{esc(c["site_note"])}</p>
<p>© {YEAR} Faktly</p></div>
<div><h4>{esc(c["nav_tools"])}</h4><ul>{tool_items}</ul></div>
<div><h4>Faktly</h4><ul>
<li><a href="{esc(play_url(lang, "footer"))}" rel="noopener">Google Play</a></li>
<li><a href="{PRIVACY_URL}">{esc(c["privacy"])}</a></li>
<li><a href="{TERMS_URL}">{esc(c["terms"])}</a></li>
<li><a href="mailto:{SUPPORT_EMAIL}">{esc(c["contact"])}</a></li>
</ul></div>
</div></footer>
<script src="{up}assets/site.js" defer></script>"""


def faq_block(items):
    return "".join(
        f"<details><summary>{esc(q)}</summary><p>{esc(a)}</p></details>" for q, a in items
    )


# --- Pages --------------------------------------------------------------------

def home_page(lang, content, captions):
    t = content[lang]["home"]
    c = content[lang]["common"]
    path = home_path(lang)
    alternates = {l: home_path(l) for l in LANGS}
    up = rel(path, "")
    caps = [s.replace("\n", " ") for s in captions.get(lang, [""] * 7)]

    json_ld = {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "name": "Faktly",
        "operatingSystem": "Android",
        "applicationCategory": "BusinessApplication",
        "description": t["meta_desc"],
        "url": absolute(path),
        "installUrl": f"https://play.google.com/store/apps/details?id={PACKAGE}",
        "inLanguage": HREFLANG.get(lang, lang),
        "image": absolute(f"img/{lang}/og.jpg"),
        "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
    }

    features = "".join(
        f'<div class="card"><div class="icon">{ICONS[icon]}</div><h3>{esc(title)}</h3><p>{esc(text)}</p></div>'
        for icon, title, text in t["features"]
    )
    gallery = "".join(
        f'<img src="{up}img/{lang}/{n}.webp" alt="{esc(caps[n - 1])}" width="540" height="960" loading="lazy">'
        for n in GALLERY_SHOTS
    )
    tools = content[lang]["tools"]
    tool_links = "".join(
        f'<a class="tool-link" href="{rel(path, tools[k]["slug"])}"><span class="icon">{ICONS[TOOL_ICON[k]]}</span>'
        f'{esc(tools[k]["nav_label"])}<span class="arrow" aria-hidden="true">→</span></a>'
        for k in TOOL_ORDER if k in tools
    )
    chips = "".join(f"<li>{esc(x)}</li>" for x in t["chips"])
    more = "".join(f"<li>{esc(x)}</li>" for x in t["more_items"])
    free_items = "".join(f"<li>{esc(x)}</li>" for x in t["free_items"])
    pro_items = "".join(f"<li>{esc(x)}</li>" for x in t["pro_items"])

    body = f"""
<main id="main">
<section class="hero"><div class="wrap">
<div>
<h1>{esc(t["h1"])}</h1>
<p class="lead">{esc(t["lead"])}</p>
<div class="cta">{play_button(lang, content, "home_hero")}</div>
<p class="note">{esc(t["cta_note"])}</p>
<ul class="chips">{chips}</ul>
</div>
<img class="phone" src="{up}img/{lang}/{HERO_SHOT}.webp" alt="{esc(caps[HERO_SHOT - 1])}" width="540" height="960" fetchpriority="high">
</div></section>

<section><div class="wrap">
<div class="section-head"><h2>{esc(t["features_title"])}</h2><p>{esc(t["features_text"])}</p></div>
<div class="grid grid-3">{features}</div>
</div></section>

<section class="alt"><div class="wrap">
<div class="section-head"><h2>{esc(t["gallery_title"])}</h2></div>
<div class="gallery">{gallery}</div>
</div></section>

<section><div class="wrap grid grid-2" style="gap:40px;align-items:start">
<div><h2>{esc(t["more_title"])}</h2><p class="muted">{esc(t["more_text"])}</p></div>
<ul class="checks">{more}</ul>
</div></section>

<section class="alt" id="tools"><div class="wrap">
<div class="section-head"><h2>{esc(t["tools_title"])}</h2><p>{esc(t["tools_text"])}</p></div>
<div class="tool-links">{tool_links}</div>
</div></section>

<section><div class="wrap">
<div class="section-head"><h2>{esc(t["pro_title"])}</h2><p>{esc(t["pro_text"])}</p></div>
<div class="plans">
<div class="plan"><h3>{esc(t["free_label"])}</h3><ul class="checks">{free_items}</ul></div>
<div class="plan pro"><h3>Faktly Pro<span class="badge-pro">PRO</span></h3><ul class="checks">{pro_items}</ul></div>
</div>
<p class="muted" style="margin-top:16px">{esc(t["pro_note"])}</p>
</div></section>

<section class="alt faq"><div class="wrap" style="max-width:820px">
<h2>{esc(t["faq_title"])}</h2>
{faq_block(t["faq"])}
</div></section>

<section class="final"><div class="wrap">
<h2>{esc(t["final_title"])}</h2>
<p class="muted">{esc(t["final_text"])}</p>
<div class="cta">{play_button(lang, content, "home_bottom")}</div>
</div></section>

<section style="padding-top:0"><div class="wrap"><p class="legal">{esc(t["legal_note"])}</p></div></section>
</main>"""

    page = (head(lang, content, path, t["meta_title"], t["meta_desc"], alternates, json_ld,
                 f"img/{lang}/og.jpg")
            + header(lang, content, path, alternates, "home_header")
            + body + footer(lang, content, path) + "\n</body>\n</html>\n")
    return path, page


FIELDS = {
    "epc": [("name", "text", "organization", None), ("iban", "text", "off", None),
            ("bic", "text", "off", "optional"), ("amount", "text", "off", "optional"),
            ("reference", "text", "off", "optional")],
    "pix": [("key", "text", "off", None), ("name", "text", "name", None),
            ("city", "text", "address-level2", "optional"), ("amount", "text", "off", "optional"),
            ("reference", "text", "off", "optional")],
    "upi": [("id", "text", "off", None), ("name", "text", "name", "optional"),
            ("amount", "text", "off", "optional"), ("reference", "text", "off", "optional")],
}
# Field pairs shown side by side on wide screens.
PAIRS = {"epc": [("bic", "amount")], "pix": [("city", "amount")], "upi": []}


def tool_page(lang, key, content, captions):
    t = content[lang]["tools"][key]
    c = content[lang]["common"]
    path = t["slug"]
    alternates = {l: content[l]["tools"][key]["slug"] for l in LANGS if key in content[l]["tools"]}
    up = rel(path, "")
    caps = [s.replace("\n", " ") for s in captions.get(lang, [""] * 7)]

    def field_html(name, kind, autocomplete, optional):
        label = esc(t["fields"][name])
        opt = f' <span class="opt">({esc(c["optional"])})</span>' if optional else ""
        hint = t.get("hints", {}).get(name, "")
        mode = ' inputmode="decimal"' if name == "amount" else ""
        caps_attr = ' autocapitalize="characters"' if name in ("iban", "bic") else ""
        if name in ("key", "id"):
            caps_attr = ' autocapitalize="off"'
        return (f'<div class="field"><label for="f-{name}">{label}{opt}</label>'
                f'<input id="f-{name}" name="{name}" type="{kind}" autocomplete="{autocomplete}"'
                f' spellcheck="false" placeholder="{esc(t["placeholders"].get(name, ""))}"{mode}{caps_attr}'
                f' aria-describedby="hint-{name}">'
                f'<div class="hint" id="hint-{name}" data-default="{esc(hint)}" aria-live="polite">{esc(hint)}</div></div>')

    fields = {name: field_html(*spec) for spec in FIELDS[key] for name in [spec[0]]}
    paired = {a for pair in PAIRS[key] for a in pair}
    form_parts = []
    for spec in FIELDS[key]:
        name = spec[0]
        pair = next((p for p in PAIRS[key] if p[0] == name), None)
        if pair:
            form_parts.append(f'<div class="row2">{fields[pair[0]]}{fields[pair[1]]}</div>')
        elif name not in paired:
            form_parts.append(fields[name])

    strings = dict(c["tool"])
    strings.update(t.get("strings", {}))
    config = {
        "kind": key,
        "currency": CURRENCY[key],
        "locale": t.get("locale", HREFLANG.get(lang, lang)),
        "filename": FILENAME[key],
        "strings": strings,
    }

    json_ld = {
        "@context": "https://schema.org",
        "@type": "WebApplication",
        "name": t["h1"],
        "description": t["meta_desc"],
        "url": absolute(path),
        "applicationCategory": "FinanceApplication",
        "operatingSystem": "Any",
        "browserRequirements": "Requires JavaScript",
        "isAccessibleForFree": True,
        "inLanguage": HREFLANG.get(lang, lang),
        "offers": {"@type": "Offer", "price": "0", "priceCurrency": CURRENCY[key]},
    }

    other = content[lang]["tools"]
    other_links = "".join(
        f'<a class="tool-link" href="{rel(path, other[k]["slug"])}"><span class="icon">{ICONS[TOOL_ICON[k]]}</span>'
        f'{esc(other[k]["nav_label"])}<span class="arrow" aria-hidden="true">→</span></a>'
        for k in TOOL_ORDER if k in other and k != key
    )
    other_section = (f'<section class="alt"><div class="wrap"><h2>{esc(c["other_tools"])}</h2>'
                     f'<div class="tool-links">{other_links}</div></div></section>') if other_links else ""
    steps = "".join(f"<li>{esc(s)}</li>" for s in t["how"])

    body = f"""
<main id="main">
<div class="wrap tool-hero">
<p class="crumbs"><a href="{rel(path, home_path(lang))}">Faktly</a> › {esc(c["nav_tools"])}</p>
<h1>{esc(t["h1"])}</h1>
<p class="lead">{esc(t["lead"])}</p>
</div>
<section class="tool-section" style="padding:0"><div class="wrap">
<div class="tool">
<div>
<form class="form card" id="tool-form" autocomplete="off" novalidate>
{"".join(form_parts)}
</form>
<div class="privacy-note" style="margin-top:14px">{ICONS["shield"]}<span>{esc(c["tool"]["privacy"])}</span></div>
</div>
<div class="qr-panel card" aria-live="polite">
<h2 style="font-size:1.1rem;margin-bottom:14px">{esc(c["tool"]["qr_title"])}</h2>
<div class="qr-box" id="qr-box"><p class="qr-empty">{esc(c["tool"]["qr_empty"])}</p></div>
<div class="qr-actions">
<a href="#" class="btn btn-primary btn-sm" id="dl-png" aria-disabled="true">PNG</a>
<a href="#" class="btn btn-ghost btn-sm" id="dl-svg" aria-disabled="true">SVG</a>
<a href="#" class="btn btn-ghost btn-sm" id="print" aria-disabled="true">{esc(c["tool"]["print"])}</a>
</div>
<dl class="summary" id="qr-summary"></dl>
<p class="muted" style="font-size:.85rem;margin:14px 0 0">{esc(c["tool"]["check_tip"])}</p>
</div>
</div>
</div></section>

<section><div class="wrap">
<h2>{esc(c["tool"]["how_title"])}</h2>
<ol class="steps">{steps}</ol>
</div></section>

<section style="padding-top:10px"><div class="wrap">
<div class="promo">
<div><h2>{esc(t["promo_title"])}</h2><p>{esc(t["promo_text"])}</p>
<div class="cta" style="display:flex;margin-top:18px">{play_button(lang, content, "tool_" + key)}</div></div>
<img src="{up}img/{lang}/{PROMO_SHOT}.webp" alt="{esc(caps[PROMO_SHOT - 1])}" width="540" height="960" loading="lazy">
</div>
</div></section>

<section class="faq"><div class="wrap" style="max-width:820px">
<h2>{esc(c["tool"]["faq_title"])}</h2>
{faq_block(t["faq"])}
</div></section>
{other_section}
</main>
<script type="application/json" id="tool-config">{json.dumps(config, ensure_ascii=False)}</script>
<script src="{up}assets/qr.js"></script>
<script src="{up}assets/pay.js"></script>
<script src="{up}assets/tool.js"></script>"""

    page = (head(lang, content, path, t["meta_title"], t["meta_desc"], alternates, json_ld,
                 f"img/{lang}/og.jpg")
            + header(lang, content, path, alternates, "tool_" + key + "_header")
            + body + footer(lang, content, path) + "\n</body>\n</html>\n")
    return path, page, alternates


def not_found_page(content):
    lang = "en"
    t = content[lang]["common"]
    links = " · ".join(f'<a href="/{BASE_URL.split("/", 3)[3]}{home_path(l)}">{NAMES[l]}</a>' for l in LANGS)
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found – Faktly</title><meta name="robots" content="noindex">
<link rel="stylesheet" href="/{BASE_URL.split("/", 3)[3]}assets/style.css"></head>
<body><main class="wrap" style="padding:80px 20px;text-align:center">
<h1>404</h1><p class="muted">{esc(t["not_found"])}</p><p>{links}</p></main></body></html>
"""


def sitemap(entries):
    lines = ['<?xml version="1.0" encoding="UTF-8"?>',
             '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
             'xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    for path, alternates in entries:
        lines.append("<url>")
        lines.append(f"<loc>{esc(absolute(path))}</loc>")
        for l, p in alternates.items():
            lines.append(f'<xhtml:link rel="alternate" hreflang="{HREFLANG.get(l, l)}" href="{esc(absolute(p))}"/>')
        if "en" in alternates:
            lines.append(f'<xhtml:link rel="alternate" hreflang="x-default" href="{esc(absolute(alternates["en"]))}"/>')
        lines.append("</url>")
    lines.append("</urlset>")
    return "\n".join(lines) + "\n"


def write(path, text):
    """Pages ("", "de/", …) become folder/index.html; file names stay as they are."""
    is_file = "." in os.path.basename(path)
    full = os.path.join(OUT, path) if is_file else os.path.join(OUT, path, "index.html")
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write(text)


def main():
    content = load_content()
    captions = load_captions()
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    shutil.copytree(os.path.join(ROOT, "src", "assets"), os.path.join(OUT, "assets"))
    build_images()

    entries = []
    for lang in LANGS:
        path, page = home_page(lang, content, captions)
        write(path, page)
        entries.append((path, {l: home_path(l) for l in LANGS}))
        for key in TOOL_ORDER:
            if key in content[lang]["tools"]:
                path, page, alternates = tool_page(lang, key, content, captions)
                write(path, page)
                entries.append((path, alternates))

    write("404.html", not_found_page(content))
    write("sitemap.xml", sitemap(entries))
    write("robots.txt", f"User-agent: *\nAllow: /\n\nSitemap: {absolute('sitemap.xml')}\n")
    open(os.path.join(OUT, ".nojekyll"), "w").close()
    print(f"Built {len(entries)} pages into docs/ for {BASE_URL}")


if __name__ == "__main__":
    main()
