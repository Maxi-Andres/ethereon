// La terminal predeterminada (Settings → Terminal): la primera fila de New tab y la que abren "New
// local terminal", el atajo global y el arranque. Es "etherm" o la id de una shell local (en la
// terminal de Ethereon). Vacio = automatica.

export const ETHERM = "etherm";

/** La que se abre: la elegida (`want`). Automatica, o si la elegida ya no esta instalada: Etherm si
 *  esta (salvo que antes se haya elegido no usarla, `engine` "ethereon"); si no, la primera shell.
 *  `null`: no hay ninguna. */
export function pickDefault(shells: string[], etherm: boolean, want: string, engine: "" | "ethereon" | "etherm" = ""): string | null {
  if (want === ETHERM ? etherm : shells.includes(want)) return want;
  if (etherm && engine !== "ethereon") return ETHERM;
  return shells[0] ?? null;
}

/** Las filas de esta PC en New tab, con la predeterminada primera. */
export function localRows(shells: string[], etherm: boolean, def: string | null): string[] {
  const rows = [...(etherm ? [ETHERM] : []), ...shells];
  return def !== null && rows.includes(def) ? [def, ...rows.filter((r) => r !== def)] : rows;
}
