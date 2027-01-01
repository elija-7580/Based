// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { AgentSnapshot } from "./store.js";
import { derivedID } from "@based/core";

/** Kennung der Aufgabe, die ein GitHub-Issue spiegelt: stabil je Projekt, Repository und Nummer. */
export const githubIssueRowID = (projectID: string, repo: string, number: number): string => derivedID("github-issue-row", projectID, repo.toLowerCase(), String(number));

/** Never use a title match as an identity. Older device preferences apply until a workspace choice is made. */
export function projectOnlyRows(snapshot: Pick<AgentSnapshot, "issueRows"> & { tasks: readonly Pick<AgentSnapshot["tasks"][number], "id" | "data">[] }, personal: readonly string[] = []) {
  const included = new Set(personal);
  const rows = snapshot.issueRows ?? snapshot.tasks.flatMap(({ id, data: { projectID, githubIssue: issue, personalIssue } }) =>
    projectID && issue ? [{ taskID: id, rowID: githubIssueRowID(projectID, issue.repo, issue.number), assigned: !!issue.assignedToAccount, personal: personalIssue }] : []);
  return new Set(rows.filter(r => !r.assigned && !(r.personal ?? included.has(r.taskID))).map(r => r.rowID));
}
