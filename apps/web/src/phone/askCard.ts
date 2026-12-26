// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Auftrag im Blatt „Ask Based“ aus SwiftUI: dieselben Texte und Knöpfe je Stand wie die Karte im Web
// (home/TaskCard.tsx, `TaskPhase`), nur als Daten.
import type { TaskCardView } from "@based/brain/home";
import type { NativeButton } from "../mobile/nativeScreens.js";

export function askLines(card: TaskCardView): string[] {
  if (card.phase === "question") return card.question ? [card.question.text] : [];
  if (card.phase === "proposal") return [...(card.danger ? card.plan.map((a) => a.label) : []), ...card.reasons];
  if (card.phase === "fallback") return [card.result ?? card.error ?? "Something went wrong.", ...(card.result && card.error ? [`Reason: ${card.error}`] : [])];
  return card.phase !== "answered" && card.result ? [card.result] : [];
}

export function askButtons(card: TaskCardView, projectName: (id: string) => string | undefined): NativeButton[] {
  const file: NativeButton = { id: "file", label: card.dismissLabel, quiet: true };
  switch (card.phase) {
    case "question": return !card.question ? [] : [
      ...card.question.options.filter((o) => o !== "File as note").map((o) => ({ id: "option:" + o, label: o })),
      ...(card.runID && !card.reviewSteps?.length ? [{ id: "run", label: "Review work" }] : []), file];
    case "proposal": return [...(card.canConfirm ? [{ id: "confirm", label: card.confirmLabel, primary: true as const }] : []), ...(card.aboutBudget ? [{ id: "budget", label: "Raise budget" }] : []), file];
    case "answered": return card.answer === undefined ? [] : [{ id: "save", label: "Save as page" }, { id: "chat", label: "Open in Chat" }, { id: "dismiss", label: "Remove from Home", quiet: true }];
    case "done": case "undone": case "handedOff": {
      const project = card.projectID && projectName(card.projectID), done = card.phase === "done";
      return [...(done && card.pageID ? [{ id: "page", label: "Open page" }] : []), ...(done && card.taskRowID ? [{ id: "row", label: "Open task" }] : []),
        ...(card.runID ? [{ id: "run", label: "Open agent" }] : []), ...(project ? [{ id: "project", label: `Open ${project}`, quiet: true as const }] : []),
        ...(card.canUndo ? [{ id: "undo", label: "Undo", quiet: true as const }] : [])];
    }
    case "fallback": return [{ id: "retry", label: "Try again" }];
    default: return [];
  }
}

/** Wo das „@“ steht, zu dem gerade gesucht wird: am Wortanfang, davor höchstens ein paar Wörter bis zur Schreibmarke. */
export function mentionAt(text: string, cursor: number): number | undefined {
  const m = /(?:^|\s)@([^\s@](?:[^\n@]{0,40}))?$/.exec(text.slice(0, cursor));
  return m && !/\s\S*\s\S*\s/.test(m[1] ?? "") ? cursor - (m[1]?.length ?? 0) - 1 : undefined;
}
