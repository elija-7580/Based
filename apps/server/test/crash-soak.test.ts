// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Absturz-Dauertest: ein unveränderter Based-Server und drei Geräte, jedes ein eigener Prozess mit eigener Datei. Alle
// schreiben gleichzeitig (anlegen, umbenennen, verschieben, löschen, zurückholen), das Netz verliert Anfragen und
// Antworten, und immer wieder stirbt eines davon mit SIGKILL. Danach muss gelten:
//   - alle drei Geräte und der Server haben denselben Stand, Record für Record,
//   - nichts, was ein Gerät schon gespeichert hatte, fehlt (außer jemand hat es endgültig gelöscht),
//   - nichts ist doppelt, und jede Seite ist in der Seitenleiste oder im Papierkorb zu finden.
// Kurz in jedem Lauf; lang mit BASED_SOAK_SECONDS=300 (und BASED_SOAK_SEED für einen anderen Ablauf).
import { fork, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalStringify } from "@based/core";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it } from "vitest";
import { CHAIN_TOKEN, chainDir, ChainServer, freePort, pause } from "./chain-stack.js";

const SECONDS = Number(process.env.BASED_SOAK_SECONDS ?? 12);
const SEED = Number(process.env.BASED_SOAK_SEED ?? 1);
/** Der Workspace-Record, den jede neue Datei ungestempelt mitbringt: gehört dem Gerät, bis jemand ihn ändert. */
const shared = (records: string[]) => records.filter((r) => !(r.includes('"kind":"workspace"') && r.includes('"millis":0')));
const script = fileURLToPath(new URL("./crash-device.ts", import.meta.url));

class Device {
  private child!: ChildProcess;
  starts = 0;
  constructor(readonly name: string, private readonly dir: string, private readonly url: string) {}
  async start() {
    this.starts += 1;
    this.child = fork(script, [this.name, this.dir, this.url, CHAIN_TOKEN, String(SEED * 1000 + this.starts * 17 + this.name.charCodeAt(0))], { cwd: fileURLToPath(new URL("..", import.meta.url)), execArgv: ["--import", "tsx"], stdio: ["ignore", "ignore", "inherit", "ipc"] });
    await this.answer("ready");
  }
  private answer(what: string): Promise<{ moved?: number }> {
    const child = this.child;
    return new Promise((ok, fail) => {
      const end = (f: () => void) => { child.off("message", got); child.off("exit", died); f(); };
      const got = (m: { done: string; error?: string; moved?: number }) => { if (m.done === what) end(() => (m.error ? fail(new Error(`${this.name} ${what}: ${m.error}`)) : ok(m))); };
      const died = (c: number | null) => end(() => fail(new Error(`${this.name} died during ${what} (${c})`)));
      child.on("message", got);
      child.on("exit", died);
    });
  }
  ask(cmd: string) { const a = this.answer(cmd); this.child.send({ cmd }); return a; }
  async kill9() {
    const child = this.child;
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((r) => { child.once("exit", () => r()); child.kill("SIGKILL"); });
  }
}

it("drei Geräte und der Server überstehen Abstürze mitten im Schreiben: nichts fehlt, nichts ist doppelt", async () => {
  const { dir, remove } = chainDir("based-crash-");
  const server = new ChainServer({ dir, port: await freePort() });
  const devices = ["A", "B", "C"].map((n) => new Device(n, dir, server.url));
  let state = SEED * 7919;
  const rnd = () => (state = (state * 48271) % 2147483647) / 2147483647;
  try {
    await server.start();
    for (const d of devices) await d.start();
    await devices[0]!.ask("seed");
    for (const d of devices) await d.ask("write");
    const end = Date.now() + SECONDS * 1000;
    let crashes = 0;
    while (Date.now() < end) {
      await pause(400 + rnd() * 1200);
      const n = Math.floor(rnd() * 4);
      if (n === 3) { await server.kill9(); await pause(rnd() * 800); await server.start(); }
      else { await devices[n]!.kill9(); await pause(rnd() * 500); await devices[n]!.start(); await devices[n]!.ask("write"); }
      crashes += 1;
    }
    for (const d of devices) await d.ask("calm");
    // Bis eine ganze Runde über alle Geräte nichts mehr bewegt.
    let rounds = 0;
    for (let moved = 1; moved > 0; rounds++) {
      expect(rounds, "sync keeps moving records back and forth").toBeLessThan(15);
      moved = 0;
      for (const d of devices) moved += (await d.ask("sync")).moved ?? 0;
    }
    for (const d of devices) await d.ask("dump");
    await server.stop();

    const dumps = devices.map((d) => JSON.parse(readFileSync(join(dir, `${d.name}.dump.json`), "utf8")) as { records: string[]; visible: string[]; trashed: string[] });
    const at = openWorkspace(openNodeDatabase(join(dir, "based.sqlite")), { node: "CHECK" }).store;
    const onServer = at.allRecords().map((r) => canonicalStringify(r)).sort();
    const diff = (x: string[], y: string[]) => { const s = new Set(y); return x.filter((r) => !s.has(r)).slice(0, 5); };
    for (const [i, d] of dumps.entries()) {
      expect(diff(shared(d.records), onServer), `only on ${devices[i]!.name}`).toEqual([]);
      expect(diff(shared(onServer), d.records), `missing on ${devices[i]!.name}`).toEqual([]);
    }

    const lines = readFileSync(join(dir, "journal.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { op: string; id: string; ids?: string[]; title: string; by: string });
    const deleted = new Set(lines.flatMap((l) => l.ids ?? []));
    const created = lines.filter((l) => l.op === "create");
    const lost = created.filter((c) => !at.blocks.has(c.id) && !deleted.has(c.id));
    expect(lost).toEqual([]);
    const titles = [...at.blocks.values()].map((b) => String(b.text ?? "").split(" · ")[0]!).filter((t) => /^[ABC]-/.test(t));
    expect(titles.length - new Set(titles).size, "duplicates").toBe(0);

    // Jede Seite ist zu finden: in der Seitenleiste, im Papierkorb oder in etwas, das im Papierkorb liegt.
    const visible = new Set(dumps[0]!.visible), trashed = new Set(dumps[0]!.trashed);
    const hidden = [...at.blocks.values()].filter((b) => b.type === "page" && !b.parent.startsWith("d:")).filter((b) => {
      for (let cur = b, n = 0; n < 1000; n++) {
        if (visible.has(cur.id) || trashed.has(cur.id) || cur.trashedAt !== undefined) return false;
        const up = cur.parent.startsWith("b:") ? at.blocks.get(cur.parent.slice(2)) : undefined;
        if (!up) return true;
        cur = up;
      }
      return true;
    });
    expect(hidden.map((b) => b.id)).toEqual([]);
    if (process.env.BASED_SOAK_SECONDS) process.stderr.write(`crash-soak: ${crashes} crashes, ${created.length} created, ${deleted.size} deleted, ${at.blocks.size} blocks, ${rounds} rounds\n`);
  } finally {
    for (const d of devices) await d.kill9().catch(() => undefined);
    await server.kill9();
    remove();
  }
}, (SECONDS + 120) * 1000);
