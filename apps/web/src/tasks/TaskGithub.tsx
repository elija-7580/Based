// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub an der Aufgabe (Abnahme Runde 2, Abschnitt 5): steht unter einer Zeile des Trackers, die ein Issue spiegelt.
// Zeigt Zustand, Labels und die verknüpften Pull Requests mit CI-Status und Link. Der Mensch kann von hier
// kommentieren, Labels setzen und das Issue schließen; jede dieser Aktionen zeigt erst, was nach außen geht, und
// sendet nur nach „Post to GitHub“ bzw. „Close issue“. Kommentare des Issues stehen im Verlauf darunter
// (tasks/TaskActivity.tsx). Alles von GitHub ist fremder Text und wird nur als Text gezeigt.
import { BasedButton, BasedDialog, BasedField, BasedMenu, BasedTextArea, BasedToken, type BasedMenuItem } from "@based/ui/astryx";
import { githubTaskOfRow, issueURL, pullLine, pullURL, untouchedIssue, type AgentSnapshot } from "@based/brain";
import type { CircleState } from "@based/ui";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { useKeptDraft } from "../shell/useKeptDraft.js";
import { githubApi, reviewGitHubTask, type GithubIssueInfo, type GithubServer } from "../brain/github.js";
import { Icon } from "../icons.js";
import { nativeRows, useNativePart } from "../mobile/nativeScreens.js";
import { syncConfig } from "../shell/storage.js";
import { aiSetting } from "../shell/ai.js";
import type { RowActivityProps } from "../slots.js";
import type { StoreClient } from "../worker/client.js";
import { PLAN_HINT, planIssue } from "./planIssue.js";
import "./tasks.css";

let client: StoreClient | undefined;
/** In main.tsx: den Client bekannt machen (der Steckplatz bekommt nur die Zeile). */
export function connectTaskGithub(c: StoreClient) { client = c; }

type Task = AgentSnapshot["tasks"][number];
type Pull = NonNullable<NonNullable<Task["data"]["githubIssue"]>["pulls"]>[number];
const noSub = () => () => undefined;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** „bug, ui , bug“ → ["bug", "ui"] */
export const parseLabels = (text: string): string[] => [...new Set(text.split(",").map((l) => l.trim()).filter(Boolean))];

/** Der zuletzt abgeschickte Kommentar. `asked`: Dass sein Ausgang offen ist, stand schon da. */
interface Posting { id: string; text: string; asked?: true }
function readPosting(json: string): Posting | undefined {
  try { return json ? JSON.parse(json) as Posting : undefined; } catch { return undefined; }
}

export function TaskGithub({ rowID, readOnly, drawn }: RowActivityProps) {
  const c = client;
  const tasks = useSyncExternalStore(c ? (l) => c.subscribe(l) : noSub, () => c?.getState().agents?.tasks);
  // Nur Aufträge mit Issue werden geprüft; ohne GitHub kostet das nichts.
  const task = useMemo(() => githubTaskOfRow((tasks ?? []).filter((t) => t.data.githubIssue), rowID), [tasks, rowID]);
  if (!task) return null;
  return <TaskGithubPanel task={task} readOnly={readOnly} {...(drawn ? { drawnFor: rowID } : {})} />;
}

type Open = { kind: "comment"; text: string } | { kind: "labels"; text: string } | { kind: "close"; review?: Awaited<ReturnType<typeof reviewGitHubTask>> };

/** Stand eines Pull Requests als Kreis: Rot nur, solange an ihm noch etwas zu retten ist. */
const pullCircle = (p: Pull): CircleState => (p.state === "merged" ? "done" : p.state === "closed" ? "stopped" : p.checks === "failing" ? "failed" : "open");

/** Je Server und Issue eine eigene Instanz: ein angefangener Kommentar gehört dem Issue, an dem er geschrieben wurde.
 *  `drawnFor`: Diese Zeile zeichnet iOS (Teil `github`), hier stehen dann nur die Dialoge. */
