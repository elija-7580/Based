// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbindungen → GitHub (Abnahme Runde 2, Abschnitt 5): Issues, Pull Requests und Kommentare eines Repositorys an den
// Aufgaben eines Projekts. Eingerichtet wird hier statt über Umgebungsvariablen des Servers: Token eintragen,
// Repositories wählen und je einem Projekt zuordnen, Webhook-Adresse und -Geheimnis kopieren, trennen. Das Token geht
// einmal an den eigenen Based-Server und bleibt dort (versiegelt); diese App bekommt es nie zurück.
import { secretSetupPrompt } from "./setupPrompt.js";
import { SetupPrompt } from "./SetupPromptButton.js";
import { BasedButton, BasedCheck, BasedField, BasedPicker } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState } from "react";
import { githubApi, type GithubConnection, type GithubRepository, type GithubServer, type GithubStatus, type GithubWebhook } from "../brain/github.js";
import { serverAccess } from "../mail/store.js";
import { copyText } from "../shell/copyText.js";
import type { StoreClient } from "../worker/client.js";
import { ConnectionForm } from "./builtin.js";
import type { ConnectionItem, ConnectionOffer, ConnectionSource } from "./sources.js";

export const GITHUB_OFFER = "github:issues";
const NEW = "new";
const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const reposText = (n: number) => (n === 1 ? "1 repository" : `${n} repositories`);

export interface GithubDeps {
  server(): Promise<GithubServer | undefined>;
  projects(): { id: string; name: string }[];
  createProject(name: string): Promise<string>;
  api: typeof githubApi;
}

type Choice = { projectID: string; write: boolean };

/** Was gespeichert wird: nur Repositories mit Projekt; „New project“ ist vorher durch eine Kennung ersetzt. */
export function chosenRepositories(choices: Readonly<Record<string, Choice>>, before: readonly GithubRepository[] = []): GithubRepository[] {
  return Object.entries(choices).filter(([, c]) => c.projectID && c.projectID !== NEW)
    .map(([repo, c]) => ({ repo, projectID: c.projectID, write: c.write, tasks: before.find((b) => b.repo === repo)?.tasks ?? true }))
    .sort((a, b) => (a.repo < b.repo ? -1 : 1));
}

/** Zeile der Liste aus dem, was der Server meldet. Nie ein Geheimnis. */
export function githubItem(connection: GithubConnection, status: GithubStatus | undefined, extra: Pick<ConnectionItem, "actions" | "Edit">): ConnectionItem | undefined {
  if (connection.source === "none") return undefined;
  const repos = connection.repositories;
  const problems = (status?.repositories ?? []).flatMap((r) => [r.error, r.closeError, r.detailError].filter((x): x is string => !!x && !x.startsWith("More updates")));
  const problem = connection.error ?? (!connection.token && connection.source === "connection" ? "Enter an access token." : problems[0]);
  const issues = (status?.repositories ?? []).reduce((n, r) => n + r.count, 0);
  const who = connection.login ? "@" + connection.login : connection.source === "environment" ? "Set up on the server" : undefined;
  return {
    id: GITHUB_OFFER, offerID: GITHUB_OFFER, group: "tools", name: "GitHub", icon: "branch",
    detail: [who, repos.length ? repos.length === 1 ? repos[0]!.repo : reposText(repos.length) : "No repository chosen yet"].filter(Boolean).join(" · "),
    state: problem ? "reconnect" : repos.length ? "connected" : "configured",
    // Ohne Antwort auf die Statusfrage ist die Zahl unbekannt, nicht null (E8-028)
    stateText: problem ?? (repos.length ? `${status ? `${plural(issues, "issue")} in Tasks` : "Issue count not available right now"} · ${connection.webhook ? "webhook or check every 15 min" : "checks every 15 min"}` : "Open to choose repositories"),
    ...extra,
  };
}

