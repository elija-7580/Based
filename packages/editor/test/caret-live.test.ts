// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore, type Block, type WireRecord } from "@based/core";
import { expect, it } from "vitest";
import * as Y from "yjs";
import { EditorController } from "../src/blocks/controller.js";
import { TEXTS, TextSession } from "../src/yjs/text-session.js";

it("Echtzeit-Text: Kommt vom Server ein älterer Stand als Record, bleibt die Schreibmarke stehen", () => {
  const blk = (id: string, type: string, parent: string, extra: Partial<Block> = {}): WireRecord => ({ kind: "block", data: { id, type, parent, sk: "a0", createdAt: 0, updatedAt: 0, ...extra } as Block });
  const text = ">> Hallo und B <";
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w:root"), blk("t", "text", "b:P", { text })]), node: "A" });
  const ctrl = new EditorController(store, "P"), at = { id: "t", from: text.length, to: text.length };
  ctrl.caret = at;
  ctrl.shown.set("t", text);
  const doc = new Y.Doc();
  const session = new TextSession(store, "P", { doc, role: "device" });
  doc.transact(() => { const y = new Y.Text(); doc.getMap<Y.Text>(TEXTS).set("t", y); y.insert(0, text); });
  ctrl.textArrived("t", " Hallo und B");
  expect(ctrl.caret).toEqual(at);
  // Ohne Echtzeit-Text (nur Records) wandert sie weiter mit
  session.close();
  ctrl.textArrived("t", "Hallo und B <");
  expect(ctrl.caret.from).toBe("Hallo und B <".length);
});
