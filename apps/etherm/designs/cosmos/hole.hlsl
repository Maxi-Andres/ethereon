// Gargantua sobre la terminal, como el de Martin pero con los colores del tema: un agujero negro de
// verdad (la luz se curva: el disco de atras se ve arriba y abajo de la sombra) calculado en cada
// cuadro y dibujado con puntos finos, en el lugar que el splash le guarda (`Anchor`: una imagen con
// "anchor": true). Como es un overlay:
// - ocupa lo que mida ese lugar (el splash se vuelve a armar si cambia la ventana) y siempre es redondo;
// - la camara sube y baja despacio (el disco se ve mas de canto o mas de arriba) y el disco gira;
// - un polvo gira alrededor; cuando das Enter se lo traga, y despues vuelve de a poco;
// - lo que escribis se va: cada letra sale volando, entra al disco, da vueltas y cae, y el disco se
//   calienta (brilla mas) mientras come; quieto, se enfria;
// - la letra que pase cerca se dobla, como la luz.
//
// `update` sigue un rayo de luz por cada punto (uno por hilo) y deja su color en Next; `overlay` dibuja
// los puntos, la sombra y las letras que caen.
#ifndef INCL
#define INCL float3(84, 4.5, 26)  // grados desde arriba (90: de canto), cuanto cambia, segundos de una vuelta
#endif
#ifndef DISK
#define DISK float2(2.4, 13.5)      // radios del disco (el horizonte mide 1): adentro y afuera
#endif
#ifndef DIST
#define DIST 34                 // donde esta la camara
#endif
#ifndef SPAN
#define SPAN float2(11.6, 7.2)  // lo que tiene que entrar en el lugar: medio ancho, medio alto
#endif
#ifndef SPIN
#define SPIN 0.05               // vueltas por segundo del borde de adentro (afuera, mas lento: Kepler)
#endif
#ifndef GAIN
#define GAIN 1.65               // cuanto brilla el disco
#endif
#ifndef BEAM
#define BEAM 0.3                // cuanto mas brilla el lado que viene hacia vos
#endif
#ifndef DUST
#define DUST 1.0                // cuanto polvo hay
#endif
#ifndef WOBBLE
#define WOBBLE float2(0.6, 0.01) // grados que se inclina, cuanto flota (parte del alto)
#endif
#ifndef STARS
#define STARS 0.0010            // que parte de los puntos del cielo es una estrella
#endif
#ifndef EAT
#define EAT 1                   // 1: lo que escribis cae al agujero, y Enter se traga el polvo
#endif
#ifndef DOT
#define DOT 3                   // pixeles entre puntos (a 96 dpi): los mismos con cualquier tamaño de letra
#endif
#ifndef STEPS
#define STEPS 200               // pasos de cada rayo, como mucho
#endif
// Los colores: los del tema. De lo mas tenue a lo que mas brilla, y el polvo.
#ifndef DIM
#define DIM lerp(Bg.rgb, Accent.rgb, 0.5)
#endif
#ifndef MID
#define MID Accent.rgb
#endif
#ifndef HOT
#define HOT lerp(Accent.rgb, 1, 0.38)
#endif
#ifndef WHITE
#define WHITE lerp(Accent.rgb, 1, 0.72)
#endif
#ifndef HAZE
#define HAZE lerp(Bg.rgb, lerp(Fg.rgb, Accent.rgb, 0.35), 0.5)
#endif
#ifndef SHADOW
#define SHADOW float4(Bg.rgb * 0.3, 0.96)
#endif

static const float TAU = 6.2831853;
// Next: [0] el cursor de antes, [1] la caja de las letras que caen, [2] calor y cuando se trago el
// polvo, [8..) las letras, [32..) su dibujo, [2048..) un punto cada uno (GW x GH como mucho).
static const uint NP = 24, PBASE = 8, GBASE = 32, GLW = 12, GLH = 24, DBASE = 2048, GW = 1024, GH = 640;
static const float LIFE = 9.0, FLY = 1.2, R0 = 22.0, SWALLOW = 2.5, REGROW = 40.0;

// --- Donde va ---

struct Lay {
    float2 o;      // donde empiezan los puntos (en un pixel justo)
    float2 pitch;  // pixeles entre puntos (enteros: todos los puntos iguales)
    uint2 n;       // puntos
    float2 c;      // el centro del agujero en la pantalla
    float f;       // pixeles por unidad (de la tangente del angulo)
    float rs;      // radio de la sombra en pixeles
    float incl;    // de donde lo mira la camara
    float flat;    // que tan chata se ve una orbita
    float roll;
};