export function TaskGithubPanel({ task, readOnly, drawnFor }: { task: Task; readOnly: boolean; drawnFor?: string }) {
  const config = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const { repo, number } = task.data.githubIssue!;
  return <IssuePanel key={JSON.stringify([config?.url, task.id, repo, number])} task={task} readOnly={readOnly} server={config?.url ? { url: config.url, token: config.token } : undefined} {...(drawnFor ? { drawnFor } : {})} />;
}

function IssuePanel({ task, readOnly, server, drawnFor }: { task: Task; readOnly: boolean; server: GithubServer | undefined; drawnFor?: string }) {
  const issue = task.data.githubIssue!;
  const [info, setInfo] = useState<GithubIssueInfo>();
  const [open, setOpen] = useState<Open>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  // Nicht abgeschickt ist nicht verworfen: der Kommentar steht beim nächsten Öffnen wieder da.
  const scope = JSON.stringify([server?.url, task.id, issue.repo, issue.number]);
  const [comment, setComment] = useKeptDraft("github-comment:" + scope);
  // Kennung des abgeschickten Kommentars, bis GitHub ihn hat: Derselbe Text geht auch nach einem Neustart nicht zweimal
  // hinaus. Hat der Server gesagt, dass der Ausgang offen ist, entscheidet der Mensch: der nächste Druck sendet neu.
  const [posting, setPosting] = useKeptDraft("github-comment-sent:" + scope);
  // Ohne Antwort fehlen die Aktionen: das sagt die Fläche, und sie fragt noch einmal, sobald das Netz zurück ist (Astra, E2-022).
  const { attempt, failed, setFailed, retry } = useRetry();
  useEffect(() => {
    let live = true;
    setInfo(undefined);
    setFailed(false);
    if (server) void githubApi.issue(server, task.id).then((i) => { if (live) setInfo(i); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [server?.url, server?.token, task.id, issue.updatedAt, issue.state, attempt]);

  const closing = issue.state === "open" && issue.closeRequestedFor === issue.updatedAt;
  const canWrite = !readOnly && !!server && info?.write === true;
  /** Zählt, was geöffnet wurde: eine späte Antwort gilt nur der Rückfrage, für die sie geholt wurde. */
  const opening = useRef(0);
  const begin = (next: Open) => { opening.current += 1; setError(undefined); setNote(undefined); setOpen(next); };
  const act = async (run: (s: GithubServer) => Promise<string>) => {
    if (!server || busy) return;
    setBusy(true); setError(undefined);
    try { setNote(await run(server)); setOpen(undefined); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };
  const post = () => {
    if (open?.kind !== "comment" || !open.text.trim()) return;
    const text = open.text.trim(), sent = readPosting(posting), id = sent?.text === text && !sent.asked ? sent.id : crypto.randomUUID();
    setPosting(JSON.stringify({ id, text }));
    void act(async (s) => {
      try { await githubApi.comment(s, task.id, text, id); }
      catch (e) {
        // Der Server hat abgelehnt: nichts ging hinaus. Ohne Antwort, bei 409 und 5xx (auch von einem Proxy) ist es offen.
        const { status, done, uncertain } = e as { status?: number; done?: boolean; uncertain?: boolean };
        if (!done) {
          if (uncertain || status === 409) setPosting(JSON.stringify({ id, text, asked: true }));
          else if (status !== undefined && status < 500) setPosting("");
          throw e;
        }
      }
      setComment(""); setPosting("");
      return "Comment posted on GitHub.";
    });
  };
  const startClose = async () => {
    begin({ kind: "close" });
    if (!server) return;
    const mine = opening.current;
    try { const review = await reviewGitHubTask(server, task.id); if (mine === opening.current) setOpen((o) => (o?.kind === "close" ? { kind: "close", review } : o)); }
    catch (e) { if (mine === opening.current) setError(message(e)); }
  };
  // Ein Issue landet still in Tasks (28.12.2026): Der Plan beginnt erst hier. Titel und Link gehen dann an das Modell.
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const canPlan = ai && !readOnly && !!client && issue.state === "open" && !closing && untouchedIssue(task.data);
  const plan = () => {
    if (busy || !client) return;
    setBusy(true); setError(undefined);
    planIssue(client, task).then(() => setNote("The main agent is on it. Its answer or plan appears on Home."), (e: unknown) => setNote(message(e))).finally(() => setBusy(false));
  };
  const writes: { id: string; label: string; symbol: string; description: string; run: () => void }[] = canWrite && issue.state === "open" ? [
    { id: "comment", label: "Comment…", symbol: "text.bubble", description: "Post a comment on the issue", run: () => {
      begin({ kind: "comment", text: comment });
      if (comment.trim() && readPosting(posting)?.text === comment.trim()) setError("This comment may already be on GitHub. Check the issue before you post it again.");
    } },
    { id: "labels", label: "Set labels…", symbol: "tag", description: "Replace the labels of the issue", run: () => begin({ kind: "labels", text: (issue.labels ?? []).join(", ") }) },
    ...(closing ? [] : [{ id: "close", label: "Close issue…", symbol: "checkmark.circle", description: "Close it on GitHub and complete the task", run: () => void startClose() }]),
  ] : [];
  if (canPlan) writes.unshift({ id: "plan", label: "Plan a response", symbol: "text.badge.checkmark", description: PLAN_HINT, run: plan });
  const items: BasedMenuItem[] = [
    { label: "Open on GitHub", description: "Opens the issue in your browser", onSelect: () => { window.open(issueURL(issue.repo, issue.number), "_blank", "noopener,noreferrer"); } },
    ...writes.map(({ label, description, run }) => ({ label, description, onSelect: run })),
  ];
  const pulls = issue.pulls ?? [];
  const where = `${issue.repo} #${issue.number}`, state = closing ? "Closing…" : issue.state === "closed" ? "Closed" : "Open";
  const noPull = `No linked pull request. A pull request that mentions #${issue.number} shows here with its CI status.`;
  const mayNot = !readOnly && server && info && !info.write && issue.state === "open" ? `Read-only. To comment, label or close from here, turn on “Allow changes” for ${issue.repo} under Connections → GitHub.` : undefined;
  const rows = nativeRows(), outside = () => undefined; // iOS öffnet die Adresse selbst (`link`).
  useNativePart("github", drawnFor ? {
    page: drawnFor, tools: writes.map(({ id, label, symbol }) => ({ id, label, symbol })), ...(note ? { note } : {}), ...(issue.labels?.length ? { labels: issue.labels } : {}),
    rows: [rows.row({ id: "issue", title: where, detail: "Issue", end: state, lead: { state: issue.state === "closed" ? "done" : "open" }, link: issueURL(issue.repo, issue.number) }, outside),
      ...pulls.map((p) => rows.row({ id: "pull:" + p.number, title: p.title || `Pull request #${p.number}`, detail: pullLine(p), lead: { state: pullCircle(p) }, link: pullURL(issue.repo, p.number) }, outside))],
    ...(pulls.length && !mayNot ? {} : { hints: [...(pulls.length ? [] : [noPull]), ...(mayNot ? [mayNot] : [])] }),
  } : undefined, { ...rows.on, tool: (id: string) => writes.find((w) => w.id === id)?.run() });
  // Auch ein geschlossener Dialog trägt `aria-modal`; die Hülle hielte die Seite darunter für verdeckt (mobile/nativeBars.ts).
  const dialog = (kind: Open["kind"]) => !drawnFor || open?.kind === kind;
  const dialogs = (
    <>
      {dialog("comment") ? <BasedDialog open={open?.kind === "comment"} onClose={() => setOpen(undefined)} title="Comment on GitHub" subtitle={where} form busy={busy} testID="github-comment-dialog"
        onSubmit={post}
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => setOpen(undefined)} />
          <BasedButton label="Post to GitHub" variant="primary" keys="Mod+Enter" busy={busy} disabled={open?.kind !== "comment" || !open.text.trim()}
            onClick={post} />
        </>}>
        <p className="t-desc">Everyone who can see {where} on GitHub can read this. It is posted in your name and cannot be taken back from Based.</p>
        <BasedTextArea label="Comment" value={open?.kind === "comment" ? open.text : ""} onChange={(text) => { setOpen({ kind: "comment", text }); setComment(text); if (!text.trim()) setPosting(""); }} rows={5} autoFocus {...(error ? { error } : {})} />
      </BasedDialog> : null}
      {dialog("labels") ? <BasedDialog open={open?.kind === "labels"} onClose={() => setOpen(undefined)} title="Set labels on GitHub" subtitle={where} form busy={busy} testID="github-labels-dialog"
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => setOpen(undefined)} />
          <BasedButton label="Set labels on GitHub" variant="primary" busy={busy}
            onClick={() => { if (open?.kind === "labels") void act(async (s) => { const r = await githubApi.labels(s, task.id, parseLabels(open.text)); return r.labels.length ? `Labels on GitHub: ${r.labels.join(", ")}.` : "All labels removed on GitHub."; }); }} />
        </>}>
        <p className="t-desc">This replaces all labels of the issue. A name that does not exist yet is created in the repository.</p>
        <BasedField label="Labels" hint="Separate with commas" value={open?.kind === "labels" ? open.text : ""} onChange={(text) => setOpen({ kind: "labels", text })} {...(error ? { error } : {})} />
      </BasedDialog> : null}
      {dialog("close") ? <BasedDialog open={open?.kind === "close"} onClose={() => setOpen(undefined)} title="Close issue on GitHub?" subtitle={where} busy={busy} testID="github-close-dialog"
        actions={<>
          <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => setOpen(undefined)} />
          <BasedButton label="Close issue" variant="danger" busy={busy} disabled={open?.kind !== "close" || !open.review}
            onClick={() => { if (open?.kind === "close" && open.review) { const review = open.review; void act(async () => { const r = await review.confirmCompletion(); return r.state === "closed" ? "Closed on GitHub." : "Closing on GitHub…"; }); } }} />
        </>}>
        <p className="t-desc">{open?.kind === "close" && open.review ? `“${open.review.issue.title}” will be closed on GitHub and the task completed here.` : error ? "" : "Checking the current version on GitHub…"}</p>
        {error ? <p className="t-desc plan-error" role="alert">{error}</p> : null}
      </BasedDialog> : null}
    </>
  );
  if (drawnFor) return dialogs;
  return (
    <section className="task-github" aria-label="GitHub" data-testid="task-github">
      <div className="task-github-head">
        <h3 className="t-label">GitHub</h3>
        <a className="task-github-link" href={issueURL(issue.repo, issue.number)} target="_blank" rel="noopener noreferrer" data-testid="task-github-issue">{where}</a>
        <span className="t-meta" data-testid="task-github-state" data-state={issue.state}>{state}</span>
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
      ) : <p className="t-meta">{noPull}</p>}
      {failed && !readOnly && issue.state === "open" ? <LoadProblem what="what you can do on GitHub" retry={retry} /> : null}
      {canPlan ? <span className="task-actions"><BasedButton label="Plan a response" busy={busy && !open} onClick={plan} testID="task-github-plan" /><span className="t-meta">{PLAN_HINT}.</span></span> : null}
      {mayNot ? <p className="t-meta" data-testid="task-github-readonly">{mayNot}</p> : null}
      {note ? <p className="t-meta" role="status" data-testid="task-github-note">{note}</p> : null}
      {dialogs}
    </section>
  );
}
