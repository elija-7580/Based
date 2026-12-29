// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zwei oder drei Geräte ändern dieselbe Spalte, Datenbank oder denselben Workspace, ohne voneinander zu wissen: Neue
// Optionen, Teamspaces und Favoriten bleiben, Entferntes bleibt weg, alle Geräte und der Server enden beim selben Stand.
import { copyFileSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  addOption, addRow, canonicalStringify, createDatabase, createPage, createTeamspace, deleteOption, deleteTeamspace, listedIDs, pv, renameTeamspace, renameWorkspace,
  setFavorite, updateOption, updateProperty, type WireRecord,
} from "@based/core";
import { openWorkspace, SyncClient, type SqlDatabase } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

/** Eine Uhr für alle, damit Zeitabstände ohne Warten entstehen. */
let clock = 1_800_000_000_000;
const pass = (ms: number) => { clock += ms; };

function device(server: FakeServer, node: string, db: SqlDatabase = openNodeDatabase(), opts: { skew?: number; old?: boolean } = {}) {
  const { store, persistence } = openWorkspace(db, { node, propertyRecords: server.store.propertyRecords });
  store.clock.wallClock = () => (clock += 1) + (opts.skew ?? 0);
  // Läuft, wenn eine Anfrage hinausgeht (`before`) bzw. ihre Antwort da ist (`after`); wirft sie, bricht die Verbindung ab
  const line: { before?: (url: string) => unknown; after?: (url: string) => unknown } = {};
  const fetcher: typeof fetch = async (i, o) => {
    await line.before?.(String(i));
    const r = await server.fetch(i, o);
    await line.after?.(String(i));
    return r;
  };
  const sync = new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: fetcher, pageSize: 500 });
  // Client einer Version, die nichts zusammenführt
  if (opts.old) Object.assign(sync, { mergeIncoming: (r: WireRecord[]) => r, mergeBeforePush: async () => {} });
  return { store, persistence, db, sync, line, node, opts };
}
type Device = ReturnType<typeof device>;

/** Records, die nicht auf beiden Seiten gleich sind, samt Stempel (der unberührte Standard-Workspace geht nie hinaus). */
function differences(x: Device["store"], y: Device["store"]): string[] {
  const of = (s: Device["store"]) => new Set(s.allRecords().filter((r) => r.data.stamp?.millis !== 0).map((r) => canonicalStringify(r)));
  const a = of(x), b = of(y);
  return [...[...a].filter((r) => !b.has(r)).map((r) => `hier ${r}`), ...[...b].filter((r) => !a.has(r)).map((r) => `dort ${r}`)];
}
/** Bis nichts mehr hinausgeht; dann haben alle denselben Stand, samt Stempeln. */
async function settle(server: FakeServer, ...all: Device[]) {
  return settleApart(server, 50, all);
}
async function settleApart(server: FakeServer, gap: number, all: readonly Device[], seed?: number) {
  let quiet = 0;
  for (let i = 0; i < 12 && quiet < 2; i++) {
    const seq = server.persistence.maxSeq();
    for (const d of all) { pass(gap); await d.sync.syncOnce(); }
    quiet = server.persistence.maxSeq() === seq ? quiet + 1 : 0;
  }
  expect({ seed, quiet }).toEqual({ seed, quiet: 2 }); // kein Hin und Her
  for (const d of all) expect(differences(d.store, server.store)).toEqual([]);
}

