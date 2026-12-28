// BSD-225 Teil 2: Autofill – Prompt, Antwort → Wert je Typ, ein Undo-Schritt, Abbruch.
import { createDatabase, MemoryPersistence, WorkspaceStore, type PropertySchema } from "@based/core";
import { describe, expect, it } from "vitest";
import { applyAutofill, autoFillCell, autofillPrompt, autofillValue, proposeAutofill, rowContext, runAutofill, valueText } from "./logic/autofill.js";

const sel: PropertySchema = { id: "s", name: "Area", type: "select", options: [{ id: "o1", name: "Work", color: "blue" }, { id: "o2", name: "Home", color: "green" }] };

describe("Autofill: Antwort → Wert", () => {
  it("Select/Status nach Optionsnamen (Groß/klein, Anführungszeichen egal), sonst nichts", () => {
    expect(autofillValue(sel, "\"work\".")).toEqual({ select: { _0: "o1" } });
    expect(autofillValue({ ...sel, type: "status" }, "Home")).toEqual({ status: { _0: "o2" } });
    expect(autofillValue(sel, "Garden")).toBeUndefined();
  });
  it("Multi-Select kommagetrennt, „none“ leert; Checkbox ja/nein; Text erste Zeile", () => {
    expect(autofillValue({ ...sel, type: "multiSelect" }, "Work, home, Work")).toEqual({ multiSelect: { _0: ["o1", "o2"] } });
    expect(autofillValue({ ...sel, type: "multiSelect" }, "none")).toBeNull();
    expect(autofillValue({ id: "c", name: "Urgent", type: "checkbox" }, "Yes.")).toEqual({ checkbox: { _0: true } });
    expect(autofillValue({ id: "c", name: "Urgent", type: "checkbox" }, "maybe")).toBeUndefined();
    expect(autofillValue({ id: "t", name: "Summary", type: "text" }, "\n  Short summary\nmore")).toEqual({ text: { _0: "Short summary" } });
  });
  it("Prompt nennt Property, Optionen und Zeilentext", () => {
    const p = autofillPrompt(sel, "Buy milk");
    expect(p).toContain("Property: Area");
    expect(p).toContain("Work, Home");
    expect(p).toContain("Buy milk");
  });
});

describe("Autofill: alle Zeilen, ein Undo-Schritt", () => {
  it("füllt jede Zeile, schreibt einmal, Undo nimmt alles zurück; Abbruch schreibt das bisher Gefüllte", async () => {
    let t = 0;
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
    const made = createDatabase(store, { parent: "w", title: "Tasks", sampleRows: 3, undoable: false });
    const db0 = structuredClone(store.databases.get(made.databaseID)!);
    db0.properties.push(sel);
    store.transact("schema", (tx) => tx.put({ kind: "database", data: db0 }), { undoable: false });
    const db = store.databases.get(made.databaseID)!;
    const rows = store.children("d:" + db.id);
    expect(rows.length).toBe(3);
    expect(rowContext(store, rows[0]!)).toBeTruthy();
    const answers = ["Work", "Home", "Garden"];
    let i = 0;
    const ai = { available: () => true, write: async () => answers[i++]! };
    const seen: number[] = [];
    const r = await runAutofill(store, db, sel, ai, new AbortController().signal, (s) => seen.push(s.done));
    expect(r).toEqual({ done: 3, total: 3, filled: 2 });
    expect(seen).toEqual([0, 1, 2, 3]);
    expect(rows.map((id) => store.blocks.get(id)!.values?.s)).toEqual([{ select: { _0: "o1" } }, { select: { _0: "o2" } }, undefined]);
    store.undo();
    expect(rows.map((id) => store.blocks.get(id)!.values?.s)).toEqual([undefined, undefined, undefined]);

    const c = new AbortController();
    i = 0;
    const r2 = await runAutofill(store, db, sel, { available: () => true, write: async () => { const a = answers[i++]!; if (i === 1) c.abort(); return a; } }, c.signal);
    expect(r2.filled).toBe(1);
    expect(store.blocks.get(rows[0]!)!.values?.s).toEqual({ select: { _0: "o1" } });
  });
});

