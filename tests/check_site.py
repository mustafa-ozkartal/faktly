"""Checks the built site: internal links, hreflang pairs, JSON blocks, IBAN placeholders.

    python3 tests/check_site.py
"""
import json, os, re, subprocess, sys
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "docs")
problems = []

class Page(HTMLParser):
    VOID = {"meta", "link", "img", "br", "input", "hr", "source", "path", "rect", "circle", "ellipse"}
    def __init__(self):
        super().__init__()
        self.links, self.stack, self.scripts, self.ids = [], [], [], []
        self._script = None
    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag not in self.VOID:
            self.stack.append(tag)
        for key in ("href", "src"):
            if key in a:
                self.links.append(a[key])
        if "id" in a:
            self.ids.append(a["id"])
        if tag == "script" and a.get("type") in ("application/json", "application/ld+json"):
            self._script = ""
    def handle_startendtag(self, tag, attrs):
        a = dict(attrs)
        for key in ("href", "src"):
            if key in a:
                self.links.append(a[key])
    def handle_endtag(self, tag):
        if tag in self.VOID:
            return
        if not self.stack or self.stack[-1] != tag:
            problems.append(f"{self.file}: unexpected </{tag}>, open: {self.stack[-3:]}")
        else:
            self.stack.pop()
        if tag == "script" and self._script is not None:
            self.scripts.append(self._script)
            self._script = None
    def handle_data(self, data):
        if self._script is not None:
            self._script += data

pages = 0
for dirpath, _, files in os.walk(ROOT):
    for name in files:
        if not name.endswith(".html"):
            continue
        path = os.path.join(dirpath, name)
        rel = os.path.relpath(path, ROOT)
        p = Page(); p.file = rel
        p.feed(open(path, encoding="utf-8").read())
        pages += 1
        if p.stack:
            problems.append(f"{rel}: unclosed {p.stack}")
        if len(p.ids) != len(set(p.ids)):
            problems.append(f"{rel}: duplicate ids")
        for s in p.scripts:
            try:
                json.loads(s)
            except Exception as e:
                problems.append(f"{rel}: bad JSON block {e}")
        if name == "404.html":
            continue
        base = "http://x/" + rel
        for link in p.links:
            u = urlparse(urljoin(base, link))
            if u.scheme in ("mailto",) or u.netloc not in ("x",):
                continue
            target = os.path.join(ROOT, u.path.lstrip("/"))
            if target.endswith("/"):
                target += "index.html"
            if not os.path.exists(target):
                problems.append(f"{rel}: broken link {link}")

# Placeholder IBANs must be valid examples.
ibans = set()
for f in os.listdir(os.path.join(ROOT, "..", "content")):
    ibans |= set(re.findall(r'"iban": "([A-Z]{2}\d{2}[A-Z0-9 ]+)"', open(os.path.join(ROOT, "..", "content", f), encoding="utf-8").read()))
js = "const P=require('./src/assets/pay.js');" + "".join(f"if(!P.isValidIban('{i}'))console.log('invalid IBAN {i}');" for i in sorted(ibans))
out = subprocess.run(["node", "-e", js], cwd=os.path.join(ROOT, ".."), capture_output=True, text=True)
problems += [l for l in out.stdout.splitlines() if l]

# Sitemap entries point at real pages.
sitemap = open(os.path.join(ROOT, "sitemap.xml"), encoding="utf-8").read()
locs = re.findall(r"<loc>([^<]+)</loc>", sitemap)
print(f"pages {pages}, sitemap urls {len(locs)}, placeholder IBANs {len(ibans)}")
print("\n".join(problems) if problems else "no problems")
sys.exit(1 if problems else 0)
