// Encontrar formulas LaTeX en el texto de la terminal. Sin DOM ni xterm: se prueba con node
// (tests/formulas.test.mjs). Las muestra lib/latex.ts.
//
// El `$` es comun en una terminal ($HOME, precios, $$ de bash), asi que solo cuenta lo que
// parece matematica; despues KaTeX tiene la ultima palabra (si no lo entiende, no se marca).

export interface Formula {
  /** Donde esta en el texto, con sus delimitadores: [start, end). */
  start: number;
  end: number;
  tex: string;
  display: boolean;
}

/** Un comando (\frac), una potencia, un subindice de una letra (a_i) o una sola letra. */
const mathish = (s: string) => /\\[a-zA-Z]+|\^|(?<![\w])[a-zA-Z]_[\w{]|^[a-zA-Z]$/.test(s);

// En orden: el primero que ocupa un lugar gana.
const FORMS: { re: RegExp; display: boolean; ok: (s: string) => boolean }[] = [
  { re: /\$\$([^$]+?)\$\$/g, display: true, ok: (s) => mathish(s.trim()) || /\w\s*=\s*\w/.test(s) },
  { re: /\\\[(.+?)\\\]/g, display: true, ok: mathish },
  { re: /\\\((.+?)\\\)/g, display: false, ok: mathish },
  // Claude Code se come la barra de \[ ... \]: queda [ ... ], que cuenta si tiene un comando.
  { re: /(?<=^|\s)\[([^[\]]*\\[a-zA-Z]+.*?)\](?=[\s.,;:]|$)/dg, display: true, ok: mathish },
  // Como Pandoc: pegado a los `$` por dentro, y sin un digito despues ("$5 y $6").
  { re: /(?<![\\$\w])\$(?![\s$])([^$]*?[^\s$\\])\$(?![\d$\w])/g, display: false, ok: mathish },
];

/** Repone lo que el Markdown de Claude Code saca: en una matriz, `\\` (fila nueva) llega `\`. */
export function repair(tex: string): string {
  return tex
    .replace(/\\begin\{(\w+\*?)\}([\s\S]*?)\\end\{\1\}/g, (_m, env, body) => `\\begin{${env}}${body.replace(/(?<!\\)\\(?=\s|$)/g, "\\\\")}\\end{${env}}`)
    // El espacio fino de una integral, `\,dx`, llega `,dx`.
    .replace(/(?<!\\),(?=d[a-z](?![a-zA-Z]))/g, "\\,")
    .trim();
}

export function findFormulas(text: string): Formula[] {
  const out: Formula[] = [];
  for (const f of FORMS) {
    for (const m of text.matchAll(f.re)) {
      if (!f.ok(m[1])) continue;
      // Con el flag `d` (sin delimitadores que sirvan de borde) se marca desde el corchete.
      const start = m.indices ? m.indices[1]![0] - 1 : m.index;
      const end = m.indices ? m.indices[1]![1] + 1 : m.index + m[0].length;
      if (out.some((o) => start < o.end && end > o.start)) continue;
      out.push({ start, end, tex: repair(m[1]), display: f.display });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
