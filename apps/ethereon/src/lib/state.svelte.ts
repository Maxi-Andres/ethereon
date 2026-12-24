// Estado global de la interfaz. El backend avisa con eventos y aca se vuelve a pedir.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { homeDir } from "@tauri-apps/api/path";
import { park, staying } from "./live";
import { ask, prompt } from "./confirm.svelte";
import { ETHERM, pickDefault } from "./defaultterm";
import { prefs } from "./prefs.svelte";
import { api, errText, fileProtoOf, type Alert, type Approval, type InspectWindow, type Snapshot, type Status, type UpdateInfo } from "./api";

export type View = "hosts" | "keychain" | "network" | "rules" | "approvals" | "agents" | "audit" | "settings" | "terminal";

export interface TermTab {
  key: number;
  /** Host del vault, o el nombre de la shell si es local. */
  host: string;
  /** Id de la shell local (pwsh, cmd, wsl...); vacio para SSH. */
  local?: string;
  /** Carpeta donde arranca una shell local. */
  cwd?: string;
  /** Shell local dibujada por Etherm (un panel nativo encima de la pestaña, ver EthermPane) en
   *  vez de la terminal de Ethereon. Con `local` "default", la shell que elija Etherm. */
  engine?: "etherm";
  /** Con `engine`: el panel muestra los settings de Etherm (Settings → Etherm) en vez de una
   *  shell. Cerrarlos cierra la pestaña, como cuando termina la shell. */
  ethermSettings?: boolean;
  /** Con `engine`: el panel de Etherm de esta pestaña, si ya hay uno (al mudarse a otra
   *  pestaña o ventana lo lleva y el panel nuevo lo toma, sin cortar la shell). */
  eid?: number;
  /** Pestaña de archivos (SFTP) en vez de terminal. */
  sftp?: boolean;
  /** Las aprobaciones pendientes en vez de una terminal (pestaña o panel del mosaico). */
  approvals?: boolean;
  /** Bloqueada: no se puede cerrar (ni con la X, ni Ctrl W, ni el boton del medio). */
  locked?: boolean;
  /** Colapsada: en la barra solo se ve el icono (y el candado si esta bloqueada). */
  collapsed?: boolean;
  /** Resaltado de sintaxis de esta pestaña; sin definir = el del grupo que la tiene, o el de
   *  Settings. En una pestaña de grupo vale para todas sus terminales (ver `highlightOf`). */
  highlight?: boolean;
  /** Solo en una pestaña de grupo: colores para todas sus terminales, por encima de los de
   *  cada host (id de lib/termschemes.ts; null = los de Settings; sin definir = los de cada
   *  host). Una terminal que sale del grupo vuelve a los suyos. Ver `tabScheme`. */
  scheme?: string | null;
  /** Lo que mostraba antes de cerrarse: se escribe apagado antes de volver a conectar. */
  replay?: string;
  /** Al volver a abrirse: la sesion de Claude Code que corria ahi, para dejar escrito
   *  `claude --resume <id>` apenas la shell muestre el prompt (ver cwdWatcher). */
  resume?: string;
  title: string;
  /** El nombre lo puso la persona o el agente (`name_terminal`): ya no cambia con la carpeta. */
  named?: boolean;
  /** Shell local: su etiqueta, que la shell recibe en ETHEREON_TERMINAL para que el agente que
   *  corre adentro pueda nombrar esta pestaña (ver tagOf y "terminal_name"). */
  tag?: string;
  alive: boolean;
  /** Conectando todavia (la lista de un grupo lo muestra). */
  connecting?: boolean;
  /** Por que fallo la ultima conexion y en que host de la cadena (lo muestra ConnState). */
  error?: string;
  failedAt?: string;
  /** Id de la sesion en el backend, cuando ya conecto. */
  sid?: number;
  /** Viene de otra ventana: tomar esta sesion en vez de abrir una nueva. */
  attach?: number;
  /** Viene de otro panel de esta ventana: tomar su terminal viva (clave de ese panel). */
  adopt?: number;
  /** Con `attach`: el tamaño que tenia, para repetir su historial igual antes de ajustarla. */
  size?: { cols: number; rows: number };
  /** Se esta pasando a otra ventana: al desmontarse no se cierra la sesion. */
  moving?: boolean;
  /** Pestaña de grupo (como Termius): sus terminales, en una lista a la izquierda. Con
   *  `layout`, en cambio, van en mosaico (ver tiles.svelte.ts). */
  members?: TermTab[];
  activeMember?: number;
  /** Grupo recien creado: su lista abre el nombre para cambiarlo (y lo apaga). */
  rename?: boolean;
  /** Como se reparten los paneles de una pestaña en mosaico. */
  layout?: import("./tiles.svelte").Tile;
  /** El panel con el foco, en mosaico. */
  focus?: number;
  /** Identidad del bloque que la dibuja en TilePane (si falta, `key`). Cambia cuando la pestaña
   *  deja de mostrar la terminal de su clave (ver `untile`): asi ese panel se desmonta y cierra
   *  su sesion, y uno nuevo adopta la terminal que queda. */
  slot?: number;
}

