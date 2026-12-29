// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Carry the option on this tab's route. A mounted Tasks pane must not consume another pane's request.
export function projectTaskRoute(optionID: string, view?: "timeline") {
  return { name: "tasks", at: (view === "timeline" ? "timeline/" : "project/") + optionID } as const;
}

export function projectTaskPlace(at: string | undefined) {
  if (!at) return;
  const view = at.startsWith("timeline/") ? "timeline" as const : undefined;
  if (!view && !at.startsWith("project/")) return;
  const optionID = at.slice(at.indexOf("/") + 1);
  return optionID ? { optionID, view } : undefined;
}
