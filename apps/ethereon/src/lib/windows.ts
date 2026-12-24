// Pestañas entre ventanas: sacar una terminal a su propia ventana, pasarla a otra o volverla
// a la principal. Las sesiones no se cortan: la ventana que la tenia la suelta
// (term_detach) y la nueva la toma (term_attach) con lo ultimo que se vio.
//
// Cada ventana tiene una bandeja de pestañas en el backend: se dejan ahi (term_window_give o
// al crear la ventana) y la ventana las toma al abrirse o cuando le avisan ("take-tabs").
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { claimPanes } from "./adopt";
import { api, type EthermAlive } from "./api";
import { app, closeTerminal, leaving, newKey, okToCloseWindow, okToStopAll, toast, type TermTab, type View } from "./state.svelte";
import { drop, remap, type Tile } from "./tiles.svelte";
import { sizeOf, textOf } from "./live";

/** Lo que viaja de una ventana a otra. */
interface Moved {
  title: string;
  named?: boolean;
  tag?: string;
  host: string;
  local?: string;
  cwd?: string;
  /** Pestaña de Etherm, y su panel (que se muda con ella a la otra ventana). */
  engine?: "etherm";
  ethermSettings?: boolean;
  eid?: number;
  sftp?: boolean;
  approvals?: boolean;
  locked?: boolean;
  collapsed?: boolean;
  /** Resaltado propio, y en un grupo los colores para sus terminales (ver TermTab). */
  highlight?: boolean;
  scheme?: string | null;
  /** Al volver a abrirse: lo que mostraba la terminal, y si era la pestaña activa. */
  replay?: string;
  /** La sesion de Claude Code que corria ahi (ver `resume` en TermTab). */
  claude?: string;
  current?: boolean;
  attach?: number;
  size?: { cols: number; rows: number };
  members?: Moved[];
  active?: number;
  /** Mosaico: el arbol con el indice de cada miembro en vez de su clave. */
  layout?: Tile;
  focus?: number;
}

const pack = (t: TermTab): Moved => ({
  title: t.title,
  named: t.named,
  tag: t.tag,
  host: t.host,
  local: t.local,
  cwd: t.cwd,
  engine: t.engine,
  ethermSettings: t.ethermSettings,
  eid: t.engine ? t.eid : undefined,
  sftp: t.sftp,
  approvals: t.approvals,
  locked: t.locked,
  collapsed: t.collapsed,
  highlight: t.highlight,
  scheme: t.scheme,
  attach: t.sftp || t.approvals || t.engine ? undefined : t.sid,
  size: t.sftp || t.approvals || t.members || t.engine ? undefined : sizeOf(t.key),
  members: t.members?.map(pack),
  active: t.members ? Math.max(0, t.members.findIndex((m) => m.key === t.activeMember)) : undefined,
  layout: t.layout && t.members ? remap(t.layout, (k) => t.members!.findIndex((m) => m.key === k)) : undefined,
  focus: t.layout && t.members ? Math.max(0, t.members.findIndex((m) => m.key === t.focus)) : undefined,
});

function unpack(m: Moved): TermTab {
  const members = m.members?.map(unpack);
  return {
    key: newKey(),
    host: m.host,
    local: m.local,
    cwd: m.cwd,
    engine: m.engine,
    ethermSettings: m.ethermSettings,
    eid: m.eid,
    sftp: m.sftp,
    approvals: m.approvals,
    locked: m.locked,
    collapsed: m.collapsed,
    highlight: m.highlight,
    scheme: m.scheme,
    replay: m.replay,
    resume: m.claude,
    title: m.title,
    named: m.named,
    tag: m.tag,
    alive: true,
    attach: m.attach,
    size: m.size,
    members,
    activeMember: members ? members[m.active ?? 0]?.key : undefined,
    layout: m.layout && members ? remap(m.layout, (i) => members[i]?.key ?? i) : undefined,
    focus: m.layout && members ? members[m.focus ?? 0]?.key : undefined,
  };
}

/** Suelta las sesiones de la pestaña (y de sus miembros) para que otra ventana las tome. */
async function release(t: TermTab) {
  for (const m of t.members ?? [t]) {
    m.moving = true;
    if (!m.sftp && m.sid) {
      leaving.add(m.sid);
      await api.termDetach(m.sid).catch(() => {});
    }
  }
  t.moving = true;
}