/** Sesiones que se estan mudando (a otra ventana, pestaña o panel): al desmontarse su
 *  terminal no se cierran, las toma la nueva. Por id de sesion, no por objeto. */
export const leaving = new Set<number>();

/** La etiqueta de una terminal (se crea la primera vez). Sigue con ella al mudarse y al volver
 *  a abrirse despues de reiniciar. */
export function tagOf(t: TermTab): string {
  return (t.tag ??= crypto.randomUUID().replace(/-/g, "").slice(0, 16));
}

/** Busca la terminal con esa etiqueta en esta ventana (suelta, en un grupo o en un mosaico). */
function byTag(tag: string): { leaf: TermTab; top: TermTab } | undefined {
  for (const top of app.terms) for (const leaf of top.members ?? [top]) if (leaf.tag === tag) return { leaf, top };
  return undefined;
}

/** Le pone nombre propio a una terminal (vacio: vuelve al de su carpeta, o al host). */
export function nameTerminal(t: TermTab, name: string) {
  const v = name.trim().replace(/\s+/g, " ").slice(0, 40);
  t.named = !!v || undefined;
  t.title = v || (t.local && t.cwd ? folderOf(t.cwd) : t.host);
  // En un mosaico la pestaña lleva el nombre de su primer panel.
  const parent = app.terms.find((p) => p.layout && p.members?.[0]?.key === t.key);
  if (parent) parent.title = t.title;
}

/** "Rename" (clic derecho o doble clic en la lista de un grupo): pide el nombre. Una terminal
 *  vacia vuelve al nombre de su carpeta; un grupo no puede quedar sin nombre. */
export async function renameTerminal(t: TermTab) {
  const group = !!t.members && !t.layout;
  const v = await prompt({
    title: group ? "Rename group" : "Rename terminal",
    body: group ? undefined : t.local ? "Leave it empty to go back to the folder name." : "Leave it empty to go back to the host name.",
    value: t.title,
    placeholder: t.title,
    confirm: "Rename",
    empty: !group,
  });
  if (v === null) return;
  if (group) {
    if (v.trim()) t.title = v.trim().replace(/\s+/g, " ").slice(0, 40);
  } else nameTerminal(t, v);
}

const folderOf = (p: string) => {
  const s = p.replace(/[\\/]+$/, "");
  return s.split(/[\\/]/).pop() || s || "/";
};

let lastKey = Date.now();
/** Claves unicas aunque se creen varias en el mismo milisegundo. */
export const newKey = () => ++lastKey;

export interface ConnLine {
  ts: string;
  line: string;
}

