// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { githubIssueRowID, type AgentSnapshot } from "@based/brain";
import { useMemo, useSyncExternalStore } from "react";
import { useSame } from "../shell/shellState.js";
import { personalIssueIDs } from "../shell/storage.js";

export function projectOnlyRows(tasks: AgentSnapshot["tasks"], personal: readonly string[]) {
  const included = new Set(personal), rows = new Set<string>();
  for (const { id, data: { projectID, githubIssue: issue } } of tasks) {
    if (!projectID || !issue || issue.assignedToAccount || included.has(id)) continue;
    rows.add(githubIssueRowID(projectID, issue.repo, issue.number));
  }
  return rows;
}

export function useProjectOnlyRows(snap?: AgentSnapshot) {
  const personal = useSyncExternalStore(personalIssueIDs.subscribe, personalIssueIDs.get);
  // An empty first snapshot and unrelated agent updates must not restart Home queries.
  const excluded = useSame(useMemo(() => {
    if (!snap?.issueRows) return [...projectOnlyRows(snap?.tasks ?? [], personal)];
    const included = new Set(personal);
    return snap.issueRows.flatMap(row => row.assigned || included.has(row.taskID) ? [] : [row.rowID]);
  }, [snap?.tasks, snap?.issueRows, personal]));
  return useMemo(() => new Set(excluded), [excluded]);
}
