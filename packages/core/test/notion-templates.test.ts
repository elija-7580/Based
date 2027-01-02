// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Datenbankvorlagen aus Notion (#899): Name, Inhalt, Werte und Standard über `data_sources/{id}/templates`, auf dem API-
// und dem Hybridweg. Ein erneuter Import behält, was in Based geändert wurde. Alle Daten sind erfunden.
import { describe, expect, it } from "vitest";
import {
  addRow, addTemplate, deleteTemplate, emptyTrash, HybridNotionImport, IMPORT_MARK_KEYS, MemoryHybridState, MemoryPersistence, NotionClient, NotionWorkspaceImport, openNotionExport,
  QueryEngine, rowsOf, setDefaultTemplate, setValue, storeHybridTarget, templatesOf, WorkspaceStore,
} from "../src/index.js";
import type { Block, JSONValue, NotionTransport } from "../src/index.js";
import { IDS, smallWorld, uid, type World } from "./fixtures/hybrid-world.js";

const BUG = uid(7, 1), WEEKLY = uid(7, 2), SECRET = uid(7, 3);
const DS = IDS.TASKS_DS;
const nap = { requestsPerSecond: 0, sleep: async () => {} };
const plain = (t: Block["text"]) => (typeof t === "string" ? t : (t ?? []).map((r) => r.t ?? "").join(""));
const done = (v: boolean): Record<string, JSONValue> => ({ Done: { id: "dn", type: "checkbox", checkbox: v } });

/** Zwei lesbare Vorlagen (eine davon Standard) und eine, deren Seite Notion nicht herausgibt. */
function templateWorld(): World {
  const w = smallWorld();
  const tasks = w.databases.get(IDS.TASKS)!;
  tasks.properties.Nr = { id: "nr", name: "Nr", type: "unique_id", unique_id: { prefix: "T" } };
  w.template(tasks, BUG, "Bug", { values: { ...done(true), Nr: { id: "nr", type: "unique_id", unique_id: { prefix: "T", number: 99 } } },
    body: [{ t: "p", id: uid(0xb, 70), text: "Steps to reproduce" }, { t: "toggle", id: uid(0xb, 71), text: "Logs", children: [{ t: "p", id: uid(0xb, 72), text: "Paste here" }] }] });
  w.template(tasks, WEEKLY, "Weekly review", { isDefault: true, body: [{ t: "p", id: uid(0xb, 73), text: "What went well" }] });
  w.template(tasks, SECRET, "Secret", { shared: false });
  return w;
}

type Run = (w: World, transport?: NotionTransport) => Promise<string>;
function setup(path: "api" | "hybrid") {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" }), state = new MemoryHybridState();
  const run: Run = async (w, transport = w.transport()) => {
    if (path === "api") return (await new NotionWorkspaceImport("secret_x", transport, { client: nap }).run([], store, undefined)).warnings.join("\n");
    const r = await new HybridNotionImport(new NotionClient("secret_x", transport, nap), openNotionExport(w.zip()), storeHybridTarget(store, state), undefined,
      { clock: () => new Date("2026-11-05T10:00:00Z") }).run("full");
    expect(r.remaining).toBe(0);
    return [...r.state.warnings, ...r.state.deviations.map((d) => `${d.kind}: ${d.title}`)].join("\n");
  };
  const names = () => templatesOf(store, DS).map((b) => plain(b.text));
  const body = (id: string) => store.descendants(id).map((x) => plain(store.blocks.get(x)!.text));
  const col = (name: string) => store.databases.get(DS)!.properties.find((p) => p.name === name)!.id;
  return { store, run, names, body, col };
}

/** Der Weg zu Notion, auf dem ein Pfad anders antwortet. */
const answering = (w: World, path: string, status: number, body: JSONValue = { code: "object_not_found", message: "no" }): NotionTransport => {
  const inner = w.transport();
  return { send: (m, url, h, b, s) => (new URL(url).pathname === "/v1/" + path ? Promise.resolve({ status, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) }) : inner.send(m, url, h, b, s)) };
};

