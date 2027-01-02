// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was unter der ersten Aufgabe über ihren Lauf steht (#1048). Nur Regeln, keine Oberfläche (GoalAgentBody.tsx).
import { COMMENT_ASSIGNEE, toMs, type Rec, type RunData } from "@based/brain";
import { GOAL_RESULT_LINES } from "../worker/firstGoalList.js";

/** Der jüngste Lauf an der Aufgabe. Antworten auf Kommentare zählen nicht, sie bearbeiten die Aufgabe nicht. */
export function lastTaskRun(runs: readonly Rec<RunData>[], rowID: string): Rec<RunData> | undefined {
  return runs
    .filter((r) => r.data.taskRowID === rowID && !r.data.assignee?.startsWith(COMMENT_ASSIGNEE))
    .reduce<Rec<RunData> | undefined>((last, r) => (last && toMs(last.data.startedAt) >= toMs(r.data.startedAt) ? last : r), undefined);
}

/** Kam der Lauf aus diesem Schritt? Nur dann wurde nach Quelle, fehlendem Zugang und nächstem Schritt gefragt. */
export const askedForLines = (run: RunData, pageID: string): boolean => String(run.instructions ?? "").includes(`(page id ${pageID})`);

/** Was von den verlangten Zeilen fehlt. Eine Zeile ohne Inhalt fehlt auch. */
export function missingLines(result: string): readonly string[] {
  return GOAL_RESULT_LINES
    .filter(({ label }) => !new RegExp(`^[ \\t*_#>\\-\\d.]*${label}[ \\t*_]*:[ \\t*_]*[^\\s*_]`, "im").test(result))
    .map((line) => line.missing);
}

const list = (parts: readonly string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

interface RunSentence {
  readonly run: RunData;
  /** Wer daran arbeitet, wie er in der App heißt. */
  readonly who: string;
  readonly pageID: string;
  readonly pageTitle: string;
  /** Dieses Gerät hat ein Modell für den Lauf. */
  readonly here: boolean;
}

/** Ein Satz zum Stand. „done“ allein ist kein Ergebnis: ohne Antwort oder mit Lücken steht das da. */
export function runSentence({ run, who, pageID, pageTitle, here }: RunSentence): string {
  switch (run.status) {
    case "queued": return here ? "Assigned. Waiting to start." : "Assigned. Waiting for a device or server with a model.";
    case "running": return `${who} is working on this task.`;
    case "needsYou": return `${who} needs your answer to go on.`;
    case "failed": return `${who} could not finish. The task is still open.`;
    case "cancelled": return "The last run was stopped. Nothing is sent until you assign it again.";
    case "done": break;
    default: return "Open the run to see where it stands.";
  }
  const result = (run.result ?? "").trim();
  if (!result) return `${who} ended without an answer. Open the run to see what happened.`;
  const missing = askedForLines(run, pageID) ? missingLines(result) : [];
  if (missing.length) return `${who} answered, but left out ${list(missing)}. Check the answer before you use it.`;
  return `${who} answered. Compare the answer with “${pageTitle}”, then mark the task done yourself.`;
}
