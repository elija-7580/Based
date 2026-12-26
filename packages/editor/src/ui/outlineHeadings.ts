// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Überschriften einer Seite, fortlaufend gehalten. Die Gliederung lief vorher bei jeder Taste über alle Blöcke der
// Seite (2 000 Blöcke: ~2 ms). Hier merkt sie sich, welche Blöcke sie angesehen hat, und läuft nur dann neu, wenn eine
// Änderung sie betreffen kann: Text einer Überschrift, Typ, Stelle, Papierkorb, neue oder entfernte Blöcke.
import { headingOutline, type Block, type HeadingSource, type OutlineHeading, type StoreChange, type WorkspaceStore } from "@based/core";

const HEADING = /^heading[1-4]$/;

export class OutlineHeadings {
  private seen = new Map<string, Block | undefined>();
  private value: OutlineHeading[] = [];
  private revision = -1;
  private readonly fns = new Set<() => void>();
  private off: (() => void) | undefined;
  /** Wie oft die Seite ganz durchlaufen wurde (für Tests). */
  walks = 0;

  constructor(private readonly store: WorkspaceStore, private readonly pageID: string) {}

  subscribe = (fn: () => void) => {
    this.fns.add(fn);
    if (!this.off) {
      this.off = this.store.observe((c) => this.changed(c));
      // Zwischen dem Zeichnen und diesem Abo kann sich etwas geändert haben; ab hier meldet es der Store. React fragt
      // nach dem Abonnieren noch einmal nach und zeichnet neu, wenn die Liste eine andere ist.
      if (this.revision >= 0 && this.revision !== this.store.revision) this.walk();
    }
    return () => {
      this.fns.delete(fn);
      if (this.fns.size > 0) return;
      this.off?.();
      this.off = undefined;
    };
  };

  /** Dieselbe Liste, solange sich keine Überschrift ändert. */
  get = (): OutlineHeading[] => {
    // Ohne Abo (vor dem Einhängen) kann etwas entgangen sein
    if (this.revision < 0 || (!this.off && this.revision !== this.store.revision)) this.walk();
    return this.value;
  };

  private walk() {
    const { store } = this;
    const seen = new Map<string, Block | undefined>();
    const look = (id: string) => { const b = store.blocks.get(id); seen.set(id, b); return b; };
    const blocks = { get: look, has: (id: string) => look(id) !== undefined };
    const next = headingOutline({ blocks, children: (p: string) => store.children(p) } as unknown as HeadingSource, this.pageID);
    this.walks += 1;
    this.seen = seen;
    this.revision = store.revision;
    const old = this.value;
    if (next.length !== old.length || next.some((h, i) => { const o = old[i]!; return h.id !== o.id || h.title !== o.title || h.level !== o.level || h.depth !== o.depth; })) this.value = next;
  }

  private matters(id: string): boolean {
    const now = this.store.blocks.get(id);
    if (!this.seen.has(id)) {
      // Unbekannt: nur wichtig, wenn der Block jetzt unter etwas Gesehenem oder direkt auf der Seite steht
      const parent = now?.parent.startsWith("b:") ? now.parent.slice(2) : undefined;
      return parent !== undefined && (parent === this.pageID || this.seen.has(parent));
    }
    const old = this.seen.get(id);
    if (!old || !now) return old !== now;
    if (old.type !== now.type || old.parent !== now.parent || old.sk !== now.sk || old.trashedAt !== now.trashedAt || old.props?.syncSource !== now.props?.syncSource) return true;
    if (HEADING.test(now.type) && old.text !== now.text) return true;
    this.seen.set(id, now);
    return false;
  }

  private changed(c: StoreChange) {
    let walk = false;
    for (const key of c.keys) if (key.startsWith("block:") && this.matters(key.slice(6))) { walk = true; break; }
    if (walk) this.walk();
    else this.revision = this.store.revision;
    for (const fn of this.fns) fn();
  }
}