export const currentLabel = () => getCurrentWindow().label;

/** Las otras ventanas a las que se puede mandar una pestaña. */
export async function otherWindows(): Promise<{ label: string; name: string }[]> {
  const all = await invoke<string[]>("term_windows").catch(() => [] as string[]);
  return all
    .filter((l) => l !== currentLabel())
    .map((l) => ({ label: l, name: l === "main" ? "Main window" : `Window ${l.replace("term-", "")}` }));
}

/** La otra ventana de Ethereon bajo el cursor, si hay (para soltar ahi una pestaña). */
export async function windowAtCursor(): Promise<{ label: string; name: string } | null> {
  const label = await invoke<string | null>("window_at", { except: currentLabel() }).catch(() => null);
  return label ? { label, name: label === "main" ? "the main window" : `window ${label.replace("term-", "")}` } : null;
}

/** Manda una pestaña a una ventana nueva (en `at`, coordenadas de pantalla) o a otra. */
export async function moveTab(key: number, target: "new" | string, at?: { x: number; y: number }) {
  const t = app.terms.find((x) => x.key === key);
  if (!t) return;
  const tabs = [pack(t)];
  await release(t);
  // Primero se entrega y despues se saca de aca: si era la ultima pestaña de una ventana de
  // terminales, la ventana se cierra al sacarla.
  // Los paneles de Etherm se mudan ya a la otra ventana (ocultos hasta que su pestaña se
  // muestre ahi): esta se puede cerrar enseguida si era su ultima pestaña, y se los llevaria.
  const eids = (t.members ?? [t]).flatMap((m) => (m.engine && m.eid ? [m.eid] : []));
  // Antes de que la otra ventana tome la pestaña (si no, la mudanza llegaria despues de que su
  // panel se acomodo y lo ocultaria).
  const handoff = (label: string) => eids.length && api.ethermPaneHandoff(eids, label).catch((e) => toast(String(e), true));
  try {
    if (target === "new") {
      const small = t.approvals ? APPROVALS_SIZE : {};
      // La ventana nueva tarda en cargar: la mudanza llega antes de que pida sus pestañas.
      await handoff(await invoke<string>("term_window_open", { tabs, x: at?.x ?? null, y: at?.y ?? null, ...small }));
    } else {
      await invoke("term_window_give", { label: target, tabs });
      if (target === "main") await invoke("main_window_show");
      await handoff(target);
      await emitTo(target, "take-tabs");
    }
  } catch (e) {
    toast(String(e), true);
  }
  closeTerminal(key);
}

/** Las aprobaciones solas van en una ventana mas chica que una de terminales. */
const APPROVALS_SIZE = { width: 620, height: 720 };

/** Las aprobaciones en una ventana propia. */
export async function approvalsWindow() {
  const tabs: Moved[] = [{ title: "Approvals", host: "Approvals", approvals: true }];
  await invoke("term_window_open", { tabs, x: null, y: null, ...APPROVALS_SIZE }).catch((e) => toast(String(e), true));
}

// ---- una pestaña de otra ventana pasando por encima de esta
//
// La ventana que arrastra le va mandando donde esta el cursor ("drag-hover"). Aca se marca
// la pestaña de abajo y, si el cursor se queda, se muestra (como en el navegador), para ver
// que hay antes de soltar. Si se va sin soltar, vuelve la que se veia.

/** Cuanto hay que quedarse encima de una pestaña para que se muestre. */
const HOVER_SHOW = 450;
let remote: { orig: { view: View; active: number }; key?: number; timer?: number } | null = null;
/** Donde poner lo que llegue: al lado de la pestaña sobre la que se solto. */
let dropAt: number | null = null;

