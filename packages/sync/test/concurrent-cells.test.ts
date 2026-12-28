// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zwei oder drei Geräte ändern dieselbe Zelle mit mehreren Einträgen (Tags, Personen, Dateien, Relationen) oder denselben
// Termin, ohne voneinander zu wissen: Es bleibt, was jede Seite hinzugefügt hat, beide Seiten einer two-way-Relation
// zeigen aufeinander, und alle Geräte und der Server enden beim selben Stand. Die Regeln einzeln: packages/core/test/merge-cells.test.ts
import { afterAll, describe, expect, it, vi } from "vitest";
import type * as Core from "@based/core";
import { addRow, canonicalStringify, createDatabase, setRelation, type PropertyValue, type WireRecord } from "@based/core";
import { openWorkspace, SyncClient, type SqlDatabase } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

/** Führt gerade ein Gerät der Vorversion zusammen? */
let before = false;
vi.mock("@based/core", async (load) => (await import("./previous-merge.js")).withPrevious(await load<typeof Core>(), () => before));

let clock = 1_800_000_000_000;
const pass = (ms: number) => { clock += ms; };
/** `none`: führt nichts zusammen; `lists`: nur Listen und Text (Vorversion). */
type Old = "none" | "lists" | undefined;

function device(server: FakeServer, node: string, db: SqlDatabase = openNodeDatabase(), opts: { skew?: number; old?: Old } = {}) {
  const { store, persistence } = openWorkspace(db, { node, propertyRecords: server.store.propertyRecords });
  store.clock.wallClock = () => (clock += 1) + (opts.skew ?? 0);
  const line: { before?: (url: string) => unknown; after?: (url: string) => unknown } = {};
  const fetcher: typeof fetch = async (i, o) => {
    await line.before?.(String(i));
    const r = await server.fetch(i, o);
    await line.after?.(String(i));
    return r;
  };
  const sync = new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: fetcher, pageSize: 500 });
  const inside = sync as unknown as { mergeIncoming: (...args: unknown[]) => WireRecord[] };
  if (opts.old === "none") Object.assign(sync, { mergeIncoming: (r: WireRecord[]) => r, mergeBeforePush: async () => {}, tidyRelations: () => {} });
  if (opts.old === "lists") {
    const merge = inside.mergeIncoming.bind(sync);
    Object.assign(sync, { tidyRelations: () => {}, mergeIncoming: (...args: unknown[]) => { before = true; try { return merge(...args); } finally { before = false; } } });
  }
  return { store, persistence, db, sync, line, node, opts };
}
type Device = ReturnType<typeof device>;
type Has = { store: Device["store"] };

function differences(x: Device["store"], y: Device["store"]): string[] {
  const of = (s: Device["store"]) => new Set(s.allRecords().filter((r) => r.data.stamp?.millis !== 0).map((r) => canonicalStringify(r)));
  const a = of(x), b = of(y);
  return [...[...a].filter((r) => !b.has(r)).map((r) => `hier ${r}`), ...[...b].filter((r) => !a.has(r)).map((r) => `dort ${r}`)];
}
/** Besteht ein Gerät der Vorversion auf seinem Stand, gibt das neue nach einigen Antworten nach. */
async function settle(server: FakeServer, all: readonly Device[], gap = 50, seed?: number) {
  let quiet = 0;
  for (let i = 0; i < (all.some((d) => d.opts.old) ? 60 : 14) && quiet < 2; i++) {
    const seq = server.persistence.maxSeq();
    for (const d of all) { pass(gap); await d.sync.syncOnce(); }
    quiet = server.persistence.maxSeq() === seq ? quiet + 1 : 0;
  }
  expect({ seed, quiet }).toEqual({ seed, quiet: 2 }); // kein Hin und Her
  for (const d of all) expect({ seed, d: differences(d.store, server.store) }).toEqual({ seed, d: [] });
}

const LINKS = [["tasks", "project", "projects", "tasks"], ["tasks", "parent", "tasks", "subtasks"], ["tasks", "one", "projects", "ones"], ["tasks", "desk", "projects", "seat"]] as const;
/** `one`: jede Aufgabe höchstens ein Projekt; `desk`/`seat`: eins zu eins; die übrigen ohne Grenze. */
const LIMITED = new Set(["one", "desk", "seat"]);
const LISTS = ["multiSelect", "person", "files"] as const;
const EVENT = "event1";

