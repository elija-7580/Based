// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

interface IssueReview {
  taskID: string;
  repo: string;
  number: number;
  title: string;
  state: "open" | "closed";
  closeOnDone: boolean;
  revision: string;
}

/** Display the returned issue before asking for explicit approval. Never close a later revision. */
export async function reviewGitHubTask(server: { url: string; token: string }, taskID: string) {
  const base = server.url.replace(/\/+$/, "") + "/github/v1";
  const headers = { Authorization: "Bearer " + server.token };
  const response = await fetch(base + "/issues/" + encodeURIComponent(taskID), { headers, redirect: "error" });
  if (!response.ok) throw new Error("Check the GitHub connection and task on your server.");
  const issue = await response.json() as IssueReview;
  const { revision } = issue;
  if (issue.taskID !== taskID || !revision) throw new Error("Review the GitHub task again.");
  return {
    issue,
    async confirmCompletion() {
      if (!issue.closeOnDone || issue.state !== "open") throw new Error("Closing this GitHub issue is unavailable.");
      const result = await fetch(base + "/complete", {
        method: "POST", redirect: "error", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ taskID, revision }),
      });
      if (result.status === 409) throw new Error("The issue changed. Review it again.");
      if (!result.ok) throw new Error("Check the GitHub connection and the issue before trying again.");
      return await result.json() as { state: "closed" | "pending"; changed: boolean };
    },
  };
}
