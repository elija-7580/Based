// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";
import { KEYMAP } from "./keymap.js";
import { installActionKeys } from "./actionKeys.js";
import { installArrowNav } from "./arrowNav.js";
import { installGoKeys, ownsPlainKeys } from "./goKeys.js";

afterEach(() => document.body.replaceChildren());
const at = (html: string, sel: string) => { document.body.innerHTML = html; return document.querySelector<HTMLElement>(sel)!; };

it("ein natives <dialog> behält alle Tasten, auch auf seiner Überschrift und für alles dahinter", () => {
  expect(ownsPlainKeys(at(`<dialog open><h2 tabindex="-1">Title</h2></dialog>`, "h2"))).toBe(true);
  expect(ownsPlainKeys(at(`<button>Row</button><div role="dialog" aria-modal="true"></div>`, "button"))).toBe(true);
  expect(ownsPlainKeys(at(`<button>Row</button><dialog></dialog>`, "button"))).toBe(false);
});

it("ein eben geschlossener Dialog, schon ausgeblendet, aber noch `open`, schluckt keine Taste mehr", () => {
  const row = at(`<button>Row</button><dialog open role="dialog" aria-modal="true" style="display: none"></dialog>`, "button");
  const dialog = document.querySelector("dialog")!;
  dialog.checkVisibility = () => dialog.style.display !== "none";
  expect(ownsPlainKeys(row)).toBe(false);
  dialog.style.display = "";
  expect(ownsPlainKeys(row)).toBe(true);
});

it("in Tasks sind Buchstaben auch auf der Tabelle Befehle, in anderen Tabellen und beim Bearbeiten nicht", () => {
  expect(ownsPlainKeys(at(`<div role="grid"></div>`, "[role=grid]"))).toBe(true);
  expect(ownsPlainKeys(at(`<div data-letters="free"><div role="grid"></div></div>`, "[role=grid]"))).toBe(false);
  // Mit Unterzeilen ist die Tabelle ein Baumraster und behält ihre Tasten genauso.
  expect(ownsPlainKeys(at(`<div role="treegrid"></div>`, "[role=treegrid]"))).toBe(true);
  expect(ownsPlainKeys(at(`<div data-letters="free"><div role="treegrid"></div></div>`, "[role=treegrid]"))).toBe(false);
  expect(ownsPlainKeys(at(`<div data-letters="free"><div role="grid" data-editing></div></div>`, "[role=grid]"))).toBe(true);
  expect(ownsPlainKeys(at(`<div data-letters="free"><div role="grid"><input></div></div>`, "input"))).toBe(true);
});

it("Drive: das Register nennt die Tasten, die der Bereich kennt (N lädt hoch, Shift+N legt einen Ordner an)", () => {
  const keys = (id: string) => KEYMAP.find((e) => e.id === id)!.keys;
  expect([keys("drive.newFolder"), keys("drive.upload")]).toEqual(["Shift+N", "N"]);
});

it("beim Tippen sucht niemand im ganzen Dokument: das Feld antwortet selbst (lange Seiten, 25.12.2026)", () => {
  const field = at(`<textarea></textarea>`, "textarea");
  const search = vi.spyOn(document, "querySelector"), searchAll = vi.spyOn(document, "querySelectorAll");
  const stop = [installGoKeys(window, () => undefined), installActionKeys(window), installArrowNav(window)];
  try {
    field.focus();
    search.mockClear();
    searchAll.mockClear();
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true }));
    expect(search).not.toHaveBeenCalled();
    expect(searchAll).not.toHaveBeenCalled();
    // Ohne Textfeld wird weiter nach einem offenen Dialog gesehen.
    const button = at(`<button>Row</button><div role="dialog" aria-modal="true"></div>`, "button");
    searchAll.mockClear();
    expect(ownsPlainKeys(button)).toBe(true);
    expect(searchAll).toHaveBeenCalled();
  } finally {
    stop.forEach((f) => f());
    search.mockRestore();
    searchAll.mockRestore();
  }
});
