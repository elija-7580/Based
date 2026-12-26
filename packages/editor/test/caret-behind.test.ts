// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, plainText, WorkspaceStore, type Block, type WireRecord } from "@based/core";
import { afterEach, expect, it } from "vitest";
import { EditorController } from "../src/blocks/controller.js";
import { selectionIn, setSelectionIn } from "../src/blocks/dom.js";

afterEach(() => { document.body.innerHTML = ""; });

function field(text: string, at: number) {
  const blk = (id: string, type: string, parent: string, extra: Partial<Block> = {}): WireRecord => ({ kind: "block", data: { id, type, parent, sk: "a0", createdAt: 0, updatedAt: 0, ...extra } as Block });
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w:root"), blk("t", "text", "b:P", { text })]), node: "A" });
  const ctrl = new EditorController(store, "P"), el = document.createElement("div");
  Element.prototype.scrollIntoView ??= () => undefined;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect(); // jsdom misst nicht
  el.tabIndex = 0;
  document.body.append(el);
  ctrl.register("t", el);
  const draw = () => {
    el.textContent = plainText(store.blocks.get("t")?.text);
    ctrl.shown.set("t", el.textContent);
    ctrl.restore("t");
  };
  draw();
  el.focus();
  setSelectionIn(el, at, at);
  // Wie eine Änderung über Yjs: erst die Schreibmarke, dann der Record; gezeichnet wird später
  const arrive = (pos: number, insert: string) => {
    ctrl.shiftCaret("t", [{ retain: pos }, { insert }]);
    store.transact("Edit", (tx) => tx.update("t", (b) => { const old = plainText(b.text); b.text = old.slice(0, pos) + insert + old.slice(pos); }), { derived: true });
  };
  return { ctrl, el, draw, arrive, at: () => ctrl.readCaret("t")?.from };
}

it("mehrere fremde Zeichen, bevor neu gezeichnet wird: Die Schreibmarke bleibt an ihrem Wort", () => {
  const f = field("Hallo B", 7);
  f.arrive(0, ">");
  f.arrive(1, ">");
  f.arrive(2, " ");
  expect(f.at()).toBe(10);
  f.draw();
  expect(selectionIn(f.el)?.from).toBe(10);
  expect(f.at()).toBe(10);
});

it("tippt man, bevor Fremdes gezeichnet ist, kommt es an die richtige Stelle", () => {
  const f = field("Hallo B", 7);
  f.arrive(0, ">> ");
  expect(f.at()).toBe(10);
  // Schreibmarke im noch alten Feld bewegt: gemeint ist die Stelle, die man sieht
  setSelectionIn(f.el, 5, 5);
  expect(f.at()).toBe(8);
  expect(f.ctrl.inText("t", 6)).toBe(9);
  f.draw();
  expect(f.at()).toBe(8);
  setSelectionIn(f.el, 2, 2);
  expect(f.at()).toBe(2);
});
