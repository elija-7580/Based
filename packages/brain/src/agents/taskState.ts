// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Zustände eines Auftrags (task.ts). Eigene Datei ohne zod: Listen fragen nur, ob etwas fertig ist oder wartet.
export const TASK_STATES = ["received", "understanding", "question", "proposal", "executing", "delegated", "done", "failed", "filed", "undone"] as const;
export type TaskState = (typeof TASK_STATES)[number];

/** Endzustände (laufen nicht von selbst weiter). */
export const isFinished = (s: TaskState) => s === "done" || s === "failed" || s === "filed" || s === "undone";
/** Zustände, in denen der Runner weiterarbeitet (nach Neustart: fortsetzen). */
export const needsWork = (s: TaskState) => s === "received" || s === "understanding" || s === "executing";
/** Wartet auf den Nutzer („Needs you“). */
export const needsUser = (s: TaskState) => s === "question" || s === "proposal";

type Asking = { state: TaskState; question?: { actionID?: string | undefined } | undefined };
/** Kennung der Frage an einem frisch importierten Issue (apps/server/src/github.ts). */
export const GITHUB_TRIAGE = "github-triage";
/**
 * Ein GitHub-Issue, mit dem noch niemand etwas angefangen hat. Der Record trägt die Frage „Plan a response“ weiter
 * (Datenformat unverändert), sie meldet sich aber nicht von selbst: Das Issue steht in Tasks, der Plan startet dort
 * (Elijá, 28.12.2026: Issues landen still in Tasks, ohne Frage auf Home).
 */
export const untouchedIssue = (d: Asking) => d.state === "question" && d.question?.actionID === GITHUB_TRIAGE;
/** Wartet wirklich auf den Nutzer: überall nehmen, wo etwas gezeigt, gezählt oder gemeldet wird. */
export const waitsForUser = (d: Asking) => needsUser(d.state) && !untouchedIssue(d);
