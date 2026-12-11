// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Bereich Calls: Anfragen der Oberfläche an den Store (Liste aller Aufnahmen, eine Aufnahme, Umbenennen …).
import type { WorkspaceStore } from "@based/core";

export type CallsQuery = { op: "list" };

export function callsRequest(_store: WorkspaceStore, q: CallsQuery): unknown {
  switch (q.op) {
    case "list": return [];
  }
}

/** Eine Aufnahme in der Liste (auch für den Reiter „Calls“ einer Firma oder Person im Bereich Customers). */
export interface CallListItem {
  /** ID des Meeting-Blocks. */
  id: string;
  pageID: string;
  title: string;
  kind: "meeting" | "voiceNote";
  status: string;
  atMs: number;
  durationS?: number;
  /** Namen der Sprecher und der eingetragenen Teilnehmer (Namen oder E-Mail-Adressen). */
  speakers: string[];
  attendees: string[];
  /** Anfang der Zusammenfassung als Klartext, falls vorhanden. */
  summary?: string;
}
