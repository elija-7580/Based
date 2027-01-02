// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Entscheidungen über Vorschläge im CRM (#727). Offene Vorschläge werden gerechnet und nie gespeichert; gespeichert ist nur,
// was jemand übernommen oder abgelehnt hat: ein Record `crmDecision` je Vorschlag und Quelle. Die Kennung ergibt sich aus
// beidem, der Record wird einmal geschrieben und danach nicht mehr geändert. Übernehmen und Ablehnen haben eigene Kennungen:
// Entscheiden zwei Geräte zugleich verschieden oder aus verschiedenen Quellen, bleibt beides stehen.
//
// Nicht darin: Adresse und Name des Kontakts, Betreff oder Text. Abgelehntes nennt auch die Quelle nicht. Eine Übernahme
// nennt Quelle und Zeitpunkt, damit sie überprüfbar bleibt (wie der Link an einem Verlaufseintrag), am Deal dazu den alten und
// den neuen Wert, bei der Zuständigkeit also die Namen aus der Auswahl der Spalte.
import { derivedID, type WorkspaceStore } from "@based/core";
import { listRecords, putRecord, updateRecord } from "../agents/records.js";
import type { Encounter } from "./relations.js";

export const DECISION_TYPE = "crmDecision";

export type Source = NonNullable<Encounter["source"]>;

/** Worum es geht: eine Adresse, ein Paar, ein neuer Wert an einem Deal oder eine unklare Zuordnung. */
export type Subject =
  | readonly ["person", email: string]
  | readonly ["match", email: string]
  | readonly ["relation", a: string, b: string]
  | readonly ["deal", rowID: string, field: string, candidate: string];

type State = "accepted" | "dismissed";

interface DecisionData {
  v: 1;
  state: State | (string & {});
  /** Übernommen: der Record, den es betrifft (Person, Beziehung oder Deal), woher und wann der Anlass war. */
  target?: string;
  source?: Source;
  sourceMs?: number;
  /** Übernommener Wert an einem Deal, in Worten. */
  field?: string;
  before?: string;
  after?: string;
  [key: string]: unknown;
}

export interface Evidence {
  source: Source;
  atMs: number;
  field?: string;
  before?: string;
  after?: string;
}

// Ohne den Zeitpunkt: eine neue Antwort im selben Mailverlauf und der nächste Tag einer Serie sind dieselbe Quelle.
const decisionID = (state: State, subject: Subject, source: Source) => derivedID("crm-decision-v1", state, JSON.stringify([...subject, source.kind, source.id]));

export type Decided = (subject: Subject, source: Source | undefined, state?: State) => boolean;

/** Was schon entschieden ist. Einmal je Anfrage holen: Ohne Entscheidungen wird keine Kennung berechnet. */
export function decidedIn(store: WorkspaceStore): Decided {
  const known = store.rootIDs(DECISION_TYPE);
  const has = (state: State, subject: Subject, source: Source) => known.has(decisionID(state, subject, source));
  return (subject, source, state) => {
    if (!source || known.size === 0) return false;
    return state ? has(state, subject, source) : has("accepted", subject, source) || has("dismissed", subject, source);
  };
}

/** Der jüngste Anlass je Quelle; Anlässe ohne Quelle zählen nicht. */
function latestPerSource(events: readonly Encounter[]): { source: Source; atMs: number }[] {
  const latest = new Map<string, { source: Source; atMs: number }>();
  for (const { source, atMs } of events) {
    if (!source) continue;
    const key = JSON.stringify([source.kind, source.id]);
    if ((latest.get(key)?.atMs ?? -Infinity) < atMs) latest.set(key, { source: { kind: source.kind, id: source.id }, atMs });
  }
  return [...latest.values()];
}

/** Entscheidung festhalten, je Quelle einmal. Gibt zurück, wie viele Quellen damit erledigt sind. */
export function decide(store: WorkspaceStore, subjects: readonly Subject[], events: readonly Encounter[], accepted?: Pick<DecisionData, "target" | "field" | "before" | "after">): number {
  const sources = latestPerSource(events), state: State = accepted ? "accepted" : "dismissed";
  const known = store.rootIDs(DECISION_TYPE);
  store.transact(accepted ? "Accept suggestion" : "Dismiss suggestion", (tx) => {
    for (const subject of subjects) {
      for (const { source, atMs } of sources) {
        const id = decisionID(state, subject, source);
        if (known.has(id)) continue;
        putRecord(store, tx, DECISION_TYPE, id, "", { v: 1, state, ...(accepted ? { ...accepted, source, sourceMs: atMs } : {}) } satisfies DecisionData);
      }
    }
  });
  return sources.length;
}

/** Woher die übernommenen Angaben an diesem Record kommen, jüngster Anlass zuerst. */
export function evidenceFor(store: WorkspaceStore, id: string): Evidence[] {
  return listRecords<DecisionData>(store, DECISION_TYPE).flatMap(({ data: { target, source, sourceMs, field, before, after } }) => (target === id && source && sourceMs !== undefined
    ? [{ source, atMs: sourceMs, ...(field ? { field } : {}), ...(before ? { before } : {}), ...(after ? { after } : {}) }] : [])).sort((a, b) => b.atMs - a.atMs);
}

/** Beim Zusammenführen: Die Belege ziehen mit um. */
export function absorbEvidence(store: WorkspaceStore, keepID: string, dropID: string) {
  const moving = listRecords<DecisionData>(store, DECISION_TYPE).filter((r) => r.data.target === dropID);
  if (moving.length) store.transact("Merge", (tx) => { for (const r of moving) updateRecord<DecisionData>(tx, DECISION_TYPE, r.id, (d) => { d.target = keepID; }); });
}
