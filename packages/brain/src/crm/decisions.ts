// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Entscheidungen über Vorschläge im CRM (#727). Offene Vorschläge werden gerechnet und nie gespeichert; gespeichert ist nur,
// was jemand übernommen oder abgelehnt hat und aus welcher Quelle ein Verlaufseintrag stammt: ein Record `crmDecision` je
// Vorschlag und Quelle. Seine Kennung ist zufällig, erkannt wird er an `key`. Entscheiden zwei Geräte zugleich, stehen zwei
// Records da, und ein Undo auf dem einen Gerät nimmt dem anderen nichts weg.
//
// Nicht darin: Adresse und Name des Kontakts, Betreff oder Text. Abgelehntes und Verlaufseinträge nennen auch die Quelle nur
// als Prüfwert. Eine Übernahme nennt Quelle und Zeitpunkt, damit sie überprüfbar bleibt, am Deal dazu den alten und den neuen
// Wert, bei der Zuständigkeit also die Namen aus der Auswahl der Spalte.
import { derivedID, type Tx, type WorkspaceStore } from "@based/core";
import { listRecords, putRecord, toMs, updateRecord } from "../agents/records.js";
import { newID } from "./customers.js";
import type { Encounter } from "./relations.js";

export const DECISION_TYPE = "crmDecision";

export type Source = NonNullable<Encounter["source"]>;

/** Worum es geht: eine Adresse, ein Paar, ein neuer Wert an einem Deal, eine unklare Zuordnung oder ein Tag im Verlauf. */
export type Subject =
  | readonly ["person", email: string]
  | readonly ["match", email: string]
  | readonly ["relation", a: string, b: string]
  | readonly ["deal", rowID: string, field: string, candidate: string]
  | readonly ["history", id: string, day: string];

type State = "accepted" | "dismissed" | "noted";

interface DecisionData {
  v: 1;
  state: State | (string & {});
  /** Prüfwert aus Vorschlag und Quelle. */
  key: string;
  /** Prüfwert der Quelle allein: Damit lässt sich `key` neu rechnen, wenn `about` beim Zusammenführen umzieht. */
  from: string;
  /** Nur Beziehung und Verlauf, deren Angaben aus Kennungen bestehen. */
  about?: Subject;
  /** Der Record, den es betrifft (Person, Beziehung oder Deal), am Deal auch das Feld und wann der Anlass war. */
  target?: string;
  field?: string;
  sourceMs?: number;
  /** Übernommen: woher, und am Deal der Wert vorher und nachher, in Worten. */
  source?: Source;
  before?: string;
  after?: string;
  /** Verlauf: Prüfwert der Zeile, wie sie angelegt wurde. Passt er nicht mehr, hat jemand sie umgeschrieben. */
  wrote?: string;
  [key: string]: unknown;
}

export interface Evidence {
  source: Source;
  atMs: number;
  field?: string;
  before?: string;
  after?: string;
}

// Ein Termin einer Serie heißt `<Serie>@<Beginn in ms>` (Kalender-Abo) oder `<Serie>@<Tag>` (Based Calendar).
const OCCURRENCE = /@(-?\d{9,}|\d{4}-\d{2}-\d{2})$/;
// Ohne UID nimmt der Kalender-Leser Beginn und Titel als Kennung (ics.ts).
const TITLED = /(^|:)\d{8}(T\d{6}Z?)?:/;
const OPAQUE = /^[!-~]{1,300}$/;

const fingerprint = (kind: string, id: string) => derivedID("crm-source-v1", kind, id);
// Ohne den Zeitpunkt: Eine neue Antwort im selben Mailverlauf und der nächste Termin einer Serie sind dieselbe Quelle.
const fromOf = ({ kind, id }: Source) => fingerprint(kind, kind === "calendar" ? id.replace(OCCURRENCE, "") : id);
const keyOf = (subject: Subject, from: string) => derivedID("crm-decision-v1", JSON.stringify(subject), from);

/** So steht eine Quelle in der Entscheidung: eine Kennung, die Text enthalten kann, nur als Prüfwert. */
export const storedSource = ({ kind, id }: Source): Source => ({ kind, id: OPAQUE.test(id) && !TITLED.test(id) ? id : "hash:" + fingerprint(kind, id) });

export const relationOf = (a: string, b: string): Subject => (a < b ? ["relation", a, b] : ["relation", b, a]);

const all = (store: WorkspaceStore) => listRecords<DecisionData>(store, DECISION_TYPE);

export interface Decisions {
  has(subject: Subject, source: Source | undefined): boolean;
  /** Was eine Übernahme aus dieser Quelle angelegt oder geändert hat. Leer: nie übernommen. */
  targets(subject: Subject, source: Source): string[];
  /** Wann der jüngste entschiedene Anlass für dieses Feld war. Ein künftiger Termin zählt ab der Entscheidung. */
  newest(rowID: string, field: string): number;
}

/** Was schon entschieden ist. Einmal je Anfrage holen: Ohne Entscheidungen wird kein Prüfwert berechnet. */
export function decisionsIn(store: WorkspaceStore): Decisions {
  const byKey = new Map<string, DecisionData[]>(), newest = new Map<string, number>();
  for (const { data, createdAt } of all(store)) {
    byKey.set(data.key, [...(byKey.get(data.key) ?? []), data]);
    if (!data.target || !data.field || data.sourceMs === undefined) continue;
    const cell = JSON.stringify([data.target, data.field]);
    newest.set(cell, Math.max(newest.get(cell) ?? -Infinity, Math.min(data.sourceMs, toMs(createdAt))));
  }
  const find = (subject: Subject, source: Source) => (byKey.size ? byKey.get(keyOf(subject, fromOf(source))) ?? [] : []);
  return {
    has: (subject, source) => !!source && find(subject, source).length > 0,
    targets: (subject, source) => find(subject, source).flatMap((d) => (d.state === "accepted" && d.target ? [d.target] : [])),
    newest: (rowID, field) => newest.get(JSON.stringify([rowID, field])) ?? -Infinity,
  };
}

