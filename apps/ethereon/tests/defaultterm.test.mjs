// La terminal predeterminada: `npm test` en apps/ethereon.
import test from "node:test";
import assert from "node:assert/strict";
import { localRows, pickDefault } from "../src/lib/defaultterm.ts";

const shells = ["pwsh", "powershell", "cmd", "wsl"];

test("automatica: Etherm si esta, si no la primera shell", () => {
  assert.equal(pickDefault(shells, true, ""), "etherm");
  assert.equal(pickDefault(shells, false, ""), "pwsh");
  assert.equal(pickDefault([], false, ""), null);
});

test("quien habia elegido no usar Etherm sigue igual", () => {
  assert.equal(pickDefault(shells, true, "", "ethereon"), "pwsh");
  // Lo elegido ahora manda.
  assert.equal(pickDefault(shells, true, "etherm", "ethereon"), "etherm");
});

test("la elegida es la que se abre y va primera", () => {
  assert.equal(pickDefault(shells, true, "cmd"), "cmd");
  assert.deepEqual(localRows(shells, true, "cmd"), ["cmd", "etherm", "pwsh", "powershell", "wsl"]);
  assert.equal(pickDefault([], true, "etherm"), "etherm");
  assert.equal(localRows(shells, true, "etherm")[0], "etherm");
  assert.deepEqual(localRows([], false, null), []);
});

test("si la elegida ya no esta instalada, vuelve a la automatica", () => {
  assert.equal(pickDefault(shells, false, "etherm"), "pwsh");
  assert.equal(pickDefault(shells, true, "gitbash"), "etherm");
});
