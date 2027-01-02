// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #898: Vorschau vor dem Schreiben und Bericht mit Zielen, für den API- und den Hybridimport. Dieselbe Fixture-Welt wie
// beim Hybridimport (test/fixtures/hybrid-world.ts).
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
  HybridNotionImport, ImportCancelled, MemoryHybridState, MemoryPersistence, NotionClient, NotionWorkspaceImport, WorkspaceStore, hybridReportLines, openNotionExport, resolveImportPlaces, storeHybridTarget,
  type HybridMode, type NotionPreview,
} from "../src/index.js";
import { IDS, smallWorld, uid, type World } from "./fixtures/hybrid-world.js";

const nap = { requestsPerSecond: 0, sleep: async () => {} };
const MINUTE = 60_000;

function setup(w: World) {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });
  const state = new MemoryHybridState();
  let now = Date.parse("2026-11-05T10:00:00Z");
  const clock = () => new Date(now);
  const seen: NotionPreview[] = [];
  const asking = (answer: boolean | (() => boolean)) => (p: NotionPreview) => { seen.push(p); return Promise.resolve(typeof answer === "function" ? answer() : answer); };
  return {
    store, state, seen, later: (ms: number) => { now += ms; },
    hybrid: (answer: boolean | (() => boolean), mode: HybridMode = "full") =>
      new HybridNotionImport(new NotionClient("secret_x", w.transport(), nap), openNotionExport(w.zip()), storeHybridTarget(store, state), undefined, { clock, confirm: asking(answer) }).run(mode),
    api: (answer: boolean | (() => boolean), targets: string[] = []) =>
      new NotionWorkspaceImport("secret_x", w.transport(), { client: nap, confirm: asking(answer), clock }).run(targets, store, undefined),
  };
}
const size = (s: WorkspaceStore) => [s.blocks.size, s.databases.size, s.views.size];

describe.each(["api", "hybrid"] as const)("Vorschau vor dem Schreiben (%s)", (path) => {
  it("nennt Seiten, Zeilen, Datenbanken und Quelle, ohne etwas zu schreiben", async () => {
    const t = setup(smallWorld());
    let during: number[] = [];
    const before = size(t.store);
    await t[path](() => { during = size(t.store); return true; });
    expect(during).toEqual(before);
    expect(t.seen).toHaveLength(1);
    expect(t.seen[0]).toMatchObject({ source: path === "api" ? "everything" : "export", pages: 6, rows: 4, databases: 2, atLeast: false, roots: ["Home", "Other tree"], rootCount: 2 });
    expect(t.store.blocks.get(IDS.HOME)).toBeDefined();
  });

  it("abgelehnt: keine Records, und ein früherer Stand bleibt", async () => {
    const w = smallWorld(), t = setup(w);
    await t[path](true);
    const before = size(t.store), state = structuredClone(t.state.state);
    w.page(uid(1, 50), "New page", { body: [] });
    if (path === "api") await expect(t.api(false)).rejects.toBeInstanceOf(ImportCancelled);
    else expect((await t.hybrid(false)).cancelled).toBe(true);
    expect(size(t.store)).toEqual(before);
    expect(t.state.state).toEqual(state);
  });

  it("unveränderte Quelle: die Struktur wird nach der Bestätigung nicht noch einmal geholt", async () => {
    const w = smallWorld(), t = setup(w);
    let atPreview = 0;
    await t[path](() => { atPreview = w.get("rows"); return true; });
    expect(atPreview).toBeGreaterThan(0);
    expect(w.get("rows")).toBe(atPreview);
  });

  it("geänderte Quelle: Based liest neu und sagt es", async () => {
    const w = smallWorld(), t = setup(w);
    const r = await t[path](() => {
      const p = w.pages.get(IDS.HOME)!;
      p.title = "Home, renamed"; p.edited = "2026-11-05T10:01:00.000Z";
      return true;
    });
    expect(t.store.blocks.get(IDS.HOME)?.text).toEqual(expect.stringContaining("renamed"));
    const warnings = "state" in r ? r.state.warnings : r.warnings;
    expect(warnings.join("\n")).toContain("Notion changed after the preview");
  });

  it("nach langem Warten wird neu gelesen: Notions Dateiadressen sind dann abgelaufen", async () => {
    const w = smallWorld(), t = setup(w);
    let atPreview = 0;
    await t[path](() => { atPreview = w.get("rows"); t.later(40 * MINUTE); return true; });
    expect(w.get("rows")).toBeGreaterThan(atPreview);
  });

  it("zweiter Import nach Vorschau: nichts doppelt, lokale Änderungen bleiben", async () => {
    const w = smallWorld(), t = setup(w);
    await t[path](true);
    t.store.transact("edit", (tx) => tx.update(IDS.SPEC, (b) => { b.text = "Spec, mine"; }));
    const before = size(t.store);
    await t[path](true);
    expect(size(t.store)).toEqual(before);
    expect(t.store.blocks.get(IDS.SPEC)?.text).toBe("Spec, mine");
  });

  it("nennt bekannte Abweichungen von Ansichten und Spalten schon vorher", async () => {
    const w = lossyWorld(), t = setup(w);
    await t[path](false).catch(() => undefined);
    expect(t.seen[0]!.limits.join("\n")).toMatch(/“Feed view” is a feed view/);
    expect(t.seen[0]!.limits.join("\n")).toMatch(/Button actions ignored/);
  });
});

