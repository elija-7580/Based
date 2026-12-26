// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Verlauf des offenen Chats, fortgeschrieben statt neu gebaut (25.12.2026): beim Streamen kommen je Bild ein paar
// Ereignisse dazu. Nur der wachsende Turn bekommt dabei einen neuen Eintrag; fertige behalten ihr Objekt, damit die
// Anzeige sie nicht neu zeichnet. Weicht der Anfang ab (Bearbeiten, anderer Chat), wird neu gefaltet.
import { TranscriptBuilder, type StoredChatEvent, type TranscriptItem, type TurnUsage } from "@based/brain";
import { useRef } from "react";

export interface Transcript { items: readonly TranscriptItem[]; usage: TurnUsage }

export class TranscriptFolder {
  private builder = new TranscriptBuilder();
  private events: readonly StoredChatEvent[] = [];
  private current: Transcript = { items: [], usage: this.builder.usage };

  update(events: readonly StoredChatEvent[]): Transcript {
    if (events === this.events) return this.current;
    let known: readonly TranscriptItem[] = this.current.items;
    if (events.length < this.events.length || !this.events.every((e, i) => e === events[i])) {
      this.builder = new TranscriptBuilder();
      this.events = [];
      known = [];
    }
    // Der offene Turn (der letzte Eintrag) kann noch wachsen; alles davor steht fest.
    const settled = known.length - (this.builder.openTurn ? 1 : 0);
    for (let i = this.events.length; i < events.length; i++) this.builder.apply(events[i]!);
    this.events = events;
    this.current = { items: this.builder.items.map((item, i) => (i < settled ? known[i]! : { ...item })), usage: this.builder.usage };
    return this.current;
  }
}

export function useTranscript(events: readonly StoredChatEvent[]): Transcript {
  const folder = useRef<TranscriptFolder>(undefined);
  return (folder.current ??= new TranscriptFolder()).update(events);
}

/** Behält den vorigen Wert, solange der neue dasselbe sagt: wer ihn als Abhängigkeit oder Kontext nutzt, bleibt stehen. */
export function useSame<T>(value: T, same: (a: T, b: T) => boolean): T {
  const kept = useRef(value);
  if (kept.current !== value && !same(kept.current, value)) kept.current = value;
  return kept.current;
}

export const sameList = <T,>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);
export const sameLists = <K, T>(a: ReadonlyMap<K, readonly T[]>, b: ReadonlyMap<K, readonly T[]>) =>
  a.size === b.size && [...a].every(([k, list]) => { const other = b.get(k); return !!other && sameList(list, other); });
