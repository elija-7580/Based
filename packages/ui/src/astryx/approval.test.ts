// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { approvalKey, behindMenu, behindModal, ownsKeys } from "./approval.js";

const k = (key: string, o: Partial<KeyboardEvent> = {}) => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...o });

describe("Freigabe per Taste", () => {
  it("Y erlaubt, Shift+Y immer, D lehnt ab; mit Mod/Alt nichts", () => {
    expect([approvalKey(k("y"), true), approvalKey(k("Y", { shiftKey: true }), true), approvalKey(k("d"), true)]).toEqual(["allow", "always", "deny"]);
    expect([approvalKey(k("y", { metaKey: true }), true), approvalKey(k("d", { altKey: true }), true), approvalKey(k("a"), true)]).toEqual([undefined, undefined, undefined]);
  });
  it("ohne „Always“ tut Shift+Y nichts", () => {
    expect(approvalKey(k("Y", { shiftKey: true }), false)).toBeUndefined();
  });
  it("Y und D gehören der Tabelle, auch der verschachtelten", () => {
    const at = (role: string) => ({ closest: (sel: string) => (sel.split(", ").some((s) => s === `[role='${role}']` || (s.startsWith("[role$='") && role.endsWith(s.slice(8, -2)))) ? {} : null) }) as unknown as HTMLElement;
    expect([ownsKeys(at("grid")), ownsKeys(at("treegrid")), ownsKeys(at("gridcell")), ownsKeys(at("row"))]).toEqual([true, true, false, false]);
  });
  it("gehalten beantwortet die Taste nicht auch die nächste Freigabe", () => {
    expect(approvalKey({ ...k("y"), repeat: true }, true)).toBeUndefined();
    expect(approvalKey({ ...k("d"), repeat: true }, true)).toBeUndefined();
  });
  it("hinter einem Dialog gelten Y und D nicht, in ihm schon", () => {
    const card = {} as Element;
    const doc = (...dialogs: boolean[]) => ({ querySelectorAll: () => dialogs.map((holds) => ({ contains: () => holds })) }) as unknown as Document;
    expect([behindModal(card, doc()), behindModal(card, doc(false)), behindModal(card, doc(true))]).toEqual([false, true, false]);
  });
  it("hinter „More“ der Leiste und einer Auswahlliste ohne Popover gelten sie auch nicht", () => {
    let asked = "";
    behindMenu({ querySelector: (sel: string) => { asked = sel; return null; } } as unknown as Document);
    expect(asked).toContain("[data-key-layer]");
    expect(asked).toContain(".nf-layer");
  });
});
