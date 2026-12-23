// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { dateViewAction } from "./dateViewKeys.js";

const press = (key: string, mods: Partial<Record<"shiftKey" | "metaKey" | "ctrlKey" | "altKey", boolean>> = {}) =>
  dateViewAction({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...mods });

describe("Tasten von Zeitachse und Kalender", () => {
  it("Zoom, heute, ohne Datum, hinein", () => {
    expect(press("+")).toBe("zoomIn");
    expect(press("+", { shiftKey: true })).toBe("zoomIn");
    expect(press("=")).toBe("zoomIn");
    expect(press("-")).toBe("zoomOut");
    expect(press("t")).toBe("today");
    expect(press("u")).toBe("undated");
    expect(press("ArrowDown")).toBe("enter");
  });
  it("früher und später: ⇧←/→ oder [ ], auch mit ⌥ auf der deutschen Tastatur", () => {
    expect(press("ArrowLeft", { shiftKey: true })).toBe("earlier");
    expect(press("ArrowRight", { shiftKey: true })).toBe("later");
    expect(press("[", { altKey: true })).toBe("earlier");
    expect(press("]", { altKey: true })).toBe("later");
  });
  it("lässt Kürzel der App, Verschieben (⌥←/→) und Verlängern (⌥⇧←/→) durch", () => {
    expect(press("t", { metaKey: true })).toBeUndefined();
    expect(press("+", { ctrlKey: true })).toBeUndefined();
    expect(press("ArrowRight", { altKey: true })).toBeUndefined();
    expect(press("ArrowRight", { altKey: true, shiftKey: true })).toBeUndefined();
    expect(press("ArrowRight")).toBeUndefined();
    expect(press("T", { shiftKey: true })).toBeUndefined();
  });
});