async function pair(n = 2) {
  const server = new FakeServer();
  server.store.clock.wallClock = () => (clock += 1);
  const all = ["AAAAAAAA", "BBBBBBBB", "CCCCCCCC"].slice(0, n).map((x) => device(server, x));
  const [a, b, c] = all as [Device, Device, Device];
  const block = createDatabase(a.store, { parent: "w", title: "Bäume" }), databaseID = block.databaseID;
  const tags = a.store.databases.get(databaseID)!.properties.find((p) => p.type === "multiSelect")!.id;
  const rows = [addRow(a.store, databaseID)!, addRow(a.store, databaseID)!] as const;
  const status = "status1";
  a.store.transact("t", (tx) => {
    const d = structuredClone(a.store.databases.get(databaseID)!);
    d.properties.push({ id: status, name: "Status", type: "status", options: [{ id: "todo", name: "To do", color: "gray" }], statusGroups: [{ id: "g1", name: "To-do", color: "gray", optionIDs: ["todo"] }, { id: "g2", name: "Done", color: "green", optionIDs: [] }] } as never);
    tx.put({ kind: "database", data: d });
  });
  for (const d of [a, ...all]) await d.sync.syncOnce();
  pass(60_000);
  const col = (d: { store: Device["store"] }, id = tags) => d.store.databases.get(databaseID)!.properties.find((p) => p.id === id)!;
  /** Neuer Tag an einer Zeile, wie beim Tippen in der Zelle. */
  const tag = (d: Device, row: string, name: string) => {
    const id = addOption(d.store, databaseID, tags, name)!;
    d.store.transact("Set", (tx) => tx.setCell(row, tags, pv("multiSelect", [id])));
    return id;
  };
  const cell = (d: { store: Device["store"] }, row: string) => ((d.store.blocks.get(row)?.values?.[tags] as { multiSelect?: { _0: string[] } } | undefined)?.multiSelect?._0 ?? []).map((id) => col(d).options?.find((o) => o.id === id)?.name ?? "?");
  const names = (d: { store: Device["store"] }, id = tags) => col(d, id).options?.map((o) => o.name) ?? [];
  return { server, a, b, c, all, databaseID, tags, status, rows, col, tag, cell, names };
}

