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

// MARK: Verbindung (Connections) und Aktionen an der Aufgabe (22. 12. 2026)

export type GithubServer = { url: string; token: string };
export interface GithubRepository { repo: string; projectID: string; write: boolean; tasks: boolean }
export interface GithubConnection {
  source: "connection" | "environment" | "none";
  /** Ob ein Token hinterlegt ist. Das Token selbst verlässt den Server nie. */
  token: boolean;
  webhook: boolean;
  login?: string;
  error?: string;
  repositories: GithubRepository[];
}
export interface GithubStatus {
  enabled: boolean;
  fix?: string;
  repositories: { repo: string; count: number; error?: string; closeError?: string; detailError?: string; lastPullAt?: number; lastDeliveryAt?: number }[];
}
export interface GithubWebhook { path: string; url?: string; secret: string; events: string[] }
export interface GithubIssueInfo { taskID: string; repo: string; number: number; title: string; state: "open" | "closed"; revision: string; closeOnDone: boolean; write: boolean; labels: string[] }

async function call<T>(server: GithubServer, path: string, method = "GET", body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(server.url.replace(/\/+$/, "") + "/github/v1/" + path, {
      method, redirect: "error",
      headers: { Authorization: "Bearer " + server.token, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch { throw new Error("Your Based server could not be reached. Check the connection and try again."); }
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string; done?: boolean; uncertain?: boolean };
    // Ein älterer Server kennt die Route nicht.
    throw Object.assign(new Error(response.status === 404 && (!data.error || data.error === "not found") ? "Update your Based server to connect GitHub here." : data.error ?? "GitHub is not available on this server."), { status: response.status, done: data.done, uncertain: data.uncertain });
  }
  return await response.json() as T;
}

export const githubApi = {
  connection: (s: GithubServer) => call<GithubConnection>(s, "connection"),
  status: (s: GithubServer) => call<GithubStatus>(s, "status"),
  save: (s: GithubServer, change: { token?: string; repositories?: GithubRepository[] }) => call<GithubConnection>(s, "connection", "PUT", change),
  disconnect: (s: GithubServer) => call<GithubConnection>(s, "connection", "DELETE"),
  repositories: (s: GithubServer) => call<{ repositories: { repo: string; private: boolean }[] }>(s, "repositories"),
  webhook: (s: GithubServer) => call<GithubWebhook>(s, "connection/webhook"),
  sync: (s: GithubServer, repo: string) => call<{ imported: number; truncated: boolean }>(s, "sync", "POST", { repo }),
  issue: (s: GithubServer, taskID: string) => call<GithubIssueInfo>(s, "issues/" + encodeURIComponent(taskID)),
  /** Nach ausdrücklicher Bestätigung des Menschen. `requestID` macht einen doppelten Klick zu einem Kommentar. */
  comment: (s: GithubServer, taskID: string, body: string, requestID: string) => call<{ commentID: number }>(s, "comment", "POST", { taskID, body, requestID }),
  labels: (s: GithubServer, taskID: string, labels: string[]) => call<{ labels: string[] }>(s, "labels", "POST", { taskID, labels }),
};
