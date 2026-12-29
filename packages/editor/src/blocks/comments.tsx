// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Kommentare an einer Textstelle. Der Text selbst trägt keine Marke: ein Kommentar merkt sich Block, Wortlaut und
// Stelle, und der Editor sucht den Wortlaut im jetzigen Text. So kann auch kommentieren, wer die Seite nicht ändern
// darf, und keine ältere App verliert etwas. Eingefärbt wird über die CSS Custom Highlight API, das DOM der Textfelder
// bleibt unberührt; der Knopf am Block zeigt das Gespräch auch dort, wo es diese API nicht gibt.
import { blockCommands as cmd, plainText, type WorkspaceStore } from "@based/core";
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useSyncExternalStore } from "react";
import { MenuIcon } from "../ui/menuIcons.js";
import { pointAt } from "./dom.js";

/** Stelle im Text eines Blocks: Wortlaut und Anfang (UTF-16) beim Schreiben des Kommentars. */
export interface TextAnchor { blockID: string; quote: string; start: number }
/** Offenes Gespräch an einer Stelle; `count`: Kommentare darin. */
export interface AnchoredThread extends TextAnchor { id: string; count: number }

/** So viel Wortlaut merkt sich ein Kommentar höchstens (dieselbe Grenze prüft `postPageComment`). */
export const QUOTE_MAX = 1000;
/** Kürzere Stellen („und“) stehen überall: sie werden nur im eigenen Block gesucht. */
const MOVED_MIN = 12;

/** Wo der Wortlaut jetzt steht: das Vorkommen, das der alten Stelle am nächsten ist. */
export function locateQuote(text: string, quote: string, start: number): number | undefined {
  if (!quote) return undefined;
  let best: number | undefined;
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) {
    if (best !== undefined && Math.abs(at - start) >= Math.abs(best - start)) break;
    best = at;
  }
  return best;
}

/** Auswahl → Stelle. Leerraum am Rand zählt nicht mit; nur Textblöcke haben Stellen. */
export function anchorAt(store: WorkspaceStore, id: string, from: number, to: number, max = QUOTE_MAX): TextAnchor | undefined {
  const b = store.blocks.get(id);
  if (!b || !cmd.isTextBlock(b)) return undefined;
  const picked = plainText(b.text).slice(from, to);
  const quote = picked.trim().slice(0, max);
  return quote ? { blockID: id, quote, start: from + picked.length - picked.trimStart().length } : undefined;
}

export interface Place { id: string; blockID: string; from: number; to: number }

/** Alle Stellen auf der Seite. Geteilte oder zusammengeführte Blöcke: ein längerer Wortlaut wird auch daneben gefunden. */
export function placeThreads(store: WorkspaceStore, threads: readonly AnchoredThread[], blocks: () => readonly string[]): Place[] {
  const out: Place[] = [];
  let ids: readonly string[] | undefined;
  for (const t of threads) {
    const inBlock = (id: string): Place | undefined => {
      const b = store.blocks.get(id);
      const at = b && b.trashedAt === undefined ? locateQuote(plainText(b.text), t.quote, t.start) : undefined;
      return at === undefined ? undefined : { id: t.id, blockID: id, from: at, to: at + t.quote.length };
    };
    let place = inBlock(t.blockID);
    if (!place && t.quote.length >= MOVED_MIN) {
      // Steht der Wortlaut in mehreren Blöcken, weiß niemand, welcher gemeint war: dann keine Markierung statt einer falschen
      const all = (ids ??= blocks()).flatMap((id) => inBlock(id) ?? []);
      if (all.length === 1) place = all[0];
    }
    if (place) out.push(place);
  }
  return out;
}