/** Der jüngste Anlass je Quelle; Anlässe ohne Quelle zählen nicht. */
function latestPerSource(events: readonly Encounter[]): { source: Source; from: string; atMs: number }[] {
  const latest = new Map<string, { source: Source; from: string; atMs: number }>();
  for (const { source, atMs } of events) {
    if (!source) continue;
    const from = fromOf(source);
    if ((latest.get(from)?.atMs ?? -Infinity) < atMs) latest.set(from, { source, from, atMs });
  }
  return [...latest.values()];
}

/** Entscheidung festhalten, je Quelle einmal. Gibt zurück, wie viele Quellen damit erledigt sind. */
export function decide(store: WorkspaceStore, subjects: readonly Subject[], events: readonly Encounter[], accepted?: Pick<DecisionData, "target" | "field" | "before" | "after">): number {
  const sources = latestPerSource(events), state: State = accepted ? "accepted" : "dismissed";
  const known = new Set(all(store).filter((r) => r.data.state === state).map((r) => r.data.key));
  store.transact(accepted ? "Accept suggestion" : "Dismiss suggestion", (tx) => {
    for (const subject of subjects) {
      for (const { source, from, atMs } of sources) {
        const key = keyOf(subject, from);
        if (known.has(key)) continue;
        const data: DecisionData = {
          v: 1, state, key, from,
          ...(subject[0] === "relation" ? { about: subject } : {}),
          ...(subject[0] === "deal" ? { target: subject[1], field: subject[2], sourceMs: atMs } : {}),
          ...(accepted ? { ...accepted, source: storedSource(source), sourceMs: atMs } : {}),
        };
        putRecord(store, tx, DECISION_TYPE, newID(), "", data);
      }
    }
  });
  return sources.length;
}

const lineHash = (line: string) => derivedID("crm-note-v1", line);

/** Aus dieser Quelle (Link am Eintrag) gab es an dem Tag schon einen Verlaufseintrag, auch wenn er umgeschrieben oder gelöscht ist. */
export function noted(store: WorkspaceStore, id: string, day: string, link: string): boolean {
  const records = all(store), key = records.length ? keyOf(["history", id, day], fingerprint("link", link)) : "";
  return records.some((r) => r.data.key === key);
}

/** Einen Verlaufseintrag festhalten, in derselben Transaktion wie die Zeile. */
export function noteEntry(store: WorkspaceStore, tx: Tx, id: string, day: string, link: string, line: string) {
  const about: Subject = ["history", id, day], from = fingerprint("link", link);
  putRecord(store, tx, DECISION_TYPE, newID(), "", { v: 1, state: "noted", key: keyOf(about, from), from, about, wrote: lineHash(line) } satisfies DecisionData);
}

/** Ob eine Zeile noch so dasteht, wie ein Gerät sie angelegt hat. */
export function untouchedLines(store: WorkspaceStore): (line: string) => boolean {
  const wrote = new Set(all(store).flatMap((r) => r.data.wrote ?? []));
  return (line) => wrote.has(lineHash(line));
}

/**
 * Woher die übernommenen Angaben an diesem Record kommen, jüngster Anlass zuerst. Steht eine Quelle nur als Prüfwert da,
 * wird sie unter den `visible` Quellen wiedergefunden.
 */
export function evidenceFor(store: WorkspaceStore, id: string, visible: readonly Source[] = []): Evidence[] {
  const byStored = new Map(visible.map((s) => [JSON.stringify(storedSource(s)), s]));
  const found = all(store).flatMap(({ data: { key, target, source, sourceMs, field, before, after } }) => (target === id && source && sourceMs !== undefined
    ? [{ key, item: { source: byStored.get(JSON.stringify({ kind: source.kind, id: source.id })) ?? source, atMs: sourceMs, ...(field ? { field } : {}), ...(before ? { before } : {}), ...(after ? { after } : {}) } }] : []));
  const seen = new Set<string>();
  return found.sort((a, b) => b.item.atMs - a.item.atMs).flatMap(({ key, item }) => (seen.has(key) ? [] : (seen.add(key), [item])));
}

/** Aus welchen Quellen dieser Record übernommen wurde, als Prüfwerte. */
export const evidenceKeys = (store: WorkspaceStore, id: string): string[] => all(store).flatMap(({ data }) => (data.target === id && data.source ? [data.key] : []));

/** Beim Zusammenführen ziehen Belege und Entscheidungen mit um, damit nichts davon neu vorgeschlagen oder eingetragen wird. */
export function absorbDecisions(store: WorkspaceStore, keepID: string, dropID: string) {
  const moving = all(store).filter(({ data }) => data.target === dropID || (data.about as readonly string[] | undefined)?.includes(dropID));
  if (!moving.length) return;
  const swap = (id: string) => (id === dropID ? keepID : id);
  store.transact("Merge", (tx) => {
    for (const r of moving) {
      updateRecord<DecisionData>(tx, DECISION_TYPE, r.id, (d) => {
        if (d.target === dropID) d.target = keepID;
        if (!d.about) return;
        d.about = d.about[0] === "relation" ? relationOf(swap(d.about[1]), swap(d.about[2])) : d.about[0] === "history" ? ["history", swap(d.about[1]), d.about[2]] : d.about;
        d.key = keyOf(d.about, d.from);
      });
    }
  });
}
