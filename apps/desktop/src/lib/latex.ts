// Formulas LaTeX en la terminal: las que se ven ($...$, $$...$$, \[...\]) quedan marcadas, y al
// pasar el mouse por una aparece dibujada en una tarjeta. El texto de la terminal no cambia.
//
// La marca es una capa propia encima de las letras y no una decoracion de xterm: xterm no las
// muestra en la pantalla alternativa, que es la que usa Claude Code. La tarjeta es un proveedor de links
// de xterm, que sabe que hay bajo el mouse aunque el programa se quede con el.
import type { IBufferCellPosition, IDisposable, ILink, Terminal } from "@xterm/xterm";
import { findFormulas, type Formula } from "./formulas";
import { addOverlay } from "./overlay";

/** Cuantas filas para arriba y para abajo se buscan las puntas de una formula cortada. */
const REACH = 12;

// KaTeX se carga con la primera formula, no al abrir Ethereon.
let loading: Promise<typeof import("katex").default> | undefined;
const katex = () => (loading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([m]) => m.default));

/** Lo ya dibujado (null: KaTeX no lo entiende, no es una formula). */
const drawn = new Map<string, string | null>();
function draw(k: Awaited<ReturnType<typeof katex>>, f: Formula): string | null {
  const id = `${f.display}${f.tex}`;
  let html = drawn.get(id);
  if (html === undefined) {
    try {
      html = k.renderToString(f.tex, { displayMode: f.display, throwOnError: true, strict: "ignore", output: "html" });
    } catch {
      html = null;
    }
    if (drawn.size > 500) drawn.clear();
    drawn.set(id, html);
  }
  return html;
}

/** El parrafo que contiene la fila `y` (desde 0): las filas seguidas sin una vacia en medio, y
 *  en que celda (desde 1, como los links de xterm) esta cada caracter. */
function paragraph(term: Terminal, y: number) {
  const buf = term.buffer.active;
  const row = (i: number) => buf.getLine(i);
  const full = (i: number) => !!row(i)?.translateToString(true).trim();
  if (!full(y)) return null;
  let top = y;
  let end = y;
  while (top > 0 && y - top < REACH && full(top - 1)) top--;
  while (end - y < REACH && full(end + 1)) end++;
  let text = "";
  const at: IBufferCellPosition[] = [];
  for (let i = top; i <= end; i++) {
    const line = row(i)!;
    // Cortada por xterm sigue pegada; cortada por el programa, donde habia un espacio.
    if (i > top && !line.isWrapped) {
      text += " ";
      at.push({ x: 1, y: i + 1 });
    }
    const len = line.translateToString(true).length;
    for (let x = 0, n = 0; x < line.length && n < len; x++) {
      const c = line.getCell(x)!;
      if (c.getWidth() === 0) continue;
      const s = c.getChars() || " ";
      n += s.length;
      for (let k = 0; k < s.length; k++) at.push({ x: x + 1, y: i + 1 });
      text += s;
    }
  }
  return { text, at, end };
}

let card: HTMLElement | null = null;
let unfloat: (() => void) | null = null;
function hide() {
  card?.remove();
  card = null;
  unfloat?.();
  unfloat = null;
}

function show(html: string, e: MouseEvent) {
  hide();
  card = document.createElement("div");
  card.className = "tex-card";
  card.innerHTML = html; // de KaTeX, que escapa el texto (y sin `trust` no arma links)
  document.body.appendChild(card);
  // Arriba del mouse; abajo si no entra. Siempre dentro de la ventana.
  const { offsetWidth: w, offsetHeight: h } = card;
  const top = e.clientY - h - 16 < 6 ? e.clientY + 20 : e.clientY - h - 16;
  card.style.left = `${Math.max(6, Math.min(e.clientX - w / 2, innerWidth - w - 6))}px`;
  card.style.top = `${Math.max(6, Math.min(top, innerHeight - h - 6))}px`;
  unfloat = addOverlay(card);
}

/** Marca las formulas que se ven. Se rehace en cada dibujo de xterm (a lo sumo una vez por
 *  cuadro), pero solo toca el DOM si cambio algo. */
