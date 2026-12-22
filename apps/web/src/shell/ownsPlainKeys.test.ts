// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it } from "vitest";
import { KEYMAP } from "./keymap.js";
import { ownsPlainKeys } from "./goKeys.js";

afterEach(() => document.body.replaceChildren());
const at = (html: string, sel: string) => { document.body.innerHTML = html; return document.querySelector<HTMLElement>(sel)!; };

it("ein natives <dialog> behält alle Tasten, auch auf seiner Überschrift und für alles dahinter", () => {
  expect(ownsPlainKeys(at(`<dialog open><h2 tabindex="-1">Title</h2></dialog>`, "h2"))).toBe(true);
  expect(ownsPlainKeys(at(`<button>Row</button><div role="dialog" aria-modal="true"></div>`, "button"))).toBe(true);
  expect(ownsPlainKeys(at(`<button>Row</button><dialog></dialog>`, "button"))).toBe(false);
});

it("in Tasks sind Buchstaben auch auf der Tabelle Befehle, in anderen Tabellen und beim Bearbeiten nicht", () => {
  expect(ownsPlainKeys(at(`<div role="grid"></div>`, "[role=grid]"))).toBe(true);
  expect(ownsPlainKeys(at(`<div data-letters="free"><div role="grid"></div></div>`, "[role=grid]"))).toBe(false);
  expect(ownsPlainKeys(at(`<div data-letters="free"><div role="grid" data-editing></div></div>`, "[role=grid]"))).toBe(true);
  expect(ownsPlainKeys(at(`<div data-letters="free"><div role="grid"><input></div></div>`, "input"))).toBe(true);
});

it("Drive: das Register nennt die Tasten, die der Bereich kennt (N lädt hoch, Shift+N legt einen Ordner an)", () => {
  const keys = (id: string) => KEYMAP.find((e) => e.id === id)!.keys;
  expect([keys("drive.newFolder"), keys("drive.upload")]).toEqual(["Shift+N", "N / U"]);
});