function Copy({ label, value, testID }: { label: string; value: string; testID: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="gh-copy">
    <span className="gh-copy-text"><span className="t-meta">{label}</span><code data-testid={testID}>{value}</code></span>
    <BasedButton label={copied ? "Copied" : "Copy"} ariaLabel={`Copy ${label.toLowerCase()}`} onClick={() => void copyText(value).then(setCopied)} />
  </div>;
}

export function GithubSetup({ deps, onDone, onCancel, onSaved }: { deps: GithubDeps; onDone(message?: string): void; onCancel?: () => void; /** Das Token ist gespeichert, auch wenn danach „Cancel“ kommt. */ onSaved?: () => void }) {
  const [server, setServer] = useState<GithubServer | null>();
  const [connection, setConnection] = useState<GithubConnection>();
  const [repos, setRepos] = useState<{ repo: string; private: boolean }[]>();
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [webhook, setWebhook] = useState<GithubWebhook>();
  const [token, setToken] = useState("");
  const [replace, setReplace] = useState(false);
  const [saved, setSaved] = useState(false);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const projects = deps.projects();
  /** Nur das jüngste Laden zählt: die Antwort des ersetzten Kontos kann nach der des neuen kommen (E8-014). */
  const turn = useRef(0);
  /** Hier angelegte Projekte: der Server kennt sie vielleicht noch nicht, auch nicht beim zweiten „Save“. */
  const created = useRef(false);

  const load = async (s: GithubServer, c: GithubConnection) => {
    const mine = ++turn.current;
    setConnection(c);
    setRepos(undefined);
    setWebhook(undefined);
    setFilter("");
    setChoices(Object.fromEntries(c.repositories.map((r) => [r.repo, { projectID: r.projectID, write: r.write }])));
    if (!c.token || c.error) return;
    const [list, hook] = await Promise.all([
      deps.api.repositories(s).catch((e: unknown) => { if (mine !== turn.current) return { repositories: [] }; throw e; }),
      c.source === "connection" ? deps.api.webhook(s).catch(() => undefined) : undefined,
    ]);
    if (mine !== turn.current) return;
    setRepos(list.repositories);
    setWebhook(hook);
  };
  useEffect(() => {
    let live = true;
    void deps.server().then(async (s) => {
      if (!live) return;
      setServer(s ?? null);
      if (!s) return setFailure("Connect a Based server in Settings → Sync before adding GitHub.");
      try { const c = await deps.api.connection(s); if (live) await load(s, c); }
      catch (e) { if (live) setFailure(message(e)); }
    });
    return () => { live = false; };
  }, []);

  const needsToken = !!connection && (connection.source !== "connection" || !connection.token || !!connection.error || replace);
  const connect = async () => {
    if (!server) return;
    setBusy(true); setFailure(undefined);
    try {
      const saved = await deps.api.save(server, { token: token.trim() });
      // Gleich melden: das Token gilt, auch wenn die Liste danach nicht lädt (E8-026)
      onSaved?.();
      setToken(""); setReplace(false);
      await load(server, saved);
    } catch (e) { setFailure(message(e)); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!server || !connection) return;
    setBusy(true); setFailure(undefined);
    try {
      const final = { ...choices };
      for (const [repo, c] of Object.entries(choices)) {
        if (c.projectID !== NEW) continue;
        final[repo] = { ...c, projectID: await deps.createProject(repo.split("/")[1] ?? repo) };
        created.current = true;
        setChoices({ ...final }); // sofort: scheitert das nächste, legt „Save“ dieses kein zweites Mal an (E8-013)
      }
      // Ein eben angelegtes Projekt muss erst beim Server ankommen (Sync): kurz warten statt mit „unbekannt“ zu scheitern.
      const put = async (tries: number): Promise<GithubConnection> => {
        try { return await deps.api.save(server, { repositories: chosenRepositories(final, connection.repositories) }); }
        catch (e) {
          if (!created.current || tries <= 0 || !message(e).startsWith("Choose an existing project")) throw e;
          await new Promise((r) => setTimeout(r, 500));
          return put(tries - 1);
        }
      };
      const next = await put(20);
      setConnection(next);
      onSaved?.();
      setWebhook(await deps.api.webhook(server).catch(() => undefined));
      setSaved(true);
    } catch (e) { setFailure(message(e)); } finally { setBusy(false); }
  };

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const known = new Set((repos ?? []).map((r) => r.repo));
    // Was schon zugeordnet ist, bleibt sichtbar, auch wenn das Token es nicht mehr auflistet.
    const all = [...(repos ?? []), ...Object.keys(choices).filter((r) => !known.has(r)).map((repo) => ({ repo, private: false }))];
    return all.filter((r) => !q || r.repo.includes(q));
  }, [repos, choices, filter]);
  const picked = chosenRepositories(choices).length + Object.values(choices).filter((c) => c.projectID === NEW).length;

  if (saved && connection) {
    return <ConnectionForm submit="Done" onSubmit={() => onDone(`GitHub connected. Open issues of ${reposText(connection.repositories.length)} appear in Tasks within a minute.`)}>
      <p className="t-desc" data-testid="github-saved">Saved. Based now checks GitHub every 15 minutes.</p>
      <WebhookHelp webhook={webhook} />
    </ConnectionForm>;
  }
  if (needsToken || !connection) {
    return <ConnectionForm submit="Connect" busy={busy} disabled={!server || !connection || token.trim().length < 20} onSubmit={() => void connect()} onCancel={replace ? () => { setReplace(false); setFailure(undefined); } : onCancel}>
      <p className="t-desc">Issues become tasks of a project. Pull requests, CI status, labels and comments show on the task. Nothing is written to GitHub without your confirmation.</p>
      <p className="t-desc">Create a <a href={TOKEN_URL} target="_blank" rel="noopener noreferrer">fine-grained access token</a> for the repositories you want. Permissions: Issues (read and write), Pull requests, Checks and Commit statuses (read-only). The token is stored encrypted on your Based server and never leaves it.</p>
      <SetupPrompt disabled={busy} text={secretSetupPrompt({ kind: "access token", provider: "GitHub", url: TOKEN_URL, requirements: [
        "Type: fine-grained personal access token",
        "Repository access: only the repositories I name when you ask me",
        "Repository permissions: Issues read and write; Pull requests, Checks (if listed) and Commit statuses read-only; nothing else",
      ] })} />
      {connection?.source === "environment" ? <p className="t-desc" data-testid="github-env">GitHub is currently set up with environment variables on the server. A connection saved here takes over; disconnecting returns to them.</p> : null}
      <BasedField label="Access token" type="password" value={token} onChange={(v) => { setToken(v); setFailure(undefined); }} autoFocus autoComplete="off" required disabled={busy || !server} placeholder="github_pat_…" />
      {failure ? <p className="t-desc conn-error" role="alert">{failure}</p> : null}
    </ConnectionForm>;
  }
  return <ConnectionForm submit="Save" busy={busy} disabled={!repos} onSubmit={() => void save()} onCancel={onCancel}>
    <div className="gh-head">
      <p className="t-desc" data-testid="github-login">Signed in as <strong>@{connection.login ?? "unknown"}</strong></p>
      <BasedButton label="Replace token…" variant="ghost" disabled={busy} onClick={() => { setReplace(true); setFailure(undefined); }} />
    </div>
    <p className="t-desc">{picked ? `${reposText(picked)} synced. ` : ""}Choose a project for each repository whose issues should become tasks.</p>
    {(repos?.length ?? 0) > 8 ? <BasedField label="Filter repositories" labelHidden type="search" placeholder="Filter repositories" value={filter} onChange={setFilter} /> : null}
    {repos === undefined && !failure ? <p className="t-desc">Loading repositories…</p> : null}
    {repos && shown.length === 0 ? <p className="t-desc" data-testid="github-no-repos">{filter ? "No repository matches." : "This token has no access to a repository. Add repositories to the token on GitHub, then open this again."}</p> : null}
    <ul className="group lines gh-repos" aria-label="Repositories">
      {shown.map((r) => {
        const c = choices[r.repo] ?? { projectID: "", write: false };
        const set = (patch: Partial<Choice>) => setChoices({ ...choices, [r.repo]: { ...c, ...patch } });
        return <li key={r.repo} className="gh-repo" aria-label={r.repo} data-testid="github-repo">
          <span className="gh-repo-main">
            <strong title={r.repo}>{r.repo}</strong>
            <BasedPicker label="Project" disabled={busy} value={c.projectID} defaultValue="" onChange={(projectID) => set({ projectID })}
              options={[{ id: "", label: "Not synced" }, ...projects.map((p) => ({ id: p.id, label: p.name || "Untitled" })), { id: NEW, label: "New project", description: `Creates “${r.repo.split("/")[1] ?? r.repo}”` }]} />
          </span>
          {c.projectID ? <BasedCheck label="Allow changes" description="Comment, label and close from Based. Every change asks you first." checked={c.write} onChange={(write) => set({ write })} disabled={busy} /> : null}
        </li>;
      })}
    </ul>
    {connection.repositories.length ? <WebhookHelp webhook={webhook} /> : null}
    {failure ? <p className="t-desc conn-error" role="alert">{failure}</p> : null}
  </ConnectionForm>;
}

