// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { derivedID, isTrashed, notionUUID, objectLink, type WorkspaceStore } from "@based/core";
import { conversationParts, isConversationTurn } from "../agents/conversation.js";
import { issueURL, pullLine, pullURL } from "../agents/githubMirror.js";
import { isRunFinished, listRecords, RUN_TYPE, toMs, type RunData } from "../agents/records.js";
import { resultLine } from "../agents/resultLine.js";
import { AgentStore, type AgentSnapshot } from "../agents/store.js";
import { COMMENT_TYPE, GITHUB_AUTHOR, type CommentData } from "../agents/taskComments.js";
import { githubIssueRowID } from "../agents/taskCreate.js";
import { briefingCalendarWindow, calendarBriefing } from "../calendar/tool.js";
import { workspaceEvents } from "../calendar/workspace.js";
import { objectLinks } from "../domain/links.js";
import { postLinks } from "../domain/postLinks.js";
import { isKnownChatEvent } from "../events.js";
import { commitmentEvidence, followUpSince } from "../memory/commitments.js";
import { ChatStore } from "../transcript.js";
import { personalPriorities } from "./priorities.js";
import { briefingFrom, type BriefingCursor, type BriefingItem, type BriefingSource } from "./sourceState.js";

export * from "./sourceState.js";

export interface BriefingAccess {
  /** Never inferred from the presence of records. The calling host supplies the permitted scope. */
  conversation?: boolean;
  calendar?: boolean;
  github?: boolean;
  notion?: boolean;
  agent?: boolean;
  page?: boolean;
  mail?: boolean;
  zone?: string;
  priorities?: ReturnType<typeof personalPriorities>;
}

function conversations(store: WorkspaceStore, runs: ReturnType<AgentStore["runs"]>, source: BriefingSource) {
  const chats = new ChatStore(store);
  source.fromMs = Math.min(source.fromMs, followUpSince(store, source.toMs) ?? Infinity);
  const owned = new Set(runs.map(r => r.data.chatID));
  const links = objectLinks(store);
  const add = (id: string, href: string, atMs: number, title: string) => {
    if (!(atMs >= source.fromMs && atMs <= source.toMs)) return;
    const refs = new Set(postLinks(title).links.filter(r => r.type === "task" || r.type === "page" || r.type === "row")
      .map(r => r.id).filter(r => store.blocks.get(r)?.parent.startsWith("d:") && !isTrashed(store, r)));
    for (const { data: { a, b } } of links) {
      const task = a.id === id ? b : b.id === id ? a : undefined;
      if (task?.type === "task" && store.blocks.has(task.id) && !isTrashed(store, task.id)) refs.add(task.id);
    }
    if (!refs.size) return;
    const ids = [...refs].sort();
    source.items.push(commitmentEvidence({ id, href, atMs, title, direction: "out",
      ...(ids.length === 1 ? { taskRowID: ids[0]! } : { candidates: { taskRowID: ids } }) }));
  };
  // Only user messages. Private prompts, tool calls and answers to requests are not messages from a person.
  for (const { id, data: d } of runs) {
    if (isConversationTurn(d) && !d.projectID && isRunFinished(d.status) && d.instructions && !d.foreign)
      add(id, objectLink({ type: "run", id }), toMs(d.startedAt), d.instructions);
  }
  for (const c of chats.list()) {
    if (owned.has(c.id) || toMs(c.updatedAt) < source.fromMs || !c.events) continue;
    const href = objectLink({ type: "chat", id: c.id });
    for (const [i, event] of chats.load(c.id).entries()) {
      if (isKnownChatEvent(event) && event.type === "userMessage")
        add(c.id + "/" + i, href, event.at ?? toMs(c.createdAt), event.text);
    }
  }
  for (const { id, data: d, updatedAt } of listRecords<CommentData>(store, COMMENT_TYPE)) {
    const atMs = toMs(updatedAt);
    if (atMs < source.fromMs || atMs > source.toMs || !store.blocks.has(d.rowID) || isTrashed(store, d.rowID) ||
        d.runID || d.author.startsWith(GITHUB_AUTHOR) || /^(agent|squad):/.test(d.author)) continue;
    const contactID = d.author.startsWith("person:") ? d.author.slice(7) : undefined;
    const item: BriefingItem = { id, title: d.body, atMs, taskRowID: d.rowID, href: objectLink({ type: "task", id: d.rowID }) };
    source.items.push(d.author === "me" ? commitmentEvidence({ ...item, direction: "out" })
      : contactID ? commitmentEvidence({ ...item, contactID, direction: "in" }) : item);
  }
}

