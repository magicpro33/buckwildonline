"""Turn a Godot web export into the files Streamlit serves.

    python tools/pack_web.py [export folder]      (default: ./web_export)

Large files are compressed and cut into parts, because Streamlit sends static
files uncompressed and refuses any over 200 MB, and GitHub refuses any over
100 MB. static/play.html joins the parts again in the browser.

A file named index.phone.pck is what phones and tablets load instead of
index.pck. The same goes for any other large file.
"""

import hashlib
import json
import re
import shutil
import sys
import zlib
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "static" / "game"
PART = 40 * 1024 * 1024
PHONE_PART = 8 * 1024 * 1024  # phones hold one part in memory at a time
PACK_ABOVE = 1024 * 1024  # smaller files are copied as they are
SKIP = {".html", ".import"}


def read_config(page: str) -> dict:
    """Pull the GODOT_CONFIG object out of the exported page."""
    m = re.search(r"GODOT_CONFIG\s*=\s*", page)
    if not m:
        sys.exit("No GODOT_CONFIG in the exported page. Is this a Godot web export?")
    return json.JSONDecoder().raw_decode(page, m.end())[0]


class HeadScripts(HTMLParser):
    """Collect the scripts in the exported page's <head>, in order."""

    def __init__(self):
        super().__init__()
        self.scripts, self.in_head, self.inline = [], False, False

    def handle_starttag(self, tag, attrs):
        if tag == "head":
            self.in_head = True
        elif tag == "body":
            self.in_head = False
        elif tag == "script" and self.in_head:
            src = dict(attrs).get("src")
            self.scripts.append({"src": src} if src else {"code": ""})
            self.inline = not src

    def handle_endtag(self, tag):
        if tag == "head":
            self.in_head = False
        elif tag == "script":
            self.inline = False

    def handle_data(self, data):
        if self.inline:
            self.scripts[-1]["code"] += data


def pack(src: Path, size: int = PART) -> dict:
    data = src.read_bytes()
    small = zlib.compressobj(6, zlib.DEFLATED, 31)
    gz = small.compress(data) + small.flush()
    zipped = len(gz) < len(data) * 0.97
    body = gz if zipped else data
    tag = hashlib.sha256(body).hexdigest()[:12]
    parts = []
    for i in range(0, max(len(body), 1), size):
        name = f"{src.name}.{tag}.{i // size:02d}.bin"
        (OUT / name).write_bytes(body[i : i + size])
        parts.append({"name": name, "size": len(body[i : i + size])})
    # The game's own code is WebAssembly too, although its file ends in .so.
    kind = "application/wasm" if data[:4] == b"\0asm" else "application/octet-stream"
    return {"size": len(data), "type": kind, "gzip": zipped, "parts": parts}


def main() -> None:
    export = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "web_export"
    pages = sorted(export.glob("*.html"))
    pages = [p for p in pages if not p.name.endswith("offline.html")]
    if len(pages) != 1:
        sys.exit(f"Expected one .html file in {export}, found {len(pages)}.")
    page = pages[0].read_text(encoding="utf-8")
    config = read_config(page)
    head = HeadScripts()
    head.feed(page)

    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)

    files, phone = {}, {}
    for src in sorted(p for p in export.rglob("*") if p.is_file()):
        rel = src.relative_to(export).as_posix()
        if src.suffix in SKIP:
            continue
        if ".phone." in src.name:
            phone[src.name.replace(".phone.", ".", 1)] = pack(src, PHONE_PART)
        elif src.stat().st_size > PACK_ABOVE and src.suffix != ".js":
            files[src.name] = pack(src)
        else:
            dst = OUT / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst)

    (OUT / "manifest.json").write_text(
        json.dumps({"config": config, "scripts": head.scripts, "files": files, "phone": phone}, indent=1), encoding="utf-8"
    )
    total = sum(p.stat().st_size for p in OUT.rglob("*") if p.is_file())
    raw = sum(f["size"] for f in [*files.values(), *phone.values()])
    print(f"Packed {len(files) + len(phone)} large files: {raw / 1e6:.0f} MB down to {total / 1e6:.0f} MB in {OUT}")


if __name__ == "__main__":
    main()
