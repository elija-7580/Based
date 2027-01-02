// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Welche Eingaben anderer Tabs schon gespeichert sind (`applyLocal.edit`, leader.ts). Schließt der Store-Tab, bevor seine
// Antwort ankommt, schickt ein Tab seine Eingabe dem nächsten noch einmal. Am Text ist das nicht zu erkennen: Jemand
// anderes kann dasselbe Wort getippt oder danach weitergeschrieben haben. Die Liste steht deshalb in der Datei, in
// derselben Transaktion wie die Eingabe: beides oder nichts.
import type { WireRecord } from "@based/core";
import { versionKey } from "./unsavedEdits.js";

/** Lokaler `meta`-Wert, geht nicht in den Sync (docs/data-format.md). */
export const STORED_EDITS_KEY = "tabs.stored";

/** Weit mehr, als beim Wechsel des Store-Tabs noch ohne Antwort sind. */
const KEPT = 200;

interface Notes {
  meta(key: string): string | undefined;
  setMeta(key: string, value: string): void;
  withMeta(key: string, value: string, write: () => void): void;
}

export class StoredEdits {
  private ids: readonly string[] | undefined;
  /** Fassungen, die dieser Worker selbst von Fenstern gespeichert hat (`versionKey`). */
  private readonly written = new Set<string>();

  constructor(private readonly notes: () => Notes | undefined) {}

  private all(): readonly string[] {
    return (this.ids ??= this.notes()?.meta(STORED_EDITS_KEY)?.split(" ") ?? []);
  }

  has(edit: string | undefined): boolean {
    return edit !== undefined && this.all().includes(edit);
  }

  /** `write` speichert die Eingabe `edit` und gibt zurück, ob es ging. */
  during(edit: string | undefined, write: () => boolean): boolean {
    const notes = this.notes();
    if (edit === undefined || !notes) return write();
    const next = [...this.all(), edit].slice(-KEPT), text = next.join(" ");
    let saved = false;
    notes.withMeta(STORED_EDITS_KEY, text, () => { saved = write(); });
    if (!saved) return false;
    this.ids = next;
    // Stand alles schon da, gab es keine Transaktion, mit der die Kennung hätte gehen können.
    if (notes.meta(STORED_EDITS_KEY) !== text) notes.setMeta(STORED_EDITS_KEY, text);
    return true;
  }

  wrote(upserts: readonly WireRecord[]): void {
    for (const r of upserts) this.written.add(versionKey(r));
    for (const key of this.written) { if (this.written.size <= KEPT) break; this.written.delete(key); }
  }

  /**
   * Steht `ours` schon als `now` hier, etwa über den Sync? Dasselbe Wort aus einem anderen Fenster trägt sonst einen
   * anderen Stempel. Nur in derselben Millisekunde nicht, denn alle Tabs haben dieselbe Gerätekennung: Hat dieser Worker
   * `now` selbst gespeichert, aber nicht von dieser Eingabe, kam es von einem anderen Fenster.
   * Nach einem Wechsel des Store-Tabs fehlt dieses Wissen; dann zählt derselbe Inhalt aus derselben Millisekunde einmal.
   * Kam der Inhalt des anderen Fensters zuerst an und ging diese Eingabe von demselben Stand aus, zählt er auch ohne
   * Wechsel einmal, wenn beide in derselben Millisekunde entstanden: Dann sind die Fassungen gleich.
   */
  isThere(edit: string | undefined, ours: WireRecord, now: WireRecord): boolean {
    const key = ours.data.stamp && versionKey(ours);
    return !!key && versionKey(now) === key && (edit === undefined || !this.written.has(key));
  }
}
