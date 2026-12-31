// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { AgentSnapshot } from "@based/brain";
import { projectOnlyRows as excludeProjectIssues } from "@based/brain/home";
import { useMemo, useSyncExternalStore } from "react";
import { useSame } from "../shell/shellState.js";
import { personalIssueIDs } from "../shell/storage.js";

export function projectOnlyRows(tasks: AgentSnapshot["tasks"], personal: readonly string[]) {
  return excludeProjectIssues({ tasks }, personal);
}

export function useProjectOnlyRows(snap?: AgentSnapshot) {
  const personal = useSyncExternalStore(personalIssueIDs.subscribe, personalIssueIDs.get);
  // An empty first snapshot and unrelated agent updates must not restart Home queries.
  const excluded = useSame(useMemo(() => [...excludeProjectIssues(snap ?? { tasks: [] }, personal)], [snap?.tasks, snap?.issueRows, personal]));
  return useMemo(() => new Set(excluded), [excluded]);
}