Lay lay() {
    Lay l;
    // Fijos en pixeles, no en partes de la celda: con el zoom de la letra no cambia la resolucion, y
    // al ser enteros no quedan puntos de 2 y de 3 pixeles mezclados.
    float2 p = max(2, round(DOT * Scale));
    l.o = floor(Anchor.xy);
    // Si el lugar no entra en GW x GH puntos (una pantalla enorme), un pixel mas de distancia, no el doble.
    l.pitch = max(p, max(ceil(Anchor.z / GW), ceil(Anchor.w / GH)));
    l.n = uint2(ceil(Anchor.zw / l.pitch));
    l.f = min(Anchor.z * 0.5 / (SPAN.x / DIST), Anchor.w * 0.5 / (SPAN.y / DIST));
    l.c = Anchor.xy + Anchor.zw * 0.5 + float2(0, Anchor.w * WOBBLE.y * sin(Time * 0.45));
    l.incl = radians(INCL.x + INCL.y * sin(Time * TAU / INCL.z - 1.3) + 1.2 * sin(Time * 0.53));
    l.flat = max(abs(cos(l.incl)), 0.06);
    // La sombra de un agujero sin giro: 3 raiz de 3 / 2 radios del horizonte, vista desde DIST.
    l.rs = tan(asin(2.598 / DIST)) * l.f;
    l.roll = radians(WOBBLE.x) * sin(Time * 0.17);
    return l;
}

float2 rot(float2 v, float a) { float s = sin(a), c = cos(a); return float2(c * v.x - s * v.y, s * v.x + c * v.y); }

float3 ramp(float v) {
    float3 c = lerp(DIM, MID, smoothstep(0.0, 0.35, v));
    c = lerp(c, HOT, smoothstep(0.35, 0.7, v));
    return lerp(c, WHITE, smoothstep(0.7, 1.0, v));
}

float hash3(float3 p) { int3 i = int3(floor(p)); return hash1(asuint(i.x) * 0x9E3779B9U ^ hashu(asuint(i.y) ^ hashu(asuint(i.z) + 0x632BE5ABU))); }
float noise3(float3 p) {
    float3 i = floor(p), f = p - i;
    f = f * f * (3 - 2 * f);
    float a = lerp(lerp(hash3(i), hash3(i + float3(1, 0, 0)), f.x), lerp(hash3(i + float3(0, 1, 0)), hash3(i + float3(1, 1, 0)), f.x), f.y);
    float b = lerp(lerp(hash3(i + float3(0, 0, 1)), hash3(i + float3(1, 0, 1)), f.x), lerp(hash3(i + float3(0, 1, 1)), hash3(i + 1), f.x), f.y);
    return lerp(a, b, f.z);
}

// Calor (0..1), cuanto polvo queda (0..1) y cuanto se lo esta tragando (0..1).
float3 mood(float4 st) {
    float heat = saturate(st.x);
    float dust = 1, pull = 0;
    if (st.y > 0) {
        float age = Time - st.y;
        if (age < SWALLOW) { pull = ease(age / SWALLOW); dust = 1 - pull * pull; }
        else dust = ease((age - SWALLOW) / REGROW);
    }
    return float3(heat, dust, pull);
}

// El disco en `q` (sobre su plano, a `r` del centro), visto por un rayo que va hacia `v`: cuanto tapa
// y cuanta luz da.
float2 disk(float3 q, float r, float3 v) {
    float inner = smoothstep(DISK.x * 0.97, DISK.x * 1.12, r);
    float outer = 1 - smoothstep(DISK.y * 0.45, DISK.y * 0.85, r);
    if (inner * outer <= 0) return 0;
    // Anillos finos con huecos oscuros entre ellos, y algo de vetas a lo largo que giran (mas rapido
    // adentro).
    float rings = noise(float2(r * 4.3, 1.7)) * 0.55 + noise(float2(r * 11.0, 4.1)) * 0.3 + noise(float2(r * 23.0, 8.3)) * 0.15;
    rings = smoothstep(0.28, 0.72, rings);
    float a = atan2(q.z, q.x) + Time * SPIN * TAU * pow(DISK.x / r, 1.5);
    float2 cs = float2(cos(a), sin(a));
    float streak = fbm(float2(r * 1.3, 0) + cs * 1.4 + 3.3);
    float cover = inner * outer * saturate(0.55 + 0.8 * rings * (0.6 + 0.6 * streak));
    // Mas caliente adentro; el lado que viene hacia la camara brilla mas.
    float3 t = normalize(float3(-q.z, 0, q.x));
    float beam = 1 + BEAM * dot(t, -normalize(v));
    float light = pow(DISK.x / r, 0.75) * beam * (0.55 + 0.6 * rings);
    return float2(cover, light);
}