function WebhookHelp({ webhook }: { webhook: GithubWebhook | undefined }) {
  if (!webhook) return null;
  return <section className="gh-webhook" aria-label="Webhook" data-testid="github-webhook">
    <h3 className="t-label">Instant updates (optional)</h3>
    <p className="t-desc">In the repository on GitHub: Settings → Webhooks → Add webhook. Content type application/json; events: Issues, Issue comments, Pull requests, Check runs and Statuses.</p>
    {webhook.url ? <Copy label="Payload URL" value={webhook.url} testID="github-webhook-url" />
      : <p className="t-desc" data-testid="github-webhook-nourl">Your server has no public address yet (BASED_SHARE_URL). Use its public address followed by <code>{webhook.path}</code>. A tailnet-only server cannot receive webhooks; the regular check still keeps tasks up to date.</p>}
    <Copy label="Secret" value={webhook.secret} testID="github-webhook-secret" />
  </section>;
}

export function githubConnectionSource(deps: GithubDeps): ConnectionSource {
  let version = 0, asked = 0, offline = false, unseen = false;
  let from: string | undefined;
  let connection: GithubConnection | undefined, status: GithubStatus | undefined;
  const listeners = new Set<() => void>();
  const refresh = async () => {
    const mine = ++asked;
    const server = await deps.server().catch(() => undefined);
    // Ältere Server kennen die Verbindung nicht: dann gibt es hier weder Zeile noch Angebot.
    // Ist der Server nur gerade nicht zu erreichen, bleibt der letzte Stand mit einem Hinweis stehen.
    let failed = false;
    const [c, s] = server ? await Promise.all([deps.api.connection(server).catch((e: { status?: number }) => { failed = e?.status !== 404; return undefined; }), deps.api.status(server).catch(() => undefined)]) : [undefined, undefined];
    if (mine !== asked) return;
    unseen = failed;
    offline = failed && !!connection && server?.url === from;
    from = server?.url;
    if (!offline) { connection = c; status = s; }
    version++;
    for (const fn of listeners) fn();
  };
  const withServer = async <T,>(f: (s: GithubServer) => Promise<T>) => {
    const server = await deps.server();
    if (!server) throw new Error("Connect to your Based server first.");
    try { return await f(server); } finally { await refresh(); }
  };
  const Edit = ({ onDone }: { onDone(message?: string): void }) => <GithubSetup deps={deps} onSaved={() => void refresh()} onDone={(m) => { void refresh(); onDone(m); }} />;
  return {
    id: "github", subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    getVersion: () => version, refresh: () => { void refresh(); }, unreachable: () => (unseen ? "GitHub" : undefined),
    items: () => {
      if (!connection) return [];
      const item = githubItem(connection, status, { Edit, actions: [
        ...(connection.token && connection.repositories.length ? [{ id: "sync", label: "Sync now", run: () => withServer(async (s) => { for (const r of connection!.repositories) await deps.api.sync(s, r.repo); }) }] : []),
        ...(connection.source === "connection" ? [{ id: "remove", label: "Disconnect", danger: true,
          confirm: "Removes the token from your Based server and stops syncing. Tasks that already exist stay; nothing changes on GitHub.",
          run: () => withServer(async (s) => { await deps.api.disconnect(s); }) }] : []),
      ] });
      return item ? [offline ? { ...item, stateText: "The server could not be reached" } : item] : [];
    },
    offers: () => !connection || connection.source === "connection" ? [] : [{
      id: GITHUB_OFFER, group: "tools", name: "GitHub issues and pull requests", icon: "branch", category: "Projects & code", access: "write", how: "Access token",
      purpose: "Issues become tasks of a project, with pull requests, CI status, labels and comments. Changes on GitHub need your confirmation.",
      keywords: ["github", "issues", "pull request", "ci", "checks", "labels", "repository", "tasks"],
      Form: ({ onDone, onCancel }) => <GithubSetup deps={deps} onSaved={() => void refresh()} onCancel={onCancel} onDone={(m) => { void refresh(); onDone(m); }} />,
    } satisfies ConnectionOffer],
  };
}

/** Die Quelle für die laufende App: Server aus den Einstellungen, Projekte aus dem Stand der Agenten. */
export function githubSourceFor(client: StoreClient): ConnectionSource {
  return githubConnectionSource({
    server: () => serverAccess(), api: githubApi,
    projects: () => (client.getState().agents?.projects ?? []).map((p) => ({ id: p.id, name: p.name })),
    createProject: async (name) => (await client.agents<{ id: string }>({ op: "createProject", name, goal: "" })).id,
  });
}
