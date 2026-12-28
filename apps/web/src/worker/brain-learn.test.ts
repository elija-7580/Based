// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Lernen aus Notizen, Worker-Seite: welche Seiten der BrainHost anbietet und was er daraus speichert.
import { contentFingerprint, createPage, IMPORT_FINGERPRINT_KEY, MemoryPersistence, WorkspaceStore, type Block, type WireRecord } from "@based/core";
import { WorkspaceTools, type LearnCandidate } from "@based/brain";
import { describe, expect, it } from "vitest";
import { BrainHost } from "./brain.js";

function setup() {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const host = new BrainHost(store);
  store.observe((ch) => host.noteChange(ch));
  const tools = new WorkspaceTools(store);
  const page = (title: string, md: string) => {
    const id = createPage(store, { title });
    if (md) tools.callSync("append_markdown", { page_id: id, markdown: md });
    return id;
  };
  const candidates = (seed = false) => host.handle(seed ? { op: "learnCandidates", seed } : { op: "learnCandidates" }) as LearnCandidate[];
  return { store, host, page, candidates };
}

describe("BrainHost: learning from notes", () => {
  it("offers pages that were written here, with their text, and never the Agent Brain itself", () => {
    const t = setup();
    const id = t.page("Ideas", "I am building Based.\n\nIt should replace Notion.");
    t.host.handle({ op: "ensure" });
    t.host.handle({ op: "saveMemory", title: "Role", kind: "Profile", body: "Founder." });
    const c = t.candidates();
    expect(c.map((x) => x.id)).toEqual([id]);
    expect(c[0]).toMatchObject({ title: "Ideas", text: "I am building Based.\nIt should replace Notion." });
    expect(c[0]!.remote).toBeUndefined();
    expect(c[0]!.editedAt).toBeGreaterThan(0);
  });

  it("drops a page once something was learned from it and offers it again after the next edit", () => {
    const t = setup();
    const id = t.page("Ideas", "I am building Based.");
    t.host.handle({ op: "learnSave", pageID: id, suggestions: [{ title: "Project Based", kind: "Work", body: "Building a notes app.", sensitive: false }] });
    expect(t.candidates()).toEqual([]);
    const m = (t.host.handle({ op: "memories" }) as { title: string; body: string }[]).find((x) => x.title === "Project Based")!;
    expect(m.body).toContain(`Learned from: [Ideas](based://page/${id})`);
    new WorkspaceTools(t.store).callSync("append_markdown", { page_id: id, markdown: "More." });
    expect(t.candidates().map((x) => x.id)).toEqual([id]);
  });

  it("skips pages an agent wrote", () => {
    const t = setup();
    const ai = t.page("Report", "Written by an agent.");
    t.store.transact("origin", (tx) => tx.update(ai, (b) => { b.origin = "ai"; }));
    expect(t.candidates()).toEqual([]);
  });

  it("seeds the most recently edited pages once asked", () => {
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const id = createPage(store, { title: "Before" });
    new WorkspaceTools(store).callSync("append_markdown", { page_id: id, markdown: "Written before the app started." });
    const host = new BrainHost(store);
    expect(host.handle({ op: "learnCandidates" })).toEqual([]);
    expect((host.handle({ op: "learnCandidates", seed: true }) as LearnCandidate[]).map((x) => x.id)).toEqual([id]);
  });

  it("collects writing samples and answers what a writing call should know", () => {
    const t = setup();
    t.page("Essay", "Ich schreibe kurz und direkt. ".repeat(20));
    expect(t.host.handle({ op: "styleSamples" })).toContain("Ich schreibe kurz und direkt.");
    expect(t.host.handle({ op: "personal", query: "anything" })).toBe("");
    t.host.handle({ op: "saveStyle", body: "- Short and direct." });
    expect(t.host.handle({ op: "personal", query: "anything" })).toContain("- Short and direct.");
  });

  describe("only from pages somebody really changed", () => {
    /** Ein zweites Gerät schreibt, dieses bekommt es über Sync. */
    function twoDevices() {
      const t = setup();
      const other = new WorkspaceStore({ node: "u", persistence: new MemoryPersistence() });
      const id = createPage(other, { title: "Gr&ouml;&szlig;en" });
      new WorkspaceTools(other).callSync("append_markdown", { page_id: id, markdown: "Alte Notiz." });
      const text = other.children("b:" + id)[0]!;
      other.transact("x", (tx) => tx.update(text, (b) => { b.text = "T&uuml;r &raquo; Haus"; }));
      const sync = () => t.store.applyRemote(other.exportRecords().filter((r) => r.kind === "block"));
      const settle = () => { sync(); t.host.handle({ op: "learnSave", pageID: id, suggestions: [] }); expect(t.candidates()).toEqual([]); };
      return { ...t, other, id, text, sync, settle };
    }

    it("offers a page another device wrote, once", () => {
      const t = twoDevices();
      t.sync();
      expect(t.candidates()).toMatchObject([{ id: t.id, remote: true }]);
    });

    it("ignores repaired characters, formatting, checking and moving, here and over sync", () => {
      const t = twoDevices();
      t.settle();
      const edits: ((b: Block) => void)[] = [
        (b) => { b.text = "Tür » Haus"; },
        (b) => { b.text = [{ t: "Tür » ", m: { b: true } }, { t: "Haus" }]; },
        (b) => { b.type = "todo"; b.props = { checked: true }; },
        (b) => { b.sk = "zz"; },
      ];
      for (const f of edits) {
        t.other.transact("fix", (tx) => tx.update(t.text, f));
        t.sync();
        expect(t.candidates()).toEqual([]);
      }
      t.store.transact("bold", (tx) => tx.update(t.text, (b) => { b.text = "Tür » Haus"; }));
      expect(t.candidates()).toEqual([]);
      t.other.transact("title", (tx) => tx.update(t.id, (b) => { b.text = "Größen"; }));
      t.sync();
      expect(t.candidates()).toEqual([]);
      t.other.transact("type", (tx) => tx.update(t.text, (b) => { b.text = "Tür » Haus und Garten"; }));
      t.sync();
      expect(t.candidates().map((c) => c.id)).toEqual([t.id]);
    });

    it("ignores an import that arrives over sync until somebody edits it", () => {
      const t = setup();
      const block = (id: string, over: Partial<Block>): WireRecord => {
        const b = { id, type: "text", parent: "b:imp", sk: "a", createdAt: 1, updatedAt: 1, stamp: { millis: 1, counter: 0, node: "u" }, ...over } as Block;
        return { kind: "block", data: { ...b, [IMPORT_FINGERPRINT_KEY]: contentFingerprint(b) } };
      };
      const text = block("t1", { text: "Aus Notion." });
      t.store.applyRemote([block("imp", { type: "page", parent: "w", text: "Import" }), text]);
      expect(t.candidates()).toEqual([]);
      t.store.applyRemote([{ kind: "block", data: { ...text.data, text: "Aus Notion, von mir ergänzt.", stamp: { millis: 2, counter: 0, node: "u" } } } as WireRecord]);
      expect(t.candidates().map((c) => c.id)).toEqual(["imp"]);
      // Ein Import, den auf dem anderen Gerät schon jemand bearbeitet hat, bevor er hier ankam.
      const edited = block("t2", { parent: "b:imp2", text: "Vorher" });
      t.store.applyRemote([block("imp2", { type: "page", parent: "w", text: "Zweiter" }), { kind: "block", data: { ...edited.data, text: "Nachher" } } as WireRecord]);
      expect(t.candidates().map((c) => c.id)).toEqual(["imp", "imp2"]);
    });

    it("still notices a new transcript", () => {
      const t = twoDevices();
      t.other.transact("m", (tx) => tx.put({ kind: "block", data: { id: "tr", type: "transcript", parent: "b:" + t.id, sk: "b", createdAt: 1, updatedAt: 1, props: { segments: [] } } as unknown as Block }));
      t.settle();
      t.other.transact("m", (tx) => tx.update("tr", (b) => { b.props = { segments: [{ id: "s", t: "Hallo", s: 0, e: 1 }] } as never; }));
      t.sync();
      expect(t.candidates().map((c) => c.id)).toEqual([t.id]);
    });
  });
});
