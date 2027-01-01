// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tasks → GitHub issues (Elijá, 22.12.2026: das Board von Multica „für github issues“). Rechnet aus dem Stand der
// Agenten fünf Spalten in der Reihenfolge, in der Arbeit durchläuft. Die Spalte folgt aus dem Auftrag, seinen Läufen
// und dem Zustand auf GitHub; nichts davon wird zusätzlich gespeichert. Rein, ohne DOM.
import { MAIN_AGENT_ID, agentName, needsUser, resultLine, toMs, untouchedIssue, type AgentSnapshot, type Rec, type RunData, type TaskView } from "@based/brain";
import { elapsed } from "../team/model.js";

export type IssueColumnID = "new" | "needsYou" | "working" | "review" | "closed";
export const ISSUE_COLUMNS: readonly { id: IssueColumnID; label: string; empty: string }[] = [
  { id: "new", label: "New", empty: "No new issues." },
  { id: "needsYou", label: "Needs you", empty: "Nothing waits for you." },
  { id: "working", label: "Working", empty: "No agent is working." },
  { id: "review", label: "Review", empty: "No result to check." },
  { id: "closed", label: "Closed", empty: "Nothing closed yet." },
];
/** Geschlossene: nur die neuesten, sonst wächst die Spalte ohne Ende. */
export const CLOSED_LIMIT = 30;

export interface IssueCard {
  taskID: string;
  personalLabel?: string;
  repo: string;
  number: number;
  title: string;
  column: IssueColumnID;
  /** Zeile unten auf der Karte. Wo das Issue steht, sagt schon die Spalte; hier nur, was sie nicht sagt: „for 12 min“, „Failed 1 h ago“. */
  state: string;
  failed: boolean;
  /** Wer daran arbeitet oder gearbeitet hat, neueste zuerst. */
  people: string[];
  /** Letztes Ergebnis oder die Frage, in einer Zeile. */
  preview: string;
  runID?: string;
  at: number;
}
export interface IssueColumn { id: IssueColumnID; label: string; empty: string; cards: IssueCard[]; total: number }
export interface IssueFilter { query?: string; repo?: string; personal?: readonly string[] }

const DAY = 86_400_000;
const span = (ms: number) => (ms >= 2 * DAY ? `${Math.floor(ms / DAY)} days` : elapsed(Math.max(0, ms)));
const ago = (ms: number) => { const t = span(ms); return t === "<1 min" ? "just now" : `${t} ago`; };

export const isIssue = (t: TaskView) => t.data.githubIssue !== undefined;
/** Offene Issues für die Zahl in der Leiste. */
export const openIssues = (tasks: readonly TaskView[]) => tasks.filter((t) => t.data.githubIssue?.state === "open").length;
export const issueRepos = (tasks: readonly TaskView[]) => [...new Set(tasks.flatMap((t) => t.data.githubIssue ? [t.data.githubIssue.repo] : []))].sort();
export const issueURL = (c: { repo: string; number: number }) => `https://github.com/${c.repo}/issues/${c.number}`;