describe("Optionen", () => {
  for (const first of ["a", "b"] as const) {
    it(`je ein neuer Tag, ${first} kommt zuerst zurück: beide Zellen behalten ihren`, async () => {
      const t = await pair();
      t.tag(t.a, t.rows[0], "fromA");
      pass(10);
      t.tag(t.b, t.rows[1], "fromB");
      await settle(t.server, ...(first === "a" ? [t.a, t.b] : [t.b, t.a]));
      for (const d of [...t.all, t.server]) expect([t.cell(d, t.rows[0]), t.cell(d, t.rows[1])]).toEqual([["fromA"], ["fromB"]]);
    });
  }

  it("offline geändert, App beendet, dann verbunden", async () => {
    const t = await pair();
    t.tag(t.a, t.rows[0], "fromA");
    t.tag(t.b, t.rows[1], "fromB");
    await t.b.sync.syncOnce();
    await settle(t.server, device(t.server, "AAAAAAAA", t.a.db), t.b);
    expect(t.names(t.server).sort()).toEqual(["fromA", "fromB"]);
  });

  it("beide schicken im selben Augenblick: Was der Server ersetzte, kommt zurück", async () => {
    const t = await pair();
    t.tag(t.a, t.rows[0], "fromA");
    t.tag(t.b, t.rows[1], "fromB");
    // Während b schickt, war a schon fertig: b hat davon nichts gesehen
    t.b.line.before = async (url) => { if (!url.includes("/push")) return; delete t.b.line.before; await t.a.sync.syncOnce(); };
    await t.b.sync.syncOnce();
    expect(t.names(t.server)).toEqual(["fromB"]);
    await settle(t.server, t.b, t.a);
    expect(t.names(t.server).sort()).toEqual(["fromA", "fromB"]);
  });

  it("der eigene Push kam nie an, das andere Gerät schrieb Stunden später: beide bleiben", async () => {
    const t = await pair();
    t.tag(t.a, t.rows[0], "fromA");
    t.a.line.before = (url) => { if (url.includes("/push")) throw new TypeError("offline"); };
    await expect(t.a.sync.syncOnce()).rejects.toThrow();
    delete t.a.line.before;
    pass(5 * 3600_000);
    t.tag(t.b, t.rows[1], "fromB");
    await settle(t.server, t.b, t.a);
    expect(t.names(t.server).sort()).toEqual(["fromA", "fromB"]);
  });

  it("drei Geräte, alle zugleich", async () => {
    const t = await pair(3);
    for (const [i, d] of t.all.entries()) t.tag(d, t.rows[i % 2]!, `from${i}`);
    await settle(t.server, ...t.all);
    expect(t.names(t.server).sort()).toEqual(["from0", "from1", "from2"]);
  });

  it("Spalte hier umbenannt, dort neuer Tag", async () => {
    const t = await pair();
    updateProperty(t.a.store, t.databaseID, t.tags, (p) => { p.name = "Labels"; });
    t.tag(t.b, t.rows[1], "fromB");
    await settle(t.server, t.a, t.b);
    expect([t.col(t.server).name, t.cell(t.server, t.rows[1])]).toEqual(["Labels", ["fromB"]]);
  });

  it("derselbe Name auf beiden Seiten: zwei Optionen, keine Zelle wird leer", async () => {
    const t = await pair();
    const x = t.tag(t.a, t.rows[0], "New"), y = t.tag(t.b, t.rows[1], "New");
    await settle(t.server, t.a, t.b);
    expect(t.col(t.server).options?.map((o) => o.id).sort()).toEqual([x, y].sort());
    expect([t.cell(t.server, t.rows[0]), t.cell(t.server, t.rows[1])]).toEqual([["New"], ["New"]]);
  });

  it("Status: neue Optionen beider Seiten stehen in ihrer Gruppe", async () => {
    const t = await pair();
    const x = addOption(t.a.store, t.databaseID, t.status, "Waiting", undefined, "g1")!, y = addOption(t.b.store, t.databaseID, t.status, "Shipped", undefined, "g2")!;
    await settle(t.server, t.a, t.b);
    expect(t.col(t.server, t.status).statusGroups?.map((g) => g.optionIDs)).toEqual([["todo", x], [y]]);
  });

  it("hier entfernt, dort etwas anderes angelegt: Entferntes bleibt weg", async () => {
    const t = await pair();
    const old = t.tag(t.a, t.rows[0], "old");
    await settle(t.server, t.a, t.b);
    pass(60_000);
    deleteOption(t.a.store, t.databaseID, t.tags, old);
    t.tag(t.b, t.rows[1], "fromB");
    await settle(t.server, t.b, t.a);
    expect([t.names(t.server), t.cell(t.server, t.rows[0])]).toEqual([["fromB"], []]);
  });

  it("eine gesehene Option darf gleich wieder entfernt werden, auch wenn die Uhr des anderen vorgeht", async () => {
    const t = await pair();
    t.a.store.clock.wallClock = () => (clock += 1) + 60_000;
    const id = t.tag(t.a, t.rows[0], "falsch");
    pass(1500);
    await t.a.sync.syncOnce();
    await t.b.sync.syncOnce();
    deleteOption(t.b.store, t.databaseID, t.tags, id);
    await settle(t.server, t.b, t.a);
    expect(t.names(t.server)).toEqual([]);
  });

  it("Rückgängig nach dem Zusammenführen nimmt dem anderen Gerät nichts weg", async () => {
    const t = await pair();
    addOption(t.a.store, t.databaseID, t.tags, "fromA");
    t.tag(t.b, t.rows[1], "fromB");
    await settle(t.server, t.b, t.a);
    t.a.store.undo();
    await settle(t.server, t.a, t.b);
    expect(t.names(t.server)).toContain("fromB");
  });
});

