// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abgleich vor einem sauberen Neuimport: Eingabe und Ergebnis des Planers. Der Planer liest nur; nichts hier (und
// nichts in diesem Ordner) schreibt in einen Workspace. Der Plan ist ein Vorschlag, über den der Besitzer entscheidet.
import type { WireRecord } from "../../model/records.js";

export interface PlanWorkspace {
  records: Iterable<WireRecord>;
  /** Löschungen aus dem Change-Log (`at` in Unix-ms, soweit bekannt). Fehlt = unbekannt (Archiv). */
  deletions?: { kind: string; id: string; at?: number }[];
  /** Records, die sich nicht lesen ließen: werden nur gemeldet. */
  unreadable?: { kind: string; id: string; error: string }[];
}

export interface PlanInput {
  old: PlanWorkspace;
  /** Der neue Test-Workspace mit echten Notion-IDs. */
  fresh: PlanWorkspace;
  /** Zeitfenster des alten Imports (Unix-ms, beide Grenzen eingeschlossen). */
  window: { start: number; end: number };
}

export type EntityKind = "page" | "row" | "template" | "database";
/** `sure` = darf ersetzt werden, `likely` = Vorschlag zum Bestätigen, `ambiguous` = mehrere Kandidaten, `none` = keiner. */
export type Confidence = "sure" | "likely" | "ambiguous" | "none";
export type MatchReason =
  | "sameID" | "notionID" | "notionLink" | "title" | "titlePrefix" | "parent" | "database" | "content" | "values" | "columns" | "rowTitles"
  | "uniqueTitle" | "lowOverlap" | "noEvidence" | "elimination" | "parentUncertain" | "sameTitleTwice" | "candidatesTaken" | "tooManyCandidates";

export interface PlanMatch {
  confidence: Confidence;
  reasons: MatchReason[];
  /** Nur bei `sure` und `likely`. */
  id?: string;
  title?: string;
  path?: string;
  /** Anteil des alten Textes, der in der neuen Fassung steht (0…1); fehlt ohne Text. */
  coverage?: number;
  /** Anteil übereinstimmender Eigenschaftswerte (0…1); fehlt ohne gemeinsame Werte. */
  values?: number;
  /** Bei `ambiguous`: höchstens zehn Kandidaten, dazu ihre Gesamtzahl. */
  candidates?: { id: string; title: string; path: string }[];
  candidateCount?: number;
}

/**
 * `unchanged`: seit dem Import nicht geändert (oder geändert und jetzt gleich der neuen Fassung).
 * `attached`: die Seite selbst ist unverändert, aber etwas aus Based hängt an ihr (Kommentar, Favorit, Verweis).
 * `structure`: Datenbank mit eigenen Spalten, Ansichten oder Titel.
 */
export type ChangeClass = "unchanged" | "created" | "text" | "todo" | "values" | "structure" | "attached" | "unclear";

export type ItemKind =
  | "added" | "edited" | "emptied" | "todo" | "format" | "value" | "title" | "icon" | "cover" | "pageSetting" | "moved"
  | "comment" | "favorite" | "home" | "reference" | "column" | "view" | "databaseTitle";

export interface ChangeItem {
  kind: ItemKind;
  /** Record in der alten Datei (Block, Kommentar, Ansicht). */
  id?: string;
  type?: string;
  /** Name der Eigenschaft oder Einstellung. */
  name?: string;
  /** Stand in Based. */
  old?: string;
  /** Stand in der neuen Fassung (bei Text: die ähnlichste Zeile, soweit es eine gibt). */
  fresh?: string;
  /** Zeit der letzten Änderung (ISO). */
  at?: string;
}

export type PlanAction = "replaceable" | "carryOver" | "keep" | "decide";
export type ActionReason =
  | "unchangedAndMatched" | "changesToCarry" | "createdInBased" | "noMatch" | "ambiguousMatch" | "uncertainMatch" | "unclearChange"
  | "trashedInBased" | "freshContentPending";

export interface PlanEntry {
  id: string;
  kind: EntityKind;
  title: string;
  /** Titel der Seiten darüber, von oben („Projekte / Aufgaben“). */
  path: string;
  trashed?: true;
  createdAt: string;
  updatedAt: string;
  match: PlanMatch;
  change: ChangeClass;
  /** Alle Änderungen dieser Seite liegen in Sammeländerungen (viele Seiten in kurzer Zeit). */
  bulkOnly?: true;
  /** Eindeutige Unterschiede, die beim Ersetzen verloren gingen. */
  items: ChangeItem[];
  /** Unterschiede, bei denen offen ist, ob sie aus Based oder aus Notion kommen. */
  uncertain: ChangeItem[];
  action: PlanAction;
  why: ActionReason;
  /** Unveränderte Zeilen der alten Fassung, die in der neuen fehlen (Verlust im neuen Import oder in Notion entfernt). */
  oldLinesMissing?: number;
  /** Die andere Hälfte desselben Eintrags: leere Zeile und lose Zeilenseite. */
  pairedWith?: string[];
  /** Darunter liegt etwas, das bleibt oder offen ist: vor dem Entfernen umhängen. */
  holds?: string[];
  /** Bei `keep` und `decide`: das neue Gegenstück des alten Elternteils. */
  freshParent?: string;
  /** Mehrdeutige Einträge mit demselben Titel tragen denselben Schlüssel (gemeinsam entscheiden). */
  group?: string;
}

export interface PlanWarning { code: PlanWarningCode; count?: number; detail?: string }
export type PlanWarningCode =
  | "windowMissesImport" | "outsideBurst" | "stampsUnreliable" | "deletionsAfterImport" | "deletionsUnknown" | "unreadableOld" | "unreadableFresh"
  | "freshPending" | "orphanBlocks" | "orphanChanges" | "databaseWithoutBlock";

export interface ReimportPlan {
  version: 1;
  window: { start: string; end: string };
  entries: PlanEntry[];
  /** Seiten, Zeilen und Datenbanken der neuen Fassung ohne Gegenstück in der alten. */
  freshOnly: { id: string; kind: EntityKind; title: string; path: string }[];
  /** Verweise aus Bleibendem auf Ersetztes: müssten auf die neue ID zeigen. */
  linkRemaps: { from: string; block: string; old: string; fresh: string }[];
  /** Sammeländerungen nach dem Import: Zeit und Zahl der betroffenen Seiten. */
  bulkEdits: { at: string; entries: number }[];
  /** Änderungen in Blöcken, die zu keiner Seite mehr gehören. */
  orphanItems: ChangeItem[];
  /** Records außerhalb von Seiten (Aufgabenläufe, Dateien, Einstellungen …) je Art: nicht Teil des Plans, bleiben. */
  others: Record<string, number>;
  counts: {
    actions: Record<EntityKind, Record<PlanAction, number>>;
    changes: Record<EntityKind, Record<ChangeClass, number>>;
    confidence: Record<Confidence, number>;
    records: { old: number; fresh: number };
  };
  warnings: PlanWarning[];
}
