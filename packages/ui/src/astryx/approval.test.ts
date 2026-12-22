// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { approvalKey, behindModal } from "./approval.js";

const k = (key: string, o: Partial<KeyboardEvent> = {}) => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...o });

describe("Freigabe per Taste", () => {
  it("A erlaubt, Shift+A immer, D lehnt ab; mit Mod/Alt nichts", () => {
    expect([approvalKey(k("a"), true), approvalKey(k("A", { shiftKey: true }), true), approvalKey(k("d"), true)]).toEqual(["allow", "always", "deny"]);
    expect([approvalKey(k("a", { metaKey: true }), true), approvalKey(k("d", { altKey: true }), true), approvalKey(k("x"), true)]).toEqual([undefined, undefined, undefined]);
  });
  it("ohne „Always“ tut Shift+A nichts", () => {
    expect(approvalKey(k("A", { shiftKey: true }), false)).toBeUndefined();
  });
  it("gehalten beantwortet die Taste nicht auch die nächste Freigabe", () => {
    expect(approvalKey({ ...k("a"), repeat: true }, true)).toBeUndefined();
    expect(approvalKey({ ...k("d"), repeat: true }, true)).toBeUndefined();
  });
  it("hinter einem Dialog gelten A und D nicht, in ihm schon", () => {
    const card = {} as Element;
    const doc = (...dialogs: boolean[]) => ({ querySelectorAll: () => dialogs.map((holds) => ({ contains: () => holds })) }) as unknown as Document;
    expect([behindModal(card, doc()), behindModal(card, doc(false)), behindModal(card, doc(true))]).toEqual([false, true, false]);
  });
});
