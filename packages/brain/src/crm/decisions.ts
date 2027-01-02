// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Entscheidungen über Vorschläge im CRM (#727). Offene Vorschläge werden gerechnet und nie gespeichert; gespeichert ist nur,
// was jemand übernommen oder abgelehnt hat und aus welcher Quelle ein Verlaufseintrag stammt: ein Record `crmDecision` je
// Vorschlag und Quelle. Seine Kennung ist zufällig, erkannt wird er an `key`. Entscheiden zwei Geräte zugleich, stehen zwei
// Records da, und ein Undo auf dem einen Gerät nimmt dem anderen nichts weg.
//
// Nicht darin: Adresse und Name des Kontakts, Betreff oder Text. Kennungen von außen (Mail, Kalender) können so etwas enthalten
// und stehen deshalb immer nur als Prüfwert da; im Klartext steht allein die Kennung eines Gesprächs, das es in Based gibt.
// Keiner der Prüfwerte erlaubt es, `key` für eine vermutete Adresse nachzurechnen. Das kann nur, wer die Kennung der Quelle kennt.
// Eine Übernahme nennt Quelle und Zeitpunkt, damit sie sich unter den sichtbaren Quellen wiederfinden lässt, am Deal dazu den
// alten und den neuen Wert, bei der Zuständigkeit also die Namen aus der Auswahl der Spalte.
import { canonicalStringify, derivedID, meetingBlocks, type PropertyValue, type Tx, type WorkspaceStore } from "@based/core";
import { listRecords, putRecord, toMs, updateRecord } from "../agents/records.js";
import { newID } from "./customers.js";
import type { Encounter } from "./relations.js";

export const DECISION_TYPE = "crmDecision";

export type Source = NonNullable<Encounter["source"]>;
/** So steht eine Quelle in der Entscheidung: ein Gespräch mit der Kennung seines Blocks, alles andere als Prüfwert. */
type StoredSource = { kind: Source["kind"] | "other"; id: string };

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
  /**
   * Nur Beziehung und Verlauf, deren Angaben aus Kennungen bestehen: worum es geht, und ein Prüfwert der Quelle. Damit lässt sich
   * `key` neu rechnen, wenn `about` beim Zusammenführen umzieht.
   */
  about?: Subject;
  from?: string;
  /** Der Record, den es betrifft (Person, Beziehung oder Deal), am Deal auch das Feld und wann der Anlass war. */
  target?: string;
  field?: string;
  sourceMs?: number;
  /** Übernommen: woher, und am Deal der Wert vorher und nachher, in Worten. */
  source?: StoredSource;
  before?: string;
  after?: string;
  /** Übernommen am Deal: die Spalte und was vorher darin stand. Steht es wieder da, gilt die Übernahme nicht mehr (`standing`). */
  cell?: { id: string; was: PropertyValue | null };
  /** Verlauf: der Block der Zeile und ihr Prüfwert, wie sie angelegt wurde. Passt er nicht mehr, hat jemand sie umgeschrieben. */
  lineID?: string;
  wrote?: string;
  [key: string]: unknown;
}

export interface Evidence {
  source: StoredSource;
  atMs: number;
  field?: string;
  before?: string;
  after?: string;
}

type Sourced = Pick<Encounter, "source" | "atMs">;

// Ein Serientermin heißt `<Serie>@<sein eigener Beginn in ms>` (Kalender-Abo, ics.ts) oder `workspace:<Serie>@<Tag>` (Based
// Calendar). Jede andere Kennung steht für sich, auch wenn sie ähnlich endet.
const BASED_DAY = /^(workspace:.+)@\d{4}-\d{2}-\d{2}$/;
const seriesOf = (id: string, atMs: number) => (id.endsWith(`@${atMs}`) ? id.slice(0, -`@${atMs}`.length) : id.replace(BASED_DAY, "$1"));

// Ohne den Zeitpunkt: Eine neue Antwort im selben Mailverlauf und der nächste Termin einer Serie sind dieselbe Quelle.
const rootOf = ({ kind, id }: Source, atMs: number) => JSON.stringify([kind, kind === "calendar" ? seriesOf(id, atMs) : id]);
// Je Art von Vorschlag ein anderer: Was an einer Beziehung steht, hilft nicht, die Adresse aus derselben Quelle zu raten.
const fromOf = (subject: Subject, root: string) => derivedID("crm-source-v1", subject[0], root);
const keyOf = (subject: Subject, from: string) => derivedID("crm-decision-v1", JSON.stringify(subject), from);