async function setup(n = 2) {
  const server = new FakeServer();
  server.store.clock.wallClock = () => (clock += 1);
  const all = ["AAAAAAAA", "BBBBBBBB", "CCCCCCCC"].slice(0, n).map((x) => device(server, x));
  const a = all[0]!, ids: Record<string, string> = {};
  for (const name of ["tasks", "projects"]) ids[name] = createDatabase(a.store, { parent: "w", title: name }).databaseID;
  a.store.transact("Spalten", (tx) => {
    const dbs = Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, structuredClone(a.store.databases.get(id)!)]));
    for (const kind of LISTS) dbs.tasks!.properties.push({ id: kind, name: kind, type: kind } as never);
    for (const [from, p, to, q] of LINKS) {
      dbs[from]!.properties.push({ id: p, name: p, type: "relation", relation: { databaseID: ids[to], syncedPropertyID: q, ...(LIMITED.has(p) ? { limitOne: true } : {}) } } as never);
      dbs[to]!.properties.push({ id: q, name: q, type: "relation", relation: { databaseID: ids[from], syncedPropertyID: p, ...(LIMITED.has(q) ? { limitOne: true } : {}) } } as never);
    }
    for (const d of Object.values(dbs)) tx.put({ kind: "database", data: d });
    tx.put({ kind: "block", data: { id: EVENT, type: "calendarEvent", parent: "w", sk: "zz", text: "Team", createdAt: 0, updatedAt: 0, props: { calendarEvent: { v: 1, revision: "r0", title: "Team", startMs: Date.UTC(2027, 0, 4, 9), endMs: Date.UTC(2027, 0, 4, 10), allDay: false, zone: "UTC", location: "", recurrence: { frequency: "daily" } } } } as never });
  });
  const tasks = Array.from({ length: 4 }, () => addRow(a.store, ids.tasks!)!), projects = Array.from({ length: 3 }, () => addRow(a.store, ids.projects!)!);
  for (const d of [a, ...all]) await d.sync.syncOnce();
  pass(60_000);
  const cell = (d: Has, row: string, p: string) => ((Object.values(d.store.blocks.get(row)?.values?.[p] ?? {})[0] as { _0?: unknown[] } | undefined)?._0 ?? []).map((x) => (typeof x === "string" ? x : (x as { name: string }).name));
  /** Wie Tippen in der Zelle: eine geleerte hat keinen Wert mehr. */
  const put = (d: Device, row: string, kind: string, names: readonly string[]) => d.store.transact("Set", (tx) => {
    if (names.length > 0) return tx.setCell(row, kind, { [kind]: { _0: names.map((x) => (kind === "files" ? { name: x, asset: { id: `asset-${x}`, name: x } } : x)) } } as unknown as PropertyValue);
    tx.update(row, (b) => { const { [kind]: _, ...rest } = b.values ?? {}; b.values = rest; });
  });
  const link = (d: Device, row: string, p: string, targets: string[]) => setRelation(d.store, row, p, targets);
  type Event = Record<string, unknown> & { exceptions?: Record<string, unknown>; title: string; revision: string };
  const event = (d: Has) => (d.store.blocks.get(EVENT)?.props as { calendarEvent?: Event } | undefined)?.calendarEvent;
  const change = (d: Device, f: (e: Event) => void) => d.store.transact("Edit event", (tx) => tx.update(EVENT, (b) => {
    const e = structuredClone((b.props as unknown as { calendarEvent: Event }).calendarEvent);
    f(e);
    e.revision = `${d.node}-${clock}`;
    b.props = { ...b.props, calendarEvent: e } as never;
    b.text = e.title;
  }));
  /** Verweise, denen die Gegenseite fehlt. */
  const oneSided = (d: Has) => LINKS.flatMap(([from, p, to, q]) => {
    const [x, y] = [from, to].map((n) => (n === "tasks" ? tasks : projects)) as [string[], string[]];
    return [...x.flatMap((r) => cell(d, r, p).filter((t) => !cell(d, t, q).includes(r)).map((t) => `${p} ${r}→${t}`)), ...y.flatMap((r) => cell(d, r, q).filter((t) => !cell(d, t, p).includes(r)).map((t) => `${q} ${r}→${t}`))];
  });
  return { server, all, a, b: all[1]!, c: all[2]!, ids, tasks, projects, cell, put, link, event, change, oneSided };
}

