# Escribe design.json. El splash de un diseño va en celdas fijas, asi que para que el agujero negro
# ocupe lo que haya (y no quede chiquito en una ventana grande) hay una version por tamaño de ventana:
# columnas y filas en tramos, cada una con `from` y `upto`. Para cambiar algo del splash, cambiarlo aca y
#   python layout.py
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))

INFO_W = 50          # el panel de la derecha (las cajas)
GAP = 3              # entre el agujero y el panel
COLS = [110, 140, 170, 200, 240, 300]   # tramos de columnas (el ultimo, hasta 1000)
ROWS = [36, 44, 54, 66]                 # tramos de filas, con todo
SHORT = [26, 36]                        # filas de mas: sin la caja Software

# El lugar del agujero negro: el splash solo lo guarda (una imagen vacia con "anchor"); lo dibuja el
# overlay (hole.hlsl), que sabe donde quedo, y lo ajusta a lo que mida: siempre redondo.
def hole(at, size, show):
    return {"type": "image", "at": at, "size": size, **show, "anchor": True}

# Numeros con la letra de la terminal (readout.hlsl): la hora y el contador de la Tierra.
def clock(at, size, show):
    return {"type": "image", "at": at, "size": size, **show, "shader": "readout.hlsl", "fps": 2,
            "params": {"MODE": 0}, "style": {"render": "pixels"}}

def earth(at, size, show):
    return {"type": "image", "at": at, "size": size, **show, "shader": "readout.hlsl", "fps": 8,
            "params": {"MODE": 1, "TEXT": 1}, "style": {"render": "pixels"}}

HARDWARE = [
    {"type": "box", "format": " Hardware "},
    {"type": "host", "key": "󰌢  PC", "format": "{name}"},
    {"type": "cpu", "key": "{tree}󰻠 ", "format": "{name}"},
    {"type": "gpu", "key": "{tree}󰍹 ", "format": "{name}"},
    {"type": "memory", "key": "{tree}󰑭 ", "format": "{used} / {total} {#dim}({percent}){#}"},
    {"type": "disk", "key": "{tree}󰋊 ", "format": "{used} / {total} {#dim}({percent}){#}"},
    {"type": "end"},
]
SOFTWARE = [
    {"type": "break"},
    {"type": "box", "format": " Software "},
    {"type": "os", "key": "  OS", "format": "{name}"},
    {"type": "kernel", "key": "{tree}󰌽 ", "format": "{version}"},
    {"type": "packages", "key": "{tree}󰏗 ", "format": "{count} programs"},
    {"type": "shell", "key": "{tree}󰞷 ", "format": "{name} {version}"},
    {"type": "end"},
]
INFO_STYLE = {
    "key_color": "accent", "value_color": "fg", "title_color": "fg", "box_color": "dim",
    "box_style": "round", "box_sides": True, "box_width": INFO_W, "title_align": "left", "tree": "round", "separator": "  ",
}

def panel(x, top, show, full):
    """El reloj, la fecha y las cajas, desde la fila `top`."""
    out = [
        clock([x, top], [40, 5], show),
        {"at": [x, top + 6], **show, "bold": True, "text": "{date.weekday}, the {date.day-ordinal} of {date.month-name}"},
        {"at": [x, top + 7], **show, "color": "dim", "text": "{title.user}{#accent}@{#dim}{title.host}  ·  {moon.phase} moon, {moon.age} days old"},
    ]
    info = HARDWARE + (SOFTWARE if full else [])
    out.append({"type": "info", "at": [x, top + 9], **show, "modules": info, "style": INFO_STYLE})
    y = top + 9 + len(info) + 1
    # Orbita: lo de la pelicula. La Tierra cuenta en vivo.
    out += [
        {"type": "box", "at": [x, y], "size": [INFO_W, 7], **show, "title": "{#fg}Gargantua", "style": "round", "color": "dim"},
        {"at": [x + 2, y + 1], **show, "color": "accent", "text": ["󰔟  Awake", "󰽥  Moon", "󰖙  Hour", "󰇧  Earth"]},
        {"at": [x + 12, y + 1], **show, "text": ["{uptime.pretty}", "{moon.lit} lit", "{planet.hour}"]},
        earth([x + 12, y + 4], [16, 1], show),
        {"at": [x + 2, y + 5], **show, "color": "dim", "text": "An hour down here is seven years up there."},
    ]
    return out, y + 7 - top

