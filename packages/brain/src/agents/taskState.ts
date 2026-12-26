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
