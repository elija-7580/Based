// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { PermissionMode } from "@based/brain";

export const DEFAULT_PERMISSION: PermissionMode = "askEdits";

export const PERMISSIONS: { mode: PermissionMode; name: string; short: string; desc: string }[] = [
  { mode: "ask", name: "Ask every time", short: "Ask always", desc: "Confirm each action, also searching and reading" },
  { mode: "askEdits", name: "Ask before edits", short: "Ask first", desc: "Reads freely, asks before writing" },
  { mode: "free", name: "Work freely", short: "Freely", desc: "Edits without asking — every change is one undo step" },
  { mode: "plan", name: "Plan first", short: "Plan", desc: "Reads freely and proposes a plan; changes run only after you run the plan" },
];