// El polvo en `x` (que gira alrededor, mas rapido adentro, y se va hacia el centro si se lo traga).
float dust_at(float3 x, float r, float3 m) {
    float env = smoothstep(3.0, 5.0, r) * (1 - smoothstep(8.0, 14.0, r)) * exp(-pow(x.y / (2.2 + 0.45 * r), 2));
    if (env < 0.01) return 0;
    float a = Time * 0.035 * TAU * pow(5.0 / r, 1.2) + m.z * m.z * 5.0 * (6.0 / r);
    float2 xz = rot(x.xz, a) * (1 + 1.8 * m.z);
    float3 p = float3(xz.x, x.y, xz.y) * 0.7;
    float n = noise3(p) * 0.55 + noise3(p * 2.1 + 7.3) * 0.3 + noise3(p * 4.7 + 1.1) * 0.15;
    return saturate((n - 0.54) * 8.0) * env * m.y;
}

// El color de un punto (`px`, su centro en la pantalla) y cuanta luz tiene (0..1).
float4 dot_at(float2 px, Lay l, float2 id, float3 m) {
    float2 s = rot(px - l.c, -l.roll) / l.f;
    float ci = cos(l.incl), si = sin(l.incl);
    float3 cam = DIST * float3(0, ci, -si);
    float3 fw = float3(0, -ci, si), rt = float3(1, 0, 0), up = float3(0, si, ci);
    float3 v = normalize(fw + s.x * rt - s.y * up);
    float lit = 0, glow = 0, dust = 0, T = 1;
    bool caught = false;
    // Hasta la esfera de R0 en linea recta; de ahi, la luz se curva.
    float b = dot(cam, v), c = dot(cam, cam) - R0 * R0, disc = b * b - c;
    if (disc > 0) {
        float3 p = cam + v * (-b - sqrt(disc));
        float3 hv = cross(p, v);
        float h2 = dot(hv, hv);
        [loop] for (int i = 0; i < STEPS; i++) {
            float r2 = dot(p, p), r = sqrt(r2);
            if (r < 1.0) { caught = true; break; }
            if (r > R0 + 0.5 && dot(p, v) > 0) break;
            float dt = clamp(0.07 * r, 0.025, 1.0);
            v += -1.5 * h2 * p / (r2 * r2 * r) * dt;
            float3 np = p + v * dt;
            if (p.y * np.y <= 0 && p.y != np.y) {
                float3 q = lerp(p, np, p.y / (p.y - np.y));
                float rq = length(q.xz);
                float2 d = disk(q, rq, v);
                lit += T * d.x * d.y;
                T *= 1 - d.x * 0.92;
            }
            // El disco tiene algo de grosor: un brillo suave alrededor de su plano (los tonos medios).
            float nr = length(np);
            if (nr > DISK.x * 0.9 && nr < DISK.y) {
                float hh = 0.08 + 0.04 * nr;
                float g = exp(-pow(np.y / hh, 2)) * pow(DISK.x / nr, 1.1) * (1 - smoothstep(DISK.y * 0.4, DISK.y * 0.9, nr));
                glow += T * g * dt;
            }
            if (DUST > 0 && m.y > 0.001 && r > 3.0 && r < 17.0) {
                float k = dust_at(np, length(np), m) * dt * 0.045 * DUST;
                dust += T * k;
                T *= 1 - min(k * 0.5, 0.5);
            }
            p = np;
            if (T < 0.03) break;
        }
    }
    if (caught) dust = 0;
    lit += 0.35 * (1 - exp(-glow * 0.6));
    lit = saturate(lit * GAIN * (0.9 + 0.3 * m.x));
    dust = saturate((dust - 0.035) * 1.6);
    // El polvo va con alfa negativo: se dibuja con puntos sueltos al azar, no con la trama del disco.
    float4 o = lit >= dust * 0.9 ? float4(ramp(lit), lit) : float4(HAZE, -dust);
    // Estrellas, que titilan.
    float h = hash2(id + 0.37);
    if (abs(o.a) < 0.08 && !caught && h > 1 - STARS) {
        float tw = 0.55 + 0.45 * sin(Time * (0.6 + 2 * hash2(id + 5)) + h * 60);
        o = float4(lerp(Fg.rgb, 1, 0.3), 0.6 * tw);
    }
    return o;
}

