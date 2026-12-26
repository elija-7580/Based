// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub an der Aufgabe (Abnahme Runde 2, Abschnitt 5): steht unter einer Zeile des Trackers, die ein Issue spiegelt.
// Zeigt Zustand, Labels und die verknüpften Pull Requests mit CI-Status und Link. Der Mensch kann von hier
// kommentieren, Labels setzen und das Issue schließen; jede dieser Aktionen zeigt erst, was nach außen geht, und
// sendet nur nach „Post to GitHub“ bzw. „Close issue“. Kommentare des Issues stehen im Verlauf darunter
// (tasks/TaskActivity.tsx). Alles von GitHub ist fremder Text und wird nur als Text gezeigt.
import { BasedButton, BasedDialog, BasedField, BasedMenu, BasedTextArea, BasedToken, type BasedMenuItem } from "@based/ui/astryx";
import { githubTaskOfRow, issueURL, pullLine, pullURL, type AgentSnapshot } from "@based/brain";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { githubApi, reviewGitHubTask, type GithubIssueInfo, type GithubServer } from "../brain/github.js";
import { Icon } from "../icons.js";
import { syncConfig } from "../shell/storage.js";
import type { RowActivityProps } from "../slots.js";
import type { StoreClient } from "../worker/client.js";
import "./tasks.css";

let client: StoreClient | undefined;
/** In main.tsx: den Client bekannt machen (der Steckplatz bekommt nur die Zeile). */
export function connectTaskGithub(c: StoreClient) { client = c; }

type Task = AgentSnapshot["tasks"][number];
const noSub = () => () => undefined;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** „bug, ui , bug“ → ["bug", "ui"] */
export const parseLabels = (text: string): string[] => [...new Set(text.split(",").map((l) => l.trim()).filter(Boolean))];

export function TaskGithub({ rowID, readOnly }: RowActivityProps) {
  const c = client;
  const tasks = useSyncExternalStore(c ? (l) => c.subscribe(l) : noSub, () => c?.getState().agents?.tasks);
  // Nur Aufträge mit Issue werden geprüft; ohne GitHub kostet das nichts.
  const task = useMemo(() => githubTaskOfRow((tasks ?? []).filter((t) => t.data.githubIssue), rowID), [tasks, rowID]);
  if (!task) return null;
  return <TaskGithubPanel task={task} readOnly={readOnly} />;
}

type Open = { kind: "comment"; text: string } | { kind: "labels"; text: string } | { kind: "close"; review?: Awaited<ReturnType<typeof reviewGitHubTask>> };

/** Je Server und Issue eine eigene Instanz: ein angefangener Kommentar gehört dem Issue, an dem er geschrieben wurde. */
export function TaskGithubPanel({ task, readOnly }: { task: Task; readOnly: boolean }) {
  const config = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const { repo, number } = task.data.githubIssue!;
  return <IssuePanel key={JSON.stringify([config?.url, task.id, repo, number])} task={task} readOnly={readOnly} server={config?.url ? { url: config.url, token: config.token } : undefined} />;
}