/** Eine Ansicht, die Based als Tabelle übernimmt, und eine Schaltfläche, die nichts auslöst. */
function lossyWorld(): World {
  const w = smallWorld(), tasks = w.databases.get(IDS.TASKS)!;
  tasks.properties.Go = { id: "go", name: "Go", type: "button", button: {} };
  tasks.views.push({ object: "view", id: uid(0x99, 60), name: "Feed view", type: "feed", data_source_id: tasks.ds, parent: { type: "database_id", database_id: tasks.id }, filter: null, sorts: [], configuration: { type: "feed" } });
  return w;
}

it("nur gewählte Links: die Zahlen sind Mindestangaben, kein Seiteninhalt wird vorher gelesen", async () => {
  const w = smallWorld(), t = setup(w);
  let read = -1;
  await t.api(() => { read = w.get("children"); return true; }, [IDS.HOME]);
  expect(read).toBe(0);
  expect(t.seen[0]).toMatchObject({ source: "links", atLeast: true, pages: 1, roots: ["Home"] });
  expect(t.store.blocks.get(IDS.DEEP)).toBeDefined();
});

describe("Ziele im Bericht", () => {
  const linesOf = async (path: "api" | "hybrid", w = lossyWorld()) => {
    const t = setup(w), r = await t[path](true);
    const lines = "state" in r ? hybridReportLines(r.state) : r.warnings.map((text) => ({ text, places: r.places?.[text] ?? [] }));
    const find = (part: string) => resolveImportPlaces(t.store, lines.find((l) => l.text.includes(part))?.places ?? []);
    return { ...t, find };
  };

  it.each(["api", "hybrid"] as const)("verlinkt Ansicht und Spalte (%s)", async (path) => {
    const { find } = await linesOf(path);
    expect(find("is a feed view")).toEqual([{ kind: "view", title: "Feed view", open: IDS.TASKS }]);
    expect(find("Button actions ignored")).toEqual([{ kind: "column", title: "Tasks / Go", open: IDS.TASKS }]);
  });

  it("verlinkt Seiten mit Abweichungen zwischen Export und Notion", async () => {
    const w = smallWorld();
    w.pages.get(IDS.NOTES)!.inZip = false;
    const { find } = await linesOf("hybrid", w);
    expect(find("in Notion but not in the export")).toEqual([{ kind: "page", title: "Notes", open: IDS.NOTES }]);
  });

  it("verlinkt die Seite einer fehlenden Datei und eines nicht lesbaren Blocks", async () => {
    const w = smallWorld(), home = w.pages.get(IDS.HOME)!;
    home.icon = { type: "file", file: { url: "https://files.example.com/gone.png" } };
    const { find } = await linesOf("api", w);
    expect(find("gone.png")).toEqual([{ kind: "page", title: "Home", open: IDS.HOME }]);
  });

  it("nennt den Grund, wenn das Ziel fehlt", async () => {
    const { store, find } = await linesOf("api");
    store.transact("trash", (tx) => tx.update(IDS.TASKS, (b) => { b.trashedAt = store.now(); }));
    expect(find("is a feed view")).toEqual([{ kind: "view", title: "Feed view", missing: "in the trash" }]);
    expect(resolveImportPlaces(store, [{ kind: "page", id: uid(9, 9), title: "Elsewhere" }])).toEqual([{ kind: "page", title: "Elsewhere", missing: "not in this workspace" }]);
    expect(resolveImportPlaces(store, [{ kind: "view", title: "Hidden", missing: "its database isn't shared with the integration" }])).toEqual([{ kind: "view", title: "Hidden", missing: "its database isn't shared with the integration" }]);
  });
});