/** Welche Gespräche an welchem Block stehen; ein Block zeichnet nur neu, wenn sich seine ändern. */
export class CommentPlaces {
  private keys = new Map<string, string>();
  private fns = new Set<() => void>();
  subscribe = (fn: () => void) => { this.fns.add(fn); return () => { this.fns.delete(fn); }; };
  /** Kennungen durch Leerzeichen getrennt, davor die Zahl der Kommentare. */
  at = (blockID: string): string | undefined => this.keys.get(blockID);
  set(places: readonly Place[], threads: readonly AnchoredThread[]) {
    const count = new Map(threads.map((t) => [t.id, t.count]));
    const by = new Map<string, Place[]>();
    for (const p of places) by.set(p.blockID, [...(by.get(p.blockID) ?? []), p]);
    const next = new Map([...by].map(([b, ps]) => [b, `${ps.reduce((n, p) => n + (count.get(p.id) ?? 1), 0)} ${ps.map((p) => p.id).join(" ")}`]));
    if (next.size === this.keys.size && [...next].every(([b, k]) => this.keys.get(b) === k)) return;
    this.keys = next;
    for (const fn of this.fns) fn();
  }
}

/**
 * Malt Textstellen über die CSS Custom Highlight API. Die Farbe gilt für das ganze Dokument, Editoren kann es mehrere
 * geben (geteilte Ansicht): alle Stellen zusammen.
 */
export function painter(name: string) {
  const painted = new Map<object, Range[]>();
  return (owner: object, ranges: Range[]) => {
    if (ranges.length) painted.set(owner, ranges);
    else if (!painted.delete(owner)) return;
    const reg = (globalThis.CSS as unknown as { highlights?: { set(n: string, h: unknown): void; delete(n: string): void } } | undefined)?.highlights;
    const H = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!reg || !H) return;
    const all = [...painted.values()].flat();
    if (all.length) reg.set(name, new H(...all));
    else reg.delete(name);
  };
}
const paint = painter("based-comment");

/** Die Stelle im Textfeld ihres Blocks; `undefined`, wenn er gerade zugeklappt ist. */
export function rangeOf(root: HTMLElement, p: Pick<Place, "blockID" | "from" | "to">): Range | undefined {
  const el = root.querySelector<HTMLElement>(`[data-editable-id="${CSS.escape(p.blockID)}"]`);
  if (!el) return undefined;
  const r = el.ownerDocument.createRange(), a = pointAt(el, p.from), b = pointAt(el, p.to);
  r.setStart(a.node, a.offset);
  r.setEnd(b.node, b.offset);
  return r;
}

/** Hält Stellen und Farbe am Text. Ohne Kommentare auf der Seite läuft hier nichts mit. */
export function useCommentPlaces(places: CommentPlaces, store: WorkspaceStore, root: HTMLElement | null, threads: readonly AnchoredThread[] | undefined) {
  useEffect(() => {
    if (!root || !threads?.length) { places.set([], []); return; }
    const fields = () => [...root.querySelectorAll<HTMLElement>("[data-editable-id]")];
    const run = () => {
      const found = placeThreads(store, threads, () => fields().map((f) => f.dataset.editableId!));
      places.set(found, threads);
      paint(places, found.flatMap((p) => rangeOf(root, p) ?? []));
    };
    run();
    // Tippen, Sync und Auf- oder Zuklappen ändern das DOM; höchstens einmal je Bild nachziehen.
    let frame = 0;
    const mo = new MutationObserver(() => { frame ||= requestAnimationFrame(() => { frame = 0; run(); }); });
    mo.observe(root, { childList: true, characterData: true, subtree: true });
    return () => { mo.disconnect(); cancelAnimationFrame(frame); paint(places, []); };
  }, [places, store, root, threads]);
}

export function CommentMark({ id, places, onOpen }: { id: string; places: CommentPlaces; onOpen: ((threadIDs: string[]) => void) | undefined }) {
  const key = useSyncExternalStore(places.subscribe, () => places.at(id));
  if (!key || !onOpen) return null;
  const [count, ...threads] = key.split(" ");
  return (
    <div className="bx2-comment-mark" contentEditable={false} data-comments={threads.join(" ")} onPointerDown={(e) => e.stopPropagation()}>
      <BasedButton variant="ghost" label={count!} ariaLabel={`Comments on this text, ${count}`} icon={<MenuIcon name="comment" />} onClick={() => onOpen(threads)} />
    </div>
  );
}