// --- Las letras que caen ---

// Donde esta la letra `s` (x, y de su celda, cuando nacio, al azar): posicion, tamaño, cuanto se ve,
// y de que lado del agujero (1: adelante).
float4 fall(float4 s, Lay l, out float2 pos) {
    float age = Time - s.z;
    pos = 0;
    if (s.z <= 0 || age < 0 || age > LIFE || Anchor.z <= 0) return 0;
    float2 from = s.xy + Cell * 0.5;
    float flat = l.flat;
    float a0 = l.rs * (2.6 + s.w * 0.8);
    float2 rel = from - l.c;
    float phi0 = atan2(rel.y / flat, rel.x);
    float2 entry = l.c + float2(cos(phi0), sin(phi0) * flat) * a0;
    if (age < FLY) {
        float u = ease(age / FLY);
        float2 mid = lerp(from, entry, 0.5) + float2(0, -l.rs * (0.6 + s.w));
        pos = lerp(lerp(from, mid, u), lerp(mid, entry, u), u);
        return float4(lerp(1, 0.8, u), 1, 1, 0);
    }
    float q = saturate((age - FLY) / (LIFE - FLY));
    float a = lerp(a0, l.rs * 1.04, pow(q, 0.8));
    float phi = phi0 - (age - FLY) * (1.1 + 3 * q * q);
    pos = l.c + float2(cos(phi), sin(phi) * flat) * a;
    bool back = sin(phi) < 0;
    float seen = 1 - smoothstep(0.82, 1, q);
    if (back && length(pos - l.c) < l.rs * 1.02) seen = 0;
    return float4(lerp(0.8, 0.35, q), seen, back ? 0 : 1, q);
}

// --- Cada cuadro ---

[numthreads(8, 8, 1)] void update(uint3 id : SV_DispatchThreadID) {
    Lay l = lay();
    if (all(id.xy == 0)) {
        float4 st = Next[2];
        st.x *= exp(-Delta / 7.0);
        // Letras nuevas: el cursor avanzo de a una celda en la misma fila, recien apretada una tecla.
        float4 was = Next[0];
        float2 step = Cursor.xy - was.xy;
        if (EAT && Anchor.z > 0 && was.w > 0 && abs(step.y) < 1 && step.x > Cell.x * 0.5 && step.x < Cell.x * 6.5 && KeyTime < 0.5) {
            uint n = min(uint(round(step.x / Cell.x)), 6);
            uint slot = uint(was.z);
            for (uint k = 0; k < n; k++) {
                float2 at = float2(was.x + k * Cell.x, was.y);
                Next[PBASE + slot] = float4(at, Time - k * 0.06, hash1(Frame * 7 + k));
                // Su dibujo, como quedo en la pantalla.
                for (uint g = 0; g < GLW * GLH / 4; g++) {
                    float4 c;
                    [unroll] for (uint j = 0; j < 4; j++) {
                        uint t = g * 4 + j;
                        c[j] = ink(at + (float2(t % GLW, t / GLW) + 0.5) / float2(GLW, GLH) * Cell);
                    }
                    Next[GBASE + slot * (GLW * GLH / 4) + g] = c;
                }
                slot = (slot + 1) % NP;
            }
            was.z = slot;
            st.x = min(1, st.x + 0.09 * n);
        }
        // Enter: empezo un comando (oh-my-posh lo avisa) o el cursor bajo de linea recien apretada
        // una tecla. Se traga el polvo (si no se lo esta tragando ya).
        bool enter = (Shell.x > 0.5 && Shell.y < 0.25) || (was.w > 0 && step.y > Cell.y * 0.5 && KeyTime < 0.4);
        if (EAT && enter && Anchor.z > 0 && (st.y <= 0 || Time - st.y > SWALLOW + 1)) st.y = Time;
        Next[0] = float4(Cursor.xy, was.z, 1);
        Next[2] = st;
        // La caja de las que estan volando, para que el resto de la pantalla no las busque.
        float4 box = float4(1e9, 1e9, -1e9, -1e9);
        for (uint i = 0; i < NP; i++) {
            float2 pos;
            float4 f = fall(Next[PBASE + i], l, pos);
            if (f.y > 0) box = float4(min(box.xy, pos), max(box.zw, pos));
        }
        Next[1] = box + float4(-Cell, Cell) * 1.2;
    }
    if (Anchor.z <= 0 || any(id.xy >= l.n)) return;
    float2 px = l.o + (id.xy + 0.5) * l.pitch;
    if (px.y < -l.pitch.y || px.y > Size.y + l.pitch.y) return;
    Next[DBASE + id.y * GW + id.x] = dot_at(px, l, float2(id.xy), mood(Next[2]));
}

