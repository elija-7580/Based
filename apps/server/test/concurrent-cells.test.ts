// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zellen mit mehreren Einträgen und Terminserien von mehreren Geräten zugleich, am echten Server: Er nennt, welche Stände
// er angenommen hat, also darf auch bei verlorenen Anfragen und falsch gehenden Uhren nichts fehlen. Die Regeln selbst:
// packages/core/test/merge-cells.test.ts. Länger: BASED_MODEL_RUNS=200 BASED_MODEL_SEED=1
import { addRow, canonicalStringify, createDatabase, setRelation, WorkspaceStore, type PropertyValue } from "@based/core";
import { changeWorkspaceEvent, workspaceEvents } from "@based/brain/calendar";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it, vi } from "vitest";
import type * as Core from "@based/core";
import { startApp, TOKEN } from "./helpers.js";

/** Führt gerade ein Gerät der Vorversion zusammen? */
let before = false;
vi.mock("@based/core", async (load) => (await import("../../../packages/sync/test/previous-merge.js")).withPrevious(await load<typeof Core>(), () => before));

const RUNS = Number(process.env.BASED_MODEL_RUNS ?? 6), SEED = Number(process.env.BASED_MODEL_SEED ?? 1);
let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
type Has = { store: WorkspaceStore };
const ids = (d: Has, row: string, p: string) => ((Object.values(d.store.blocks.get(row)?.values?.[p] ?? {})[0] as { _0?: string[] } | undefined)?._0 ?? []);

/** Aufgaben und Projekte, in beide Richtungen verknüpft: `many` ohne Grenze, `one` höchstens ein Projekt, `parent` ↔ `subs`. */
async function setup(rnd: () => number = Math.random) {
  const app = await startApp();
  close = () => app.close();
  const store = app.sync.store, tasksDB = createDatabase(store, { parent: "w", title: "Aufgaben" }).databaseID, projectsDB = createDatabase(store, { parent: "w", title: "Projekte" }).databaseID;
  const links = [["many", "manyBack", projectsDB], ["one", "oneBack", projectsDB], ["parent", "subs", tasksDB]] as const;
  store.transact("Spalten", (tx) => {
    const tasks = structuredClone(store.databases.get(tasksDB)!), projects = structuredClone(store.databases.get(projectsDB)!);
    tasks.properties.push({ id: "tags", name: "tags", type: "multiSelect" } as never);
    for (const [p, q, to] of links) {
      tasks.properties.push({ id: p, name: p, type: "relation", relation: { databaseID: to, syncedPropertyID: q, ...(p === "one" ? { limitOne: true } : {}) } } as never);
      (to === tasksDB ? tasks : projects).properties.push({ id: q, name: q, type: "relation", relation: { databaseID: tasksDB, syncedPropertyID: p } } as never);
    }
    for (const data of [tasks, projects]) tx.put({ kind: "database", data });
  });
  const tasks = [0, 1, 2].map(() => addRow(store, tasksDB)!), projects = [0, 1].map(() => addRow(store, projectsDB)!);
  const start = Date.UTC(2027, 0, 4, 9);
  const event = changeWorkspaceEvent(store, { kind: "create", fields: { title: "Team", startMs: start, endMs: start + 3_600_000, allDay: false, zone: "UTC", recurrence: { frequency: "daily" } } as never });
  const line = { faults: false };
  const device = async (i: number, skew = 0, old = false) => {
    const db = openNodeDatabase(":memory:");
    const open = () => {
      const ws = openWorkspace(db, { node: `CELLS00${i}`, propertyRecords: store.propertyRecords });
      ws.store.clock.wallClock = () => Date.now() + skew;
      const sync = new SyncClient(ws.store, ws.persistence, { baseURL: app.url, token: TOKEN, fetch: async (input, init) => {
        if (line.faults && rnd() < 0.08) throw new TypeError("request lost");
        const reply = await fetch(input, init);
        if (line.faults && rnd() < 0.15) throw new TypeError("reply lost");
        return reply;
      } });
      if (old) {
        const inside = sync as unknown as { mergeIncoming: (...args: unknown[]) => unknown }, merge = inside.mergeIncoming.bind(sync);
        Object.assign(sync, { tidyRelations: () => {}, mergeIncoming: (...args: unknown[]) => { before = true; try { return merge(...args); } finally { before = false; } } });
      }
      return { ...ws, sync };
    };
    const d = { ...open(), reopen: () => { Object.assign(d, open()); } };
    await d.sync.syncOnce();
    return d;
  };
  type Device = Awaited<ReturnType<typeof device>>;
  const tag = (d: Device, row: string, tags: string[]) => d.store.transact("Set", (tx) => tx.setCell(row, "tags", { multiSelect: { _0: tags } } as PropertyValue));
  /** Vorkommen im Januar. */
  const days = (d: Has) => workspaceEvents(d.store, { fromMs: start - 86_400_000, toMs: start + 30 * 86_400_000, zone: "UTC" });
  const occurrence = (d: Device, date: string, title: string | null) => {
    const e = days(d).find((x) => x.ref!.endsWith(date));
    if (!e) return false;
    changeWorkspaceEvent(d.store, title === null ? { kind: "delete", ref: e.ref!, scope: "occurrence" } : { kind: "update", ref: e.ref!, scope: "occurrence", fields: { ...e, title } });
    return true;
  };
  const oneSided = (d: Has) => links.flatMap(([p, q, to]) => {
    const others = to === tasksDB ? tasks : projects;
    return [...tasks.flatMap((r) => ids(d, r, p).filter((x) => !ids(d, x, q).includes(r))), ...others.flatMap((r) => ids(d, r, q).filter((x) => !ids(d, x, p).includes(r)))].map((x) => `${p} ${x}`);
  });
  const settle = async (...all: Device[]) => {
    for (let i = 0; i < 6; i++) for (const d of all) await d.sync.syncOnce();
    const seq = app.sync.persistence.maxSeq();
    for (const d of all) await d.sync.syncOnce();
    expect(app.sync.persistence.maxSeq()).toBe(seq); // kein Hin und Her
    for (const d of all) for (const id of [...tasks, ...projects, event]) expect(canonicalStringify(d.store.record(`block:${id}`) ?? null)).toBe(canonicalStringify(store.record(`block:${id}`) ?? null));
  };
  return { app, store, tasks, projects, event, device, tag, days, occurrence, oneSided, settle, line };
}

