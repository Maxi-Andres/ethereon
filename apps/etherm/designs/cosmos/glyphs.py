# Pone en readout.hlsl los contornos de "0123456789:ydh" de Geist Mono (la letra de la terminal de
# Ethereon), en segmentos rectos: el shader los dibuja a cualquier tamaño, nitidos (una imagen se achica
# al tamaño de su capa y los digitos grandes saldrian borrosos).
#   python glyphs.py        (necesita fontTools, brotli y skia-pathops)
import os
import re

from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import OverlapMode, instantiateVariableFont

HERE = os.path.dirname(os.path.abspath(__file__))
WOFF2 = os.path.join(HERE, "..", "..", "..", "..", "node_modules", "@fontsource-variable", "geist-mono", "files", "geist-mono-latin-wght-normal.woff2")
CHARS = "0123456789:ydh"
WEIGHT = 400        # Geist Mono va de 100 a 900
STEPS = 5           # segmentos por curva


class Flat(BasePen):
    """Contornos como segmentos (x0, y0, x1, y1)."""

    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.segs = []
        self.start = self.at = None

    def _moveTo(self, p):
        self.start = self.at = p

    def _lineTo(self, p):
        self.segs.append((*self.at, *p))
        self.at = p

    def _qCurveToOne(self, c, p):
        a = self.at
        for i in range(1, STEPS + 1):
            t = i / STEPS
            q = tuple((1 - t) ** 2 * a[k] + 2 * (1 - t) * t * c[k] + t * t * p[k] for k in range(2))
            self._lineTo(q)

    def _curveToOne(self, c1, c2, p):
        a = self.at
        for i in range(1, STEPS + 1):
            t = i / STEPS
            q = tuple((1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * c1[k] + 3 * (1 - t) * t * t * c2[k] + t ** 3 * p[k] for k in range(2))
            self._lineTo(q)

    def _closePath(self):
        if self.at != self.start:
            self._lineTo(self.start)


font = TTFont(WOFF2)
# Sin contornos superpuestos (la barra del 0, el pie del 1): adentro de un solape se verian sus bordes.
font = instantiateVariableFont(font, {"wght": WEIGHT}, overlap=OverlapMode.REMOVE)
upm = font["head"].unitsPerEm
cmap = font.getBestCmap()
gs = font.getGlyphSet()
advance = font["hmtx"][cmap[ord("0")]][0] / upm

segs, ranges = [], []
for ch in CHARS:
    pen = Flat(gs)
    gs[cmap[ord(ch)]].draw(pen)
    ranges.append((len(segs), len(pen.segs)))
    # En em, con la y para abajo (como los pixeles) y 0 en la linea de base.
    segs += [(x0 / upm, -y0 / upm, x1 / upm, -y1 / upm) for x0, y0, x1, y1 in pen.segs]

# Lo que ocupan los digitos (sin la cola de la y): de la linea de base para arriba.
top = min(min(s[1], s[3]) for i, (a, n) in enumerate(ranges[:10]) for s in segs[a:a + n])

f = lambda v: f"{v:.4f}".rstrip("0").rstrip(".") if v else "0"
lines = [
    f"// --- glyphs.py: Geist Mono {WEIGHT}, {len(segs)} segmentos ---",
    f"static const float ADVANCE = {f(advance)};   // ancho de cada letra, en em",
    f"static const float CAP = {f(-top)};        // alto de los digitos, en em",
    f"static const uint2 RANGE[{len(ranges)}] = {{ " + ", ".join(f"uint2({a}, {n})" for a, n in ranges) + " };",
    f"static const float4 SEG[{len(segs)}] = {{",
]
for i in range(0, len(segs), 4):
    lines.append("    " + " ".join(f"float4({f(a)}, {f(b)}, {f(c)}, {f(d)})," for a, b, c, d in segs[i:i + 4]))
lines += ["};", "// --- end glyphs ---"]

path = os.path.join(HERE, "readout.hlsl")
src = open(path, encoding="utf-8").read()
src = re.sub(r"// --- glyphs\.py.*?// --- end glyphs ---", lambda _: "\n".join(lines), src, flags=re.S)
open(path, "w", encoding="utf-8", newline="\n").write(src)
print("readout.hlsl:", len(segs), "segments, advance", advance, "cap", -top)