// --- Cada pixel ---

float4 overlay(float2 px) {
    float4 box = State[1];
    bool flying = all(px >= box.xy) && all(px <= box.zw);
    bool inside = Anchor.z > 0 && all(px >= Anchor.xy) && all(px < Anchor.xy + Anchor.zw);
    if (!inside && !flying) return term(px);
    Lay l = lay();
    float2 off = px - l.c;
    float d = length(off);
    // La lente: cerca de la sombra lo de atras (las letras) se ve corrido hacia afuera.
    float2 bend = d > l.rs && d < l.rs * 4 ? -off / d * (l.rs * l.rs / d) * 0.9 * (1 - smoothstep(l.rs * 2.5, l.rs * 4, d)) : 0;
    float4 under = term(px + bend);
    float4 o = under;
    if (inside) {
        // La sombra: negra y redonda.
        float edge = 1 - smoothstep(l.rs - 1, l.rs + 1, d);
        float4 hole = float4(SHADOW.rgb, SHADOW.a * edge);
        // El punto de este pixel: prendido si brilla mas que su umbral (cuantos se prenden dice cuanta
        // luz hay), con el color de lo que brilla.
        uint2 k = uint2(max(px - l.o, 0) / l.pitch);
        if (all(k < l.n)) {
            float4 s = State[DBASE + k.y * GW + k.x];
            // Un cuadradito con un pixel libre a la derecha y abajo: todos iguales.
            float2 f = fmod(floor(px - l.o), l.pitch);
            float shape = all(f < l.pitch - 1) ? 1 : 0;
            float a = abs(s.a);
            float t = s.a < 0 ? hash2(float2(k) + 0.71) : bayer(float2(k)) * 0.94 + 0.03;
            float lit = pow(saturate(a), 0.8) > t ? 1 : 0;
            float3 col = s.rgb * (0.65 + 0.35 * saturate(a * 1.4));
            hole = over(float4(col, lit * shape), float4(hole.rgb * hole.a, hole.a));
            hole.rgb = hole.a > 0 ? hole.rgb / hole.a : 0;
        }
        // Lo escrito siempre se lee (con su borde libre), y la sombra se lo traga.
        float near = ink(px + bend);
        float r = max(1, round(1.5 * Scale));
        [unroll] for (int y = -1; y <= 1; y++) [unroll] for (int x = -1; x <= 1; x++) near = max(near, ink(px + bend + float2(x, y) * r));
        float swallow = 1 - smoothstep(l.rs * 0.95, l.rs * 1.3, d);
        hole.a *= max(1 - near, swallow);
        o = over(hole, under);
    }
    if (flying) {
        [loop] for (uint i = 0; i < NP; i++) {
            float4 s = State[PBASE + i];
            float2 pos;
            float4 f = fall(s, l, pos);
            if (f.y <= 0) continue;
            float2 q = rot(px - pos, -(Time - s.z) * (0.8 + s.w)) / f.x;
            float2 uv = q / Cell + 0.5;
            if (any(uv < 0) || any(uv >= 1)) continue;
            uint2 g = uint2(uv * float2(GLW, GLH));
            uint t = g.y * GLW + g.x;
            float cover = State[GBASE + i * (GLW * GLH / 4) + t / 4][t % 4];
            // Se calienta al caer: del color del texto al de lo que mas brilla del disco.
            float3 col = lerp(Fg.rgb, f.w > 0.5 ? HOT : WHITE, saturate(f.w * 1.6));
            o = over(float4(col, cover * f.y), o);
        }
    }
    return o;
}