/** Local, read-only snapshot shared by Home, the overview tool and scheduled check-ins. */
export function workspaceSources(store: WorkspaceStore, nowMs: number, previous: readonly BriefingCursor[] = [],
  snapshot: AgentSnapshot = new AgentStore(store, () => nowMs).snapshot(), access: BriefingAccess = {}): BriefingSource[] {
  const sources: BriefingSource[] = [];
  const local = (source: string, account = "workspace") => {
    const entry: BriefingSource = { source, account, fromMs: briefingFrom(previous, source, account, nowMs), toMs: nowMs, items: [] };
    sources.push(entry);
    return entry;
  };
  const priorities = access.priorities ?? personalPriorities(store, snapshot, nowMs, undefined, false, {
    github: !!access.github, notion: !!access.notion, agent: access.agent !== false, mail: !!access.mail,
    conversation: !!access.conversation, page: access.page === true,
  });
  const tasks = local("task");
  for (const row of [...priorities.due, ...priorities.open]) {
    const atMs = toMs(store.blocks.get(row.rowID)?.updatedAt ?? 0);
    if (atMs < tasks.fromMs || atMs > nowMs) continue;
    tasks.items.push({ id: row.rowID, taskRowID: row.rowID, atMs, title: row.title, href: objectLink({ type: "page", id: row.rowID }),
      ...(!row.undated ? { dueMs: row.dueMs } : {}), ...(row.priority?.projectID ? { projectID: row.priority.projectID } : {}) });
  }
  const projects = local("project");
  for (const p of priorities.projects) {
    if (p.lastMs < projects.fromMs || p.lastMs > nowMs) continue;
    projects.items.push({ id: p.projectID, projectID: p.projectID, atMs: p.lastMs, title: p.name,
      href: objectLink({ type: "project", id: p.projectID }), ...(p.progress ? { detail: p.progress } : {}) });
  }
  // Home limits the recent list to ten cards and the snapshot to 200 runs. Neither is a delivery boundary.
  const runs = listRecords<RunData>(store, RUN_TYPE);
  const members = new Set([...conversationParts(runs).values()].flat());
  const outcomes = access.agent === false ? undefined : local("agent");
  if (outcomes) for (const run of runs) {
    const { id, data: d } = run;
    if (d.kind !== "subagent" || d.quiet || !isRunFinished(d.status) || (d.squadPart && !members.has(run))) continue;
    const atMs = toMs(d.endedAt ?? d.startedAt);
    if (atMs < outcomes.fromMs || atMs > nowMs) continue;
    outcomes.items.push({ id, atMs, title: d.title || run.name, href: objectLink({ type: "run", id }),
      detail: [d.status, resultLine(d.result)].filter(Boolean).join(" · "),
      ...(d.projectID ? { projectID: d.projectID } : {}), ...(d.taskRowID ? { taskRowID: d.taskRowID } : {}) });
  }
  if (access.conversation) conversations(store, runs, local("chat"));
  if (access.calendar) {
    const range = briefingCalendarWindow(nowMs, access.zone);
    sources.push(calendarBriefing("workspace", "Based", workspaceEvents(store, { ...range, ...(access.zone ? { zone: access.zone } : {}) }), nowMs, access.zone));
  }

  // Local mirrors only. Delivery of one issue is not proof of a complete GitHub sync.
  const repos = new Map<string, BriefingSource>();
  if (access.github) for (const { data: d } of new AgentStore(store).taskRecords()) {
    const issue = d.githubIssue;
    if (!issue || !d.projectID || !/^[\w.-]+\/[\w.-]+$/.test(issue.repo)) continue;
    const repo = issue.repo.toLowerCase();
    let source = repos.get(repo);
    if (!source) {
      source = local("github", derivedID("github-briefing", repo));
      source.label = issue.repo;
      source.gap = "Mirrored issues and linked pull requests only. Live GitHub coverage unverified.";
      repos.set(repo, source);
    }
    const taskRowID = githubIssueRowID(d.projectID, issue.repo, issue.number);
    if (issue.receivedAt <= nowMs) source.fetchedMs = Math.max(source.fetchedMs ?? 0, issue.receivedAt);
    if (issue.updatedAt >= source.fromMs && issue.updatedAt <= nowMs && (issue.assignedToAccount === true || d.personalIssue === true)) {
      source.items.push({ id: taskRowID, taskRowID, projectID: d.projectID, atMs: issue.updatedAt, title: issue.title,
        href: issueURL(repo, issue.number), detail: issue.state, resolved: issue.state === "closed" });
    }
    for (const pull of issue.pulls ?? []) {
      if (pull.updatedAt < source.fromMs || pull.updatedAt > nowMs) continue;
      const href = pullURL(repo, pull.number);
      source.items.push({ id: href, projectID: d.projectID, atMs: pull.updatedAt, title: pull.title, href, detail: pullLine(pull) });
    }
  }
  // A Notion link stores no page title, content or revision. Never imply that it established live access.
  const links = objectLinks(store).flatMap(({ data }) => [data.a, data.b].filter(ref => ref.type === "notion"));
  if (access.notion && links.length) {
    const source = local("notion");
    source.gap = "Linked pages only. Check revisions with a permitted Notion reader.";
    for (const ref of links) {
      const id = notionUUID(ref.id.slice(7));
      if (id) source.items.push({ id, atMs: 0, title: "Notion link", href: objectLink({ type: "notion", id }) });
    }
  }
  return sources;
}