describe("⌘Z in Datenbank-Ansichten (BSD-293)", () => {
  it("⌘Z = undo, ⇧⌘Z / ⌘Y = redo, Strg ebenso; sonst nichts", async () => {
    const { undoKey } = await import("./DatabaseView.js");
    const k = (key: string, o: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => undoKey({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o });
    expect(k("z", { metaKey: true })).toBe("undo");
    expect(k("Z", { metaKey: true, shiftKey: true })).toBe("redo");
    expect(k("y", { ctrlKey: true })).toBe("redo");
    expect(k("z")).toBeUndefined();
    expect(k("z", { metaKey: true, altKey: true })).toBeUndefined();
    // Das erste Laden von DatabaseView (mit Astryx-Feldern, BSD-375) braucht unter Last mehr als die Standard-5 s.
  }, 30_000);
});

describe("Diagramm-Farben (BSD-216)", () => {
  it("auto lässt Optionsfarben, colorful verteilt Farben, eine Farbe färbt alles", async () => {
    const { themedPoints } = await import("./layouts/Chart.js");
    const pts = [{ key: "a", label: "A", value: 1, color: "pink" }, { key: "b", label: "B", value: 2 }] as never[];
    expect(themedPoints(pts, undefined)).toBe(pts);
    expect(themedPoints(pts, "auto")).toBe(pts);
    expect(themedPoints(pts, "colorful").map((p) => p.color)).toEqual(["blue", "green"]);
    expect(themedPoints(pts, "green").map((p) => p.color)).toEqual(["green", "green"]);
  });
});

describe("Personen-Auswahl (BSD-216)", () => {
  it("Namen aus der Datenbank und bekannte Namen, gefiltert, ohne Gewählte und ohne Doppelte", async () => {
    const { personSuggestions } = await import("./logic/values.js");
    const owner = { id: "o", name: "Owner", type: "person" };
    const rows = [{ id: "r1", values: { o: { person: { _0: ["Anna", "me"] } } } }, { id: "r2", values: { o: { person: { _0: ["Ben"] } } } }] as never[];
    expect(personSuggestions(rows, [owner], ["anna", "Clara"], "", [])).toEqual(["Anna", "Ben", "Clara"]);
    expect(personSuggestions(rows, [owner], ["Clara"], "a", ["Anna"])).toEqual(["Clara"]);
  });
});

describe("Autofill mit Vorschau (nach AppFlowys KI-Spalten)", () => {
  it("schlägt nur für leere Zellen vor, schreibt erst beim Übernehmen, Anweisung steht im Prompt", async () => {
    let t = 0;
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
    const made = createDatabase(store, { parent: "w", title: "Notes", sampleRows: 3, undoable: false });
    const db0 = structuredClone(store.databases.get(made.databaseID)!);
    const sum: PropertySchema = { id: "sum", name: "Summary", type: "text" };
    db0.properties.push(sum);
    store.transact("schema", (tx) => tx.put({ kind: "database", data: db0 }), { undoable: false });
    const db = store.databases.get(made.databaseID)!;
    const rows = store.children("d:" + db.id);
    store.transact("seed", (tx) => tx.update(rows[0]!, (x) => { x.values = { ...(x.values ?? {}), sum: { text: { _0: "Kept" } } }; }), { undoable: false });
    const prompts: string[] = [];
    const ai = { available: () => true, write: async (_s: string, p: string) => { prompts.push(p); return "Short summary"; } };
    const proposals = await proposeAutofill(store, db, sum, ai, new AbortController().signal, { scope: "empty", instruction: "Summarize in one sentence" });
    expect(proposals).toHaveLength(2);
    expect(prompts[0]).toContain("Instruction: Summarize in one sentence");
    expect(proposals.every((x) => x.before === "" && x.after === "Short summary")).toBe(true);
    // nichts geschrieben, bis übernommen wird; nur der gewählte Vorschlag
    expect(valueText(sum, store.blocks.get(proposals[0]!.rowID)?.values?.sum)).toBe("");
    expect(applyAutofill(store, sum, proposals.slice(0, 1))).toBe(1);
    expect(valueText(sum, store.blocks.get(proposals[0]!.rowID)?.values?.sum)).toBe("Short summary");
    expect(valueText(sum, store.blocks.get(proposals[1]!.rowID)?.values?.sum)).toBe("");
    expect(valueText(sum, store.blocks.get(rows[0]!)?.values?.sum)).toBe("Kept");
    // „alle“: die gefüllte Zeile bekommt einen Vorschlag mit alt → neu
    const all = await proposeAutofill(store, db, sum, ai, new AbortController().signal, { scope: "all" });
    expect(all.find((x) => x.rowID === rows[0])).toMatchObject({ before: "Kept", after: "Short summary" });
  });
});

describe("KI-Spalte füllt neue Zeilen selbst (14.12.2026)", () => {
  it("nur Zeilen ab dem Einschalten, mit Titel, leer, ruhig; ein Undo-Schritt je Zelle; überschreibt nichts", async () => {
    const { autoFillCandidates, autoFillCell, AUTO_FILL_IDLE } = await import("./logic/autofill.js");
    const { addRow, setPropertyAutofill, setRowTitle, setValue, pv } = await import("@based/core");
    let t = 100;
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => t });
    const made = createDatabase(store, { parent: "w", title: "Ideas", sampleRows: 1, undoable: false });
    const db0 = structuredClone(store.databases.get(made.databaseID)!);
    db0.properties.push(sel);
    store.transact("schema", (tx) => tx.put({ kind: "database", data: db0 }), { undoable: false });
    const old = store.children("d:" + made.databaseID)[0]!;
    setRowTitle(store, old, "Old row");
    const db = () => store.databases.get(made.databaseID)!;
    expect(autoFillCandidates(store, db(), t + 10)).toEqual([]);

    t = 200;
    setPropertyAutofill(store, made.databaseID, "s", { auto: true, instruction: "Pick the area" });
    expect(db().properties.find((p) => p.id === "s")?.autofill).toEqual({ auto: true, instruction: "Pick the area", since: 200 });
    const fresh = addRow(store, made.databaseID)!;
    const blank = addRow(store, made.databaseID)!;
    setRowTitle(store, fresh, "Fix the bike");
    // noch nicht ruhig genug, dann ruhig: nur die neue Zeile mit Titel, nicht die alte und nicht die ohne Titel
    expect(autoFillCandidates(store, db(), t)).toEqual([]);
    const now = t + AUTO_FILL_IDLE;
    const todo = autoFillCandidates(store, db(), now);
    expect(todo.map((x) => x.rowID)).toEqual([fresh]);
    expect(blank).toBeTruthy();
    expect(autoFillCandidates(store, db(), now, new Set([`${fresh}:s`]))).toEqual([]);

    const prompts: string[] = [];
    const ai = { available: () => true, write: async (_s: string, p: string) => { prompts.push(p); return "Home"; } };
    expect(await autoFillCell(store, todo[0]!.p, fresh, ai, new AbortController().signal)).toBe(true);
    expect(prompts[0]).toContain("Instruction: Pick the area");
    expect(store.blocks.get(fresh)!.values?.s).toEqual({ select: { _0: "o2" } });
    store.undo();
    expect(store.blocks.get(fresh)!.values?.s).toBeUndefined();
    // Wert kam inzwischen von Hand: die Antwort der KI überschreibt ihn nicht
    const slow = { available: () => true, write: async () => { setValue(store, fresh, "s", pv("select", "o1")); return "Home"; } };
    expect(await autoFillCell(store, todo[0]!.p, fresh, slow, new AbortController().signal)).toBe(false);
    expect(store.blocks.get(fresh)!.values?.s).toEqual({ select: { _0: "o1" } });

    setPropertyAutofill(store, made.databaseID, "s", { auto: false });
    expect(db().properties.find((p) => p.id === "s")?.autofill).toMatchObject({ auto: false, instruction: "Pick the area" });
    expect(autoFillCandidates(store, db(), now + 10)).toEqual([]);
  });
});