export const app = $state({
  status: null as Status | null,
  snap: null as Snapshot | null,
  approvals: [] as Approval[],
  /** Hosts con una ventana de inspeccion abierta (ver broker.rs). */
  inspectWindows: [] as InspectWindow[],
  alerts: [] as Alert[],
  view: "hosts" as View,
  terms: [] as TermTab[],
  /** Ventana de terminales sacada de la principal: sin vault, solo pestañas. */
  detached: new URLSearchParams(location.search).get("window") === "term",
  activeTerm: 0,
  /** Buscador de hosts de "New tab" (Ctrl T). */
  quickOpen: false,
  /** En una terminal, ≡ muestra la barra lateral flotando encima. */
  sidebarOverlay: false,
  sidebarCollapsed: (() => {
    try {
      return localStorage.getItem("ethereon.sidebar") === "collapsed";
    } catch {
      return false;
    }
  })(),
  /** Ctrl N pide un formulario nuevo; la vista que corresponde lo abre y lo limpia. */
  pendingNew: null as "host" | "credential" | null,
  /** Abrir el formulario de este host al llegar a Hosts (desde el clic derecho de una pestaña). */
  pendingEdit: null as string | null,
  update: null as UpdateInfo | null,
  /** Los pasos de la ultima conexion a cada host (evento "connlog"), para "Show logs". */
  connLogs: {} as Record<string, ConnLine[]>,
  toasts: [] as { id: number; text: string; bad: boolean }[],
  /** Sube cada vez que el foco tiene que volver a la terminal activa (otra pestaña, se cerro
   *  algo encima): un panel de Etherm no se entera solo, el foco de Windows esta en otro lado. */
  focusTick: 0,
});

let toastId = 0;
/** El aviso a la vista de cada `tag`: uno nuevo con el mismo cambia su texto, en el lugar. */
const tagged = new Map<string, { id: number; timer: ReturnType<typeof setTimeout> }>();
export function toast(text: string, bad = false, tag?: string) {
  if (tag) {
    const old = tagged.get(tag);
    clearTimeout(old?.timer);
    const shown = old && app.toasts.find((t) => t.id === old.id);
    const id = shown ? shown.id : ++toastId;
    if (shown) Object.assign(shown, { text, bad });
    else app.toasts.push({ id, text, bad });
    const timer = setTimeout(() => {
      tagged.delete(tag);
      app.toasts = app.toasts.filter((t) => t.id !== id);
    }, bad ? 6000 : 3000);
    tagged.set(tag, { id, timer });
    return;
  }
  // El mismo aviso otra vez (por ejemplo, apretar Guardar varias veces) no se apila: el que
  // esta se queda un rato mas.
  const same = app.toasts.find((t) => t.text === text && t.bad === bad);
  if (same) app.toasts = app.toasts.filter((t) => t !== same);
  const id = ++toastId;
  app.toasts.push({ id, text, bad });
  setTimeout(() => (app.toasts = app.toasts.filter((t) => t.id !== id)), bad ? 6000 : 3000);
}

/** Corre `f` y muestra el error si falla. Devuelve si salio bien. */
export async function attempt(f: () => Promise<unknown>, ok?: string): Promise<boolean> {
  try {
    await f();
    if (ok) toast(ok);
    return true;
  } catch (e) {
    toast(errText(e), true);
    return false;
  }
}

/** Pedido de abrir PowerShell en una carpeta; espera a que el vault este abierto. */
let openHere: { cwd: string; reuse: boolean; engine: "etherm" | null } | null = null;

async function takeOpenHere() {
  const r = await api.takeOpenHere().catch(() => null);
  if (r) openHere = r;
  flushOpenHere();
}

async function flushOpenHere() {
  if (!openHere || !app.status?.unlocked) return;
  const { cwd, reuse, engine } = openHere;
  openHere = null;
  // Atajo sin carpeta y ya hay una terminal local: se va a esa.
  const existing = reuse ? app.terms.findIndex((t) => t.local && !t.ethermSettings && (!engine || t.engine === engine)) : -1;
  if (existing >= 0) return goToTab(existing + 1);
  if (engine === "etherm") return openEtherm(undefined, cwd);
  if (!(await openDefault(cwd))) toast("No local shell found", true);
}

/** Etherm (la terminal nativa) se busca una vez por sesion de la interfaz. */
let etherm: Promise<boolean> | null = null;
export function hasEtherm(): Promise<boolean> {
  return (etherm ??= api.ethermInfo().then((i) => !!i, () => false));
}

/** La terminal predeterminada (ver lib/defaultterm.ts): "etherm" o el id de una shell. */
export async function defaultTerminal(): Promise<string | null> {
  const [shells, etherm] = await Promise.all([api.localShells().catch(() => []), hasEtherm()]);
  return pickDefault(shells.map((s) => s.id), etherm, prefs.term.defaultShell, prefs.term.localEngine);
}

