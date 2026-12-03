"""Inline src/sim.js and src/game.js into the page.

Outputs:
  game/index.html          full document, for running locally over http
  game/dist/artifact.html  body fragment, for publishing as a Claude artifact

Run:  python game/tools/build_page.py
"""
from pathlib import Path

GAME = Path(__file__).resolve().parents[1]
SRC = GAME / "src"

page = (SRC / "page.html").read_text(encoding="utf-8")
for name in ("sim.js", "game.js"):
    marker = f"/*INLINE:{name}*/"
    assert marker in page, marker
    code = (SRC / name).read_text(encoding="utf-8")
    assert "</script" not in code, f"{name} must not contain a closing script tag"
    page = page.replace(marker, code)

(GAME / "dist").mkdir(exist_ok=True)
(GAME / "dist" / "artifact.html").write_text(page, encoding="utf-8", newline="\n")

head = (
    '<!doctype html>\n<html lang="th">\n<meta charset="utf-8">\n'
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
)
(GAME / "index.html").write_text(head + page + "</html>\n", encoding="utf-8", newline="\n")
print("built", (GAME / "index.html").stat().st_size, "bytes")