function remoteHover(p: { x: number; y: number } | null) {
  if (!p) {
    if (remote) {
      clearTimeout(remote.timer);
      if (app.terms.some((t) => t.key === remote!.orig.active)) app.activeTerm = remote.orig.active;
      app.view = remote.orig.view;
    }
    remote = null;
    drop.tabOver = null;
    dropAt = null;
    return;
  }
  remote ??= { orig: { view: app.view, active: app.activeTerm } };
  const bar = document.querySelector(".bar")?.getBoundingClientRect();
  const inBar = !!bar && p.y >= bar.top - 8 && p.y <= bar.bottom + 8 && p.x >= 0 && p.x <= innerWidth;
  const el = inBar
    ? (document
        .elementsFromPoint(p.x, (bar!.top + bar!.bottom) / 2)
        .find((e) => e instanceof HTMLElement && e.classList.contains("tab") && e.dataset.key) as HTMLElement | undefined)
    : undefined;
  const key = el ? Number(el.dataset.key) : null;
  drop.tabOver = key;
  if (el) {
    const r = el.getBoundingClientRect();
    const i = app.terms.findIndex((t) => t.key === key);
    dropAt = p.x < r.left + r.width / 2 ? i : i + 1;
  } else dropAt = null;
  if (key === (remote.key ?? null)) return;
  clearTimeout(remote.timer);
  remote.key = key ?? undefined;
  if (key == null) return;
  remote.timer = window.setTimeout(() => {
    if (remote?.key !== key || !app.terms.some((t) => t.key === key)) return;
    app.activeTerm = key;
    app.view = "terminal";
  }, HOVER_SHOW);
}

async function take() {
  const tabs = await invoke<Moved[] | null>("term_window_take").catch(() => null);
  // Se solto aca: lo que se mostro al pasar queda como esta (no se vuelve atras).
  const at = dropAt;
  if (remote) clearTimeout(remote.timer);
  remote = null;
  drop.tabOver = null;
  dropAt = null;
  if (!tabs?.length) return;
  let current = 0;
  let i = at != null && at >= 0 && at <= app.terms.length ? at : app.terms.length;
  for (const m of tabs) {
    const t = unpack(m);
    app.terms.splice(i++, 0, t);
    app.activeTerm = t.key;
    if (m.current) current = t.key;
  }
  if (current) app.activeTerm = current;
  app.view = "terminal";
  const w = getCurrentWindow();
  await w.show();
  // Una copia de prueba (ETHEREON_TEST) nunca se pone adelante.
  if (!(await invoke<boolean>("window_test_mode").catch(() => false))) await w.setFocus();
}

// ---- la sesion: lo que habia abierto, para volver a abrirlo igual
//
// Al actualizar o salir (Quit) se cortan todas las conexiones, y al cerrar la ventana principal
// las de sus pestañas; si la app se cae o se apaga la PC, tambien. Cada minuto, y antes de
// cualquiera de esos cierres, cada ventana cuenta que tiene (el backend la guarda en el vault)
// y al desbloquear la principal vuelve a abrir todo igual: las mismas ventanas en el mismo
// lugar, las pestañas, mosaicos y grupos con sus nombres, cada shell local en la carpeta donde
// estaba, y en cada terminal lo que se veia, apagado, antes de reconectar.

/** Lo que cuenta cada ventana. */
interface Part {
  label: string;
  view: string;
  tabs: Moved[];
  box?: { x: number; y: number; width: number; height: number; maximized: boolean };
}

/** Como `pack`, pero para despues de reiniciar: sin sesion que tomar y con el texto. */
/** `claude`: la sesion de Claude Code de cada terminal que la tiene, por clave de pestaña. */
const packSaved = (t: TermTab, claude: Map<number, string>): Moved => ({
  ...pack(t),
  attach: undefined,
  size: undefined,
  // El panel de Etherm sigue andando durante la actualizacion (con lo que corria adentro): la
  // version nueva lo vuelve a tomar. Si ya no esta, se abre uno nuevo en su carpeta.
  eid: t.engine ? t.eid : undefined,
  // Las ultimas 100 lineas: alcanzan para ver en que se estaba.
  replay: t.sftp || t.approvals || t.members || t.engine ? undefined : textOf(t.key, 100),
  // Si Claude no llego a salir (se corto con la app), todavia no se retomo: sigue la de antes.
  claude: claude.get(t.key) ?? t.resume,
  members: t.members?.map((m) => packSaved(m, claude)),
});

/** Que sesion de Claude Code corre en cada terminal local de esta ventana. */
async function claudeIn(): Promise<Map<number, string>> {
  const leaves = app.terms.flatMap((t) => t.members ?? [t]).filter((m) => m.local);
  const sids = leaves.flatMap((m) => (!m.engine && m.sid ? [m.sid] : []));
  const eids = leaves.flatMap((m) => (m.engine && m.eid ? [m.eid] : []));
  const out = new Map<number, string>();
  if (!sids.length && !eids.length) return out;
  const got = await api.claudeSessions(sids, eids).catch(() => ({}) as Record<string, string>);
  for (const m of leaves) {
    const id = got[m.engine ? `e${m.eid}` : `s${m.sid}`];
    if (id) out.set(m.key, id);
  }
  return out;
}