/** Abre la terminal predeterminada. Devuelve si habia alguna. `onlyIfEmpty`: al arrancar, no si
 *  mientras tanto aparecio otra pestaña. */
export async function openDefault(cwd?: string, onlyIfEmpty = false): Promise<boolean> {
  const id = await defaultTerminal();
  if (onlyIfEmpty && app.terms.length) return true;
  if (id === ETHERM) await openEtherm(undefined, cwd);
  else if (id) await openLocal(id, cwd);
  return !!id;
}

/** Una pestaña de Etherm con esa shell local (sin shell: la que elija Etherm). */
export async function openEtherm(shell?: string, cwd?: string) {
  if (!(await hasEtherm())) return toast("Etherm is not installed", true);
  openLocal(shell ?? "default", cwd, "etherm");
}

/** Los settings de Etherm en una pestaña: un panel de Etherm abierto en settings, en vez de su
 *  ventana aparte. Si esta ventana ya tiene una (sola o como panel), va a esa. */
export async function openEthermSettings() {
  if (!(await hasEtherm())) return toast("Etherm is not installed", true);
  rememberVaultView(app.view);
  for (const t of app.terms) {
    const m = t.ethermSettings ? t : t.members?.find((x) => x.ethermSettings);
    if (!m) continue;
    if (t.layout && m !== t) t.focus = m.key;
    else if (t.members && m !== t) t.activeMember = m.key;
    app.activeTerm = t.key;
    app.view = "terminal";
    return;
  }
  const key = newKey();
  app.terms.push({ key, host: "Etherm settings", local: "default", engine: "etherm", ethermSettings: true, title: "Etherm settings", alive: true });
  app.activeTerm = key;
  app.view = "terminal";
}

/** Abre una shell local. La pestaña se llama como la carpeta, nada mas: el icono ya dice que
 *  es una terminal. Sin carpeta arranca en la del usuario (igual que el backend). Sin
 *  `engine`, en la terminal de Ethereon. */
export async function openLocal(shell: string, cwd?: string, engine?: "etherm" | "ethereon") {
  const dir = cwd ?? (await homeDir().catch(() => undefined));
  const folder = dir ? dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || dir : "This PC";
  openTerminal(folder, shell, dir, engine === "etherm" ? "etherm" : undefined);
}

export async function refresh() {
  app.status = await api.status();
  flushOpenHere();
  if (app.status.unlocked) {
    const [snap, approvals, alerts, inspectWindows] = await Promise.all([api.snapshot(), api.approvals(), api.alerts(), api.inspectWindows()]);
    app.snap = snap;
    app.approvals = approvals;
    app.alerts = alerts;
    app.inspectWindows = inspectWindows;
  } else {
    app.snap = null;
    app.approvals = [];
    app.inspectWindows = [];
  }
}

let started = false;
export function start() {
  if (started) return;
  started = true;
  listen("vault", () => refresh());
  listen("data", () => refresh());
  listen<Approval[]>("approvals", (e) => {
    app.approvals = e.payload;
  });
  listen<InspectWindow[]>("inspect_windows", (e) => {
    app.inspectWindows = e.payload;
  });
  listen<Alert[]>("alerts", (e) => {
    app.alerts = e.payload;
  });
  // El agente nombro la terminal donde corre (MCP name_terminal): si es de esta ventana.
  listen<{ terminal: string; name: string }>("terminal_name", (e) => {
    const hit = byTag(e.payload.terminal);
    if (hit) nameTerminal(hit.leaf, e.payload.name);
  });
  listen<ConnLine & { host: string }>("connlog", (e) => {
    const { host, ts, line } = e.payload;
    const log = (app.connLogs[host] ??= []);
    log.push({ ts, line });
    if (log.length > 200) log.splice(0, log.length - 200);
  });
  if (!app.detached) {
    // El agente esta usando una consola serial que nadie mira: se abre su pestaña, sin
    // sacarle el foco a lo que se esta haciendo, para ver lo mismo que el agente.
    listen<{ host: string }>("console", (e) => {
      const host = e.payload.host;
      const open = app.terms.some((t) => (t.host === host && !t.sftp && !t.local) || t.members?.some((m) => m.host === host && !m.sftp && !m.local));
      if (!open) app.terms.push({ key: newKey(), host, title: freeTitle(host), alive: true });
    });
    listen("raise", () => takeRaise());
    takeRaise();
  }
  // El atajo global (Ctrl Shift Alt T) con una carpeta del Explorador activa.
  listen("open-here", () => takeOpenHere());
  takeOpenHere();
  listen<UpdateInfo | null>("update", (e) => {
    app.update = e.payload;
  });
  listen<string>("update-error", (e) => toast(e.payload, true));
  api.updateStatus().then((u) => (app.update = u));
  // Usar la interfaz posterga el autobloqueo (como mucho un aviso cada 30 s).
  let last = 0;
  const touch = () => {
    const now = Date.now();
    if (app.status?.unlocked && now - last > 30_000) {
      last = now;
      api.touch();
    }
  };
  window.addEventListener("pointerdown", touch);
  window.addEventListener("keydown", touch);
  refresh();
}