describe("Workspace", () => {
  it("Teamspaces und Favoriten beider Seiten bleiben, die Seite liegt weiter in ihrem Teamspace", async () => {
    const t = await pair();
    const x = createTeamspace(t.a.store, "Garden team"), y = createTeamspace(t.b.store, "Kitchen team");
    const pa = createPage(t.a.store, { title: "In Garden", section: { kind: "teamspace", id: x } } as never), pb = createPage(t.b.store, { title: "FavB" });
    setFavorite(t.a.store, [pa], true);
    setFavorite(t.b.store, [pb], true);
    renameWorkspace(t.a.store, "Haus");
    await settle(t.server, t.a, t.b);
    const w = t.server.store.workspace;
    expect([w.name, w.teamspaces?.map((s) => s.id).sort(), [...w.favorites].sort()]).toEqual(["Haus", [x, y].sort(), [pa, pb].sort()]);
  });
  it("hier entfernt, dort umbenannt oder ergänzt", async () => {
    const t = await pair();
    const x = createTeamspace(t.a.store, "One"), y = createTeamspace(t.a.store, "Two"), p = createPage(t.a.store, { title: "P" }), q = createPage(t.a.store, { title: "Q" });
    setFavorite(t.a.store, [p], true);
    await settle(t.server, t.a, t.b);
    pass(60_000);
    deleteTeamspace(t.a.store, x);
    setFavorite(t.a.store, [p], false);
    renameTeamspace(t.b.store, y, "Zwei");
    setFavorite(t.b.store, [q], true);
    await settle(t.server, t.a, t.b);
    expect([t.server.store.workspace.teamspaces?.map((s) => s.name), t.server.store.workspace.favorites]).toEqual([["Zwei"], [q]]);
  });
});

describe("Mit einem Gerät der Vorversion", () => {
  for (const last of ["alt", "neu"] as const) {
    it(`${last} schreibt zuletzt: Es kommt zur Ruhe, und das neue Gerät holt seinen Tag zurück`, async () => {
      const t = await pair(1);
      const old = device(t.server, "OLD00000", undefined, { old: true });
      await old.sync.syncOnce();
      if (last === "alt") t.tag(t.a, t.rows[0], "fromA");
      t.tag(old, t.rows[1], "fromOld");
      if (last === "neu") t.tag(t.a, t.rows[0], "fromA");
      await (last === "alt" ? t.a : old).sync.syncOnce();
      await settle(t.server, old, t.a);
      expect(t.names(t.server).sort()).toEqual(["fromA", "fromOld"]);
    });
  }
});

describe("Vorhandene Beta-Daten", () => {
  const dir = fileURLToPath(new URL("./fixtures/beta/", import.meta.url));
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sqlite"))) {
    it(`${file}: Teamspaces und Optionen beider Seiten, alles andere bleibt unberührt`, async () => {
      const path = join(mkdtempSync(join(tmpdir(), "based-lists-")), "a.sqlite");
      copyFileSync(join(dir, file), path);
      const db = openNodeDatabase(path);
      const probe = openWorkspace(db, { node: "AAAAAAAA" });
      const server = new FakeServer({ propertyRecords: probe.store.propertyRecords });
      server.store.clock.wallClock = () => (clock += 1);
      const a = device(server, "AAAAAAAA", db), b = device(server, "BBBBBBBB");
      await a.sync.syncOnce();
      await b.sync.syncOnce();
      const found = [...a.store.databases.values()].flatMap((d) => d.properties.filter((p) => p.type === "multiSelect" || p.type === "select").map((p) => [d.id, p.id] as const))[0];
      expect(found).toBeDefined();
      const [dbID, pid] = found!, touched = new Set(["workspace", dbID, `${dbID}/${pid}`]);
      const rest = (d: Device) => d.store.allRecords().filter((r) => !touched.has(r.data.id)).map((r) => canonicalStringify(r)).sort();
      const before = rest(a), options = a.store.databases.get(dbID)!.properties.find((p) => p.id === pid)!.options?.length ?? 0;
      for (const [d, name] of [[a, "A"], [b, "B"]] as const) { createTeamspace(d.store, `Team ${name}`); addOption(d.store, dbID, pid, `Neu ${name}`); }
      await settle(server, b, a);
      for (const d of [a, b]) {
        expect(rest(d)).toEqual(before);
        expect(d.store.workspace.teamspaces?.map((s) => s.name)).toEqual(expect.arrayContaining(["Team A", "Team B"]));
        expect(d.store.databases.get(dbID)!.properties.find((p) => p.id === pid)!.options).toHaveLength(options + 2);
      }
    });
  }
});

