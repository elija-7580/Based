// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { ConnectionGroup } from "./sources.js";

export type SetupStep = "mail" | "calendar" | "models";

export function setupStep({ group, id }: { group: ConnectionGroup; id: string }): SetupStep | undefined {
  if (group === "models") return "models";
  if (group !== "accounts") return;
  if (id === "mail" || id.startsWith("mail:") || id.startsWith("account:")) return "mail";
  if (id.startsWith("calendar:") || id.startsWith("caldav:")) return "calendar";
}

export function setupSteps(includeAI: boolean): SetupStep[] {
  return includeAI ? ["mail", "calendar", "models"] : ["mail", "calendar"];
}