function watchMarks(term: Terminal): IDisposable {
  const screen = term.element!.querySelector<HTMLElement>(".xterm-screen")!;
  const layer = document.createElement("div");
  layer.className = "tex-marks";
  layer.setAttribute("aria-hidden", "true");
  screen.appendChild(layer);
  let frame = 0;
  let last = "";
  let gone = false;

  function update() {
    frame = 0;
    if (gone) return;
    const buf = term.buffer.active;
    const top = buf.viewportY;
    const bottom = top + term.rows - 1;
    const found = new Map<string, { f: Formula; from: IBufferCellPosition; to: IBufferCellPosition }>();
    for (let y = top; y <= bottom; y++) {
      const p = paragraph(term, y);
      if (!p) continue;
      y = p.end;
      if (!/[$\\]/.test(p.text)) continue;
      for (const f of findFormulas(p.text)) {
        const from = p.at[f.start];
        found.set(`${from.x},${from.y}`, { f, from, to: p.at[f.end - 1] });
      }
    }
    if (!found.size) return paint([]);
    katex().then(
      (k) => {
        // Mientras cargaba KaTeX la pantalla pudo cambiar: ese dibujo ya pidio otra vuelta.
        if (gone || frame) return;
        const marks: Mark[] = [];
        for (const { f, from, to } of found.values()) {
          if (draw(k, f) === null) continue;
          for (let y = from.y; y <= to.y; y++) {
            const row = y - 1 - top;
            const line = buf.getLine(y - 1);
            if (row < 0 || row >= term.rows || !line) continue;
            const text = line.translateToString(true);
            const x = y === from.y ? from.x - 1 : text.length - text.trimStart().length;
            const end = y === to.y ? to.x : text.length;
            // La etiqueta va despues del final, si ahi no hay nada escrito.
            const tag = y === to.y && end + 4 <= term.cols && !line.translateToString(false, end, end + 4).trim();
            if (end > x) marks.push({ x, row, width: end - x, tag });
          }
        }
        paint(marks);
      },
      () => {},
    );
  }

  function paint(marks: Mark[]) {
    const w = screen.clientWidth / term.cols;
    const h = screen.clientHeight / term.rows;
    const now = marks.length ? JSON.stringify([w, h, marks]) : "";
    if (now === last) return;
    last = now;
    layer.replaceChildren(
      ...marks.map((m) => {
        const d = document.createElement("div");
        d.style.cssText = `left:${m.x * w}px;top:${m.row * h}px;width:${m.width * w}px;height:${h}px`;
        if (m.tag) d.className = "tag";
        return d;
      }),
    );
  }

  const ask = () => (frame ||= requestAnimationFrame(update));
  const subs = [term.onRender(ask), term.onScroll(ask), term.onResize(ask)];
  return {
    dispose() {
      gone = true;
      cancelAnimationFrame(frame);
      subs.forEach((s) => s.dispose());
      layer.remove();
    },
  };
}

interface Mark {
  x: number;
  row: number;
  width: number;
  /** Con la etiqueta "ƒx" al final. */
  tag: boolean;
}

/** Con la terminal ya abierta (`term.open`). */
export function watchLatex(term: Terminal): IDisposable {
  const marks = watchMarks(term);
  const links = term.registerLinkProvider({
    provideLinks(y, done) {
      const p = paragraph(term, y - 1);
      const found = p ? findFormulas(p.text).filter((f) => p.at[f.start].y <= y && p.at[f.end - 1].y >= y) : [];
      if (!p || !found.length) return done(undefined);
      katex().then(
        (k) => {
          const links: ILink[] = [];
          for (const f of found) {
            const html = draw(k, f);
            if (html === null) continue; // no era una formula, o llego incompleta
            links.push({
              range: { start: p.at[f.start], end: p.at[f.end - 1] },
              text: f.tex,
              decorations: { underline: false, pointerCursor: false },
              activate: () => {},
              hover: (e) => show(html, e),
              leave: hide,
              dispose: hide,
            });
          }
          done(links.length ? links : undefined);
        },
        () => done(undefined),
      );
    },
  });
  return {
    dispose() {
      marks.dispose();
      links.dispose();
      hide();
    },
  };
}