it.each(["api", "hybrid"] as const)("gekürzte Listen von Notion: die Zahlen sind Mindestangaben (%s)", async (path) => {
  const w = smallWorld(), send = w.transport();
  const t = setup(Object.assign(Object.create(w) as World, { transport: () => ({ send: async (...a: Parameters<typeof send.send>) => {
    const r = await send.send(...a);
    if (!a[1].endsWith("/search") || a[3]?.includes('"sort"')) return r;
    return { ...r, body: new TextEncoder().encode(JSON.stringify({ ...(JSON.parse(new TextDecoder().decode(r.body)) as object), request_status: { type: "incomplete", incomplete_reason: "query_result_limit_reached" } })) };
  } }) }));
  await t[path](true);
  expect(t.seen[0]).toMatchObject({ atLeast: true, capped: true, subpages: false, files: true });
});

it("Hybrid: Konkretes steht vor allgemeinen Hinweisen, in Vorschau und Bericht", async () => {
  const t = setup(lossyWorld()), r = await t.hybrid(true);
  for (const list of [t.seen[0]!.limits, hybridReportLines(r.state).map((l) => l.text)]) {
    const general = list.findIndex((x) => x.startsWith("Synced blocks")), own = list.findIndex((x) => x.startsWith("Button actions ignored"));
    expect(own).toBeGreaterThanOrEqual(0);
    expect(own).toBeLessThan(general);
  }
});

/** Räumt den Speicher wirklich auf, ohne eigenen Startschalter für die Tests. */
function collector(): () => Promise<void> {
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  return async () => { for (let i = 0; i < 3; i++) { await new Promise((r) => setTimeout(r)); gc(); } };
}

it("Hybrid: vor dem Neulesen sind die Dateien der alten Struktur frei", async () => {
  const w = smallWorld(), send = w.transport(), collect = collector(), first: WeakRef<ArrayBufferLike>[] = [];
  w.pages.get(IDS.HOME)!.icon = { type: "file", file: { url: "https://files.notion.test/icon.png" } };
  let confirmed = false, held: number | undefined;
  const transport = () => ({ send: async (...a: Parameters<typeof send.send>) => {
    if (a[1].startsWith("https://files.notion.test/")) {
      const body = new Uint8Array(1 << 20).fill(7);
      if (!confirmed) first.push(new WeakRef(body.buffer));
      else { await collect(); held = first.filter((r) => r.deref() !== undefined).length; }
      return { status: 200, headers: {}, body };
    }
    return send.send(...a);
  } });
  const t = setup(Object.assign(Object.create(w) as World, { transport }));
  await t.hybrid(() => { confirmed = true; w.pages.get(IDS.HOME)!.edited = "2026-11-05T09:59:00.000Z"; return true; });
  expect(first.length).toBeGreaterThan(0);
  expect(held).toBe(0);
});

describe("„Update from Notion“ kommt nicht durch", () => {
  const after = async () => {
    const w = smallWorld(), t = setup(w);
    await t.hybrid(true);
    return { w, t, before: structuredClone(t.state.state) };
  };
  it("gescheitert: der fertige Stand und seine Zeitmarke bleiben, und der nächste Abgleich geht", async () => {
    const { w, t, before } = await after();
    expect(before?.phase).toBe("done");
    w.broken.add("*");
    await expect(t.hybrid(true, "delta")).rejects.toThrow();
    expect(t.state.state).toEqual(before);
    w.broken.clear();
    expect((await t.hybrid(true, "delta")).state).toMatchObject({ phase: "done", mode: "delta" });
  });
  it("abgebrochen: ebenso", async () => {
    const { w, t, before } = await after();
    const r = await new HybridNotionImport(new NotionClient("secret_x", w.transport(), nap), undefined, storeHybridTarget(t.store, t.state), undefined, { isCancelled: () => true }).run("delta");
    expect(r.cancelled).toBe(true);
    expect(t.state.state).toEqual(before);
  });
});
