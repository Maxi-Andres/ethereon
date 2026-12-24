// node --test apps/ethereon/tests/formulas.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { findFormulas } from "../src/lib/formulas.ts";

const tex = (s) => findFormulas(s).map((f) => f.tex);

test("encuentra formulas", () => {
  assert.deepEqual(tex("● Inline $E = mc^2$ and $a_i + b_i$ end."), ["E = mc^2", "a_i + b_i"]);
  assert.deepEqual(tex(String.raw`  $$\frac{a}{b}$$`), [String.raw`\frac{a}{b}`]);
  assert.deepEqual(tex(String.raw`ver \(x^2\) y \[\sqrt{x}\]`), [String.raw`x^2`, String.raw`\sqrt{x}`].sort((a) => (a === "x^2" ? -1 : 1)));
  assert.deepEqual(tex("cuesta $5 y vale $x^2$"), ["x^2"]);
});

test("repone lo que saca el Markdown de Claude Code", () => {
  assert.deepEqual(tex(String.raw`$$\begin{pmatrix} a & b \ c & d \end{pmatrix}$$`), [String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}`]);
  assert.deepEqual(tex(String.raw`$$\begin{pmatrix} a \\ b \end{pmatrix}$$`), [String.raw`\begin{pmatrix} a \\ b \end{pmatrix}`]);
  assert.deepEqual(tex(String.raw`$$\int e^{-x^2},dx$$`), [String.raw`\int e^{-x^2}\,dx`]);
  const s = String.raw`  [\sum_{n=1}^{\infty} \frac{1}{n^2}]`;
  assert.deepEqual(findFormulas(s).map((f) => s.slice(f.start, f.end)), [s.trim()]);
  assert.deepEqual(tex(String.raw`(x_1 * x_2) and [\frac{1}{n^2}]`), [String.raw`\frac{1}{n^2}`]);
});

test("lo de todos los dias en una terminal no es una formula", () => {
  for (const s of ["echo $HOME and $PATH", "sale $5 y $6", "kill $$ ; echo $$", "$env:TEMP; $x = 3", "echo $HOME/$USER", "[INFO] listo", "PS C:\\Users\\Max> ls [a-z]"]) assert.deepEqual(tex(s), [], s);
});
