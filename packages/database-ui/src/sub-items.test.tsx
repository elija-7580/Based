// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Unterzeilen in der Tabelle: einschalten, anlegen, ein- und ausklappen, mit der Tastatur.
import type { ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addProperty, createDatabase, createTaskTracker, deleteProperty, MemoryPersistence, pv, setGroupBy, setRelation, setSubItems, setValue, subItemsOf, plainText, updateView, visiblePropertyIDs, WorkspaceStore } from "@based/core";
import { BasedApproval, resetApprovalKeys } from "@based/ui/astryx";
import { DatabaseView } from "./DatabaseView.js";

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  HTMLElement.prototype.scrollIntoView = () => undefined;
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { flushSync(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function make(titles = ["Lisbon", "Flights", "Seats", "Oslo"]) {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
  const { databaseID } = createDatabase(store, { parent: "w", title: "Trips", sampleRows: titles.length, undoable: false });
  const rows = [...store.children("d:" + databaseID)];
  rows.forEach((id, i) => store.setText(id, titles[i]!));
  const viewID = [...store.views.values()].find((v) => v.databaseID === databaseID)!.id;
  return { store, databaseID, viewID, rows };
}
type Made = ReturnType<typeof make>;
const act = (f: () => void) => { flushSync(f); flushSync(() => undefined); };
const show = (m: Made, extra: Partial<ComponentProps<typeof DatabaseView>> = {}) => act(() => root.render(<DatabaseView store={m.store} databaseID={m.databaseID} viewID={m.viewID} {...extra} />));
const pair = (m: Made) => subItemsOf(m.store.databases.get(m.databaseID)!, m.store.views.get(m.viewID)!)!;
const nest = (m: Made) => act(() => {
  setSubItems(m.store, m.viewID, true);
  setRelation(m.store, m.rows[1]!, pair(m).parent.id, [m.rows[0]!]);
  setRelation(m.store, m.rows[2]!, pair(m).parent.id, [m.rows[1]!]);
});
const line = (m: Made) => [...host.querySelectorAll<HTMLElement>("[data-row-id]")].map((el) => `${el.dataset.depth ?? 0} ${plainText(m.store.blocks.get(el.dataset.rowId!)!.text)}`);
const grid = () => host.querySelector<HTMLElement>("[role$=grid]")!;
const press = (key: string, mods: KeyboardEventInit = {}) => act(() => { grid().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods })); });
const click = (el: Element | null | undefined) => act(() => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.getAttribute("aria-label") === name || b.textContent === name);