for (const last of ["a", "b"] as const) describe(`${last} ändert zuletzt`, () => {
  /** Beide ändern getrennt; dann ist Ruhe, und jedes Gerät zeigt dasselbe. */
  async function apart(edit: (t: Awaited<ReturnType<typeof setup>>, d: Device, me: "a" | "b") => void, before?: (t: Awaited<ReturnType<typeof setup>>) => void) {
    const t = await setup();
    before?.(t);
    await settle(t.server, t.all);
    pass(60_000);
    for (const me of last === "a" ? ["b", "a"] as const : ["a", "b"] as const) { edit(t, t[me], me); pass(1000); }
    await settle(t.server, [t.b, t.a]);
    expect(t.oneSided(t.server)).toEqual([]);
    return t;
  }
  for (const kind of LISTS) it(`${kind}: beide Einträge bleiben, Entferntes bleibt weg`, async () => {
    const t = await apart((t, d, me) => t.put(d, t.tasks[0]!, kind, me === "a" ? ["alt", "weg", "A"] : ["alt", "B"]), (t) => t.put(t.a, t.tasks[0]!, kind, ["alt", "weg"]));
    expect(t.cell(t.server, t.tasks[0]!, kind).sort()).toEqual(["A", "B", "alt"]);
  });
  it("Unteraufgaben: alle hängen an der Aufgabe", async () => {
    const t = await apart((t, d, me) => { for (const n of me === "a" ? [1] : [2, 3]) t.link(d, t.tasks[0]!, "subtasks", [...t.cell(d, t.tasks[0]!, "subtasks"), t.tasks[n]!]); });
    expect(t.cell(t.server, t.tasks[0]!, "subtasks").sort()).toEqual(t.tasks.slice(1).sort());
  });
  it("zwei Aufgaben an dasselbe Projekt: Es nennt beide", async () => {
    const t = await apart((t, d, me) => t.link(d, t.tasks[me === "a" ? 0 : 1]!, "one", [t.projects[0]!]));
    expect(t.cell(t.server, t.projects[0]!, "ones").sort()).toEqual(t.tasks.slice(0, 2).sort());
  });
  it("dieselbe Aufgabe an zwei Projekte: ohne Grenze an beiden, mit Grenze nur am späteren", async () => {
    const t = await apart((t, d, me) => { for (const p of ["project", "one"]) t.link(d, t.tasks[0]!, p, [t.projects[me === "a" ? 0 : 1]!]); });
    const [alpha, beta] = t.projects as [string, string, string], names = (p: string, q: string) => [alpha, beta].filter((x) => t.cell(t.server, x, q).includes(t.tasks[0]!)).length + t.cell(t.server, t.tasks[0]!, p).length;
    expect(names("project", "tasks")).toBe(4);
    expect(names("one", "ones")).toBe(2);
    expect(t.cell(t.server, t.tasks[0]!, "one")).toEqual([last === "a" ? alpha : beta]);
  });
  it("eins zu eins: zwei Aufgaben an denselben Platz", async () => {
    const t = await apart((t, d, me) => t.link(d, t.tasks[me === "a" ? 0 : 1]!, "desk", [t.projects[0]!]));
    expect(t.cell(t.server, t.projects[0]!, "seat")).toEqual([t.tasks[last === "a" ? 0 : 1]]);
  });
  it("Serie: hier abgesagt, dort umbenannt und ein Tag geändert", async () => {
    const t = await apart((t, d, me) => t.change(d, (e) => {
      if (me === "a") e.exceptions = { "2027-01-05": null };
      else Object.assign(e, { title: "Standup", exceptions: { "2027-01-06": { title: "Mit Anna" } } });
    }));
    expect(t.event(t.server)).toMatchObject({ title: "Standup", exceptions: { "2027-01-05": null, "2027-01-06": { title: "Mit Anna" } } });
    expect(t.server.store.blocks.get(EVENT)?.text).toBe("Standup");
  });
  // Wie bei jedem endgültig gelöschten Block: Das Spätere gilt, auf jedem Gerät
  it("Serie hier gelöscht, dort ein Tag geändert: das Spätere", async () => {
    const t = await apart((t, d, me) => {
      if (me === "a") d.store.transact("Delete event", (tx) => tx.remove(`block:${EVENT}`));
      else t.change(d, (e) => { e.exceptions = { "2027-01-06": null }; });
    });
    expect(!!t.event(t.server)).toBe(last === "b");
  });
});