function IssuePanel({ task, readOnly, server }: { task: Task; readOnly: boolean; server: GithubServer | undefined }) {
  const issue = task.data.githubIssue!;
  const [info, setInfo] = useState<GithubIssueInfo>();
  const [open, setOpen] = useState<Open>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [requestID, setRequestID] = useState(() => crypto.randomUUID());
  useEffect(() => {
    let live = true;
    setInfo(undefined);
    if (server) void githubApi.issue(server, task.id).then((i) => { if (live) setInfo(i); }, () => undefined);
    return () => { live = false; };
  }, [server?.url, server?.token, task.id, issue.updatedAt, issue.state]);

  const closing = issue.state === "open" && issue.closeRequestedFor === issue.updatedAt;
  const canWrite = !readOnly && !!server && info?.write === true;
  /** Zählt, was geöffnet wurde: eine späte Antwort gilt nur der Rückfrage, für die sie geholt wurde. */
  const opening = useRef(0);
  const begin = (next: Open) => { opening.current += 1; setError(undefined); setNote(undefined); setOpen(next); };
  const act = async (run: (s: GithubServer) => Promise<string>) => {
    if (!server || busy) return;
    setBusy(true); setError(undefined);
    try { setNote(await run(server)); setOpen(undefined); setRequestID(crypto.randomUUID()); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  const startClose = async () => {
    begin({ kind: "close" });
    if (!server) return;
    const mine = opening.current;
    try { const review = await reviewGitHubTask(server, task.id); if (mine === opening.current) setOpen((o) => (o?.kind === "close" ? { kind: "close", review } : o)); }
    catch (e) { if (mine === opening.current) setError(message(e)); }
  };
  const items: BasedMenuItem[] = [
    { label: "Open on GitHub", description: "Opens the issue in your browser", onSelect: () => { window.open(issueURL(issue.repo, issue.number), "_blank", "noopener,noreferrer"); } },
    ...(canWrite && issue.state === "open" ? [
      { label: "Comment…", description: "Post a comment on the issue", onSelect: () => begin({ kind: "comment", text: "" }) },
      { label: "Set labels…", description: "Replace the labels of the issue", onSelect: () => begin({ kind: "labels", text: (issue.labels ?? []).join(", ") }) },
      ...(closing ? [] : [{ label: "Close issue…", description: "Close it on GitHub and complete the task", onSelect: () => void startClose() }]),
    ] : []),
  ];
  const pulls = issue.pulls ?? [];
  const where = `${issue.repo} #${issue.number}`;
  return (
    <section className="task-github" aria-label="GitHub" data-testid="task-github">
      <div className="task-github-head">
        <h3 className="t-label">GitHub</h3>
        <a className="task-github-link" href={issueURL(issue.repo, issue.number)} target="_blank" rel="noopener noreferrer" data-testid="task-github-issue">{where}</a>
        <span className="t-meta" data-testid="task-github-state" data-state={issue.state}>{closing ? "Closing…" : issue.state === "closed" ? "Closed" : "Open"}</span>
        <span className="task-github-more"><BasedMenu label="GitHub actions" icon={<Icon name="more" size={16} />} variant="ghost" align="end" items={items} /></span>
      </div>
      {issue.labels?.length ? <span className="task-github-labels" aria-label="Labels" data-testid="task-github-labels">{issue.labels.map((l) => <BasedToken key={l} label={l} />)}</span> : null}
      {pulls.length ? (
        <ul className="group lines task-github-pulls" aria-label="Pull requests" data-testid="task-github-pulls">
          {pulls.map((p) => (
            <li key={p.number} className="task-github-pull" data-state={p.state} data-checks={p.checks ?? "none"}>
              <span className={p.checks === "failing" && (p.state === "open" || p.state === "draft") ? "dot error-dot" : "dot"} aria-hidden="true" />
              <a className="task-github-link" href={pullURL(issue.repo, p.number)} target="_blank" rel="noopener noreferrer" title={p.title}>{p.title || `Pull request #${p.number}`}</a>
              <span className="t-meta task-github-pull-state">{pullLine(p)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="t-meta">No linked pull request. A pull request that mentions #{issue.number} shows here with its CI status.</p>}
      {!readOnly && server && info && !info.write && issue.state === "open" ? <p className="t-meta" data-testid="task-github-readonly">Read-only. To comment, label or close from here, turn on “Allow changes” for {issue.repo} under Connections → GitHub.</p> : null}
      {note ? <p className="t-meta" role="status" data-testid="task-github-note">{note}</p> : null}

      <BasedDialog open={open?.kind === "comment"} onClose={() => setOpen(undefined)} title="Comment on GitHub" subtitle={where} form busy={busy} testID="github-comment-dialog"
        onSubmit={() => { if (open?.kind === "comment" && open.text.trim()) void act(async (s) => { await githubApi.comment(s, task.id, open.text.trim(), requestID); return "Comment posted on GitHub."; }); }}
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => setOpen(undefined)} />
          <BasedButton label="Post to GitHub" variant="primary" keys="Mod+Enter" busy={busy} disabled={open?.kind !== "comment" || !open.text.trim()}
            onClick={() => { if (open?.kind === "comment") void act(async (s) => { await githubApi.comment(s, task.id, open.text.trim(), requestID); return "Comment posted on GitHub."; }); }} />
        </>}>
        <p className="t-desc">Everyone who can see {where} on GitHub can read this. It is posted in your name and cannot be taken back from Based.</p>
        <BasedTextArea label="Comment" value={open?.kind === "comment" ? open.text : ""} onChange={(text) => setOpen({ kind: "comment", text })} rows={5} autoFocus {...(error ? { error } : {})} />
      </BasedDialog>

      <BasedDialog open={open?.kind === "labels"} onClose={() => setOpen(undefined)} title="Set labels on GitHub" subtitle={where} form busy={busy} testID="github-labels-dialog"
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => setOpen(undefined)} />
          <BasedButton label="Set labels on GitHub" variant="primary" busy={busy}
            onClick={() => { if (open?.kind === "labels") void act(async (s) => { const r = await githubApi.labels(s, task.id, parseLabels(open.text)); return r.labels.length ? `Labels on GitHub: ${r.labels.join(", ")}.` : "All labels removed on GitHub."; }); }} />
        </>}>
        <p className="t-desc">This replaces all labels of the issue. A name that does not exist yet is created in the repository.</p>
        <BasedField label="Labels" hint="Separate with commas" value={open?.kind === "labels" ? open.text : ""} onChange={(text) => setOpen({ kind: "labels", text })} {...(error ? { error } : {})} />
      </BasedDialog>

      <BasedDialog open={open?.kind === "close"} onClose={() => setOpen(undefined)} title="Close issue on GitHub?" subtitle={where} busy={busy} testID="github-close-dialog"
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => setOpen(undefined)} />
          <BasedButton label="Close issue" variant="danger" busy={busy} disabled={open?.kind !== "close" || !open.review}
            onClick={() => { if (open?.kind === "close" && open.review) { const review = open.review; void act(async () => { const r = await review.confirmCompletion(); return r.state === "closed" ? "Closed on GitHub." : "Closing on GitHub…"; }); } }} />
        </>}>
        <p className="t-desc">{open?.kind === "close" && open.review ? `“${open.review.issue.title}” will be closed on GitHub and the task completed here.` : error ? "" : "Checking the current version on GitHub…"}</p>
        {error ? <p className="t-desc plan-error" role="alert">{error}</p> : null}
      </BasedDialog>
    </section>
  );
}
