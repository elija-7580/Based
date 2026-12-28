// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Wiederherstellen trifft nur die Version, die man gesehen und bestätigt hat.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryPersistence, WorkspaceStore, type Block } from "@based/core";
import type { StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";
import { VersionHistory } from "./VersionHistory.js";

type Content = { blocks: unknown[]; missing: string[] };
let content: Map<number, { ok: (c: Content) => void; fail: (e: Error) => void }>, restored: number[], fail: (e: Error) => void, closed: number, client: StoreClient, view: ReturnType<typeof mountView>;
const page = (title: string): Content => ({ blocks: [{ id: "P", type: "page", parent: "w", text: [{ text: title }] }], missing: [] });
const settle = () => new Promise((r) => setTimeout(r, 30));
const answer = async (id: number, c: Content | Error) => {
  const asked = await vi.waitFor(() => { const x = content.get(id); if (!x) throw new Error("not asked for yet"); return x; });
  content.delete(id);
  if (c instanceof Error) asked.fail(c); else asked.ok(c);
  await settle();
};
const rows = () => [...document.querySelectorAll<HTMLButtonElement>("[role=option]")];
const restore = () => [...document.querySelectorAll<HTMLButtonElement>(".vh-foot button")].find((b) => b.textContent?.trim() === "Restore")!;
const off = (b: HTMLButtonElement) => b.disabled || b.getAttribute("aria-disabled") === "true";

beforeEach(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  content = new Map(); restored = []; closed = 0;
  const versions = [3, 2, 1].map((id) => ({ id, at: 1_760_000_000 + id * 60, wordCount: id, reason: "" }));
  client = {
    historyList: async () => ({ versions }),
    historyContent: (_: string, id: number) => new Promise((ok, fail) => content.set(id, { ok, fail })),
    historyRestore: (_: string, id: number) => { restored.push(id); return new Promise((_ok, no) => { fail = no; }); },
  } as unknown as StoreClient;
  view = mountView(<VersionHistory client={client} pageID="P" current={undefined} onClose={() => { closed++; }} onRestored={() => undefined} />);
  await settle();
});
afterEach(() => { view.close(); vi.unstubAllGlobals(); });

it("erst wenn der Inhalt da und vollständig ist, geht Restore", async () => {
  expect(off(restore())).toBe(true);
  await answer(2, page("Zwei"));
  expect(off(restore())).toBe(false);
  rows()[2]!.click(); await settle();
  expect(off(restore())).toBe(true);
  await answer(1, new Error("Not readable"));
  expect(off(restore())).toBe(true);
  expect(document.querySelector("[role=alert]")?.textContent).toBe("Not readable");
  rows()[1]!.click(); await settle();
  expect(document.querySelector("[role=alert]")).toBeNull();
  await answer(2, { ...page("Zwei"), missing: ["x"] });
  expect(off(restore())).toBe(true);
});
it("eine andere Auswahl gilt nicht als Antwort auf die Rückfrage", async () => {
  await answer(2, page("Zwei"));
  restore().click(); await settle();
  expect(document.querySelector("[role=alertdialog]")).not.toBeNull();
  rows()[2]!.click(); await settle();
  expect(document.querySelector("[role=alertdialog]")).toBeNull();
  await answer(1, page("Eins"));
  restore().click(); await settle();
  restore().click(); await settle();
  expect(restored).toEqual([1]);
  // Läuft es, bleibt die Auswahl stehen.
  rows()[1]!.click(); await settle();
  expect(rows()[2]!.getAttribute("aria-selected")).toBe("true");
});
it("der Fokus liegt im Fenster und bleibt mit Tab darin", async () => {
  const box = document.querySelector<HTMLElement>("[data-testid=version-history]")!;
  expect(document.activeElement).toBe(box);
  const tab = (shiftKey: boolean) => view.key(document.activeElement!, { key: "Tab", shiftKey });
  tab(true);
  const last = document.activeElement;
  expect(box.contains(last) && last !== box).toBe(true);
  tab(false);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
  tab(true);
  expect(document.activeElement).toBe(last);
});
it("während des Wiederherstellens schließt kein Weg das Fenster, ein Fehler bleibt sichtbar", async () => {
  await answer(2, page("Zwei"));
  restore().click(); await settle();
  restore().click(); await settle();
  view.key(document.activeElement!, { key: "Escape" });
  document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
  document.querySelector(".vh-backdrop")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  await settle();
  expect(closed).toBe(0);
  fail(new Error("No space left")); await settle();
  expect(document.querySelector("[role=alert]")?.textContent).toBe("No space left");
  document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
  expect(closed).toBe(1);
});
it("nur der Titel anders: auch die neueste Version lässt sich wiederherstellen", async () => {
  const now = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence([{ kind: "block", data: page("Jetzt").blocks[0] as Block }]) });
  view.render(<VersionHistory client={client} pageID="P" current={now} onClose={() => undefined} onRestored={() => undefined} />);
  await answer(2, page("Zwei"));
  rows()[0]!.click(); await settle();
  await answer(3, page("Früher"));
  expect(document.body.textContent).toContain("1 block differs");
  expect(off(restore())).toBe(false);
  rows()[2]!.click(); await settle();
  await answer(1, page("Jetzt"));
  expect(document.body.textContent).not.toContain("differs");
});
it("in der Vorschau sind Verweise Text und keine Knöpfe ohne Wirkung", async () => {
  const at = { parent: { block: { _0: "P" } }, order: "a" };
  await answer(2, { blocks: [...page("Zwei").blocks, { ...at, id: "L", type: "linkToPage", parent: "b:P", props: { linkTarget: "X" } },
    { ...at, id: "M", type: "text", parent: "b:P", order: "b", text: [{ mention: { page: { _0: "X" } } }] }], missing: [] });
  const preview = document.querySelector("[data-testid=version-preview]")!;
  expect(preview.querySelectorAll(".block-page, .mention").length).toBe(2);
  expect(preview.querySelectorAll("button")).toHaveLength(0);
});
