// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it, vi } from "vitest";
import type { GuestConfig } from "./guest.js";
import { installShareLinks, resolveShare, sameServer, type ShareTarget } from "./shareLinks.js";

const cfg = (over: Partial<GuestConfig> = {}): GuestConfig => ({ server: "https://based.example.com", secret: "bdl_x", ...over });
const me = (page = "p1") => async () => ({ kind: "link", name: "Link", pages: [{ id: page, title: "Offer", role: "edit" }] });

describe("Teilen-Link in einem Tab, in dem Based schon läuft", () => {
  it("derselbe Server heißt eigener Workspace – Schrägstrich am Ende und Großschreibung zählen nicht", () => {
    expect(sameServer("https://based.example.com", "https://Based.example.com/")).toBe(true);
    expect(sameServer("https://based.example.com/base", "https://based.example.com/base/")).toBe(true);
    expect(sameServer("https://based.example.com", "https://other.example.com")).toBe(false);
    expect(sameServer("https://based.example.com", "http://based.example.com")).toBe(false);
    expect(sameServer("https://based.example.com", undefined)).toBe(false);
    expect(sameServer("not a url", "not a url")).toBe(false);
  });

  it("eigener Workspace: die Seite öffnet direkt – die aus dem Link, sonst die erste geteilte", async () => {
    const asked = vi.fn(me("root"));
    expect(await resolveShare(cfg({ page: "sub" }), { guest: false, server: "https://based.example.com/" }, asked)).toEqual({ kind: "page", id: "sub" });
    expect(asked).not.toHaveBeenCalled();
    expect(await resolveShare(cfg(), { guest: false, server: "https://based.example.com" }, asked)).toEqual({ kind: "page", id: "root" });
  });

  it("anderer Server, kein Server oder ein Gast-Tab: Gast-Modus, ohne den Server zu fragen", async () => {
    const asked = vi.fn(me());
    expect(await resolveShare(cfg(), { guest: false, server: "https://mine.example.org" }, asked)).toEqual({ kind: "guest" });
    expect(await resolveShare(cfg(), { guest: false }, asked)).toEqual({ kind: "guest" });
    expect(await resolveShare(cfg({ page: "sub" }), { guest: true, server: "https://based.example.com" }, asked)).toEqual({ kind: "guest" });
    expect(asked).not.toHaveBeenCalled();
  });

  it("eigener Server, Link widerrufen und ohne Seite: der Tab bleibt; Server nicht erreichbar: der Gast-Start entscheidet", async () => {
    expect(await resolveShare(cfg(), { guest: false, server: "https://based.example.com" }, async () => "revoked")).toEqual({ kind: "gone" });
    expect(await resolveShare(cfg(), { guest: false, server: "https://based.example.com" }, async () => undefined)).toEqual({ kind: "guest" });
  });

  it("der Router sieht den Link nie; popstate und hashchange lösen zusammen nur eine Aktion aus", async () => {
    const listeners = new Map<string, (e: Event) => void>();
    const win = {
      location: { hash: "#/share/" + encodeURIComponent("https://based.example.com/s/bdl_x") },
      addEventListener: (type: string, fn: (e: Event) => void, capture?: boolean) => { expect(capture).toBe(true); listeners.set(type, fn); },
      removeEventListener: (type: string) => { listeners.delete(type); },
    };
    const done: string[] = [];
    let release: (t: ShareTarget) => void = () => undefined;
    const off = installShareLinks(win as unknown as Window, {
      tab: () => ({ guest: false, server: "https://based.example.com" }),
      openPage: (id) => done.push("page:" + id),
      enterGuest: (c) => done.push("guest:" + c.secret),
      gone: () => done.push("gone"),
    }, () => new Promise<ShareTarget>((r) => { release = r; }));
    const event = () => ({ stopImmediatePropagation: vi.fn() });
    const pop = event(), hash = event();
    listeners.get("popstate")!(pop as unknown as Event);
    listeners.get("hashchange")!(hash as unknown as Event);
    expect(pop.stopImmediatePropagation).toHaveBeenCalled();
    expect(hash.stopImmediatePropagation).toHaveBeenCalled();
    release({ kind: "page", id: "p1" });
    await new Promise((r) => setTimeout(r));
    expect(done).toEqual(["page:p1"]);
    // Eine gewöhnliche Adresse geht den Router an, nicht diese Stelle.
    win.location.hash = "#page-p1";
    const other = event();
    listeners.get("popstate")!(other as unknown as Event);
    expect(other.stopImmediatePropagation).not.toHaveBeenCalled();
    off();
    expect(listeners.size).toBe(0);
  });
});