// MARK: Zufällige Abläufe

function random(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  return { below: (n: number) => Math.floor(next() * n), chance: (p: number) => next() < p, of: <T>(list: readonly T[]): T | undefined => list[Math.floor(next() * list.length)] };
}

/** Alles, was in den Listen steht: Optionen, Spalten, Teamspaces, Favoriten. */
function listed(d: { store: Device["store"] }): Set<string> {
  const out = new Set<string>(d.store.workspace.favorites.map((id) => `fav ${id}`));
  for (const id of listedIDs({ kind: "workspace", data: d.store.workspace })) out.add(`team ${id}`);
  for (const db of d.store.databases.values()) for (const id of listedIDs({ kind: "database", data: db })) out.add(`db ${id}`);
  return out;
}

/**
 * `calm`: keine Überschneidung beim Schicken, keine verlorene Antwort, und zwischen zwei Schritten vergeht mehr Zeit, als
 * zwei Pushs aneinander vorbeilaufen können (`LIST_RACE_MS`). Dann bleibt auch jede Entfernung.
 */
async function play(seed: number, kind: { devices: number; old?: boolean; calm?: boolean }) {
  const r = random(seed), t = await pair(1);
  const all = [t.a];
  for (let i = 1; i < kind.devices; i++) all.push(device(t.server, `DEV0000${i}`, undefined, { skew: r.below(3) === 0 ? r.below(8000) - 4000 : 0, old: !!kind.old && i === kind.devices - 1 }));
  for (const d of all) await d.sync.syncOnce();
  const pages = Array.from({ length: 4 }, (_, i) => createPage(t.a.store, { title: `P${i}` }));
  for (const d of all) await d.sync.syncOnce();
  const made = new Set<string>(), gone = new Set<string>(), again = new Set<string>(), changed = new Set<string>();
  let n = 0;
  const columns = (d: Device) => d.store.databases.get(t.databaseID)!.properties.filter((p) => p.type === "multiSelect" || p.type === "status").map((p) => p.id);
  const ops: ((d: Device) => void)[] = [
    (d) => { const p = r.of(columns(d)); if (p) addOption(d.store, t.databaseID, p, `o${n++}`); },
    (d) => { t.tag(d, r.of(t.rows)!, `t${n++}`); },
    (d) => { t.tag(d, r.of(t.rows)!, "same"); },
    (d) => { const o = r.of(t.col(d).options ?? []); if (o) { changed.add(`db ${t.tags}/${o.id}`); updateOption(d.store, t.databaseID, t.tags, o.id, (x) => { if (r.chance(0.5)) x.name = `r${n++}`; else x.color = r.of(["red", "blue", "green"])!; }); } },
    (d) => { const o = r.of(t.col(d).options ?? []); if (o) deleteOption(d.store, t.databaseID, t.tags, o.id); },
    (d) => updateProperty(d.store, t.databaseID, t.tags, (p) => { p.options = [...(p.options ?? [])].reverse(); }),
    (d) => { const p = r.of(columns(d)); if (p) updateProperty(d.store, t.databaseID, p, (x) => { x.name = `c${n++}`; }); },
    (d) => { createTeamspace(d.store, `ts${n++}`); },
    (d) => { const s = r.of(d.store.workspace.teamspaces ?? []); if (s) { changed.add(`team ${s.id}`); renameTeamspace(d.store, s.id, `ts${n++}`); } },
    (d) => { const s = r.of(d.store.workspace.teamspaces ?? []); if (s) deleteTeamspace(d.store, s.id); },
    (d) => setFavorite(d.store, [r.of(pages)!], r.chance(0.6)),
    (d) => { const id = createPage(d.store, { title: `F${n++}` }); setFavorite(d.store, [id], true); },
    (d) => { d.store.undo(); },
  ];
  const steps = 40;
  for (let i = 0; i < steps; i++) {
    pass(r.chance(0.1) ? r.below(6 * 3600_000) : r.below(4000) + (kind.calm ? 20_000 : 0));
    const at = r.below(all.length), d = all[at]!;
    if (r.chance(0.6)) {
      const before = listed(d);
      r.of(ops)!(d);
      const after = listed(d);
      for (const id of after) if (!before.has(id)) (made.has(id) || gone.has(id) ? again : made).add(id);
      for (const id of before) if (!after.has(id)) gone.add(id);
      continue;
    }
    if (r.chance(0.12)) { all[at] = device(t.server, d.node, d.db, d.opts); continue; }
    const other = r.of(all.filter((x) => x !== d));
    const trouble = r.below(kind.calm ? 2 : 6);
    if (trouble === 1) d.line.before = (url) => { if (url.includes("/push")) throw new TypeError("cut"); };
    if (trouble === 2) d.line.after = (url) => { if (url.includes("/push")) throw new TypeError("lost"); };
    // Ein anderes Gerät schickt, während dieses gerade nachgesehen hat bzw. sein Push unterwegs ist
    if (trouble === 3 && other) d.line.before = async (url) => { if (url.includes("/push")) { delete d.line.before; await other.sync.syncOnce().catch(() => undefined); } };
    await d.sync.syncOnce().catch((e: unknown) => { if (!(e instanceof TypeError)) throw e; });
    delete d.line.before;
    delete d.line.after;
    // Beide sind gerade verbunden: Das andere Gerät holt gleich darauf, was seinen Stand ersetzt hat
    if (trouble === 3 && other) { pass(1500); await other.sync.syncOnce(); }
  }
  await settleApart(t.server, kind.calm ? 20_000 : 50, all, seed);
  const now = listed(t.server);
  // Verweise in den Zellen und Gruppen stimmen auf jedem Gerät überein (derselbe Stand); neu Angelegtes ist da
  const lost = [...made].filter((id) => !gone.has(id) && !now.has(id)), back = [...gone].filter((id) => !changed.has(id) && !again.has(id) && now.has(id));
  return { lost, back, made: made.size };
}