async function sessionPart(): Promise<Part> {
  const w = getCurrentWindow();
  const claude = await claudeIn();
  const tabs = app.terms.map((t) => ({ ...packSaved(t, claude), current: t.key === app.activeTerm || undefined }));
  const [pos, size, maximized] = await Promise.all([w.outerPosition(), w.outerSize(), w.isMaximized()]).catch(() => [null, null, false] as const);
  const box = pos && size ? { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized } : undefined;
  return { label: w.label, view: app.view, tabs, box };
}

async function saveSession() {
  await invoke("session_part", { part: await sessionPart() }).catch(() => {});
}

/** Cerrar una ventana corta sus pestañas: si en alguna corre algo, pregunta. La principal,
 *  ademas, guarda las suyas para abrirlas igual cuando vuelva. */
async function onClose(e: { preventDefault(): void }) {
  if (!(await okToCloseWindow())) return e.preventDefault();
  if (!app.detached) await invoke("session_keep", { part: await sessionPart() }).catch(() => {});
}

/** En la principal, al desbloquear: vuelve a abrir lo que habia antes de actualizar, salir o
 *  cerrarla. */
export async function restoreSession() {
  const parts = (await invoke<Part[] | null>("session_take").catch(() => null)) ?? [];
  // Los paneles de Etherm que siguieron andando: los de la sesion vuelven a su pestaña.
  const alive = await api.ethermAdopted().catch(() => [] as EthermAlive[]);
  const used = claimPanes(parts.flatMap((p) => p.tabs), new Set(alive.map((a) => a.id)));
  // Los que no estaban en la sesion (el vault estaba bloqueado al actualizar), en pestañas nuevas.
  const loose = alive.filter((a) => !used.has(a.id));
  if (!parts.length && !loose.length) return;
  // Si la instalacion fallo, la app no se reinicio y todo sigue abierto: no duplicar. Con la
  // principal recien abierta (se habia cerrado), las otras ventanas siguen y no se repiten.
  const others = (await invoke<string[]>("term_windows").catch(() => [] as string[])).filter((l) => l !== "main");
  if (app.terms.length) return;
  let n = loose.length;
  for (const p of parts) {
    if (!p.tabs.length || (p.label !== "main" && others.length)) continue;
    n += p.tabs.length;
    if (p.label !== "main") {
      await invoke("term_window_open", { tabs: p.tabs, x: null, y: null, place: p.box ?? null }).catch(() => {});
      continue;
    }
    for (const m of p.tabs) {
      const t = unpack(m);
      app.terms.push(t);
      if (m.current) app.activeTerm = t.key;
    }
    if (p.view === "terminal" && !app.activeTerm) app.activeTerm = app.terms[0].key;
    if (p.view === "terminal") app.view = "terminal";
  }
  for (const a of loose) {
    const folder = a.cwd ? a.cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || a.cwd : "Etherm";
    const t = unpack({ title: folder, host: folder, local: "default", cwd: a.cwd ?? undefined, engine: "etherm", eid: a.id });
    app.terms.push(t);
    if (!app.activeTerm) app.activeTerm = t.key;
  }
  if (loose.length && !parts.length) app.view = "terminal";
  const kept = used.size + loose.length;
  const tabs = n === 1 ? "Reopened the tab you had open" : `Reopened the ${n} tabs you had open`;
  if (n) toast(kept ? `${tabs}. ${kept} Etherm shell${kept === 1 ? "" : "s"} kept running.` : tabs);
}

let started = false;
/** Toma las pestañas que esperan a esta ventana, ahora y cada vez que le avisen. */
export function initWindows() {
  if (started) return;
  started = true;
  listen("take-tabs", () => take());
  listen<{ x: number; y: number } | null>("drag-hover", (e) => remoteHover(e.payload));
  listen("session-save", () => saveSession());
  getCurrentWindow().onCloseRequested(onClose);
  // Quit de la bandeja con algo corriendo: pregunta aca (ver `ask_quit` en lib.rs).
  if (!app.detached)
    listen("quit-ask", async () => {
      if (await okToStopAll("Quitting Ethereon", "Quit anyway")) api.appQuit();
    });
  take();
}
