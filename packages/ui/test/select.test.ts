// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Die offene Auswahlliste meint den Wert, nicht die Stelle: das Feld kann sich hinter ihr neu zeichnen.
import { afterEach, expect, it, vi } from "vitest";
import { closeLayers } from "../src/native/layer.js";
import { installSelects, openSelect } from "../src/native/select.js";

const make = (...values: string[]) => {
  document.body.innerHTML = `<select>${values.map((v) => `<option value="${v}">${v}</option>`).join("")}</select>`;
  const select = document.querySelector("select")!, seen: string[] = [];
  for (const type of ["input", "change"]) select.addEventListener(type, () => seen.push(type + ":" + select.value));
  return { select, seen };
};
const pick = (name: string) => [...document.querySelectorAll<HTMLElement>("[role=option]")].find((o) => o.textContent!.startsWith(name))!.click();
afterEach(closeLayers);

it("umsortiert, während die Liste offen ist: B bleibt B", () => {
  const { select, seen } = make("A", "B", "C");
  openSelect(select);
  select.insertBefore(select.options[2]!, select.options[1]!);
  pick("B");
  expect(select.value).toBe("B");
  expect(seen).toEqual(["input:B", "change:B"]);
});
it("dieselben Optionen mit anderem Wert (Zeichnen ohne Schlüssel): der Wert zählt", () => {
  const { select } = make("A", "B", "C");
  openSelect(select);
  select.options[1]!.value = "C"; select.options[2]!.value = "B";
  pick("B");
  expect(select.value).toBe("B");
  expect(select.selectedIndex).toBe(2);
});
it("gibt es den Wert nicht mehr oder ist er gesperrt, geschieht nichts", () => {
  const { select, seen } = make("A", "B", "C");
  openSelect(select);
  select.options[1]!.remove();
  pick("B");
  openSelect(select);
  select.options[1]!.disabled = true;
  pick("C");
  expect(select.value).toBe("A");
  expect(seen).toEqual([]);
});
it("auf iOS gehört der Tipp allein der Liste des Systems, sonst stünden zwei übereinander", () => {
  const { select } = make("A", "B"), stop = installSelects();
  const press = () => { const e = new MouseEvent("mousedown", { bubbles: true, cancelable: true }); select.dispatchEvent(e); return e.defaultPrevented; };
  try {
    vi.stubGlobal("CSS", { supports: (name: string) => name === "-webkit-touch-callout" });
    expect(press()).toBe(false);
    expect(document.activeElement).not.toBe(select);
    expect(document.querySelector("[role=listbox]")).toBeNull();
    vi.stubGlobal("CSS", { supports: () => false });
    expect(press()).toBe(true);
    expect(document.querySelector("[role=listbox]")).not.toBeNull();
  } finally { stop(); vi.unstubAllGlobals(); }
});
