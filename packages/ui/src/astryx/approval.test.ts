// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { approvalKey } from "./approval.js";

const k = (key: string, o: Partial<KeyboardEvent> = {}) => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...o });

describe("Freigabe per Taste", () => {
  it("A erlaubt, Shift+A immer, D lehnt ab; mit Mod/Alt nichts", () => {
    expect([approvalKey(k("a"), true), approvalKey(k("A", { shiftKey: true }), true), approvalKey(k("d"), true)]).toEqual(["allow", "always", "deny"]);
    expect([approvalKey(k("a", { metaKey: true }), true), approvalKey(k("d", { altKey: true }), true), approvalKey(k("x"), true)]).toEqual([undefined, undefined, undefined]);
  });
  it("ohne „Always“ tut Shift+A nichts", () => {
    expect(approvalKey(k("A", { shiftKey: true }), false)).toBeUndefined();
  });
});