it("Tags, Unteraufgaben und zwei Projekte: beide Geräte behalten ihre, und beide Seiten stimmen überein", async () => {
  const t = await setup(), a = await t.device(1), b = await t.device(2), [x, y, z] = t.tasks as [string, string, string], [alpha, beta] = t.projects as [string, string];
  t.tag(a, x, ["A"]);
  setRelation(a.store, x, "subs", [y]);
  setRelation(a.store, y, "one", [alpha]);
  setRelation(a.store, z, "one", [alpha]);
  await new Promise((r) => setTimeout(r, 5));
  t.tag(b, x, ["B"]);
  setRelation(b.store, x, "subs", [z]);
  setRelation(b.store, x, "one", [alpha]);
  setRelation(b.store, z, "one", [beta]);
  await Promise.all([a.sync.syncOnce(), b.sync.syncOnce()]);
  await t.settle(a, b);
  expect(ids(t, x, "tags").sort()).toEqual(["A", "B"]);
  expect(ids(t, x, "subs").sort()).toEqual([y, z].sort());
  expect(ids(t, alpha, "oneBack").sort()).toEqual([x, y].sort());
  expect(ids(t, beta, "oneBack")).toEqual([z]);
  expect(t.oneSided(t)).toEqual([]);
});

it("Serie: abgesagt, ein Tag geändert, umbenannt; ein alter Editor nimmt nichts zurück", async () => {
  const t = await setup(), a = await t.device(1), b = await t.device(2);
  t.occurrence(a, "2027-01-05", null);
  await new Promise((r) => setTimeout(r, 5));
  t.occurrence(b, "2027-01-06", "Mit Anna");
  const open = t.days(b).find((e) => e.ref!.endsWith("2027-01-07"))!; // Editor an b, bevor beides zusammenkommt
  await t.settle(a, b);
  for (const d of [a, b, t]) {
    const all = t.days(d);
    expect(all.some((e) => e.ref!.endsWith("2027-01-05"))).toBe(false);
    expect(all.find((e) => e.ref!.endsWith("2027-01-06"))?.title).toBe("Mit Anna");
  }
  expect(() => changeWorkspaceEvent(b.store, { kind: "update", ref: open.ref!, scope: "series", fields: { ...open } })).toThrow("Reopen");
});

it("Serie verschoben, dort ein Tag geändert, den es danach nicht mehr gibt: Die Serie lässt sich weiter bearbeiten", async () => {
  const t = await setup(), a = await t.device(1), b = await t.device(2), first = t.days(a)[0]!, move = 5 * 86_400_000;
  t.occurrence(b, "2027-01-05", "Mit Anna");
  changeWorkspaceEvent(a.store, { kind: "update", ref: first.ref!, scope: "series", fields: { ...first, startMs: first.startMs + move, endMs: first.endMs + move } });
  await t.settle(a, b);
  const now = t.days(a);
  expect(now[0]!.startMs).toBe(first.startMs + move);
  changeWorkspaceEvent(a.store, { kind: "update", ref: now[0]!.ref!, scope: "series", fields: { ...now[0]!, title: "Neu" } });
  await t.settle(a, b);
  expect(t.days(t).every((e) => e.title === "Neu")).toBe(true);
});

for (const last of ["gelöscht", "geändert"]) it(`Serie hier gelöscht, dort ein Tag geändert; zuletzt ${last}: Das gilt, wie bei jedem Block`, async () => {
  const t = await setup(), a = await t.device(1), b = await t.device(2), ref = t.days(a)[0]!.ref!;
  const steps = [() => changeWorkspaceEvent(a.store, { kind: "delete", ref, scope: "series" }), () => t.occurrence(b, "2027-01-06", "Mit Anna")];
  for (const step of last === "gelöscht" ? steps.reverse() : steps) { step(); await new Promise((r) => setTimeout(r, 5)); }
  await t.settle(a, b);
  expect(t.days(t).some((e) => e.title === "Mit Anna")).toBe(last === "geändert");
});

