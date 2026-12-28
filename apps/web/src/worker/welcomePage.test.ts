// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createPage, MemoryPersistence, setFavorite, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { addWelcomeGuides } from "./welcomeGuides.js";
import { dropWelcomeWhenJoining, untouchedWelcome } from "./welcomePage.js";
import { createWelcomePage } from "./welcomeStart.js";

const fresh = () => {
  const store = new WorkspaceStore({ node: "a", persistence: new MemoryPersistence() });
  return { store, id: createWelcomePage(store) };
};
const server = { url: "https://based.example/", token: "t" };
const page = (over: object = {}) => ({ kind: "block", data: { id: "x", type: "page", parent: "w", ...over } });
const reply = (...pages: object[][]) => {
  const asked: string[] = [];
  const get = (async (url: string) => {
    asked.push(url);
    const n = asked.length;
    return new Response(JSON.stringify({ records: pages[n - 1] ?? [], next: n * 500, more: n < pages.length }));
  }) as unknown as typeof fetch;
  return { get, asked };
};

describe("Willkommensseite beim Verbinden", () => {
  it("Astra E18-030: auch eine Anleitung unter den Favoriten hält den ganzen Baum", () => {
    const { store, id } = fresh();
    addWelcomeGuides(store, id);
    const guide = store.children("b:" + id).find((c) => store.blocks.get(c)?.type === "page")!;
    expect(untouchedWelcome(store)).toBe(id);
    setFavorite(store, [guide], true);
    expect(untouchedWelcome(store)).toBeUndefined();
  });

  it("fällt weg, wenn auf dem Server schon Seiten liegen, samt unberührten Anleitungen", async () => {
    const { store, id } = fresh();
    addWelcomeGuides(store, id);
    const other = createPage(store, { title: "Unrelated" });
    const r = reply([{ kind: "workspace", data: { id: "workspace" } }], [page()], [page()]);
    await dropWelcomeWhenJoining(store, server, r.get);
    expect(store.children("w")).toEqual([other]);
    expect(r.asked).toHaveLength(2);
  });

  it("erkennt auch die unberührte Seite früherer Fassungen, eine geänderte Zeile darin nicht", () => {
    const former: Record<string, string> = {
      "Create your first page. On a phone the button is at the bottom right, on a computer at the top of the sidebar.": "Create a page with + next to Private in the sidebar",
      "Find any page with Search. On a phone it is at the bottom left, with a keyboard press ⌘K or Ctrl+K.": "Press ⌘K (Ctrl+K) to find any page",
      "Put pages inside other pages. On a computer, drag them onto each other in the sidebar.": "Nest pages by dragging them onto each other in the sidebar.",
      "Right-click a page to rename or move it. On a phone, touch and hold it.": "Right-click a page in the sidebar to rename, move or set it as Home.",
      "Move a block by the handle next to it, on a phone with the arrows above the keyboard.": "Drag the handle next to a block to move it.",
      "Create one by typing / in a page. On a computer, ⌘N offers it too.": "Create one with ⌘N, then choose Database.",
      "Find all your pages in the Library": "Drag pages in the sidebar to reorder or nest them",
      "People and files, next to your pages in the Library. Meetings are in the Calendar.": "People, calls and files, under More in the sidebar.",
      "Based works without an account. Your workspace lives in a file on this device and nothing leaves it unless you ask.": "Based works without an account. Your workspace lives in a file on this Mac and nothing leaves it unless you ask.",
    };
    for (const section of [true, false]) {
      const { store, id } = fresh();
      const guides = addWelcomeGuides(store, id);
      const seen = new Set<string>();
      store.transact("t", (tx) => {
        for (const p of [id, ...guides]) {
          let drop = false;
          for (const c of [...store.children("b:" + p)]) {
            const text = String(store.blocks.get(c)!.text ?? "");
            if (text === "Work and other people") drop = !section;
            if (drop) { tx.remove(`block:${c}`); continue; }
            if (former[text]) { seen.add(text); tx.update(c, (b) => { b.text = former[text]!; }); }
          }
        }
      });
      expect(seen.size).toBe(section ? 9 : 8);
      expect(untouchedWelcome(store)).toBe(id);
      store.transact("t", (tx) => tx.update(store.children("b:" + guides[0]!)[1]!, (b) => { b.text = "Mine"; }));
      expect(untouchedWelcome(store)).toBeUndefined();
    }
  });

  it("bleibt am leeren Server, bei nur gelöschten Seiten und wenn er nicht antwortet", async () => {
    for (const get of [reply([]).get, reply([page({ trashedAt: 1 })]).get, (async () => new Response("", { status: 500 })) as unknown as typeof fetch]) {
      const { store, id } = fresh();
      await dropWelcomeWhenJoining(store, server, get);
      expect(store.children("w")).toEqual([id]);
    }
  });

  it("bleibt, sobald jemand etwas daran getan hat", () => {
    const change: ((store: WorkspaceStore, id: string, line: string) => void)[] = [
      (s, id) => s.transact("t", (tx) => tx.update(id, (b) => { b.text = "Start"; })),
      (s, _id, line) => s.transact("t", (tx) => tx.update(line, (b) => { b.text = "My note"; })),
      (s, id) => { createPage(s, { parent: id, title: "Mine" }); },
      (s, id) => setFavorite(s, [id], true),
      (s, id) => { const p = createPage(s, { title: "Other" }); s.transact("t", (tx) => tx.update(p, (b) => { b.props = { note: id } as never; })); },
    ];
    for (const act of change) {
      const { store, id } = fresh();
      expect(untouchedWelcome(store)).toBe(id);
      act(store, id, store.children("b:" + id)[2]!);
      expect(untouchedWelcome(store), act.toString()).toBeUndefined();
    }
  });

  it("schreibt jemand während der Anfrage auf der Seite, bleibt sie", async () => {
    const { store, id } = fresh();
    await dropWelcomeWhenJoining(store, server, (async () => {
      createPage(store, { parent: id, title: "Just now" });
      return new Response(JSON.stringify({ records: [page()] }));
    }) as unknown as typeof fetch);
    expect(store.children("w")).toEqual([id]);
  });
});
