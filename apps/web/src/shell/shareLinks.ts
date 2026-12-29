// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Teilen-Link (`#/share/<Share-URL>`) in einem Tab, in dem Based schon läuft (Abnahme 22.12.2026). Bisher las nur
// der Start den Link; im offenen Tab hielt der Router ihn für eine unbekannte Adresse und zeigte Home.
//
// Entscheidung, an einer Stelle für Start und offenen Tab:
//  · Der Tab ist mit demselben Server verbunden, von dem der Link stammt → es ist der eigene Workspace. Die Seite öffnet
//    direkt, mit allen Rechten des Besitzers; die Sitzung bleibt, wie sie ist. (Ein Server führt genau einen Workspace,
//    und nur dessen Geräte haben seine Adresse in den Sync-Einstellungen; Gäste halten ihre nur im Speicher.)
//  · Sonst (anderer Server, kein Server, oder der Tab ist selbst ein Gast) → Gast-Modus für diesen Link. Der eigene
//    Workspace bleibt unberührt im Browser liegen; „Open Based“ in der Gast-Ansicht und „Zurück“ führen dorthin.
//  · Eigener Server, aber der Link gilt nicht mehr und nennt keine Seite → ein Satz, der Tab bleibt, wo er ist.
import { fetchGuestMe, guestStartPage, parseShareFragment, type GuestConfig, type GuestMe } from "./guest.js";

export type ShareTarget = { kind: "page"; id: string } | { kind: "guest" } | { kind: "gone" };

export interface ShareTab {
  /** Läuft der Tab selbst als Gast? */
  guest: boolean;
  /** Server, mit dem der Tab als Besitzer verbunden ist (Sync-Einstellungen). */
  server?: string | undefined;
}

/** Der Rechnername ist in jeder Schreibweise derselbe (`origin` schreibt ihn klein), ein Pfad nicht (Astra, E16-014). */
const origin = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  try { const u = new URL(url); return (u.origin + u.pathname).replace(/\/+$/, ""); } catch { return undefined; }
};

/** Stammt der Link von dem Server, mit dem der Tab verbunden ist? */
export const sameServer = (a: string | undefined, b: string | undefined): boolean => origin(a) !== undefined && origin(a) === origin(b);

export async function resolveShare(cfg: GuestConfig, tab: ShareTab, me: (cfg: GuestConfig) => Promise<GuestMe | "revoked" | undefined> = fetchGuestMe): Promise<ShareTarget> {
  if (tab.guest || !sameServer(cfg.server, tab.server)) return { kind: "guest" };
  if (cfg.page) return { kind: "page", id: cfg.page };
  const who = await me(cfg);
  if (who === "revoked") return { kind: "gone" };
  const id = guestStartPage(cfg, who);
  // Server gerade nicht erreichbar: der Gast-Start wartet selbst darauf und zeigt, was dann gilt.
  return id ? { kind: "page", id } : { kind: "guest" };
}

export interface ShareLinkActions {
  tab(): ShareTab;
  /** Eigener Workspace: die Seite öffnen. */
  openPage(id: string): void;
  /** In den Gast-Modus für diesen Link wechseln (lädt den Tab neu). */
  enterGuest(cfg: GuestConfig): void;
  /** Der Link gilt nicht mehr. */
  gone(): void;
}

/**
 * Hört im laufenden Tab auf Adresswechsel. Ein Teilen-Link erreicht den Router nie (Fangphase, vor dessen `popstate`);
 * `resolveShare` entscheidet, was geschieht. Vor dem Router anmelden. Gibt die Abmeldung zurück.
 */
export function installShareLinks(win: Pick<Window, "location" | "addEventListener" | "removeEventListener">, actions: ShareLinkActions, resolve: typeof resolveShare = resolveShare): () => void {
  // Es gilt nur der zuletzt geöffnete Link, und nur, solange seine Adresse noch da steht (Astra, E16-009).
  let pending: { hash: string } | undefined;
  const on = (e: Event) => {
    const hash = win.location.hash;
    const cfg = parseShareFragment(hash);
    if (!cfg) { pending = undefined; return; }
    e.stopImmediatePropagation();
    // `popstate` und `hashchange` melden denselben Wechsel.
    if (pending?.hash === hash) return;
    const mine = pending = { hash };
    const done = () => {
      const current = pending === mine && win.location.hash === hash;
      if (pending === mine) pending = undefined;
      return current;
    };
    void resolve(cfg, actions.tab()).then((t) => {
      if (!done()) return;
      if (t.kind === "page") actions.openPage(t.id);
      else if (t.kind === "guest") actions.enterGuest(cfg);
      else actions.gone();
    }, () => { if (done()) actions.enterGuest(cfg); });
  };
  win.addEventListener("popstate", on, true);
  win.addEventListener("hashchange", on, true);
  return () => {
    pending = undefined;
    win.removeEventListener("popstate", on, true);
    win.removeEventListener("hashchange", on, true);
  };
}
