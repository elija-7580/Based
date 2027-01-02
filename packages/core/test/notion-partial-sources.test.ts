// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622: dieselbe Regel auf den anderen Wegen. Mit Token nennt die Abfrage jede Zeile; der Hybrid-Import räumt nie;
// ohne Token beweist nur „…_all.csv“ eine vollständige Liste. Alles erfunden.
import { describe, expect, it } from "vitest";
import {
  HybridNotionImport, MemoryAssetSink, MemoryHybridState, MemoryPersistence, NotionClient, NotionWorkspaceImport, offlineNotionSource, openNotionExport, parseNotionDescription, plainText, storeHybridTarget,
  WorkspaceStore, type JSONValue, type NotionTransport,
} from "../src/index.js";
import { listsEveryRow } from "../src/interop/row-files.js";
import { IDS, smallWorld, type World } from "./fixtures/hybrid-world.js";
import { dbNamed, describeWorld, dsOf, jsonl, rowNamed } from "./fixtures/notion-description.js";
import { htmlExport, labWorld, nestedZip, type RWorld } from "./fixtures/notion-real-export.js";

const nap = { requestsPerSecond: 0, sleep: async () => {} };
const newStore = () => new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
const alive = (s: WorkspaceStore, id: string) => { const b = s.blocks.get(id); return b !== undefined && b.trashedAt === undefined; };
const column = (s: WorkspaceStore, ds: string, name: string) => s.databases.get(ds)!.properties.find((p) => p.name === name)!.id;
/** „Plan“ gibt es in Notion nicht mehr. */
function withoutPlan(w: World) { const t = w.databases.get(IDS.TASKS)!; t.rows = t.rows.filter((id) => id !== IDS.T2); w.pages.delete(IDS.T2); return w; }

describe("mit Token", () => {
  const api = (w: World, s: WorkspaceStore, targets: string[] = [], transport: NotionTransport = w.transport()) => new NotionWorkspaceImport("secret_x", transport, { client: nap }).run(targets, s, undefined);

  it("eine Zeile, die die Abfrage nicht mehr nennt, kommt in den Papierkorb und steht im Bericht", async () => {
    const s = newStore();
    await api(smallWorld(), s);
    const r = await api(withoutPlan(smallWorld()), s);
    expect([alive(s, IDS.T1), alive(s, IDS.T2)]).toEqual([true, false]);
    expect(r.warnings.join("\n")).toContain("“Plan”");
  });

  it("nur eine Zeilenseite: sie bleibt in ihrer Datenbank, mit Text und allen Werten, ebenso die andere Zeile", async () => {
    const s = newStore();
    await api(smallWorld(), s);
    const before = [IDS.T1, IDS.T2].map((id) => structuredClone(s.blocks.get(id)!));
    for (let n = 0; n < 2; n++) {
      await api(smallWorld(), s, [IDS.T1]);
      for (const b of before) expect([s.blocks.get(b.id)!.parent, s.blocks.get(b.id)!.values, alive(s, b.id)]).toEqual([b.parent, b.values, true]);
    }
  });

  it("scheitert die Abfrage der Zeilen, gilt keine als gelöscht", async () => {
    const s = newStore(), w = smallWorld(), inner = w.transport();
    await api(smallWorld(), s);
    const refuse: NotionTransport = { send: async (method, url, headers, body) => (new URL(url).pathname.endsWith(`data_sources/${IDS.TASKS_DS}/query`)
      ? { status: 404, headers: {}, body: new TextEncoder().encode(JSON.stringify({ object: "error", code: "object_not_found", message: "no" } satisfies JSONValue)) } : inner.send(method, url, headers, body)) };
    await api(w, s, [], refuse).catch(() => undefined);
    expect([alive(s, IDS.T1), alive(s, IDS.T2)]).toEqual([true, true]);
    expect(s.blocks.get(IDS.T1)!.values![column(s, IDS.TASKS_DS, "Done")]).toEqual({ checkbox: { _0: true } });
  });
});

