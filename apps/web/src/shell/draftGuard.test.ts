// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Audit A-R1: jeder Weg hinaus aus einem ungespeicherten Entwurf fragt denselben Besitzer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmLeave, dirtyDraft, registerDraft, type DraftOwner } from "./draftGuard.js";
import { History, type Route, type TabsStorage } from "./router.js";

function fakeWindow(hash = "") {
  const win = {
    location: { hash },
    history: {
      state: null as unknown,
      pushState(s: unknown, _t: string, url: string) { this.state = s; win.location.hash = url; },
      replaceState(s: unknown, _t: string, url: string) { this.state = s; win.location.hash = url; },
    },
    addEventListener: () => undefined,
  };
  return win as unknown as Pick<Window, "location" | "history" | "addEventListener">;
}
const tabs: TabsStorage = { load: () => undefined, save: () => undefined };
const page = (id: string): Route => ({ name: "page", id });
const flush = () => new Promise((r) => setTimeout(r, 0));

let off: (() => void) | undefined;
afterEach(() => { off?.(); off = undefined; });

function owner(over: Partial<DraftOwner> = {}): DraftOwner & { saved: number; discarded: number } {
  const o = { label: "notes.txt", saved: 0, discarded: 0, dirty: () => true, save: async () => { o.saved += 1; return true; }, discard: () => { o.discarded += 1; }, ...over };
  return o;
}

describe("confirmLeave", () => {
  it("ohne Entwurf geht es sofort weiter, ohne zu fragen", async () => {
    const ask = vi.fn();
    expect(await confirmLeave(undefined, ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("Save speichert, Discard verwirft, Keep editing bleibt", async () => {
    const o = owner();
    off = registerDraft(o);
    expect(await confirmLeave(undefined, async () => "ok")).toBe(true);
    expect(o.saved).toBe(1);
    expect(await confirmLeave(undefined, async () => "alt")).toBe(true);
    expect(o.discarded).toBe(1);
    expect(await confirmLeave(undefined, async () => "cancel")).toBe(false);
  });

  it("fehlgeschlagenes Speichern lässt den Entwurf stehen", async () => {
    off = registerDraft(owner({ save: async () => false }));
    expect(await confirmLeave(undefined, async () => "ok")).toBe(false);
  });

  it("nur der Entwurf der aktiven Hälfte zählt", () => {
    off = registerDraft(owner({ active: () => false }));
    expect(dirtyDraft()).toBeUndefined();
  });
});

describe("History mit Entwurf", () => {
  it("Navigation, Zurück und Tab schließen warten auf die Antwort", async () => {
    const h = new History(fakeWindow("#page-a"), tabs);
    let answer: (ok: boolean) => void = () => undefined;
    let dirty = false;
    h.setLeaveGuard({ needs: () => dirty, ask: () => new Promise<boolean>((r) => { answer = r; }) });
    h.navigate(page("b"));
    expect(h.route).toEqual(page("b")); // ohne Entwurf sofort
    dirty = true;
    h.back();
    expect(h.route).toEqual(page("b"));
    answer(false);
    await flush();
    expect(h.route).toEqual(page("b"));
    h.navigate(page("c"));
    answer(true);
    await flush();
    expect(h.route).toEqual(page("c"));
    const before = h.tabs.length;
    h.close();
    expect(h.tabs.length).toBe(before);
    answer(true);
    await flush();
    expect(h.tabs.length).toBe(Math.max(1, before - 1));
  });

  it("Ersetzen (gleiche Ansicht schreibt ihre Adresse fort) fragt nicht", () => {
    const h = new History(fakeWindow("#page-a"), tabs);
    h.setLeaveGuard({ needs: () => true, ask: () => new Promise<boolean>(() => undefined) });
    h.navigate(page("z"), { replace: true });
    expect(h.route).toEqual(page("z"));
  });
});
