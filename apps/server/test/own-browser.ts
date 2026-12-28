// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Server für apps/web/e2e/own-services.spec.ts, alles echt: ein Based-Server, der Server einer Mac-App und ein kleiner
// Dienst auf diesem Rechner („Garden“, mit API-Beschreibung und Schlüssel). Auf Zuruf: was der Dienst gesehen hat.
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import os from "node:os";

os.hostname = () => "Studio-Mac.local";
syncBuiltinESMExports();
const { SharedAccounts } = await import("../src/shared-accounts.js");
const { startApp, TOKEN } = await import("./helpers.js");

const seen: string[] = [];
let key = "garden-key-1234";
const operation = (summary: string) => ({ summary, responses: { 200: { description: "ok" } } });
const garden = createServer((req, res) => {
  const send = (status: number, v: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
  if (req.url === "/openapi.json") return send(200, { openapi: "3.0.0", info: { title: "Garden" }, paths: {
    "/plants": { get: { operationId: "list_plants", ...operation("All plants with their bed and the day they were last watered.") }, post: { operationId: "add_plant", ...operation("Add a plant.") } },
    "/plants/{id}": { get: { operationId: "read_plant", ...operation("One plant.") }, delete: { operationId: "remove_plant", ...operation("Remove a plant.") } },
    "/beds": { get: { operationId: "list_beds", ...operation("All beds.") } }, "/water": { post: { operationId: "start_watering", ...operation("Water a bed now.") } },
    "/weather": { get: { operationId: "read_weather", ...operation("Rain and temperature at the station.") } },
  } });
  if (req.url === "/") return send(200, { ok: true });
  if (/^\/(plants|beds|water|weather)/.test(req.url!)) seen.push(`${req.method} ${req.url} ${String(req.headers["x-api-key"] ?? "")}`);
  return req.headers["x-api-key"] === key ? send(200, []) : send(401, {});
});
await new Promise<void>((r) => garden.listen(0, "127.0.0.1", r));

const allowedOrigin = process.argv[2];
const based = await startApp({ allowedOrigin, scheduleEvery: false, shared: new SharedAccounts() });
const mac = await startApp({ allowedOrigin, scheduleEvery: false, shared: new SharedAccounts({ programs: true }) });
/** Ein Aufruf, wie ihn Chat und Agenten über den Based-Server schicken. */
async function call(name: string) {
  const list = await (await fetch(`${based.url}/connections/v1`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json() as { connections: { id: string }[] };
  const r = await fetch(`${based.url}/connections/v1/mcp/${list.connections[0]!.id}/relay`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ message: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } } }) });
  return r.text();
}
process.on("message", (m: { call?: string; key?: string }) => {
  if (m.key) key = m.key;
  void (async () => process.send?.({ answer: m.call ? await call(m.call) : "", seen: [...seen] }))();
});
process.once("SIGTERM", () => { void Promise.all([based.close(), mac.close()]).finally(() => process.exit()); });
process.send?.({ url: based.url, mac: mac.url, token: TOKEN, garden: `http://127.0.0.1:${(garden.address() as AddressInfo).port}` });
