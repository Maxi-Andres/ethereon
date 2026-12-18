# Dibuja astronaut.png, la hoja del astronauta de "cosmos": 24 cuadros de 32x32 (4 columnas x 6 filas),
# en el orden que dice design.json (layout.py). Pixel art hecho con codigo: las formas se sombrean con
# una luz de arriba a la izquierda en cuatro tonos y el contorno es oscuro alrededor de todo.
#   python astronaut.py
import math
import os

from PIL import Image

W = H = 32
COLS, ROWS = 4, 6
LIGHT = (-0.55, -0.7, 0.45)   # de donde viene la luz (x, y para abajo, z hacia uno)

# Rampas de color, de oscuro a claro.
SUIT = [(86, 92, 116), (150, 158, 182), (206, 212, 228), (241, 243, 249)]
PACK = [(60, 64, 82), (102, 108, 132), (140, 147, 170), (172, 179, 200)]
VISOR = [(14, 16, 34), (28, 34, 70), (52, 66, 128), (96, 120, 196)]
GOLD = [(120, 84, 30), (186, 136, 52), (232, 186, 92), (255, 226, 150)]
OUTLINE = (24, 24, 40)
ORANGE = (255, 150, 60)
RED = (255, 84, 104)
CYAN = (110, 226, 255)
GREEN = (120, 230, 150)
FLAME = [(255, 244, 190), (255, 196, 90), (255, 120, 50)]
ZZZ = (200, 208, 255)
STAR = (255, 232, 140)


def tone(ramp, n, xy=None):
    """El tono de una normal: luz difusa en 4 escalones; solo justo en el cambio de escalon, un
    tramado de 2x2 (mas, se ve sucio)."""
    l = max(0.0, sum(a * b for a, b in zip(n, LIGHT)) / math.sqrt(sum(c * c for c in LIGHT)))
    k = (0.18 + 0.82 * l) * (len(ramp) - 1)
    i = int(k)
    f = k - i
    if xy is not None and i < len(ramp) - 1 and (f > 0.62 or (0.45 < f <= 0.62 and (xy[0] + xy[1]) % 2)):
        i += 1
    return ramp[min(i, len(ramp) - 1)]