/** `faults`: verlorene Anfragen und Antworten. `old`: das dritte Gerät ist eines der Vorversion. */
async function run(seed: number, faults: boolean, old = false) {
  const rnd = random(seed), pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)]!, t = await setup(rnd);
  const all = [];
  for (let i = 0; i < 3; i++) all.push(await t.device(i, pick([0, 0, -2000, 3000, -30_000]), old && i === 2));
  type Device = (typeof all)[number];
  const have = (d: Has) => new Set([
    ...t.tasks.flatMap((r) => [...ids(d, r, "tags").map((x) => `tag ${r} ${x}`), ...ids(d, r, "many").map((x) => `many ${r} ${x}`), ...ids(d, r, "parent").map((x) => `parent ${r} ${x}`), ...ids(d, r, "subs").map((x) => `parent ${x} ${r}`)]),
    ...t.projects.flatMap((p) => ids(d, p, "manyBack").map((r) => `many ${r} ${p}`)),
    ...Object.keys((d.store.blocks.get(t.event)?.props as { calendarEvent?: { exceptions?: object } } | undefined)?.calendarEvent?.exceptions ?? {}).map((day) => `day ${day}`),
  ]);
  const made = new Set<string>(), gone = new Set<string>(), again = new Set<string>();
  let n = 0;
  const toggle = (d: Device, row: string, p: string, x: string) => { const now = ids(d, row, p); setRelation(d.store, row, p, now.includes(x) ? now.filter((y) => y !== x) : [...now, x]); };
  const ops: ((d: Device) => void)[] = [
    (d) => { const row = pick(t.tasks); t.tag(d, row, [...ids(d, row, "tags"), `t${n++}`]); },
    (d) => { const row = pick(t.tasks), now = ids(d, row, "tags"); if (now.length > 1) t.tag(d, row, now.filter((x) => x !== now[0])); },
    (d) => { if (rnd() < 0.5) toggle(d, pick(t.tasks), "many", pick(t.projects)); else toggle(d, pick(t.projects), "manyBack", pick(t.tasks)); },
    (d) => { if (rnd() < 0.5) toggle(d, pick(t.tasks), "one", pick(t.projects)); else toggle(d, pick(t.projects), "oneBack", pick(t.tasks)); },
    (d) => { const row = pick(t.tasks), x = pick(t.tasks.filter((y) => y !== row)); toggle(d, row, pick(["parent", "subs"]), x); },
    (d) => { const day = `2027-01-${10 + Math.floor(rnd() * 15)}`; t.occurrence(d, day, rnd() < 0.5 ? null : `Tag ${n++}`); },
    (d) => { d.store.setText(pick([...t.tasks, ...t.projects]), `Titel ${n++}`); },
  ];
  t.line.faults = faults;
  for (let i = 0; i < 70; i++) {
    const d = pick(all), dice = rnd();
    if (dice < 0.55) {
      const was = have(d);
      pick(ops)(d);
      const is = have(d);
      for (const x of is) if (!was.has(x)) (made.has(x) || gone.has(x) ? again : made).add(x);
      for (const x of was) if (!is.has(x)) gone.add(x);
    } else if (dice < 0.93) await d.sync.syncOnce().catch(() => undefined);
    else d.reopen();
    if (rnd() < 0.2) await new Promise((r) => setTimeout(r, 1));
  }
  t.line.faults = false;
  await t.settle(...all);
  const end = have(t);
  const result = { lost: [...made].filter((x) => !gone.has(x) && !end.has(x)), back: [...gone].filter((x) => !again.has(x) && end.has(x)), oneSided: t.oneSided(t) };
  await close!();
  close = undefined;
  return { made: made.size, ...result };
}

for (const kind of ["ohne Störung", "mit verlorenen Anfragen", "eines mit der Vorversion"] as const) it(`zufällig, drei Geräte, ${kind}`, async () => {
  const bad: unknown[] = [], faults = kind !== "ohne Störung", old = kind === "eines mit der Vorversion";
  let made = 0, back = 0;
  for (let seed = SEED; seed < SEED + RUNS; seed++) {
    const r = await run(seed, faults, old);
    made += r.made;
    back += r.back.length;
    // Reißt die Verbindung zwischen den beiden Seiten ab, kommt eine gelöste Verknüpfung selten zurück: besser als eine, die fehlt
    if (!old && r.lost.length + r.oneSided.length + (faults ? r.back.filter((x) => !/^(many|parent)/.test(x)) : r.back).length > 0) bad.push({ seed, ...r });
  }
  if (process.env.BASED_MODEL_RUNS) process.stderr.write(`concurrent-cells ${kind}: ${RUNS} runs, ${made} made, ${back} back, bad ${bad.length} ${JSON.stringify(bad)}\n`);
  expect(bad).toEqual([]);
}, RUNS * 5000 + 20_000);
