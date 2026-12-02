<script lang="ts">
  // Mapa de red: traceroute a todos los hosts y un arbol con las ramas comunes juntas.
  import { LoaderCircle, Network, Route } from "@lucide/svelte";
  import ConnTest from "../components/ConnTest.svelte";
  import NetTree from "../components/NetTree.svelte";
  import Select from "../components/Select.svelte";
  import TftpPanel from "../components/TftpPanel.svelte";
  import { api, type Host, type Trace } from "../lib/api";
  import { app, toast } from "../lib/state.svelte";

  let traces = $state<Trace[] | null>(null);
  let running = $state(false);
  let took = $state(0);
  let testing = $state<Host | null>(null);

  const netHosts = $derived((app.snap?.hosts ?? []).filter((h) => h.transport !== "serial"));
  const groups = $derived([...new Set(netHosts.map((h) => h.group ?? ""))].sort());

  // ---- que mapear: todos o un grupo, elegido antes de trazar (y recordado). Solo es una
  // comodidad de la interfaz, por eso va en el WebView y no en el vault. "" = todos; "—" = los
  // que no tienen grupo (el valor vacio ya es "todos").
  const KEY = "ethereon.net.group";
  let picked = $state(load());
  function load(): string {
    try {
      return localStorage.getItem(KEY) ?? "";
    } catch {
      return "";
    }
  }
  $effect(() => {
    try {
      localStorage.setItem(KEY, picked);
    } catch {}
  });
  /** El grupo elegido como lo guarda el vault ("" = sin grupo), o null si son todos o si el
   *  grupo ya no existe (lo borraron o le cambiaron el nombre). */
  const sel = $derived.by(() => {
    const g = picked === "—" ? "" : picked;
    return picked && groups.includes(g) ? g : null;
  });
  const all = $derived(sel === null);
  const inSel = (h: Host | undefined) => all || (h?.group ?? "") === sel;
  const targets = $derived(netHosts.filter(inSel));

  const shown = $derived((traces ?? []).filter((t) => inSel(netHosts.find((x) => x.name === t.host))));
  /** Lo que se ve ya esta trazado (si se eligio otro grupo despues, hay que trazar de nuevo). */
  const covered = $derived(!!traces && targets.every((h) => traces!.some((t) => t.host === h.name)));
  const failed = $derived(shown.filter((t) => t.error || !t.reached));

  async function run() {
    running = true;
    const t0 = performance.now();
    try {
      const got = await api.traceAll(all ? null : [sel!]);
      // Se suman a lo ya trazado de otros grupos, asi cambiar de grupo no lo pierde.
      traces = [...(traces ?? []).filter((t) => !got.some((g) => g.host === t.host)), ...got];
    } catch (e) {
      toast(String(e), true);
    }
    took = Math.round((performance.now() - t0) / 100) / 10;
    running = false;
  }

  function pick(name: string) {
    testing = netHosts.find((h) => h.name === name) ?? null;
  }
</script>

<div class="page">
  <div class="page-head net-head">
    <h1>Network</h1>
    <span class="sub">The route from this PC to every host, merged where the paths share routers. And a TFTP server for network gear.</span>
    <span class="grow"></span>
    <div class="actions">
    {#if groups.length > 1}
      <div class="grp">
        <Select
          bind:value={picked}
          options={[
            { value: "", label: "All groups", hint: `${netHosts.length}` },
            ...groups.map((g) => ({ value: g || "—", label: g || "No group", hint: `${netHosts.filter((h) => (h.group ?? "") === g).length}` })),
          ]}
        />
      </div>
    {/if}
    <button class="btn primary map-btn" onclick={run} disabled={running || !targets.length}>
      {#if running}<LoaderCircle size={14} class="spin" /> Tracing {targets.length} host{targets.length === 1 ? "" : "s"}…{:else}<Route size={14} /> {covered ? "Trace again" : "Map the network"}{/if}
    </button>
    </div>
  </div>

  {#if !netHosts.length}
    <div class="empty">
      <Network size={30} />
      <h3>No network hosts</h3>
      <div>Serial consoles have no route to trace.</div>
    </div>
  {:else if !traces}
    <div class="empty">
      <Network size={30} />
      <h3>{running ? "Tracing…" : "Map your network"}</h3>
      <div>
        Runs a traceroute to each of {all ? "your" : "the"} {targets.length} host{targets.length === 1 ? "" : "s"}{all ? "" : ` in ${sel || "No group"}`} (6 at a time) and draws the tree with the latency of each hop.
        Routers that are hosts in the vault show by name. Click a host to test it.
      </div>
    </div>
  {:else}
    <div class="card map">
      <NetTree traces={shown} onpick={pick} />
    </div>
    <div class="foot faint">
      {shown.length} host{shown.length === 1 ? "" : "s"} in {took} s.
      <span class="legend"><i class="ok"></i> under 30 ms <i class="warn"></i> under 120 ms <i class="bad"></i> slower · dashed: no reply or through SSH</span>
    </div>
    {#if failed.length}
      <div class="card fails">
        <h4>Didn't reach</h4>
        {#each failed as t}
          <button class="fail" onclick={() => pick(t.host)}>
            <b>{t.host}</b> <span class="mono faint">{t.ip ?? t.address}</span>
            <span class="faint">{t.error ?? "the last hops didn't answer (ping is often blocked)"}</span>
          </button>
        {/each}
      </div>
    {/if}
  {/if}

  <div class="tftp-wrap"><TftpPanel /></div>
</div>

{#if testing}
  <ConnTest host={testing} onclose={() => (testing = null)} />
{/if}

<style>
  /* Con la ventana angosta la fila no entraba y el boton quedaba afuera ("the netw"). El
     desplegable y el boton van juntos y no se achican: si no hay lugar, bajan a la linea de
     abajo (a la derecha). La descripcion se acomoda en el espacio que quede. */
  .net-head {
    flex-wrap: wrap;
    row-gap: 10px;
  }
  .net-head .sub {
    flex: 1 1 260px;
    min-width: 0;
  }
  .net-head .grow {
    display: none;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: none;
    margin-left: auto;
  }
  .grp {
    width: 180px;
  }
  .map-btn {
    white-space: nowrap;
  }
  .tftp-wrap {
    margin-top: 18px;
  }
  .map {
    padding: 14px;
    overflow: auto;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    margin-top: 8px;
    font-size: 12px;
  }
  .legend {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .legend i {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    margin-left: 6px;
  }
  .legend i.ok {
    background: var(--ok);
  }
  .legend i.warn {
    background: var(--warn);
  }
  .legend i.bad {
    background: var(--danger);
  }
  .fails {
    margin-top: 14px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  h4 {
    margin: 0 0 4px;
    font-size: 11.5px;
    text-transform: uppercase;
    color: var(--text-2);
  }
  .fail {
    display: flex;
    gap: 10px;
    align-items: baseline;
    text-align: left;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    background: none;
    border: 0;
    color: var(--text);
    cursor: pointer;
  }
  .fail:hover {
    background: var(--panel-2);
  }
</style>
