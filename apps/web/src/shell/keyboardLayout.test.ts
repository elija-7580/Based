// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { comboLabel, setKeyboardLayout } from "@based/ui";
import { layoutOf, watchKeyboardLayout } from "./keyboardLayout.js";

afterEach(() => { setKeyboardLayout("us"); localStorage.clear(); });
const press = (key: string, code: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key, code }));

it("M304: erkennt QWERTZ an den Tasten, die dort anders liegen", () => {
  expect(layoutOf({ key: "z", code: "KeyY" })).toBe("qwertz");
  expect(layoutOf({ key: "y", code: "KeyY" })).toBe("us");
  expect(layoutOf({ key: "Ö", code: "Semicolon" })).toBe("qwertz");
  expect(layoutOf({ key: "ä", code: "Quote" })).toBe("qwertz");
  expect(layoutOf({ key: "a", code: "KeyA" })).toBeUndefined();
  // Eine Handy-Tastatur nennt keine Taste, ⌥Y schreibt ein Sonderzeichen
  expect(layoutOf({ key: "z", code: "" })).toBeUndefined();
  expect(layoutOf({ key: "¥", code: "KeyY" })).toBeUndefined();
});

it("M304: die Hilfe nennt dann ⌘Ö und ⌘Ä, auch nach dem Neuladen, und sonst nichts anderes", () => {
  const stop = watchKeyboardLayout();
  expect(comboLabel("Mod+[", true)).toBe("⌘[");
  press("z", "KeyY");
  expect(comboLabel("Mod+[", true)).toBe("⌘Ö");
  expect(comboLabel("Mod+Shift+]", true)).toBe("⇧⌘Ä");
  expect(comboLabel("[ / ]", true)).toBe("[ / ]");
  expect(comboLabel("Mod+K", true)).toBe("⌘K");
  stop();
  setKeyboardLayout("us");
  watchKeyboardLayout()();
  expect(comboLabel("Mod+]", true)).toBe("⌘Ä");
});