const KINDS: readonly string[] = ["calendar", "mail", "call"] satisfies Source["kind"][];
const hashed = ({ kind, id }: Source | StoredSource): StoredSource => ({ kind: KINDS.includes(kind) ? kind : "other", id: "hash:" + derivedID("crm-evidence-v1", kind, id) });
const storedSource = (store: WorkspaceStore, source: Source): StoredSource =>
  source.kind === "call" && meetingBlocks(store).some((b) => b.id === source.id) ? { kind: "call", id: source.id } : hashed(source);

export const relationOf = (a: string, b: string): Subject => (a < b ? ["relation", a, b] : ["relation", b, a]);

const all = (store: WorkspaceStore) => listRecords<DecisionData>(store, DECISION_TYPE);

/**
 * Was noch gilt, für die Vorschau wie fürs Schreiben. Steht am Deal wieder der Wert von vor der Übernahme, gilt sie nicht mehr:
 * Haben zwei Geräte dasselbe übernommen und nimmt eines es zurück, bleibt die Entscheidung des anderen sonst stehen, obwohl der
 * Wert weg ist. Ebenso, wenn es die Spalte nicht mehr gibt, in der er stand.
 */
const standing = (store: WorkspaceStore) => all(store).filter(({ data: { target, cell } }) => {
  const row = target ? store.blocks.get(target) : undefined;
  if (!row || !cell) return true;
  const columns = row.parent.startsWith("d:") ? store.databases.get(row.parent.slice(2))?.properties : undefined;
  return !!columns?.some((c) => c.id === cell.id) && canonicalStringify(row.values?.[cell.id] ?? null) !== canonicalStringify(cell.was);
});

export interface Decisions {
  has(subject: Subject, event: Sourced): boolean;
  /** Aus dieser Quelle abgelehnt. */
  dismissed(subject: Subject, event: Sourced): boolean;
  /** Was eine Übernahme aus dieser Quelle angelegt oder geändert hat. Leer: nie übernommen. */
  targets(subject: Subject, event: Sourced): string[];
  /** Wann der jüngste entschiedene Anlass für dieses Feld war. Ein künftiger Termin zählt ab der Entscheidung. */
  newest(rowID: string, field: string): number;
}

/** Was schon entschieden ist. Einmal je Anfrage holen: Ohne Entscheidungen wird kein Prüfwert berechnet. */
export function decisionsIn(store: WorkspaceStore): Decisions {
  const byKey = new Map<string, DecisionData[]>(), newest = new Map<string, number>();
  for (const { data, createdAt } of standing(store)) {
    byKey.set(data.key, [...(byKey.get(data.key) ?? []), data]);
    if (!data.target || !data.field || data.sourceMs === undefined) continue;
    const cell = JSON.stringify([data.target, data.field]);
    newest.set(cell, Math.max(newest.get(cell) ?? -Infinity, Math.min(data.sourceMs, toMs(createdAt))));
  }
  const find = (subject: Subject, { source, atMs }: Sourced) => (source && byKey.size ? byKey.get(keyOf(subject, fromOf(subject, rootOf(source, atMs)))) ?? [] : []);
  return {
    has: (subject, event) => find(subject, event).length > 0,
    dismissed: (subject, event) => find(subject, event).some((d) => d.state === "dismissed"),
    targets: (subject, event) => find(subject, event).flatMap((d) => (d.state === "accepted" && d.target ? [d.target] : [])),
    newest: (rowID, field) => newest.get(JSON.stringify([rowID, field])) ?? -Infinity,
  };
}

/** Der jüngste Anlass je Quelle; Anlässe ohne Quelle zählen nicht. */
function latestPerSource(events: readonly Encounter[]): { source: Source; root: string; atMs: number }[] {
  const latest = new Map<string, { source: Source; root: string; atMs: number }>();
  for (const { source, atMs } of events) {
    if (!source) continue;
    const root = rootOf(source, atMs);
    if ((latest.get(root)?.atMs ?? -Infinity) < atMs) latest.set(root, { source, root, atMs });
  }
  return [...latest.values()];
}