it("die Gegenseite kommt erst mit einem späteren Push, dazwischen startet die App neu", async () => {
  const t = await setup(), [task] = t.tasks as [string], [alpha, beta] = t.projects as [string, string];
  t.link(t.a, task, "one", [alpha]);
  pass(1000);
  t.link(t.b, task, "one", [beta]);
  // Nur die Aufgabe kommt an, dann reißt die Verbindung ab; das Projekt folgt, nachdem b schon zusammengeführt hat
  const half = t.a.store.record(`block:${task}`)!;
  await t.server.fetch("https://based.test/sync/v2/push", { method: "POST", headers: { Authorization: `Bearer ${t.server.token}`, "content-type": "application/json" }, body: JSON.stringify({ records: [half], deletions: [] }) });
  await t.b.sync.syncOnce();
  expect(t.cell(t.b, task, "one")).toEqual([beta]);
  const b = device(t.server, "BBBBBBBB", t.b.db);
  await b.sync.syncOnce();
  await settle(t.server, [t.a, b]);
  expect(t.oneSided(t.server)).toEqual([]);
  expect(t.cell(t.server, alpha, "ones")).toEqual([]);
});

// MARK: Zufällige Abläufe

function random(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  return { below: (n: number) => Math.floor(next() * n), chance: (p: number) => next() < p, of: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! };
}

/**
 * `calm`: kein Abbruch, keine Überschneidung beim Schicken; dann bleibt auch jede Entfernung. Dieser Server nennt nicht,
 * was bei ihm ankam (`blind`); der echte tut es: apps/server/test/concurrent-cells.test.ts
 */
async function play(seed: number, kind: { devices: number; old?: Old; calm?: boolean }) {
  // Neu geöffnet: „Undo“ soll nicht die Tabellen selbst zurücknehmen
  const r = random(seed), t = await setup(1), all = [device(t.server, "AAAAAAAA", t.a.db)];
  for (let i = 1; i < kind.devices; i++) all.push(device(t.server, `DEV0000${i}`, undefined, { skew: r.below(3) === 0 ? r.below(8000) - 4000 : 0, old: i === kind.devices - 1 ? kind.old : undefined }));
  for (const d of all) await d.sync.syncOnce();
  pass(60_000);
  /** Einträge ohne Grenze: Was hinzugefügt und nie entfernt wurde, muss am Ende da sein. */
  const entries = (d: Has) => new Set([
    ...t.tasks.flatMap((row) => LISTS.flatMap((k) => t.cell(d, row, k).map((x) => `${k} ${row} ${x}`))),
    // Eine Verknüpfung zählt einmal, egal auf welcher Seite sie steht
    ...t.tasks.flatMap((row) => ["project", "parent"].flatMap((p) => t.cell(d, row, p).map((x) => `${p} ${row} ${x}`))),
    ...t.tasks.flatMap((row) => t.cell(d, row, "subtasks").map((x) => `parent ${x} ${row}`)),
    ...t.projects.flatMap((row) => t.cell(d, row, "tasks").map((x) => `project ${x} ${row}`)),
    ...Object.entries(t.event(d)?.exceptions ?? {}).map(([day]) => `day ${day}`),
  ]);
  const made = new Set<string>(), gone = new Set<string>(), again = new Set<string>();
  let n = 0;
  const toggle = (now: string[], x: string) => (now.includes(x) ? now.filter((y) => y !== x) : [...now, x]);
  const ops: ((d: Device) => void)[] = [
    (d) => { const k = r.of(LISTS), row = r.of(t.tasks.slice(0, 2)); t.put(d, row, k, [...t.cell(d, row, k), `${k}${n++}`]); },
    (d) => { const k = r.of(LISTS), row = r.of(t.tasks.slice(0, 2)), now = t.cell(d, row, k); if (now.length > 0) t.put(d, row, k, toggle(now, r.of(now))); },
    (d) => { const k = r.of(LISTS), row = r.of(t.tasks.slice(0, 2)); t.put(d, row, k, t.cell(d, row, k).reverse()); },
    ...[0, 1, 2].map(() => (d: Device) => {
      const [from, p, to, q] = r.of(LINKS), x = r.chance(0.5) ? [from, p, to] as const : [to, q, from] as const;
      const row = r.of(x[0] === "tasks" ? t.tasks : t.projects), target = r.of((x[2] === "tasks" ? t.tasks : t.projects).filter((y) => y !== row));
      t.link(d, row, x[1], toggle(t.cell(d, row, x[1]), target));
    }),
    (d) => { d.store.transact("Titel", (tx) => tx.update(r.of([...t.tasks, ...t.projects]), (b) => { b.text = `Titel ${n++}`; })); },
    (d) => { if (t.event(d)) t.change(d, (e) => { const what = r.below(3); if (what === 0) e.title = `Termin ${n++}`; else if (what === 1) e.location = `Ort ${n++}`; else e.exceptions = { ...e.exceptions, [`2027-01-${10 + r.below(9)}`]: r.chance(0.5) ? null : { title: `Tag ${n++}` } }; }); },
    // „Undo“ lässt stehen, was inzwischen von anderen kam: Von einer Verknüpfung bliebe so vielleicht nur eine Seite
    (d) => { const was = t.oneSided(d).length; if (d.store.undo() && t.oneSided(d).length > was) d.store.redo(); },
  ];
  for (let i = 0; i < 40; i++) {
    pass(r.chance(0.1) ? r.below(6 * 3600_000) : r.below(4000) + (kind.calm ? 20_000 : 0));
    const at = r.below(all.length), d = all[at]!;
    if (r.chance(0.6)) {
      const was = entries(d);
      r.of(ops)(d);
      const is = entries(d);
      for (const id of is) if (!was.has(id)) (made.has(id) || gone.has(id) ? again : made).add(id);
      for (const id of was) if (!is.has(id)) gone.add(id);
      continue;
    }
    if (r.chance(0.12)) { all[at] = device(t.server, d.node, d.db, d.opts); continue; }
    const other = all.filter((x) => x !== d)[r.below(all.length - 1)], trouble = kind.calm ? 0 : r.below(6);
    if (trouble === 1) d.line.before = (url) => { if (url.includes("/push")) throw new TypeError("cut"); };
    if (trouble === 2) d.line.after = (url) => { if (url.includes("/push")) throw new TypeError("lost"); };
    if (trouble === 3 && other) d.line.before = async (url) => { if (url.includes("/push")) { delete d.line.before; await other.sync.syncOnce().catch(() => undefined); } };
    await d.sync.syncOnce().catch((e: unknown) => { if (!(e instanceof TypeError)) throw e; });
    delete d.line.before;
    delete d.line.after;
    if (trouble === 3 && other) { pass(1500); await other.sync.syncOnce(); }
  }
  await settle(t.server, all, kind.calm ? 20_000 : 50, seed);
  const now = entries(t.server);
  return { lost: [...made].filter((id) => !gone.has(id) && !now.has(id)), back: [...gone].filter((id) => !again.has(id) && now.has(id)), oneSided: t.oneSided(t.server), made: made.size };
}