describe("Übernehmen prüft den Stand von jetzt", () => {
  const setup = async () => {
    let t = 0;
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
    const made = createDatabase(store, { parent: "w", title: "Notes", sampleRows: 3, undoable: false });
    const patch = (f: (p: PropertySchema[]) => PropertySchema[], locked = false) => store.transact("schema", (tx) => {
      const d = structuredClone(store.databases.get(made.databaseID)!);
      tx.put({ kind: "database", data: { ...d, properties: f(d.properties), ...(locked ? { locked } : {}) } });
    }, { undoable: false });
    patch((ps) => [...ps, sel]);
    const db = store.databases.get(made.databaseID)!;
    const ai = { available: () => true, write: async () => "Work" };
    const proposals = await proposeAutofill(store, db, sel, ai, new AbortController().signal, { scope: "all" });
    expect(proposals).toHaveLength(3);
    const value = (i: number) => store.blocks.get(proposals[i]!.rowID)?.values?.s;
    return { store, patch, proposals, value, ai };
  };
  const work = { select: { _0: "o1" } }, home = { select: { _0: "o2" } };

  it("eine inzwischen geänderte Zelle behält ihren Wert, eine Zeile im Papierkorb bleibt unberührt", async () => {
    const { store, proposals, value } = await setup();
    store.transact("edit", (tx) => tx.update(proposals[0]!.rowID, (x) => { x.values = { ...x.values, s: home }; }));
    store.deleteBlocks([proposals[1]!.rowID]);
    expect(applyAutofill(store, sel, proposals)).toBe(1);
    expect([value(0), value(1), value(2)]).toEqual([home, undefined, work]);
  });

  it("eine Zeile, die inzwischen in einer anderen Datenbank mit derselben Spalte liegt, bleibt unberührt", async () => {
    const { store, proposals, value, ai } = await setup();
    const copy = createDatabase(store, { parent: "w", title: "Copy", undoable: false }).databaseID;
    store.transact("schema", (tx) => {
      const d = structuredClone(store.databases.get(copy)!);
      tx.put({ kind: "database", data: { ...d, properties: [...d.properties, sel] } });
    }, { undoable: false });
    const move = (i: number) => store.transact("move", (tx) => tx.update(proposals[i]!.rowID, (x) => { x.parent = "d:" + copy; }));
    move(0);
    expect(applyAutofill(store, sel, proposals.slice(0, 1))).toBe(0);
    const late = { ...ai, write: async () => { move(1); return "Work"; } };
    expect(await autoFillCell(store, sel, proposals[1]!.rowID, late, new AbortController().signal)).toBe(false);
    expect([value(0), value(1)]).toEqual([undefined, undefined]);
  });

  it("Spalte gelöscht oder umgestellt, Option weg, Datenbank gesperrt: nichts wird geschrieben", async () => {
    const other = (p: PropertySchema) => p.id !== "s";
    for (const [f, locked] of [
      [(ps: PropertySchema[]) => ps.filter(other)],
      [(ps: PropertySchema[]) => [...ps.filter(other), { ...sel, type: "text" }]],
      [(ps: PropertySchema[]) => [...ps.filter(other), { ...sel, options: [sel.options![1]!] }]],
      [(ps: PropertySchema[]) => ps, true],
    ] as [(ps: PropertySchema[]) => PropertySchema[], boolean?][]) {
      const { store, patch, proposals, value, ai } = await setup();
      patch(f, locked);
      expect(applyAutofill(store, sel, proposals)).toBe(0);
      expect(await autoFillCell(store, sel, proposals[0]!.rowID, ai, new AbortController().signal)).toBe(false);
      expect(value(0)).toBeUndefined();
    }
  });
});

it("gelöscht oder weggezogen, während der Inhalt der Zeile kam: ihr Text geht an kein Modell", async () => {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const made = createDatabase(store, { parent: "w", title: "Tasks", sampleRows: 3, undoable: false });
  const db0 = structuredClone(store.databases.get(made.databaseID)!);
  db0.properties.push(sel);
  store.transact("schema", (tx) => tx.put({ kind: "database", data: db0 }), { undoable: false });
  const db = store.databases.get(made.databaseID)!, rows = [...store.children("d:" + db.id)];
  let asked = 0;
  const ai = { available: () => true, write: async () => { asked++; return "Work"; } }, signal = new AbortController().signal;
  const change = (id: string, f: (b: { parent: string; trashedAt?: number }) => void) => store.transact("x", (tx) => tx.update(id, f as never));
  const one = autoFillCell(store, sel, rows[0]!, ai, signal);
  change(rows[0]!, (b) => { b.trashedAt = 1; });
  expect(await one).toBe(false);
  const all = proposeAutofill(store, db, sel, ai, signal);
  change(rows[1]!, (b) => { b.parent = "w"; });
  expect((await all).map((p) => p.rowID)).toEqual([rows[2]]);
  expect(asked).toBe(1);
});
