// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Feste Kennungen, Zeiten und Zustände der Agenten-Records (records.ts). Eigene Datei ohne Store: Seitenleiste, ⌘K und
// Startseite brauchen nur diese Werte.
/** Feste IDs je Workspace (nicht gerätelokal): zwei Geräte legen denselben Record an, Sync führt zusammen. */
export const MAIN_AGENT_ID = "00000000-0000-4000-8000-0000000a6e17";
export const INBOX_PAGE_ID = "00000000-0000-4000-8000-00000001b0c5";

/** Swift-Sekunden ↔ ms seit 1970. */
export const SWIFT_EPOCH_MS = 978_307_200_000;
export const toMs = (swift: number) => swift * 1000 + SWIFT_EPOCH_MS;
export const fromMs = (ms: number) => (ms - SWIFT_EPOCH_MS) / 1000;

/** „request“: Rückfrage eines Werkzeugs an den Menschen (kein Lauf mit Transkript), siehe tools/requests.ts. */
export type RunKind = "chat" | "main" | "subagent" | "schedule" | "request";
export type RunStatus = "queued" | "running" | "needsYou" | "done" | "failed" | "cancelled";
export const isRunFinished = (s: RunStatus) => s === "done" || s === "failed" || s === "cancelled";

/**
 * Vorsatz von `assignee` am Lauf einer Vorbereitung (#624): `prepare:agent:<id>`. Sie hängt an der Aufgabe, steht aber in
 * keinem Feld der Zeile; wer sie erkennt, fragt `isPreparation`.
 */
export const PREPARE_ASSIGNEE = "prepare:";
export const isPreparation = (run: { assignee?: string }): boolean => run.assignee?.startsWith(PREPARE_ASSIGNEE) === true;
