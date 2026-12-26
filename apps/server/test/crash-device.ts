// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Gerät als eigener Prozess für crash-soak.test.ts: eigene Datei, echter SyncClient mit Long-Poll, schreibt
// ununterbrochen. Nach jeder gespeicherten Änderung kommt eine Zeile ins Tagebuch: Das steht für „der Nutzer hat es
// gesehen“. Der Test tötet den Prozess mit SIGKILL und startet ihn auf derselben Datei neu.
// Aufruf: crash-device.ts <name> <ordner> <server> <token> <seed>
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  addRow, buildOutline, canonicalStringify, createDatabase, createPage, deleteForever, movePages, plainText, renamePage, restorePages, setValue, trashPages, trashedPages,
} from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";

const [name, dir, url, token, seed] = process.argv.slice(2) as [string, string, string, string, string];
const ws = openWorkspace(openNodeDatabase(join(dir, `${name}.sqlite`)), { node: name });
const { store } = ws;
let state = Number(seed) >>> 0;
const rnd = () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T,>(xs: readonly T[]): T | undefined => xs[Math.floor(rnd() * xs.length)];
const journal = (line: object) => appendFileSync(join(dir, "journal.jsonl"), JSON.stringify({ by: name, at: Date.now(), ...line }) + "\n");

/** Netz mit Störungen: Anfrage kommt nie an, oder der Server bearbeitet sie und die Antwort geht verloren. */
let faults = false;
const flaky: typeof fetch = async (input, init) => {
  const dice = faults ? rnd() : 1;
  if (dice < 0.05) throw new TypeError("fetch failed (test: request lost)");
  const res = await fetch(input, init);
  if (dice < 0.12) { await res.arrayBuffer().catch(() => undefined); throw new TypeError("fetch failed (test: reply lost)"); }
  return res;
};
const client = new SyncClient(store, ws.persistence, { baseURL: url, token, fetch: flaky });

let serial = 0;
const run = Date.now().toString(36);
const fresh = () => `${name}-${run}-${++serial}`;
const pages = () => [...store.blocks.values()].filter((b) => b.type === "page" && b.trashedAt === undefined && !b.parent.startsWith("d:") && /^(A|B|C)-/.test(plainText(b.text)));

function step() {
  if (store.isReadOnly) return;
  const dice = rnd();
  if (dice < 0.3) {
    const title = fresh(), parent = rnd() < 0.5 ? pick(pages())?.id : undefined;
    const id = createPage(store, { title, ...(parent ? { parent } : {}) });
    journal({ op: "create", id, title });
  } else if (dice < 0.5) {
    const db = store.databases.get("SHARED-DB") ?? [...store.databases.values()][0];
    if (!db) return;
    const title = fresh();
    const id = addRow(store, db.id, { title });
    if (id) journal({ op: "create", id, title });
  } else if (dice < 0.65) {
    const p = pick(pages());
    if (!p) return;
    // Der Titel trägt den ursprünglichen vorn: jede Seite bleibt erkennbar.
    renamePage(store, p.id, `${plainText(p.text).split(" · ")[0]} · ${fresh()}`);
  } else if (dice < 0.75) {
    const a = pick(pages()), b = pick(pages());
    if (a && b) movePages(store, [a.id], { kind: "page", id: b.id });
  } else if (dice < 0.85) {
    const db = [...store.databases.values()][0], row = db && pick(store.children("d:" + db.id));
    const prop = db?.properties.find((p) => p.type === "text" || p.type === "number");
    if (row && prop) setValue(store, row, prop.id, prop.type === "number" ? { type: "number", number: serial } as never : { type: "text", text: fresh() } as never);
  } else if (dice < 0.93) {
    const p = pick(pages());
    if (p) trashPages(store, [p.id]);
  } else if (dice < 0.97) {
    const p = pick(trashedPages(store));
    if (p) restorePages(store, [p.id]);
  } else {
    const p = pick(trashedPages(store));
    if (!p) return;
    // Vorher aufschreiben: Der Prozess kann zwischen Löschen und Zeile sterben.
    // Jede Seite nur einmal: Zwei Geräte können Seiten ineinander geschoben haben, bis `breakCycles` den Kreis löst.
    const gone = new Set([p.id]);
    for (const id of gone) for (const child of store.children("b:" + id)) gone.add(child);
    journal({ op: "delete", ids: [...gone] });
    deleteForever(store, [p.id]);
  }
}

const everything = () => store.allRecords().map((r) => canonicalStringify(r)).sort();
let timer: ReturnType<typeof setInterval> | undefined;
process.on("message", (m: { cmd: string }) => {
  void (async () => {
    if (m.cmd === "seed") { createDatabase(store, { parent: "w", title: "Shared" }); await client.syncOnce(); process.send!({ done: "seed" }); }
    if (m.cmd === "write") { faults = true; client.start({ intervalMs: 700, waitTimeoutSeconds: 5, pushDelayMs: 50 }); timer = setInterval(step, 8); process.send!({ done: "write" }); }
    if (m.cmd === "calm") {
      clearInterval(timer); faults = false; client.stop();
      await new Promise((r) => setTimeout(r, 100));
      process.send!({ done: "calm" });
    }
    if (m.cmd === "sync") {
      const r = await client.syncOnce();
      process.send!({ done: "sync", moved: r.pushed + r.received });
    }
    if (m.cmd === "dump") {
      writeFileSync(join(dir, `${name}.dump.json`), JSON.stringify({ records: everything(), visible: Object.keys(buildOutline(store).nodes), trashed: trashedPages(store).map((b) => b.id) }));
      process.send!({ done: "dump" });
    }
  })().catch((e: unknown) => process.send!({ done: m.cmd, error: String((e as Error)?.stack ?? e) }));
});
process.send!({ done: "ready", records: store.blocks.size });
