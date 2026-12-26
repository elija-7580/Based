// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// „Edit button“ der iPhone-App führt in den Editor und öffnet dort die Einstellungen dieses einen Knopfs, sonst nichts.
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPage, MemoryPersistence, WorkspaceStore } from "@based/core";
import { BlockEditor, openButtonSetup } from "../src/index.js";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  HTMLElement.prototype.scrollIntoView = () => undefined;
});
afterEach(() => { openButtonSetup(undefined); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

let t = 1000;
const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
const page = createPage(store, { title: "Buttons" });
store.transact("seed", (tx) => { for (const id of ["a", "b"]) tx.put({ kind: "block", data: { id, type: "button", parent: "b:" + page, sk: "z" + id, props: { buttonLabel: id }, createdAt: 1, updatedAt: 1 } }); }, { undoable: false });
/** Die Seite im Editor; zurück kommt, wie viele Einstellungen offen stehen. */
const visit = async (readOnly = false) => {
  const root = createRoot(document.body.appendChild(document.createElement("main")));
  const draw = async (readOnly: boolean) => { flushSync(() => root.render(<BlockEditor store={store} pageID={page} editable={!readOnly} />)); await new Promise((r) => setTimeout(r, 30)); flushSync(() => undefined); return document.querySelectorAll(".bx2-btn[data-editing]").length; };
  return { opened: await draw(readOnly), draw, leave: () => flushSync(() => root.unmount()) };
};

it("öffnet die Einstellungen des gemeinten Knopfs einmal", async () => {
  openButtonSetup("b");
  const first = await visit();
  expect(first.opened).toBe(1);
  first.leave();
  const next = await visit();
  expect(next.opened).toBe(0);
  next.leave();
});

it("ein verlassener Auftrag öffnet beim nächsten Besuch nichts", async () => {
  openButtonSetup("b");
  openButtonSetup(undefined);
  const at = await visit();
  expect(at.opened).toBe(0);
  at.leave();
});

it("solange die Seite nur zu lesen ist, geht nichts auf", async () => {
  openButtonSetup("a");
  const at = await visit(true);
  expect(at.opened).toBe(0);
  expect(await at.draw(false)).toBe(1);
  at.leave();
});
