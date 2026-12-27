"""Join files that arrived in pieces (name.00, name.01, ...) into web_export.

    python tools/join_parts.py        then: python tools/pack_web.py

Every joined file is checked against web_export_parts/sha256.txt first.
"""

import hashlib
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PARTS = ROOT / "web_export_parts"
EXPORT = ROOT / "web_export"

EXPORT.mkdir(exist_ok=True)
for line in (PARTS / "sha256.txt").read_text().splitlines():
    if not line.strip():
        continue
    want, name = line.split()
    name = name.lstrip("*")
    pieces = sorted(PARTS.glob(f"{name}.[0-9][0-9]"))
    data = b"".join(p.read_bytes() for p in pieces)
    if hashlib.sha256(data).hexdigest() != want:
        sys.exit(f"{name}: the {len(pieces)} pieces do not match the checksum. Nothing written for it.")
    (EXPORT / name).write_bytes(data)
    print(f"{name}: {len(pieces)} pieces, {len(data) / 1e6:.0f} MB, checksum OK")