class Canvas:
    def __init__(self):
        self.px = [[None] * W for _ in range(H)]
        self.solid = [[False] * W for _ in range(H)]

    def put(self, x, y, c, solid=True):
        x, y = int(x), int(y)
        if 0 <= x < W and 0 <= y < H:
            self.px[y][x] = c
            self.solid[y][x] = self.solid[y][x] or solid

    def ellipse(self, cx, cy, rx, ry, ramp, flat=False):
        for y in range(H):
            for x in range(W):
                dx, dy = (x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry
                d = dx * dx + dy * dy
                if d <= 1:
                    self.put(x, y, ramp[-1] if flat else tone(ramp, (dx, dy, math.sqrt(max(0.0, 1 - d))), (x, y)))

    def capsule(self, x0, y0, x1, y1, r, ramp, rim=False):
        """Un tubo (brazo, pierna) de (x0, y0) a (x1, y1), sombreado como un cilindro. Rim: con un
        borde oscuro, para que se separe de lo que tiene atras."""
        ax, ay = x1 - x0, y1 - y0
        ll = ax * ax + ay * ay or 1
        for y in range(H):
            for x in range(W):
                px, py = x + 0.5 - x0, y + 0.5 - y0
                t = max(0.0, min(1.0, (px * ax + py * ay) / ll))
                dx, dy = px - ax * t, py - ay * t
                d = math.hypot(dx, dy) / r
                if d <= 1:
                    edge = rim and d > 0.78 and t > 0.25
                    self.put(x, y, ramp[0] if edge else tone(ramp, (dx / r, dy / r, math.sqrt(max(0.0, 1 - d * d))), (x, y)))

    def box(self, x0, y0, x1, y1, ramp, cut=1):
        """Una caja de esquinas cortadas, sombreada como un barril (curva a los costados)."""
        cx, hw = (x0 + x1 + 1) / 2, (x1 - x0 + 1) / 2
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                if min(x - x0, x1 - x) + min(y - y0, y1 - y) < cut:
                    continue
                nx = (x + 0.5 - cx) / hw
                ny = -0.35 if y < y0 + 2 else (0.3 if y > y1 - 2 else 0)
                self.put(x, y, tone(ramp, (nx, ny, math.sqrt(max(0.05, 1 - nx * nx))), (x, y)))

    def outline(self):
        out = [row[:] for row in self.px]
        for y in range(H):
            for x in range(W):
                if self.px[y][x] is None and any(0 <= x + dx < W and 0 <= y + dy < H and self.solid[y + dy][x + dx] for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                    out[y][x] = OUTLINE
        self.px = out

    def image(self):
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        for y in range(H):
            for x in range(W):
                if self.px[y][x] is not None:
                    img.putpixel((x, y), (*self.px[y][x], 255))
        return img


# Donde queda la mano respecto del hombro, segun la pose.
ARMS = {
    "down": (1, 7),     # al costado
    "float": (3, 5),    # un poco abierto
    "up": (4, -7),      # levantado, por afuera del casco
    "wave": (5, -7),
    "wave2": (7, -4),
    "front": (-2, 6),   # hacia adelante (escribiendo)
}


def astronaut(arms=("down", "down"), legs=(0, 0), visor=True, glint=0, flame=None, lean=0):
    c = Canvas()
    ox = 16 + lean
    # La mochila, detras: asoma a los costados del cuerpo.
    c.box(ox - 8, 13, ox + 7, 24, PACK, 2)
    # Las piernas, con sus botas.
    for side, lift in ((-1, legs[0]), (1, legs[1])):
        lx = ox + side * 3 - (1 if side > 0 else 0)
        c.capsule(lx + 0.5, 23, lx + 0.5 + side * 0.5, 27.5 - lift, 2.3, SUIT)
        for x in range(lx - 2, lx + 3):
            c.put(x, 29 - lift, SUIT[1])
            c.put(x, 30 - lift, SUIT[0])
    # El cuerpo, el panel del pecho con luces y el cinturon.
    c.box(ox - 6, 15, ox + 5, 25, SUIT, 2)
    for x in range(ox - 3, ox + 2):
        for y in range(18, 22):
            c.put(x, y, SUIT[1])
    c.put(ox - 2, 19, RED if glint % 2 else CYAN)
    c.put(ox, 19, GREEN)
    c.put(ox - 2, 20, CYAN)
    c.put(ox, 20, ORANGE if glint % 2 else RED)
    for x in range(ox - 5, ox + 5):
        c.put(x, 23, SUIT[1])
    # Los brazos desde los hombros, con guantes.
    for side, pose in ((-1, arms[0]), (1, arms[1])):
        sx = ox + side * 6.5 - 0.5
        hx, hy = ARMS[pose]
        ex, ey = sx + side * hx, 16.5 + hy
        c.capsule(sx, 16.5, ex, ey, 2.2, SUIT, rim=True)
        c.ellipse(ex, ey, 1.9, 1.9, PACK)
    # La bandera del hombro.
    c.put(ox + 3, 16, ORANGE)
    c.put(ox + 4, 16, ORANGE)
    # El casco: una esfera grande, con el aro dorado y el visor.
    c.ellipse(ox - 0.5, 9.5, 8.2, 7.8, SUIT)
    c.ellipse(ox - 0.5, 10.2, 6.6, 5.4, GOLD)
    if visor:
        # Refleja: oscuro abajo, azul arriba, con una franja de luz que se mueve.
        for y in range(H):
            for x in range(W):
                dx, dy = (x + 0.5 - (ox - 0.5)) / 5.6, (y + 0.5 - 10.4) / 4.5
                d = dx * dx + dy * dy
                if d <= 1:
                    k = 0.45 - 0.5 * dy + 0.2 * (1 - d)
                    c.put(x, y, VISOR[max(0, min(3, int(k * 3.2)))])
        gx = ox - 4 + glint % 3
        for x, y in ((gx, 8), (gx + 1, 7), (gx + 2, 7), (gx, 9)):
            c.put(x, y, (220, 240, 255))
        c.put(ox + 2, 13, VISOR[3])
    else:
        # Dormido: el visor apagado y los ojos cerrados.
        c.ellipse(ox - 0.5, 10.4, 5.6, 4.5, [VISOR[0]] * 4, flat=True)
        for x in (ox - 3, ox - 2, ox + 1, ox + 2):
            c.put(x, 11, VISOR[2])
    # La antena.
    c.put(ox + 5, 2, SUIT[2])
    c.put(ox + 5, 1, RED)
    c.outline()
    # El fuego de la mochila, sin contorno (es luz).
    if flame is not None:
        for fx in (ox - 7, ox + 5):
            h = 3 + (flame + (fx > ox)) % 2
            for i in range(h):
                c.put(fx, 25 + i, FLAME[min(2, i * 3 // h)], solid=False)
                c.put(fx + 1, 25 + i, FLAME[min(2, (i + 1) * 3 // h)], solid=False)
    return c.image()


def zzz(img, step):
    for i, (x, y) in enumerate(((25, 6), (28, 2))):
        if i > step:
            break
        for dx in range(3):
            img.putpixel((x + dx, y), (*ZZZ, 255))
            img.putpixel((x + dx, y + 2), (*ZZZ, 255))
        img.putpixel((x + 1, y + 1), (*ZZZ, 255))
    return img


def sparkle(img, x, y):
    for dx, dy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
        img.putpixel((x + dx, y + dy), (*STAR, 255))
    return img


A = astronaut
frames = [
    # 0-3 IDLE: flota, mueve los brazos y el reflejo del visor
    A(arms=("float", "float")), A(arms=("float", "float"), glint=1), A(arms=("down", "float"), glint=2), A(arms=("float", "down"), glint=1),
    # 4-7 WALK / BUSY: vuela con la mochila
    A(arms=("float", "float"), legs=(1, 0), flame=0), A(arms=("float", "float"), legs=(1, 0), flame=1),
    A(arms=("float", "float"), legs=(0, 1), flame=0), A(arms=("float", "float"), legs=(0, 1), flame=1),
    # 8-9 SLEEP
    zzz(A(visor=False), 0), zzz(A(visor=False), 1),
    # 10-11 POKE: saluda
    A(arms=("down", "wave")), A(arms=("down", "wave2")),
    # 12-15 FAIL: da vueltas (abajo)
    None, None, None, None,
    # 16-17 DONE: festeja
    sparkle(A(arms=("up", "up"), legs=(1, 1)), 3, 4), sparkle(A(arms=("up", "up"), glint=2), 28, 4),
    # 18-19 TYPE: los brazos adelante
    A(arms=("front", "front")), A(arms=("front", "float"), glint=1),
    # 20-23 DANCE: un cuadro por golpe
    A(arms=("up", "down"), legs=(1, 0), lean=-1), A(arms=("down", "up"), legs=(0, 1), lean=1), A(arms=("up", "up")), A(arms=("float", "float"), legs=(1, 1)),
]
spin = A(arms=("up", "float"))
for i in range(4):
    frames[12 + i] = spin.rotate(-90 * i, resample=Image.NEAREST, center=(W / 2, H / 2))

sheet = Image.new("RGBA", (W * COLS, H * ROWS), (0, 0, 0, 0))
for i, f in enumerate(frames):
    sheet.paste(f, ((i % COLS) * W, (i // COLS) * H))
sheet.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), "astronaut.png"))
print("astronaut.png", sheet.size)