function card(task: TaskView, runs: readonly Rec<RunData>[], snap: AgentSnapshot, now: number): IssueCard {
  const d = task.data, issue = d.githubIssue!;
  const last = runs[0];
  const triage = untouchedIssue(d);
  const base = {
    taskID: task.id, repo: issue.repo, number: issue.number, title: issue.title, failed: false,
    people: [...new Set(runs.map((r) => agentName(r.data.agentID ?? MAIN_AGENT_ID, snap.agents ?? [])))],
    ...(last ? { runID: last.id } : {}),
  };
  // GitHub nennt Zeiten in Millisekunden, Records in Swift-Sekunden.
  const updated = issue.updatedAt;
  if (issue.state === "closed") return { ...base, column: "closed", state: ago(now - updated), preview: "", at: updated };
  if (issue.closeRequestedFor === issue.updatedAt) return { ...base, column: "closed", state: "Closing on GitHub", preview: "", at: toMs(d.updatedAt) };
  if (last) {
    const start = toMs(last.data.startedAt), end = last.data.endedAt === undefined ? start : toMs(last.data.endedAt);
    const s = last.data.status;
    if (s === "needsYou") return { ...base, column: "needsYou", state: `for ${span(now - start)}`, preview: "", at: start };
    if (s === "running" || s === "queued") return { ...base, column: "working", state: s === "queued" ? "Queued" : `for ${span(now - start)}`, preview: "", at: start };
    if (s === "failed") return { ...base, column: "needsYou", failed: true, state: `Failed ${ago(now - end)}`, preview: resultLine(last.data.result), at: end };
    if (s === "done") return { ...base, column: "review", state: ago(now - end), preview: resultLine(last.data.result), at: end };
  }
  const changed = toMs(d.updatedAt);
  if (needsUser(d.state) && !triage) return { ...base, column: "needsYou", state: `for ${span(now - changed)}`, preview: resultLine(d.question?.text ?? d.proposal?.[0]), at: changed };
  if (d.state === "failed") return { ...base, column: "needsYou", failed: true, state: `Failed ${ago(now - changed)}`, preview: resultLine(d.error), at: changed };
  if (["received", "understanding", "executing", "delegated"].includes(d.state)) return { ...base, people: base.people.length ? base.people : ["Main agent"], column: "working", state: `for ${span(now - changed)}`, preview: "", at: changed };
  if (d.state === "done") return { ...base, people: base.people.length ? base.people : ["Main agent"], column: "review", state: ago(now - changed), preview: resultLine(d.answer ?? d.result), at: changed };
  return { ...base, column: "new", state: ago(now - updated), preview: "", at: updated };
}

export function issueColumns(snap: AgentSnapshot, now: number, filter: IssueFilter = {}): IssueColumn[] {
  const q = filter.query?.trim().toLowerCase() ?? "";
  const byTask = new Map<string, Rec<RunData>[]>();
  for (const r of snap.runs) {
    const id = r.data.taskID;
    // Der Hauptagent führt den Auftrag selbst; sein Stand steht schon am Auftrag.
    if (!id || r.data.kind === "main" || r.data.kind === "request") continue;
    byTask.set(id, [...(byTask.get(id) ?? []), r]);
  }
  for (const list of byTask.values()) list.sort((a, b) => b.data.startedAt - a.data.startedAt);
  const legacy = new Set(filter.personal);
  const links = snap.issueRows && new Map(snap.issueRows.map(row => [row.taskID, row]));
  const cards = snap.tasks.filter(isIssue).map(t => {
    const item = card(t, byTask.get(t.id) ?? [], snap, now);
    const link = links?.get(t.id);
    if (links && !link) return item;
    const assigned = link?.assigned ?? t.data.githubIssue?.assignedToAccount;
    const adopted = link?.personal ?? t.data.personalIssue ?? legacy.has(t.id);
    if (assigned || adopted) item.personalLabel = assigned ? adopted ? "Assigned to you · Added manually" : "Assigned to you" : "Added manually";
    return item;
  })
    .filter((c) => (!filter.repo || c.repo === filter.repo) && (!q || `${c.title} ${c.repo} #${c.number} ${c.people.join(" ")}`.toLowerCase().includes(q)));
  return ISSUE_COLUMNS.map((col) => {
    const mine = cards.filter((c) => c.column === col.id);
    // Was auf dich oder einen Agenten wartet: älteste zuerst; Neues und Fertiges: neueste zuerst.
    const oldest = col.id === "needsYou" || col.id === "working";
    mine.sort((a, b) => (oldest ? a.at - b.at : b.at - a.at) || (a.taskID < b.taskID ? -1 : 1));
    return { ...col, cards: col.id === "closed" ? mine.slice(0, CLOSED_LIMIT) : mine, total: mine.length };
  });
}