def bands(edges, last=1000):
    return [(a, (edges[i + 1] - 1) if i + 1 < len(edges) else last) for i, a in enumerate(edges)]

layers = []
for (cmin, cmax) in bands(COLS):
    for full, rows in ((True, ROWS), (False, SHORT)):
        for (rmin, rmax) in bands(rows, 1000 if full else rows[-1] - 1):
            if not full and rmin >= ROWS[0]:
                continue
            show = {"from": [cmin, rmin], "upto": [cmax, rmax]}
            _, ph = panel(0, 0, show, full)
            # El agujero: todo lo que queda a la izquierda (el overlay lo centra y lo achica si hace falta).
            hw = cmin - INFO_W - GAP - 4
            hh = rmin - 3
            px = 3 + hw + GAP
            # El panel, centrado en el alto del agujero.
            top = 2 + max(0, (hh - ph) // 2)
            layers.append(hole([3, 2], [hw, hh], show))
            layers += panel(px, top, show, full)[0]

# Angosta: el agujero arriba, la hora y la fecha abajo.
for (cmin, cmax) in bands([60, 85], COLS[0] - 1):
    show = {"from": [cmin, 22], "upto": [cmax, 1000]}
    hw = cmin - 4
    hh = min(18, round(hw / 4) + 2)
    layers.append(hole([3, 2], [hw, hh], show))
    layers.append(clock([3, hh + 3], [24, 3], show))
    layers.append({"at": [30, hh + 3], **show, "bold": True, "text": "{date.weekday}, the {date.day-ordinal} of {date.month-name}"})
    layers.append({"at": [30, hh + 4], **show, "color": "dim", "text": "{moon.phase} moon, {moon.age} days old"})

design = {
    "name": "Cosmos",
    "about": "Gargantua, ray traced every frame and drawn in fine dots with the theme's colors, next to a clock and the machine's data. The camera drifts, the disk turns, dust swirls around and is swallowed on Enter; it eats what you type and glows while it does; an astronaut floats around the terminal.",
    "$layout": "Written by layout.py: one version per window size, so the black hole always takes the room there is.",
    "splash": {"min": [60, 22], "layers": layers},
    "overlay": [
        {
            "shader": "hole.hlsl",
            "fps": 24,
            "groups": [128, 80, 1],
            "state": 2048 + 1024 * 640,
            "unfocused": "pause",
            "$where": "In the place the splash keeps for it (the image with \"anchor\"): one ray of light per dot, one dot per thread of update.",
        },
        {
            "shader": "astronaut.hlsl",
            "images": "astronaut.png",
            "fps": 24,
            "state": 3,
            "audio": True,
            "unfocused": "pause",
            "$frames": "astronaut.py draws the sheet",
            "params": {
                "SHEET": [4, 6],
                "IDLE": [0, 4, 3],
                "WALK": [4, 4, 10],
                "BUSY": [4, 4, 10],
                "SLEEP": [8, 2, 1],
                "POKE": [10, 2, 6, 3],
                "FAIL": [12, 4, 8, 2],
                "DONE": [16, 2, 4, 3],
                "TYPE": [18, 2, 4],
                "DANCE": [20, 4, 4],
                "MOVE": 2,
                "HOME": [0.94, 0.88],
                "SPEED": 16,
                "REST": [4, 10],
                "BOB": 2,
                "HOP": 2,
                "DOT": 2,
            },
        }
    ],
}
with open(os.path.join(HERE, "design.json"), "w", encoding="utf-8", newline="\n") as f:
    json.dump(design, f, ensure_ascii=False, indent=1)
    f.write("\n")
print(len(layers), "layers")
