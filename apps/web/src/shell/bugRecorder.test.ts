// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Der Rekorder für Fehlerberichte hält nur fest, was im Editor getippt wird: Passwörter und Codes kommen nie hinein.
import { beforeEach, expect, it } from "vitest";
import { installBugRecorder, recorder } from "./bugReport.js";

const SECRET = "Zq7-synthetic";
let input: HTMLElement;
const put = (html: string) => { document.body.innerHTML = html; input = document.querySelector<HTMLElement>("[data-t]")!; recorder.clear(); };
const paste = () => {
  const e = new Event("paste", { bubbles: true }) as Event & { clipboardData?: unknown };
  Object.defineProperty(e, "clipboardData", { value: { getData: () => SECRET, files: [] } });
  input.dispatchEvent(e);
};
const typeAll = () => {
  for (const key of SECRET) {
    input.dispatchEvent(new KeyboardEvent("keydown", { key, code: "Key" + key, bubbles: true }));
    input.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: key, bubbles: true }));
  }
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "@", altKey: true, ctrlKey: true, bubbles: true }));
  input.dispatchEvent(new CompositionEvent("compositionend", { data: SECRET, bubbles: true }));
  paste();
};
const events = () => recorder.snapshot() as unknown as Record<string, unknown>[];
beforeEach(() => installBugRecorder());

for (const [what, html] of [
  ["Passwort", '<input data-t type="password">'], ["Wiederherstellungs-Code", '<input data-t autocomplete="off">'], ["Textfeld", "<textarea data-t></textarea>"],
  ["Passwort im Editor", '<div data-root="P1" contenteditable="true"><input data-t type="password"></div>'],
  ["Bericht", '<div data-report-exclude data-root="P1"><textarea data-t></textarea></div>'],
] as const) it(`${what}: weder Tasten noch Eingabe noch Zwischenablage`, () => {
  put(html);
  typeAll();
  expect(events().filter((e) => e.kind === "key" || e.data !== undefined || e.plain !== undefined || e.html !== undefined)).toEqual([]);
  // Dass etwas geschah, bleibt sichtbar; Steuertasten und Kürzel auch.
  expect(events().some((e) => e.kind === "paste")).toBe(true);
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "v", metaKey: true, bubbles: true }));
  expect(events().filter((e) => e.kind === "key").map((e) => e.key)).toEqual(["Enter", "v"]);
});

it("im Editor und ohne Feld bleibt die Aufzeichnung vollständig", () => {
  put('<div data-root="P1" contenteditable="true"><p data-t></p></div>');
  typeAll();
  expect(events().filter((e) => e.kind === "input").map((e) => e.data).join("")).toBe(SECRET);
  expect(events().find((e) => e.kind === "paste")?.plain).toBe(SECRET);
  put("<main data-t></main>");
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }));
  expect(events().map((e) => e.key)).toEqual(["c"]);
});
