// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nachgestelltes GitHub für Tests (Abnahme Runde 2, Kette A4): ein HTTP-Server auf 127.0.0.1, der die REST-Routen
// spricht, die apps/server/src/github.ts benutzt, und signierte Webhooks zustellt. Nichts erreicht ein fremdes Netz.
// Von außen („jemand auf GitHub“) ändert ein Test über die Methoden unten oder über POST /_control {op, …}.
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

interface Comment { id: number; user: { login: string }; body: string; created_at: string; updated_at: string; issue_url: string }
interface Issue { number: number; title: string; body: string; state: "open" | "closed"; updated_at: string; labels: { name: string }[]; user: { login: string }; comments: Comment[]; pull_request?: object }
interface Pull { number: number; title: string; body: string; state: "open" | "closed"; draft: boolean; merged_at: string | null; updated_at: string; head: { sha: string } }
interface Repo { issues: Map<number, Issue>; pulls: Map<number, Pull>; checks: Map<string, { name: string; status: string; conclusion: string | null }[]>; next: number }

export const FAKE_GITHUB_TOKEN = "github_pat_fake_0123456789abcdefghij";
export const FAKE_GITHUB_LOGIN = "elija-test";

export async function startFakeGithub(o: { token?: string; login?: string; port?: number } = {}) {
  const token = o.token ?? FAKE_GITHUB_TOKEN, login = o.login ?? FAKE_GITHUB_LOGIN;
  const repos = new Map<string, Repo>();
  /** Jede Anfrage von Based: Methode, Pfad und Körper (für „was ging nach außen?“). */
  const requests: { method: string; path: string; body?: unknown }[] = [];
  let hook: { url: string; secret: string } | undefined;
  let clock = Date.parse("2026-12-22T09:00:00Z"), ids = 1000;
  // GitHub nennt Zeiten in ganzen Sekunden; jede Änderung ist hier eine Sekunde später.
  const tick = () => new Date(clock += 1000).toISOString().replace(".000Z", "Z");
  const repo = (name: string) => {
    const key = name.toLowerCase();
    if (!repos.has(key)) repos.set(key, { issues: new Map(), pulls: new Map(), checks: new Map(), next: 1 });
    return repos.get(key)!;
  };
  const base = () => `http://127.0.0.1:${port}`;
  const issueJSON = (name: string, i: Issue) => ({ ...i, comments: i.comments.length, html_url: `https://github.com/${name}/issues/${i.number}` });
  const asIssue = (p: Pull): Issue => ({ number: p.number, title: p.title, body: p.body, state: p.state, updated_at: p.updated_at, labels: [], user: { login }, comments: [], pull_request: {} });

  const deliveries: Promise<unknown>[] = [];
  /** Signierter Webhook, wie GitHub ihn schickt. Ohne eingerichteten Webhook geschieht nichts (dann hilft nur der Abgleich). */
  function deliver(event: string, payload: object) {
    if (!hook) return Promise.resolve(undefined);
    const body = JSON.stringify(payload);
    const p = fetch(hook.url, { method: "POST", body, headers: {
      "content-type": "application/json", "x-github-event": event, "x-github-delivery": randomUUID(),
      "x-hub-signature-256": "sha256=" + createHmac("sha256", hook.secret).update(body).digest("hex"),
    } }).then((r) => r.status, () => 0);
    deliveries.push(p);
    return p;
  }
  const issueEvent = (name: string, i: Issue, action: string) => deliver("issues", { action, repository: { full_name: name }, issue: issueJSON(name, i) });
  const pullEvent = (name: string, p: Pull, action: string) => deliver("pull_request", { action, repository: { full_name: name }, pull_request: p });

  const outside = {
    openIssue(name: string, title: string, body = "", labels: string[] = [], user = "octo-reporter") {
      const r = repo(name), number = r.next++;
      const issue: Issue = { number, title, body, state: "open", updated_at: tick(), labels: labels.map((l) => ({ name: l })), user: { login: user }, comments: [] };
      r.issues.set(number, issue);
      return issueEvent(name, issue, "opened").then(() => number);
    },
    editIssue(name: string, number: number, patch: { title?: string; labels?: string[] }) {
      const issue = repo(name).issues.get(number)!;
      if (patch.title !== undefined) issue.title = patch.title;
      if (patch.labels) issue.labels = patch.labels.map((l) => ({ name: l }));
      issue.updated_at = tick();
      return issueEvent(name, issue, patch.labels ? "labeled" : "edited");
    },
    setIssueState(name: string, number: number, state: "open" | "closed") {
      const issue = repo(name).issues.get(number)!;
      issue.state = state;
      issue.updated_at = tick();
      return issueEvent(name, issue, state === "closed" ? "closed" : "reopened");
    },
    comment(name: string, number: number, body: string, user = "octo-reporter") {
      const issue = repo(name).issues.get(number)!;
      const at = tick();
      const comment: Comment = { id: ids++, user: { login: user }, body, created_at: at, updated_at: at, issue_url: `${base()}/repos/${name}/issues/${number}` };
      issue.comments.push(comment);
      issue.updated_at = at;
      return deliver("issue_comment", { action: "created", repository: { full_name: name }, issue: issueJSON(name, issue), comment }).then(() => comment.id);
    },
    openPull(name: string, title: string, body: string, sha: string, draft = false) {
      const r = repo(name), number = r.next++;
      const pull: Pull = { number, title, body, state: "open", draft, merged_at: null, updated_at: tick(), head: { sha } };
      r.pulls.set(number, pull);
      return pullEvent(name, pull, "opened").then(() => number);
    },
    setPull(name: string, number: number, change: "merge" | "close" | "ready" | { sha: string }) {
      const pull = repo(name).pulls.get(number)!;
      if (change === "merge") { pull.state = "closed"; pull.merged_at = tick(); }
      else if (change === "close") pull.state = "closed";
      else if (change === "ready") pull.draft = false;
      else pull.head = { sha: change.sha };
      pull.updated_at = tick();
      return pullEvent(name, pull, change === "merge" || change === "close" ? "closed" : typeof change === "object" ? "synchronize" : "ready_for_review");
    },
    /** CI-Lauf am Commit: `running`, `success` oder `failure`. */
    setCheck(name: string, sha: string, check: string, result: "running" | "success" | "failure") {
      const r = repo(name);
      const list = (r.checks.get(sha) ?? []).filter((c) => c.name !== check);
      const run = { name: check, status: result === "running" ? "in_progress" : "completed", conclusion: result === "running" ? null : result };
      r.checks.set(sha, [...list, run]);
      return deliver("check_run", { action: result === "running" ? "created" : "completed", repository: { full_name: name }, check_run: { ...run, head_sha: sha } });
    },
  };

  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };
  const read = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    try { return text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { return {}; }
  };

  const server = createServer((req, res) => void (async () => {
    const url = new URL(req.url ?? "/", base());
    const path = url.pathname, method = req.method ?? "GET";
    const body = method === "GET" ? undefined : await read(req);
    if (path === "/_control" && method === "POST") {
      const { op, args } = body as { op: keyof typeof outside; args: unknown[] };
      if (op === ("hook" as string)) { hook = (args[0] as typeof hook) ?? undefined; return send(res, 200, {}); }
      if (op === ("state" as string)) return send(res, 200, snapshot());
      if (typeof outside[op] !== "function") return send(res, 400, { message: "unknown op" });
      return send(res, 200, { result: await (outside[op] as (...a: unknown[]) => Promise<unknown>)(...args) });
    }
    requests.push({ method, path: path + url.search, ...(body ? { body } : {}) });
    if (req.headers.authorization !== "Bearer " + token) return send(res, 401, { message: "Bad credentials" });
    if (path === "/user") return send(res, 200, { login });
    if (path === "/user/repos") return send(res, 200, [...repos.keys()].map((full_name) => ({ full_name, private: true, has_issues: true })));
    const m = /^\/repos\/([^/]+\/[^/]+)\/(.*)$/.exec(path);
    const r = m ? repos.get(m[1]!.toLowerCase()) : undefined;
    if (!m || !r) return send(res, 404, { message: "Not Found" });
    const name = m[1]!.toLowerCase(), rest = m[2]!;
    const since = url.searchParams.get("since") ? Date.parse(url.searchParams.get("since")!) : 0;
    const newest = <T extends { updated_at: string }>(list: T[]) => list.filter((x) => Date.parse(x.updated_at) >= since).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    if (rest === "issues" && method === "GET") {
      if ((url.searchParams.get("page") ?? "1") !== "1") return send(res, 200, []);
      return send(res, 200, newest([...r.issues.values(), ...[...r.pulls.values()].map(asIssue)]).map((i) => issueJSON(name, i)));
    }
    if (rest === "issues/comments" && method === "GET") return send(res, 200, newest([...r.issues.values()].flatMap((i) => i.comments)));
    if (rest === "pulls" && method === "GET") return send(res, 200, newest([...r.pulls.values()]));
    const pull = /^pulls\/(\d+)$/.exec(rest);
    if (pull && method === "GET") { const p = r.pulls.get(Number(pull[1])); return p ? send(res, 200, p) : send(res, 404, { message: "Not Found" }); }
    const commit = /^commits\/([a-f0-9]+)\/(check-runs|status)$/.exec(rest);
    if (commit && method === "GET") {
      return commit[2] === "check-runs" ? send(res, 200, { total_count: (r.checks.get(commit[1]!) ?? []).length, check_runs: r.checks.get(commit[1]!) ?? [] }) : send(res, 200, { state: "pending", statuses: [] });
    }
    const one = /^issues\/(\d+)(?:\/(comments|labels))?$/.exec(rest);
    const issue = one ? r.issues.get(Number(one[1])) : undefined;
    if (one && !issue) {
      // Ein Pull Request ist für die Issues-API ein Issue mit `pull_request`.
      const p = r.pulls.get(Number(one[1]));
      return p && method === "GET" && !one[2] ? send(res, 200, issueJSON(name, asIssue(p))) : send(res, 404, { message: "Not Found" });
    }
    if (one && issue) {
      if (!one[2] && method === "GET") return send(res, 200, issueJSON(name, issue));
      if (!one[2] && method === "PATCH") {
        if (body?.state === "open" || body?.state === "closed") issue.state = body.state;
        issue.updated_at = tick();
        void issueEvent(name, issue, issue.state === "closed" ? "closed" : "reopened");
        return send(res, 200, issueJSON(name, issue));
      }
      if (one[2] === "comments" && method === "GET") return send(res, 200, issue.comments);
      if (one[2] === "comments" && method === "POST") {
        if (typeof body?.body !== "string" || !body.body) return send(res, 422, { message: "Validation Failed" });
        const at = tick();
        const comment: Comment = { id: ids++, user: { login }, body: body.body, created_at: at, updated_at: at, issue_url: `${base()}/repos/${name}/issues/${issue.number}` };
        issue.comments.push(comment);
        issue.updated_at = at;
        void deliver("issue_comment", { action: "created", repository: { full_name: name }, issue: issueJSON(name, issue), comment });
        return send(res, 201, comment);
      }
      if (one[2] === "labels" && method === "PUT") {
        if (!Array.isArray(body?.labels)) return send(res, 422, { message: "Validation Failed" });
        issue.labels = (body.labels as string[]).map((l) => ({ name: l }));
        issue.updated_at = tick();
        void issueEvent(name, issue, "labeled");
        return send(res, 200, issue.labels);
      }
    }
    return send(res, 404, { message: "Not Found" });
  })().catch(() => send(res, 500, { message: "fake error" })));

  function snapshot() {
    return Object.fromEntries([...repos].map(([name, r]) => [name, {
      issues: [...r.issues.values()].map((i) => ({ number: i.number, title: i.title, state: i.state, labels: i.labels.map((l) => l.name), comments: i.comments.map((c) => ({ user: c.user.login, body: c.body })) })),
      pulls: [...r.pulls.values()].map((p) => ({ number: p.number, state: p.merged_at ? "merged" : p.state, draft: p.draft })),
    }]));
  }

  let port = 0;
  await new Promise<void>((resolve) => server.listen(o.port ?? 0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
  return {
    url: base(), token, login, requests, repo, snapshot, ...outside,
    setHook(next: { url: string; secret: string } | undefined) { hook = next; },
    /** Wartet, bis alle bisher ausgelösten Webhooks angekommen sind (auch die, die eine Änderung über die API auslöst). */
    async settled() { while (deliveries.length) await deliveries.shift(); },
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
export type FakeGithub = Awaited<ReturnType<typeof startFakeGithub>>;
