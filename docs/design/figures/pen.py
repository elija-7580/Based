# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Wörter in blauem Kugelschreiber für den Einstieg, als Umrisse: so lädt die App keine zweite Schrift.
# Schrift der Website: Nothing You Could Do, Copyright (c) 2010 Kimberly Geswein, SIL Open Font License 1.1.
#   pip install fonttools brotli
#   python3 docs/design/figures/pen.py [Pfad zu pen.woff2]
import sys
from pathlib import Path
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[3]
FONT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "apps/website/src/next/fonts/pen.woff2"
OUT = ROOT / "apps/web/src/screens/figures"
WORDS = {"this-device": "this device", "this-mac": "this Mac", "a-beta": "a beta", "no-small-print": "no small print"}

font = TTFont(FONT)
glyphs, cmap, size = font.getGlyphSet(), font.getBestCmap(), font["head"].unitsPerEm
for name, text in WORDS.items():
    x, path, bounds = 0, [], []
    for ch in text:
        glyph = cmap[ord(ch)]
        move = (100 / size, 0, 0, -100 / size, x, 0)
        pen = SVGPathPen(glyphs, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
        box = BoundsPen(glyphs)
        glyphs[glyph].draw(TransformPen(pen, move))
        glyphs[glyph].draw(TransformPen(box, move))
        path.append(pen.getCommands())
        if box.bounds:
            bounds.append(box.bounds)
        x += glyphs[glyph].width * 100 / size
    x0, y0 = min(b[0] for b in bounds) - 3, min(b[1] for b in bounds) - 3
    x1, y1 = max(b[2] for b in bounds) + 3, max(b[3] for b in bounds) + 3
    print(name, f"Höhe {(y1 - y0) / 100:.2f} em, Grundlinie {y1 / 100:.2f} em über dem unteren Rand")
    (OUT / f"{name}.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{x1 - x0:.0f}" height="{y1 - y0:.0f}" viewBox="{x0:.1f} {y0:.1f} {x1 - x0:.1f} {y1 - y0:.1f}">'
        f'<path fill="#0A55DB" stroke="#0A55DB" stroke-width="2.6" d="{"".join(path)}"/></svg>\n')