/** Entscheidung festhalten, je Quelle einmal. Gibt zurück, wie viele Quellen damit erledigt sind. */
export function decide(store: WorkspaceStore, subjects: readonly Subject[], events: readonly Encounter[], accepted?: Pick<DecisionData, "target" | "field" | "before" | "after" | "cell">): number {
  const sources = latestPerSource(events), state: State = accepted ? "accepted" : "dismissed";
  const known = new Set(standing(store).filter((r) => r.data.state === state).map((r) => r.data.key));
  store.transact(accepted ? "Accept suggestion" : "Dismiss suggestion", (tx) => {
    for (const subject of subjects) {
      for (const { source, root, atMs } of sources) {
        const from = fromOf(subject, root), key = keyOf(subject, from);
        if (known.has(key)) continue;
        const data: DecisionData = {
          v: 1, state, key,
          ...(subject[0] === "relation" ? { about: subject, from } : {}),
          ...(subject[0] === "deal" ? { target: subject[1], field: subject[2], sourceMs: atMs } : {}),
          ...(accepted ? { ...accepted, source: storedSource(store, source), sourceMs: atMs } : {}),
        };
        putRecord(store, tx, DECISION_TYPE, newID(), "", data);
      }
    }
  });
  return subjects.length && sources.length;
}

export const lineHash = (line: string) => derivedID("crm-note-v1", line);

/** Aus dieser Quelle (Link am Eintrag) gab es an dem Tag schon einen Verlaufseintrag, auch wenn er umgeschrieben oder gelöscht ist. */
export function noted(store: WorkspaceStore, id: string, day: string, link: string): boolean {
  const about: Subject = ["history", id, day], records = all(store), key = records.length ? keyOf(about, fromOf(about, link)) : "";
  return records.some((r) => r.data.key === key);
}

/** Einen Verlaufseintrag festhalten, in derselben Transaktion wie die Zeile. */
export function noteEntry(store: WorkspaceStore, tx: Tx, id: string, day: string, link: string, line: string, lineID: string) {
  const about: Subject = ["history", id, day], from = fromOf(about, link);
  putRecord(store, tx, DECISION_TYPE, newID(), "", { v: 1, state: "noted", key: keyOf(about, from), from, about, lineID, wrote: lineHash(line) } satisfies DecisionData);
}

/** Die angelegten Verlaufszeilen: je Block der Prüfwert des Texts, mit dem er angelegt wurde, und die Kennung seiner Quelle. */
export type NotedLines = ReadonlyMap<string, { wrote: string; key: string }>;
export const notedLines = (store: WorkspaceStore): NotedLines => new Map(all(store).flatMap(({ data: { lineID, wrote, key } }) => (lineID && wrote ? [[lineID, { wrote, key }] as const] : [])));

/**
 * Woher die übernommenen Angaben an diesem Record kommen, jüngster Anlass zuerst. Die Quellen stehen als Prüfwert da und werden
 * unter den `visible` Quellen wiedergefunden; was dort fehlt, bleibt ein Prüfwert.
 */
export function evidenceFor(store: WorkspaceStore, id: string, visible: readonly Source[] = []): Evidence[] {
  const byStored = new Map(visible.flatMap((s) => [s, hashed(s)].map(({ kind, id }) => [JSON.stringify({ kind, id }), s] as const)));
  const found = standing(store).flatMap(({ data: { key, target, source, sourceMs, field, before, after } }) => (target === id && source && sourceMs !== undefined
    ? [{ key, stored: source.id.startsWith("hash:") ? source : hashed(source), item: { source: byStored.get(JSON.stringify({ kind: source.kind, id: source.id })) ?? source, atMs: sourceMs, ...(field ? { field } : {}), ...(before ? { before } : {}), ...(after ? { after } : {}) } }] : []));
  // Zwei Geräte, oder dieselbe Quelle noch einmal unter einer korrigierten Adresse: ein Beleg, solange er dasselbe sagt.
  const seen = new Set<string>();
  return found.sort((a, b) => b.item.atMs - a.item.atMs).flatMap(({ key, stored, item }) => {
    const same = JSON.stringify([stored.kind, stored.id, item.field, item.after]), fresh = !seen.has(key) && !seen.has(same);
    seen.add(key).add(same);
    return fresh ? [item] : [];
  });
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
        if (!d.about || !d.from) return;
        d.about = d.about[0] === "relation" ? relationOf(swap(d.about[1]), swap(d.about[2])) : d.about[0] === "history" ? ["history", swap(d.about[1]), d.about[2]] : d.about;
        d.key = keyOf(d.about, d.from);
      });
    }
  });
}