describe("Unterzeilen in der Tabelle", () => {
  it("flach ohne Einstellung; eingeschaltet unter der Oberzeile mit Knopf zum Einklappen", () => {
    const m = make();
    show(m);
    expect(line(m)).toEqual(["0 Lisbon", "0 Flights", "0 Seats", "0 Oslo"]);
    expect(button("Collapse Lisbon")).toBeUndefined();
    nest(m);
    expect(line(m)).toEqual(["0 Lisbon", "1 Flights", "2 Seats", "0 Oslo"]);
    expect(button("Collapse Lisbon")!.getAttribute("aria-expanded")).toBe("true");
    expect(button("Collapse Oslo")).toBeUndefined();
    click(button("Collapse Lisbon"));
    expect(line(m)).toEqual(["0 Lisbon", "0 Oslo"]);
    expect(button("Expand Lisbon")!.getAttribute("aria-expanded")).toBe("false");
    click(button("Expand Lisbon"));
    expect(line(m)).toHaveLength(4);
  });

  it("⌥← klappt ein und springt dann zur Oberzeile, ⌥→ klappt aus", () => {
    const m = make();
    nest(m);
    show(m);
    act(() => grid().focus());
    press("ArrowDown");
    press("ArrowLeft", { altKey: true });
    expect(line(m)).toEqual(["0 Lisbon", "1 Flights", "0 Oslo"]);
    press("ArrowLeft", { altKey: true });
    expect(grid().getAttribute("aria-activedescendant")).toContain(m.rows[0]!);
    press("ArrowLeft", { altKey: true });
    expect(line(m)).toEqual(["0 Lisbon", "0 Oslo"]);
    press("ArrowRight", { altKey: true });
    expect(line(m)).toEqual(["0 Lisbon", "1 Flights", "0 Oslo"]);
  });

  it("„Add sub-item“ im Zeilenmenü legt eine Unterzeile an, klappt auf und bleibt in der Gruppe; ein Undo nimmt sie zurück", () => {
    const m = make();
    nest(m);
    const status = m.store.databases.get(m.databaseID)!.properties.find((p) => p.type === "status" || p.type === "select");
    if (status) act(() => { for (const id of m.rows) setValue(m.store, id, status.id, pv(status.type as "status", status.options![0]!.id)); setGroupBy(m.store, m.viewID, { propertyID: status.id }); });
    show(m);
    click(button("Collapse Lisbon"));
    const handle = host.querySelector(`[data-row-id="${m.rows[0]!}"] .dbui-row-handle`);
    click(handle);
    click(button("Add sub-item"));
    const made = m.store.children("d:" + m.databaseID).find((id) => !m.rows.includes(id))!;
    expect(m.store.blocks.get(made)!.values![pair(m).parent.id]).toEqual(pv("relation", [m.rows[0]!]));
    if (status) expect(m.store.blocks.get(made)!.values![status.id]).toEqual(pv(status.type as "status", status.options![0]!.id));
    expect(line(m).slice(0, 2)).toEqual(["0 Lisbon", "1 Flights"]);
    expect(line(m)).toContain("1 ");
    act(() => m.store.undo());
    expect(m.store.blocks.get(made)).toBeUndefined();
    expect(m.store.blocks.get(m.rows[0]!)!.values![pair(m).children.id]).toEqual(pv("relation", [m.rows[1]!]));
  });

  it("gesperrt: einklappen geht, anlegen nicht", () => {
    const m = make();
    nest(m);
    show(m, { readOnly: true });
    click(host.querySelector(`[data-row-id="${m.rows[0]!}"] .dbui-row-handle`));
    expect(button("Add sub-item")).toBeUndefined();
    click(button("Collapse Lisbon"));
    expect(line(m)).toEqual(["0 Lisbon", "0 Oslo"]);
  });

  it("in den Einstellungen der Ansicht unter Layout", () => {
    const m = make();
    show(m);
    click(button("View settings"));
    click([...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent?.startsWith("Layout")));
    const box = [...document.querySelectorAll("label")].find((l) => l.textContent === "Show sub-items")!.querySelector("input")!;
    expect(box.checked).toBe(false);
    act(() => box.click());
    expect(pair(m).children.name).toBe("Sub-items");
  });

  it("die iPhone-App zeichnet Tabellen ohne Unterzeilen: dort fehlt der Schalter", () => {
    const m = make();
    show(m, { renderSystemList: () => null });
    click(button("View settings"));
    click([...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent?.startsWith("Layout")));
    const labels = [...document.querySelectorAll("label")].map((l) => l.textContent);
    expect(labels).toContain("Wrap all content");
    expect(labels).not.toContain("Show sub-items");
  });

  const addStatus = (m: Made) => {
    const id = addProperty(m.store, m.databaseID, "Stage", "status")!;
    return m.store.databases.get(m.databaseID)!.properties.find((p) => p.id === id)!;
  };
  const pick = (m: Made, i: number) => click(host.querySelector(`[data-row-id="${m.rows[i]!}"] .dbui-row-check`));
  const bar = () => host.querySelector(".dbui-selection-bar")?.textContent ?? "";

  it("Einklappen nimmt verborgene Unterzeilen aus der Auswahl; „Delete“ löscht nur, was zu sehen ist", () => {
    const m = make();
    nest(m);
    show(m);
    pick(m, 1);
    pick(m, 3);
    expect(bar()).toContain("2 selected");
    click(button("Collapse Lisbon"));
    expect(bar()).toContain("1 selected");
    click(button("Delete"));
    expect(m.rows.map((id) => m.store.blocks.get(id)!.trashedAt !== undefined)).toEqual([false, false, false, true]);
  });

  it("dasselbe für eine eingeklappte Gruppe; „Select all“ nimmt nur gezeigte Zeilen", () => {
    const m = make();
    const status = addStatus(m);
    act(() => {
      m.rows.forEach((id, i) => setValue(m.store, id, status.id, pv(status.type as "status", status.options![i < 2 ? 0 : 1]!.id)));
      setGroupBy(m.store, m.viewID, { propertyID: status.id });
    });
    show(m);
    pick(m, 0);
    pick(m, 2);
    click(button(`Collapse ${status.options![0]!.name}`));
    expect(bar()).toContain("1 selected");
    click(host.querySelector(".dbui-thead .dbui-row-check"));
    expect(bar()).toContain("2 selected");
  });

  it("für Screenreader ein Baumraster: Ebene und auf/zu stehen an der Zeile, flach bleibt es ein Raster", () => {
    const m = make();
    show(m);
    const rows = () => [...host.querySelectorAll("[data-row-id]")].map((el) => [el.getAttribute("aria-level"), el.getAttribute("aria-expanded")]);
    expect(grid().getAttribute("role")).toBe("grid");
    expect(rows()[0]).toEqual([null, null]);
    nest(m);
    expect(grid().getAttribute("role")).toBe("treegrid");
    expect(rows()).toEqual([["1", "true"], ["2", "true"], ["3", null], ["1", null]]);
    click(button("Collapse Lisbon"));
    expect(rows()).toEqual([["1", "false"], ["1", null]]);
    const status = addStatus(m);
    act(() => setGroupBy(m.store, m.viewID, { propertyID: status.id }));
    expect(host.querySelector("[data-group-head]")!.getAttribute("aria-level")).toBe("1");
    expect(rows()[0]![0]).toBe("2");
  });

  it.each([false, true])("Y und D in der verschachtelten Tabelle beantworten keine sichtbare Freigabe, außerhalb schon (Tippen öffnet die Zelle: %s)", (typeToEdit) => {
    resetApprovalKeys();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 40));
    const m = make(), answers: string[] = [];
    nest(m);
    act(() => root.render(<><BasedApproval text="Send the report?" onAnswer={(c) => { answers.push(c); }} /><DatabaseView store={m.store} databaseID={m.databaseID} viewID={m.viewID} typeToEdit={typeToEdit} /></>));
    expect(grid().getAttribute("role")).toBe("treegrid");
    act(() => grid().focus());
    press("ArrowDown");
    // Auf dem Namen und auf „Tags“: Dort tut ein Buchstabe nichts, die Taste käme also bis zum Fenster.
    for (const key of ["y", "d"]) { press(key); press("Escape"); }
    press("ArrowRight");
    for (const key of ["y", "d"]) press(key);
    expect(answers).toEqual([]);
    act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true, cancelable: true })); });
    expect(answers).toEqual(["deny"]);
  });

  it("Aufgaben mit alter Spaltenreihenfolge: „Show Parent item“ blendet die Spalte ein, ein Undo nimmt es zurück", () => {
    let t = 1000;
    const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "test", now: () => (t += 60) });
    const { databaseID, viewID, properties } = createTaskTracker(store, { parent: "w", workspace: true });
    // Alter Bestand: „Assignee“ steht gespeichert hinten, das Gerät zeigt die Spalte an dritter Stelle.
    updateView(store, viewID, (v) => { v.properties!.splice(5, 0, ...v.properties!.splice(2, 1)); });
    const layout = `based.taskLayout.${viewID}.${store.views.get(viewID)!.createdAt}`;
    localStorage.setItem(layout, "assignee");
    for (const id of [properties.parent, properties.subtasks]) deleteProperty(store, databaseID, id);
    setSubItems(store, viewID, true);
    const db = () => store.databases.get(databaseID)!, before = visiblePropertyIDs(store.views.get(viewID)!, db());
    const { parent } = subItemsOf(db(), store.views.get(viewID)!)!;
    act(() => root.render(<DatabaseView store={store} databaseID={databaseID} viewID={viewID} noun={["task", "tasks"]} />));
    const heads = () => [...host.querySelectorAll(".dbui-th-btn")].map((el) => el.textContent);
    expect(heads().indexOf("Assignee")).toBeLessThan(heads().indexOf("Priority")); // die gezeigte Reihenfolge weicht von der gespeicherten ab
    click(button("View settings"));
    click([...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent?.startsWith("Properties")));
    click(button("Show Parent item"));
    expect(visiblePropertyIDs(store.views.get(viewID)!, db())).toContain(parent.id);
    expect(heads()).toContain("Parent item");
    act(() => store.undo());
    expect(visiblePropertyIDs(store.views.get(viewID)!, db())).toEqual(before);
    localStorage.removeItem(layout);
  });
});
