// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Untergruppen in der Tabelle: aufteilen, einklappen, Zeile in einer Untergruppe anlegen, Einstellung.
import type { ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addProperty, createDatabase, MemoryPersistence, plainText, pv, setGroupBy, setSwimlanes, setValue, valueCase, WorkspaceStore } from "@based/core";
import { BasedApproval, resetApprovalKeys } from "@based/ui/astryx";
import { DatabaseView } from "./DatabaseView.js";

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1400);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1200);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(1200);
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
const grid = () => host.querySelector<HTMLElement>("[role$=grid]")!;
const click = (el: Element | null | undefined) => act(() => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => b.getAttribute("aria-label") === name);

/** Nach „Booked“ gruppiert, darunter nach „Paid“ (beides Ankreuzfelder). */
function grouped() {
  const m = make(["Lisbon", "Flights", "Oslo"]); // wenige Zeilen: jsdom zeichnet nur den Anfang der Liste
  const booked = addProperty(m.store, m.databaseID, "Booked", "checkbox")!, paid = addProperty(m.store, m.databaseID, "Paid", "checkbox")!;
  const set = (row: number, p: string) => setValue(m.store, m.rows[row]!, p, pv("checkbox", true));
  set(0, booked); set(1, booked); set(1, paid); set(2, paid);
  setGroupBy(m.store, m.viewID, { propertyID: booked });
  setSwimlanes(m.store, m.viewID, paid);
  return { ...m, booked, paid };
}
/** Köpfe („#“ je Ebene) und Zeilen in Reihenfolge. */
const shown = (m: Made) => [...host.querySelectorAll<HTMLElement>("[data-group-head], [data-row-id]")].map((el) =>
  el.dataset.rowId ? plainText(m.store.blocks.get(el.dataset.rowId)!.text) : (el.dataset.level === "1" ? "## " : "# ") + el.querySelector(".dbui-group-title")!.textContent);

describe("Untergruppen in der Tabelle", () => {
  it("jede Gruppe zeigt ihre Untergruppen, leere fallen weg", () => {
    const m = grouped();
    show(m, { readOnly: true });
    const heads = shown(m).filter((x) => x.startsWith("#"));
    expect(heads.filter((x) => x.startsWith("# "))).toHaveLength(2);
    expect(heads.filter((x) => x.startsWith("## "))).toHaveLength(3);
    expect(shown(m).filter((x) => !x.startsWith("#")).sort()).toEqual(["Flights", "Lisbon", "Oslo"]);
    act(() => setValue(m.store, m.rows[1]!, m.paid, pv("checkbox", false)));
    expect(shown(m).filter((x) => x.startsWith("## "))).toHaveLength(2);
  });

  it("eine Untergruppe klappt für sich ein, die gleichnamige der anderen Gruppe bleibt offen", () => {
    const m = grouped();
    show(m, { readOnly: true });
    const before = shown(m);
    const sub = [...host.querySelectorAll<HTMLElement>("[data-level='1'] .dbui-group-toggle")];
    expect(new Set(sub.map((b) => b.getAttribute("aria-label"))).size).toBe(3);
    click(sub[0]);
    expect(shown(m)).toHaveLength(before.length - 1);
    expect(host.querySelectorAll("[data-level='1'][aria-expanded='false']")).toHaveLength(1);
  });

  it("„New“ in einer Untergruppe setzt beide Werte", () => {
    const m = grouped();
    show(m);
    const all = new Set(m.store.children("d:" + m.databaseID));
    const row = host.querySelector(`[data-row-id="${m.rows[1]}"]`)!;
    let el = row.nextElementSibling!;
    while (!el.querySelector(".dbui-new-row")) el = el.nextElementSibling!;
    click(el.querySelector(".dbui-new-row"));
    const made = m.store.children("d:" + m.databaseID).find((id) => !all.has(id))!;
    const values = m.store.blocks.get(made)!.values!;
    expect([m.booked, m.paid].map((p) => valueCase(values[p])?.[1])).toEqual([true, true]);
  });

  it("ohne Gruppierung oder mit gelöschtem Feld bleibt die Tabelle, wie sie war", () => {
    const m = grouped();
    act(() => setSwimlanes(m.store, m.viewID, "gone"));
    show(m);
    expect(shown(m).filter((x) => x.startsWith("## "))).toHaveLength(0);
    act(() => { setSwimlanes(m.store, m.viewID, m.paid); setGroupBy(m.store, m.viewID, undefined); });
    expect(shown(m)).toEqual(["Lisbon", "Flights", "Oslo"]);
    expect(grid()).toBeTruthy();
    expect(button("Collapse Lisbon")).toBeUndefined();
  });

  it("für Screenreader ein Baumraster: Gruppe Ebene 1, Untergruppe 2, Zeile 3", () => {
    const m = grouped();
    show(m, { readOnly: true });
    const level = (sel: string) => [...new Set([...host.querySelectorAll(sel)].map((el) => el.getAttribute("aria-level")))];
    expect(grid().getAttribute("role")).toBe("treegrid");
    expect(level("[data-group-head]:not([data-level])")).toEqual(["1"]);
    expect(level("[data-group-head][data-level='1']")).toEqual(["2"]);
    expect(level("[data-row-id]")).toEqual(["3"]);
    act(() => setSwimlanes(m.store, m.viewID, undefined));
    expect(grid().getAttribute("role")).toBe("grid");
    expect(level("[data-row-id]")).toEqual([null]);
  });

  it("eine eingeklappte Untergruppe nimmt ihre Zeilen aus der Auswahl", () => {
    const m = grouped();
    show(m);
    for (const id of m.rows.slice(0, 2)) click(host.querySelector(`[data-row-id="${id}"] .dbui-row-check`));
    const bar = () => host.querySelector(".dbui-selection-bar")?.textContent ?? "";
    expect(bar()).toContain("2 selected");
    let head = host.querySelector(`[data-row-id="${m.rows[0]!}"]`)!.previousElementSibling!;
    while (!head.querySelector("[data-level='1']")) head = head.previousElementSibling!;
    click(head.querySelector(".dbui-group-toggle"));
    expect(bar()).toContain("1 selected");
  });

  it("„Sub-group by“ fehlt in der iPhone-App: sie zeichnet Tabellen ohne Untergruppen", () => {
    for (const system of [false, true]) {
      const m = grouped();
      show(m, system ? { renderSystemList: () => null } : {});
      click(button("View settings"));
      click([...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent?.startsWith("Group")));
      expect(document.querySelector("[aria-label='Sub-group by']") === null).toBe(system);
      act(() => root.render(null));
    }
  });

  it.each([false, true])("Y und D in einer Tabelle nur mit Untergruppen beantworten keine sichtbare Freigabe, außerhalb schon (Tippen öffnet die Zelle: %s)", (typeToEdit) => {
    resetApprovalKeys();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 40));
    const m = grouped(), answers: string[] = [];
    const press = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    act(() => root.render(<><BasedApproval text="Send the report?" onAnswer={(c) => { answers.push(c); }} /><DatabaseView store={m.store} databaseID={m.databaseID} viewID={m.viewID} typeToEdit={typeToEdit} /></>));
    expect(grid().getAttribute("role")).toBe("treegrid");
    act(() => grid().focus());
    press(grid(), "ArrowDown");
    for (const key of ["y", "d"]) { press(grid(), key); press(grid(), "Escape"); }
    press(grid(), "ArrowRight");
    for (const key of ["y", "d"]) press(grid(), key);
    expect(answers).toEqual([]);
    press(document.body, "d");
    expect(answers).toEqual(["deny"]);
  });
});
