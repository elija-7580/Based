// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Private Notiz je Person (Plan „Based benutzbar machen“, Etappe 5, Entscheidung 4 vom 12.12.2026): deine eigene
// Einschätzung neben dem Verlauf. Sie ist NICHT Teil der Zeile (wer die Person oder die Datenbank teilt, teilt sie
// nicht mit) und steht als eigener Record unter „w“ (`personNote`, `props.note`). Agenten lesen sie nur, wenn du es
// für diese Notiz erlaubst (`agents: true`). Kennung aus der Person abgeleitet, damit zwei Geräte eine Notiz teilen.
import { derivedID, type WorkspaceStore } from "@based/core";
import { dataOf, putRecord, updateRecord } from "../agents/records.js";

export const PERSON_NOTE_TYPE = "personNote";

export interface PersonNoteData {
  v: 1;
  personID: string;
  body: string;
  /** Agenten (person_context, Squads) dürfen sie lesen. Fehlt = nein. */
  agents?: boolean;
  [key: string]: unknown;
}

export interface PrivateNote {
  body: string;
  agents: boolean;
  updatedAt?: number;
}

export const personNoteID = (personID: string) => derivedID("personNote", personID);

export function privateNote(store: WorkspaceStore, personID: string): PrivateNote {
  const b = store.blocks.get(personNoteID(personID));
  const d = dataOf<PersonNoteData>(b, PERSON_NOTE_TYPE);
  return d && d.personID === personID ? { body: typeof d.body === "string" ? d.body : "", agents: d.agents === true, updatedAt: b!.updatedAt } : { body: "", agents: false };
}

/** Speichern (leerer Text lässt den Record stehen, aber leer – so bleibt die Erlaubnis für Agenten erhalten). */
export function setPrivateNote(store: WorkspaceStore, personID: string, patch: { body?: string; agents?: boolean }): PrivateNote {
  const id = personNoteID(personID);
  const exists = dataOf<PersonNoteData>(store.blocks.get(id), PERSON_NOTE_TYPE) !== undefined;
  store.transact("Private note", (tx) => {
    if (!exists) {
      const data: PersonNoteData = { v: 1, personID, body: patch.body ?? "", ...(patch.agents ? { agents: true } : {}) };
      // Der Name des Records verrät nichts (kein Personenname): er taucht in keiner Liste auf
      putRecord(store, tx, PERSON_NOTE_TYPE, id, "", data);
      return;
    }
    updateRecord<PersonNoteData>(tx, PERSON_NOTE_TYPE, id, (d) => {
      if (patch.body !== undefined) d.body = patch.body;
      if (patch.agents !== undefined) { if (patch.agents) d.agents = true; else delete d.agents; }
    });
  });
  return privateNote(store, personID);
}

/** Für Agenten: der Text nur mit Erlaubnis, sonst nur, dass es eine gibt. */
export function noteForAgents(store: WorkspaceStore, personID: string): string | undefined {
  const n = privateNote(store, personID);
  if (!n.body.trim()) return undefined;
  return n.agents ? n.body.trim() : undefined;
}

export const hasPrivateNote = (store: WorkspaceStore, personID: string) => privateNote(store, personID).body.trim() !== "";