it("Hybrid: eine Zeile, die in Notion fehlt, bleibt mit ihren Werten", async () => {
  const s = newStore();
  const run = (w: World) => new HybridNotionImport(new NotionClient("secret_x", w.transport(), nap), openNotionExport(w.zip()), storeHybridTarget(s, new MemoryHybridState()), undefined, { clock: () => new Date("2026-11-05T10:00:00Z") }).run("full");
  await run(smallWorld());
  const values = structuredClone(s.blocks.get(IDS.T2)!.values);
  for (let n = 0; n < 2; n++) { await run(withoutPlan(smallWorld())); expect([alive(s, IDS.T2), s.blocks.get(IDS.T2)!.values, s.blocks.get(IDS.T2)!.parent]).toEqual([true, values, "d:" + IDS.TASKS_DS]); }
});

describe("ohne Token", () => {
  async function run(s: WorkspaceStore, w: RWorld, described: boolean, drop: (file: string) => boolean = () => false) {
    const files = Object.fromEntries(Object.entries(htmlExport(w, { folderIDs: true, viewCSV: true })).filter(([f]) => !drop(f))), index = openNotionExport(nestedZip(files));
    const src = await offlineNotionSource(index, parseNotionDescription(described ? jsonl(describeWorld(w)) : ""));
    await new HybridNotionImport(new NotionClient("offline", src.transport, nap), index, storeHybridTarget(s, new MemoryHybridState()), new MemoryAssetSink(), { exportOnly: false, exportSkewHours: -1e6, templates: false }).run("full");
  }
  it.each([["mit Beschreibung", true, false], ["ohne Beschreibung", false, false], ["ohne Beschreibung und ohne „_all.csv“", false, true]])("%s: eine fehlende Zeile und die Werte einer fehlenden Spalte bleiben", async (_n, described, noAll) => {
    const s = newStore(), full = labWorld(), part = labWorld(), d = dbNamed(part, "Projects"), beta = rowNamed(dbNamed(full, "Projects"), "Beta"), alpha = rowNamed(dbNamed(full, "Projects"), "Alpha");
    await run(s, full, described);
    const ds = s.blocks.get(alpha)!.parent.slice(2), budget = column(s, ds, "Budget"), was = structuredClone(s.blocks.get(alpha)!.values![budget]);
    expect(was).toBeDefined();
    if (described) expect(ds).toBe(dsOf(d.id));
    const gone = d.rows.find((r) => r.title === "Beta")!.id;
    for (const r of [...part.dbs.values()].flatMap((x) => x.rows)) for (const v of Object.values(r.values)) if (typeof v === "object" && "rel" in v) v.rel = v.rel.filter((id) => id !== gone);
    for (const b of [...part.pages.values()].flatMap((p) => p.body)) if (b.t === "linked") b.rows = b.rows.filter((id) => id !== gone);
    d.rows = d.rows.filter((r) => r.title !== "Beta");
    if (noAll) d.props = d.props.filter((p) => p.name !== "Budget");
    for (let n = 0; n < 2; n++) {
      await run(s, part, described, (f) => noAll && f.endsWith("_all.csv"));
      expect([alive(s, beta), plainText(s.blocks.get(beta)!.text), s.blocks.get(alpha)!.values![budget]]).toEqual([true, "Beta", was]);
    }
  });
});

it.each([["Tasks 0123456789abcdef0123456789abcdef_all.csv", true], ["Tasks 0123456789abcdef0123456789abcdef.csv", false], ["Tasks 0123456789abcdef0123456789abcdef_All.csv", false], ["Tasks 0123456789abcdef0123456789abcdef_Not_all.csv", false], ["Tasks_all.csv", false]])(
  "„%s“ beweist eine vollständige Liste: %s", (path, whole) => { expect(listsEveryRow(path)).toBe(whole); });
