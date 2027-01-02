// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// „Ruhe“ (docs/design/elements.md, Punkt 15): Anzahl nur bei Suche und Filter, eine leere Liste nennt nur eigene Filter.
import { addView, createDatabase, MemoryPersistence, setFilter, WorkspaceStore, type FilterGroup } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DatabaseView, type DatabaseViewProps } from "./DatabaseView.js";

function make(rows: number) {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const { databaseID } = createDatabase(store, { parent: "w", title: "Deals", sampleRows: rows, undoable: false });
  const view = [...store.views.values()].find((v) => v.databaseID === databaseID)!;
  return { store, databaseID, viewID: view.id };
}
type Made = ReturnType<typeof make>;
const named = (text: string): FilterGroup => ({ combinator: "and", items: [{ condition: { _0: { id: "c", propertyID: "title", op: "contains", value: { text: { _0: text } } } } }] });

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
  HTMLElement.prototype.scrollIntoView = () => undefined;
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(() => { flushSync(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const act = (f: () => void) => { flushSync(f); flushSync(() => undefined); };
const show = (m: Made, extra: Partial<DatabaseViewProps> = {}) => act(() => root.render(<DatabaseView store={m.store} databaseID={m.databaseID} viewID={m.viewID} {...extra} />));
const count = () => host.querySelector(".dbui-rowcount")!;
const empty = () => host.querySelector(".dbui-empty [role=status]")?.textContent;

test("die Gesamtzahl wird nur vorgelesen; ein Filter zeigt sie", () => {
  const m = make(3);
  show(m);
  expect(count().textContent).toBe("3 pages");
  expect(count().classList.contains("dbui-sr")).toBe(true);
  act(() => setFilter(m.store, m.viewID, named("nothing like this")));
  expect(count().textContent).toBe("0 pages");
  expect(count().classList.contains("dbui-sr")).toBe(false);
});

test("leere Liste: nennt den eigenen Filter, aber nicht den gewählten Eintrag oder den Filter einer fertigen App", () => {
  const m = make(2);
  show(m, { scope: named("zzz") });
  expect(empty()).toBe("Nothing here yet.");
  act(() => setFilter(m.store, m.viewID, named("yyy")));
  expect(empty()).toBe("No pages match the filters.");
  show(m, { scope: named("zzz"), tools: false });
  expect(empty()).toBe("Nothing here yet.");
});

test("Als Pille am Telefon bleibt „More views“ vom breiten Fenster nicht stehen", () => {
  const m = make(1), block = m.store.databases.get(m.databaseID)!.blockID;
  act(() => { for (const type of ["board", "list", "gallery", "calendar"]) addView(m.store, block, type); });
  show(m);
  expect(host.querySelector(".dbui-more-views")).not.toBeNull();
  show(m, { phone: true });
  expect(host.querySelector("[data-testid=view-pill]")).not.toBeNull();
  expect(host.querySelector(".dbui-more-views")).toBeNull();
});