/** La app vino adelante porque se toco una notificacion (ver `raise` en window.rs). Muestra
 *  las aprobaciones si no se veian, y suelta el foco: lo que se venia escribiendo en otra app
 *  no tiene que terminar en una terminal de un servidor. Al activarse la ventana,
 *  WebView2 le devuelve el foco a lo que lo tenia, por eso se suelta otra vez entonces. */
async function takeRaise() {
  const view = await invoke<string | null>("raise_take").catch(() => null);
  if (view === null) return;
  if (view === "approvals" && !approvalsShown()) {
    const t = app.terms.find((x) => x.key === app.activeTerm);
    const m = t?.layout ? t.members?.find((x) => x.approvals) : undefined;
    if (app.view === "terminal" && t && m) t.focus = m.key;
    else {
      goToTab(0);
      app.view = "approvals";
    }
  }
  const blur = () => (document.activeElement as HTMLElement | null)?.blur?.();
  blur();
  window.addEventListener("focus", blur, { once: true });
  setTimeout(() => window.removeEventListener("focus", blur), 1500);
}

/** Si esta ventana ya muestra las aprobaciones (la vista, su pestaña o un panel visible). */
function approvalsShown() {
  if (app.view === "approvals") return true;
  if (app.view !== "terminal") return false;
  const t = app.terms.find((x) => x.key === app.activeTerm);
  if (!t) return false;
  if (t.approvals && !t.members) return true;
  if (t.layout) return false; // hay panel, pero puede no tener el foco: se lo da takeRaise
  return !!t.members?.find((x) => x.key === t.activeMember)?.approvals;
}

/** `base`, o si ya hay una pestaña (o un panel de mosaico) que se llama asi, "base (2)",
 *  "base (3)"... Mira los nombres que se ven ahora, no de donde se abrio cada una: una shell
 *  local cambia el suyo al moverse de carpeta. */
