// Ver y copiar secretos guardados, como en Bitwarden. Pide la contraseña maestra (el broker
// la recuerda unos minutos, ver `Broker::reveal`) y el portapapeles se limpia solo.
import { readText, writeSecret, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { api, type Host, type Revealed } from "./api";
import { prompt } from "./confirm.svelte";
import { app, toast } from "./state.svelte";

/** "It isn't asked again for 5 minutes" / "It's asked every time", segun Settings → Security. */
export function graceText(): string {
  const m = app.snap?.settings.reveal_grace_minutes ?? 5;
  if (!m) return "It's asked every time";
  const t = m >= 60 && m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minute${m === 1 ? "" : "s"}`;
  return `It isn't asked again for ${t}`;
}

/** A los cuantos ms se borra del portapapeles un secreto copiado. */
const CLEAR_MS = 30_000;

/** La credencial en claro, o null si se cancela o la contraseña no es la correcta. */
export async function reveal(id: string): Promise<Revealed | null> {
  try {
    if (await api.revealUnlocked()) return await api.revealSecret(id, null);
  } catch {
    // Se vencio justo: se pide la contraseña.
  }
  const pw = await prompt({
    title: "Master password",
    body: `To view or copy a stored secret. ${graceText()} (Settings → Security).`,
    placeholder: "Master password",
    secret: true,
    confirm: "Unlock",
  });
  if (pw === null) return null;
  try {
    return await api.revealSecret(id, pw);
  } catch (e) {
    toast(String(e), true);
    return null;
  }
}

let clearTimer: ReturnType<typeof setTimeout> | undefined;

/** Copia un secreto y lo borra del portapapeles a los 30 s, si sigue estando ahi. No entra en el
 *  historial de Windows (Win V) ni en el de otras PC: de ahi no se podria borrar. */
export async function copySecret(text: string, what: string) {
  await writeSecret(text);
  toast(`${what} copied. The clipboard is cleared in 30 s.`);
  clearTimeout(clearTimer);
  clearTimer = setTimeout(async () => {
    try {
      if ((await readText()) === text) await writeText("");
    } catch {}
  }, CLEAR_MS);
}

/** Copia algo que no es secreto (un usuario, una direccion). */
export async function copyPlain(text: string, what: string) {
  await writeText(text);
  toast(`${what} copied`);
}

/** Copia la contraseña (o la clave privada) de un host. */
export async function copyHostSecret(h: Host) {
  if (!h.credential) return toast(`${h.name} has no credential`, true);
  const r = await reveal(h.credential);
  if (r) await copySecret(r.secret, r.secret.includes("PRIVATE KEY") ? "Private key" : "Password");
}
