// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { plainKey } from "./screenKeys.js";

const press = (key: string, mods: Partial<Record<"shiftKey" | "metaKey" | "ctrlKey" | "altKey", boolean>> = {}) =>
  plainKey({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...mods });

describe("Tasten eines Bildschirms", () => {
  it("nennt die Taste wie die Kappe am Knopf", () => {
    expect(press("m")).toBe("M");
    expect(press("M", { shiftKey: true })).toBe("Shift+M");
    expect(press(" ")).toBe("Space");
    expect(press("F2")).toBe("F2");
    expect(press("Backspace", { shiftKey: true })).toBe("Shift+Backspace");
  });
  it("bei Zeichen steckt die Umschalttaste schon im Zeichen (je Tastatur anders)", () => {
    expect(press(".")).toBe(".");
    expect(press("<")).toBe("<");
    expect(press(">", { shiftKey: true })).toBe(">");
    expect(press("1")).toBe("1");
  });
  it("lässt Kombinationen mit ⌘, Strg und ⌥ in Ruhe", () => {
    expect(press("m", { metaKey: true })).toBeUndefined();
    expect(press("m", { ctrlKey: true })).toBeUndefined();
    expect(press("m", { altKey: true })).toBeUndefined();
  });
});