describe("Zufällige Abläufe", () => {
  const SEEDS = Number(process.env.BASED_SEEDS ?? 60), FROM = Number(process.env.BASED_SEED ?? 1);
  const seeds = Array.from({ length: SEEDS }, (_, i) => FROM + i);
  for (const devices of [2, 3]) {
    it(`${devices} Geräte, Abbrüche, Neustarts, gleichzeitige Pushs: gleicher Stand, nichts Angelegtes fehlt`, { timeout: 120_000 }, async () => {
      for (const seed of seeds) expect({ seed, lost: (await play(seed, { devices })).lost }).toEqual({ seed, lost: [] });
    });
    if (devices === 3) it("ein Push kam nie an, und eine Option darin kennt das andere Gerät von woanders: Die neuen darin bleiben", async () => {
      expect((await play(9065, { devices })).lost).toEqual([]);
    });
    it(`${devices} Geräte nacheinander: auch Entferntes bleibt weg`, { timeout: 120_000 }, async () => {
      for (const seed of seeds) {
        const { lost, back } = await play(seed, { devices, calm: true });
        expect({ seed, lost, back }).toEqual({ seed, lost: [], back: [] });
      }
    });
    it(`${devices} Geräte, eines mit der Vorversion: Es kommt zur Ruhe`, { timeout: 120_000 }, async () => {
      for (const seed of seeds) expect((await play(seed, { devices, old: true })).made).toBeGreaterThan(0);
    });
  }
});