export function freeTitle(base: string) {
  const taken = new Set(app.terms.flatMap((t) => [t.title, ...(t.members ?? []).map((m) => m.title)]));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} (${n})`)) n++;
  return `${base} (${n})`;
}

export function openTerminal(host: string, local?: string, cwd?: string, engine?: "etherm") {
  rememberVaultView(app.view);
  const key = newKey();
  app.terms.push({ key, host, local, cwd, engine, title: freeTitle(host), alive: true });
  app.activeTerm = key;
  app.view = "terminal";
}

export function openSftp(host: string) {
  rememberVaultView(app.view);
  const key = newKey();
  app.terms.push({ key, host, sftp: true, title: `${host} · ${fileProtoOf(app.snap?.hosts.find((h) => h.name === host))}`, alive: true });
  app.activeTerm = key;
  app.view = "terminal";
}

/** Muestra las aprobaciones en una pestaña. Si esta ventana ya las tiene (sola o como panel
 *  de un mosaico), va a esa en vez de abrir otra. */
export function openApprovals() {
  rememberVaultView(app.view);
  for (const t of app.terms) {
    const m = t.approvals ? t : t.members?.find((x) => x.approvals);
    if (!m) continue;
    if (t.layout && m !== t) t.focus = m.key;
    else if (t.members && m !== t) t.activeMember = m.key;
    app.activeTerm = t.key;
    app.view = "terminal";
    return;
  }
  const key = newKey();
  app.terms.push({ key, host: "Approvals", approvals: true, title: "Approvals", alive: true });
  app.activeTerm = key;
  app.view = "terminal";
}

/** Abre todos los hosts de un grupo en una sola pestaña, con la lista a la izquierda. */
export function openGroup(group: string, hosts: string[]) {
  if (!hosts.length) return;
  rememberVaultView(app.view);
  const members: TermTab[] = hosts.map((h) => ({ key: newKey(), host: h, title: h, alive: true, connecting: true }));
  const key = newKey();
  app.terms.push({ key, host: group, title: group, alive: true, members, activeMember: members[0].key });
  app.activeTerm = key;
  app.view = "terminal";
}

/** Cierra una terminal de un grupo; si era la ultima, se cierra la pestaña. */
export async function closeMember(ws: TermTab, key: number) {
  const list = ws.members ?? [];
  if (!list.some((m) => m.key === key)) return;
  if (list.length === 1 && lockedWarn(ws)) return;
  if (!(await okToClose(list.find((m) => m.key === key)))) return;
  // Mientras preguntaba la lista pudo cambiar.
  const i = list.findIndex((m) => m.key === key);
  if (i < 0) return;
  list.splice(i, 1);
  if (!list.length) return closeTerminal(ws.key);
  if (ws.activeMember === key) ws.activeMember = list[Math.max(0, i - 1)].key;
  dissolveGroup(ws);
}

/** A un grupo le queda una sola terminal: deja de ser grupo y vuelve a ser una pestaña comun
 *  con esa terminal, viva (se estaciona y la toma la pestaña, como `untile`). Lo que el grupo
 *  tenia para sus terminales (colores, resaltado) no sigue: queda lo de la terminal. */
export function dissolveGroup(ws: TermTab) {
  const m = ws.members?.[0];
  if (!m || ws.members!.length !== 1 || ws.layout) return;
  // Etherm: la pestaña toma su panel (eid, abajo), como `untile`.
  if (m.engine === "etherm") m.eid != null && staying.add(m.eid);
  else if (park(m.key)) ws.adopt = m.key;
  else [ws.adopt, ws.attach, ws.size] = [m.adopt, m.attach, m.size];
  ws.slot = newKey();
  ws.host = m.host;
  ws.local = m.local;
  ws.cwd = m.cwd;
  ws.engine = m.engine;
  ws.ethermSettings = m.ethermSettings;
  ws.eid = m.eid;
  ws.title = m.title;
  ws.alive = m.alive;
  ws.sid = m.sid;
  ws.connecting = m.connecting;
  ws.error = m.error;
  ws.failedAt = m.failedAt;
  ws.highlight = m.highlight;
  ws.named = m.named;
  ws.tag = m.tag;
  ws.scheme = undefined;
  ws.members = undefined;
  ws.activeMember = undefined;
}

/** Avisa (y devuelve true) si la pestaña esta bloqueada y no se puede cerrar. */
export function lockedWarn(t: TermTab | undefined): boolean {
  if (!t?.locked) return false;
  toast("This tab is locked. Unlock it from its right-click menu to close it.");
  return true;
}

/** La persona cierra una pestaña: si esta bloqueada, no. */
export async function closeTab(key: number) {
  const t = app.terms.find((x) => x.key === key);
  if (lockedWarn(t) || !(await okToClose(t))) return;
  closeTerminal(key);
}

/** Las terminales de verdad de una pestaña (sus miembros, si es un grupo o un mosaico). */
const leaves = (t: TermTab): TermTab[] => (t.members ? t.members.flatMap(leaves) : [t]);

/** Lo que corre (claude, node...) dentro de las shells locales de esas pestañas, de Ethereon
 *  (por sesion) y de Etherm (por panel). SSH no cuenta: no se sabe que corre del otro lado. */
async function busyIn(tabs: TermTab[]): Promise<string[]> {
  const all = tabs.flatMap(leaves).filter((m) => m.local);
  const sids = all.flatMap((m) => (!m.engine && m.sid ? [m.sid] : []));
  const eids = all.flatMap((m) => (m.engine && m.eid ? [m.eid] : []));
  const [a, b] = await Promise.all([
    sids.length ? api.termBusy(sids).catch(() => [] as string[]) : [],
    eids.length ? api.ethermBusy(eids).catch(() => [] as string[]) : [],
  ]);
  return [...new Set([...a, ...b])];
}

/** Si corre algo en `busy`, pregunta antes de `what` ("Closing this terminal", "Quitting
 *  Ethereon"...), porque lo mata y se pierde lo que estaba haciendo. Sin nada, sigue sin
 *  preguntar. */
export function okToStop(busy: string[], what: string, confirm: string): Promise<boolean> {
  if (!busy.length) return Promise.resolve(true);
  const one = busy.length === 1;
  const names = one ? busy[0] : `${busy.slice(0, -1).join(", ")} and ${busy[busy.length - 1]}`;
  return ask({
    title: `${names} ${one ? "is" : "are"} still running`,
    body: `${what} stops ${one ? "it" : "them"}, and whatever ${one ? "it was" : "they were"} doing is lost.`,
    confirm,
    danger: true,
  });
}

/** Antes de cerrar una pestaña, una terminal de un grupo o un panel del mosaico. */
export async function okToClose(t: TermTab | undefined): Promise<boolean> {
  if (!t) return true;
  return okToStop(await busyIn([t]), `Closing ${t.members ? "this group" : "this terminal"}`, "Close anyway");
}

/** Antes de cerrar esta ventana: todas sus pestañas se cortan. */
export async function okToCloseWindow(): Promise<boolean> {
  return okToStop(await busyIn(app.terms), "Closing the window", "Close anyway");
}

/** Antes de salir o de actualizar: se cortan las shells de todas las ventanas (al actualizar, las de
 *  Etherm siguen). */
export async function okToStopAll(what: string, confirm: string, updating = false): Promise<boolean> {
  return okToStop(await api.busyAll(updating).catch(() => [] as string[]), what, confirm);
}

/** Instala la actualizacion (reinicia la app) si nada se corta, o si la persona dice que si. */
export async function installUpdate() {
  if (await okToStopAll("Updating restarts Ethereon, which", "Update anyway", true)) api.updateNow();
}

/** Saca la pestaña de la lista (cerrandola o porque se va a otra ventana). */
export function closeTerminal(key: number) {
  const i = app.terms.findIndex((t) => t.key === key);
  if (i < 0) return;
  app.terms.splice(i, 1);
  if (app.activeTerm === key) {
    const next = app.terms[Math.max(0, i - 1)];
    app.activeTerm = next?.key ?? 0;
    if (!next) app.view = lastVaultView;
  }
  // Una ventana de terminales sin pestañas se cierra.
  if (app.detached && !app.terms.length) import("@tauri-apps/api/window").then((w) => w.getCurrentWindow().close());
}

export function toggleSidebar() {
  if (app.view === "terminal") {
    app.sidebarOverlay = !app.sidebarOverlay;
    return;
  }
  app.sidebarCollapsed = !app.sidebarCollapsed;
  try {
    localStorage.setItem("ethereon.sidebar", app.sidebarCollapsed ? "collapsed" : "open");
  } catch {}
}

/** Pestañas en orden: la del vault (0) y despues las terminales. */
export function goToTab(index: number) {
  if (app.detached && index <= 0) index = 1; // sin pestaña Vault
  if (index <= 0) {
    if (app.view === "terminal") app.view = lastVaultView;
    return;
  }
  const t = app.terms[index - 1];
  if (t) {
    if (app.view !== "terminal") lastVaultView = app.view;
    app.activeTerm = t.key;
    app.view = "terminal";
    // Aunque ya fuera la activa (clic en su pestaña): el foco vuelve a su terminal.
    app.focusTick++;
  }
}

export function currentTabIndex(): number {
  if (app.view !== "terminal") return 0;
  return app.terms.findIndex((t) => t.key === app.activeTerm) + 1;
}

/** La ultima vista del vault, para volver a ella desde una terminal. */
let lastVaultView: View = "hosts";
export function rememberVaultView(v: View) {
  if (v !== "terminal") lastVaultView = v;
}