describe("Zufällige Abläufe", () => {
  const SEEDS = Number(process.env.BASED_SEEDS ?? 40), FROM = Number(process.env.BASED_SEED ?? 1);
  const seeds = Array.from({ length: SEEDS }, (_, i) => FROM + i), count = { runs: 0, lost: 0, back: 0, oneSided: 0 };
  afterAll(() => { if (process.env.BASED_SEEDS) console.info(count); });
  for (const devices of [2, 3]) {
    it(`${devices} Geräte nacheinander: nichts fehlt, Entferntes bleibt weg, beide Seiten stimmen`, { timeout: 300_000 }, async () => {
      for (const seed of seeds) {
        const { lost, back, oneSided } = await play(seed, { devices, calm: true });
        expect({ seed, lost, back, oneSided }).toEqual({ seed, lost: [], back: [], oneSided: [] });
      }
    });
    it(`${devices} Geräte, Abbrüche, Neustarts, gleichzeitige Pushs: gleicher Stand, beide Seiten stimmen`, { timeout: 300_000 }, async () => {
      for (const seed of seeds) {
        const { lost, back, oneSided } = await play(seed, { devices });
        count.runs++; count.lost += lost.length; count.back += back.length; count.oneSided += oneSided.length;
        expect({ seed, oneSided }).toEqual({ seed, oneSided: [] });
      }
    });
    for (const old of ["none", "lists"] as const) it(`${devices} Geräte, eines mit ${old === "none" ? "einer alten" : "der vorigen"} Version: Es kommt zur Ruhe`, { timeout: 300_000 }, async () => {
      for (const seed of seeds) expect((await play(seed, { devices, old })).made).toBeGreaterThan(0);
    });
  }
});