describe.each(["api", "hybrid"] as const)("Notion-Vorlagen · %s", (path) => {
  it("übernimmt Name, Inhalt, Werte und Standard; eine nicht lesbare Vorlage steht im Bericht", async () => {
    const { store, run, names, body, col } = setup(path);
    const w = templateWorld(), report = await run(w);
    expect(names()).toEqual(["Bug", "Weekly review"]);
    expect(store.databases.get(DS)!.defaultTemplateID).toBe(WEEKLY);
    expect(body(BUG)).toEqual(["Steps to reproduce", "Logs", "Paste here"]);
    expect(store.blocks.get(BUG)!.values).toEqual({ [col("Done")]: { checkbox: { _0: true } } });
    expect(report).toContain("“Secret”");
    expect(report).not.toContain("“Bug”");
    expect(report).not.toMatch(/missingInZip|onlyInZip/);
    // Vorlagen sind keine Zeilen und liegen nicht lose in der Seitenleiste.
    expect(new QueryEngine(store).run(store.views.get(uid(0x99, 1))!).rows.map((r) => r.id).sort()).toEqual([IDS.T1, IDS.T2]);
    expect(store.children("w")).not.toContain(BUG);
  });

  it("„Neu“ nimmt die Standardvorlage, eine andere lässt sich wählen; die neue Zeile gilt nicht als importiert", async () => {
    const { store, run, body, col } = setup(path);
    const w = templateWorld();
    await run(w);
    const standard = addRow(store, DS)!, bug = addRow(store, DS, { template: BUG })!;
    expect(body(standard)).toEqual(["What went well"]);
    expect(body(bug)).toEqual(["Steps to reproduce", "Logs", "Paste here"]);
    expect(store.blocks.get(bug)!.values![col("Done")]).toEqual({ checkbox: { _0: true } });
    for (const id of [bug, ...store.descendants(bug)]) for (const k of [...IMPORT_MARK_KEYS, "importPending"]) expect(store.blocks.get(id)).not.toHaveProperty(k);
    const report = await run(w);
    for (const id of [standard, bug]) expect(store.blocks.get(id)!.trashedAt).toBeUndefined();
    expect(report).not.toContain("deletedInNotion");
  });

  it("erneuter Import: nichts doppelt, Unverändertes folgt Notion, Geändertes bleibt", async () => {
    const { store, run, names, body } = setup(path);
    const w = templateWorld();
    await run(w);
    store.setText(BUG, "Bug (ours)");
    store.setText(uid(0xb, 73), "Our question");
    const size = store.blocks.size;
    await run(w);
    expect(store.blocks.size).toBe(size);
    expect(names()).toEqual(["Bug (ours)", "Weekly review"]);
    expect(body(WEEKLY)).toEqual(["Our question"]);
    // In Notion: Standard gewechselt, neue Vorlage.
    const tasks = w.databases.get(IDS.TASKS)!;
    w.template(tasks, uid(7, 4), "Idea");
    for (const t of tasks.templates!) t.is_default = t.id === BUG;
    await run(w);
    expect(names()).toEqual(["Bug (ours)", "Weekly review", "Idea"]);
    expect(store.databases.get(DS)!.defaultTemplateID).toBe(BUG);
  });

  it("die eigene Wahl der Standardvorlage gewinnt, auch „keine“", async () => {
    for (const choice of ["own", undefined]) {
      const { store, run } = setup(path);
      const w = templateWorld();
      await run(w);
      const mine = choice && addTemplate(store, DS, "Mine");
      setDefaultTemplate(store, DS, mine);
      await run(w);
      expect(store.databases.get(DS)!.defaultTemplateID).toBe(mine);
      if (mine) expect(templatesOf(store, DS).map((b) => b.id)).toEqual([BUG, WEEKLY, mine]);
    }
  });

  it("in Based gelöschte Vorlagen kommen nicht zurück, auch nicht aus einem geleerten Papierkorb", async () => {
    const { store, run, names } = setup(path);
    const w = templateWorld();
    await run(w);
    deleteTemplate(store, DS, WEEKLY);
    await run(w);
    expect(names()).toEqual(["Bug"]);
    emptyTrash(store);
    await run(w);
    expect(store.blocks.has(WEEKLY)).toBe(false);
    expect(store.blocks.has(uid(0xb, 73))).toBe(false);
    expect(names()).toEqual(["Bug"]);
    expect(store.databases.get(DS)!.defaultTemplateID).toBeUndefined();
  });

  it("nicht mehr lesbar oder in Notion gelöscht: Vorlage und Standard bleiben in Based", async () => {
    const { store, run, names } = setup(path);
    const w = templateWorld();
    await run(w);
    w.pages.get(WEEKLY)!.shared = false;
    await run(w);
    expect(names()).toEqual(["Bug", "Weekly review"]);
    expect(store.databases.get(DS)!.defaultTemplateID).toBe(WEEKLY);
    const report = await run(w, answering(w, `data_sources/${DS}/templates`, 404));
    expect(report).toContain("Templates of “Tasks”");
    expect(names()).toEqual(["Bug", "Weekly review"]);
    expect(store.databases.get(DS)!.defaultTemplateID).toBe(WEEKLY);
    w.databases.get(IDS.TASKS)!.templates = [];
    await run(w);
    expect(names()).toEqual(["Bug", "Weekly review"]);
  });

  it("liest lange Listen ganz und hält eine unbrauchbare Antwort nie für „keine Vorlagen“", async () => {
    const { run, names } = setup(path);
    const w = smallWorld(), tasks = w.databases.get(IDS.TASKS)!;
    for (let i = 0; i < 101; i++) w.template(tasks, uid(7, 100 + i), `T${i}`);
    await run(w);
    expect(names()).toHaveLength(101);
    await expect(run(w, answering(w, `data_sources/${DS}/templates`, 200, { object: "list" }))).rejects.toThrow(/unreadable/);
  });

  it("meldet Platzhalter wie „heute“ und Werte ohne Platz in Based", async () => {
    const { run, body } = setup(path);
    const w = smallWorld(), tasks = w.databases.get(IDS.TASKS)!;
    tasks.properties.Odd = { id: "od", name: "Odd", type: "hologram", hologram: {} };
    w.template(tasks, BUG, "Daily", { values: { Odd: { id: "od", type: "hologram", hologram: "x" } }, body: [{ t: "raw", id: uid(0xb, 80), type: "paragraph", body: { rich_text: [
      { type: "mention", mention: { type: "template_mention", template_mention: { type: "template_mention_date", template_mention_date: "today" } }, plain_text: "@Today", href: null, annotations: {} }] } }] });
    const report = await run(w);
    expect(body(BUG)).toEqual(["@Today"]);
    expect(report).toMatch(/placeholder/);
    expect(report).toMatch(/Template “Daily”.*Odd/);
  });
});

it("Werte einer geänderten Vorlage bleiben beim erneuten Import", async () => {
  const { store, run, col } = setup("api");
  const w = templateWorld();
  await run(w);
  setValue(store, BUG, col("Done"), { checkbox: { _0: false } });
  w.pages.get(BUG)!.edited = "2026-10-30T08:00:00.000Z";
  await run(w);
  expect(store.blocks.get(BUG)!.values![col("Done")]).toEqual({ checkbox: { _0: false } });
  expect(rowsOf(store, DS).filter((r) => r.props?.isTemplate !== true)).toHaveLength(2);
});
