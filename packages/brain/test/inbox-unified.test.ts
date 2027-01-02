// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Gemeinsamer Eingang (docs/architecture/inbox-contract.md): ein InboxItem je Ereignis, Deduplizierung über Quell-IDs,
// gelesen/erledigt/archiviert getrennt, und vor allem: erledigt entscheidet nie über eine Freigabe.
import { EMPTY, fixed } from "../src/index.js";
import { addRow, agentPerson, createPage, createTaskTracker, trashPages, MemoryPersistence, pv, setValue, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { changePageComment, commentOwner, pageDiscussion, type CommentViewer, postPageComment, addTaskComment, AgentStore, domain, fromMs, InboxStore, MAIN_AGENT_ID, replyFromRun, TaskRowAgents } from "../src/index.js";
import { homeModel } from "../src/home/index.js";
import { putRecord } from "../src/agents/records.js";
import { newTask, TASK_TYPE, type TaskData } from "../src/agents/task.js";
import { createToolRequest } from "../src/tools/requests.js";

const { inboxItems, inboxTargets, queryInbox } = domain;
const T0 = Date.UTC(2026, 11, 12, 9);
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

function setup(persistence = new MemoryPersistence()) {
  let now = T0;
  let t = fromMs(T0);
  const store = new WorkspaceStore({ node: "t", persistence, now: () => (t += 0.001) });
  const agents = new AgentStore(store, () => now);
  const inbox = new InboxStore(store, agents, () => now);
  return { store, agents, inbox, persistence, now: () => now, advance: (ms: number) => { now += ms; t = Math.max(t, fromMs(now)); } };
}

const list = (s: ReturnType<typeof setup>, q?: domain.InboxQuery) => queryInbox(inboxItems(s.store, s.now()), q);

describe("Freigaben", () => {
  it("eine Rückfrage ist ein Eintrag (Lauf + Benachrichtigung gefaltet); erledigt räumt nur die Erinnerung", () => {
    const s = setup();
    createToolRequest(s.store, { name: "trash_page", input: { id: "p1" }, actor: { kind: "agent", name: "claude-code" }, title: "Delete “Old notes”" });
    s.inbox.sync();
    const items = list(s).items;
    expect(items).toHaveLength(1);
    const a = items[0]!;
    expect(a).toMatchObject({ kind: "approval", group: "decide", read: false, done: false, decision: { pending: true, tool: "trash_page", requestedBy: "claude-code" } });
    expect(a.sources.notificationIDs).toHaveLength(1);
    // Eine AI-App ist kein Agent des Workspace: sie heißt überall, wie sie sich nennt, nie „Removed agent“.
    expect(a.actor?.name).toBe("claude-code");
    expect(s.inbox.notifications().map((n) => n.data.actor?.name)).toEqual(["claude-code"]);
    expect(a.actions).toEqual(expect.arrayContaining(["approve", "deny", "done"]));

    // „Erledigt“ über die Benachrichtigungen des Eintrags
    const run = s.agents.run(a.decision!.runID)!;
    const before = JSON.stringify(run.data);
    s.inbox.done(inboxTargets(a).notificationIDs);
    const after = s.agents.run(run.id)!;
    expect(JSON.stringify(after.data)).toBe(before);
    expect(after.data).toMatchObject({ status: "needsYou", approval: { name: "trash_page" } });
    // weiter sichtbar und zählt als offen, weil die Entscheidung aussteht
    const again = list(s);
    expect(again.items.map((x) => x.id)).toEqual([a.id]);
    expect(again.items[0]).toMatchObject({ done: true, decision: { pending: true } });
    expect(again.counts.decide).toBe(1);
    // nach einem weiteren Abgleich bleibt es bei einem Eintrag
    s.inbox.sync();
    expect(list(s).items).toHaveLength(1);
  });

  it("entschiedene Freigabe verschwindet; die Benachrichtigung wird nicht zum zweiten Eintrag", () => {
    const s = setup();
    const r = s.agents.assign({ agentID: MAIN_AGENT_ID }, "Clean up the wiki");
    s.agents.updateRun(r.id, { status: "needsYou", approval: { callID: "c1", name: "trash_page", arguments: {} } });
    s.inbox.sync();
    expect(list(s).items.map((x) => x.kind)).toEqual(["approval"]);
    s.agents.updateRun(r.id, { status: "running", approval: null });
    s.inbox.sync();
    expect(list(s).items).toEqual([]);
  });

  it("ein Agent von außen fragt: ein Eintrag mit Namen und Frage, keine Freigabe; eine neue Frage meldet sich neu", () => {
    const s = setup();
    const r = s.agents.createRun({ kind: "subagent", status: "running", agentID: MAIN_AGENT_ID, title: "Fix login", external: true, externalAgent: "Codex", taskRowID: "row-1" });
    s.inbox.sync();
    expect(list(s).items).toEqual([]);
    s.agents.updateRun(r.id, { status: "needsYou", result: "Which button?" });
    s.inbox.sync();
    const [item, ...rest] = list(s).items;
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ id: `asks:${r.id}`, kind: "question", group: "decide", title: "Codex waits for you", body: "Which button?", actor: { name: "Codex" }, target: { type: "row", id: "row-1" }, actions: ["open", "read", "done"] });
    expect(item!.decision).toBeUndefined();
    s.inbox.done(inboxTargets(item!).notificationIDs);
    expect(list(s).items.map((x) => x.done)).toEqual([]);
    s.agents.updateRun(r.id, { result: "And which color?" });
    s.inbox.sync();
    expect(list(s).items).toMatchObject([{ body: "And which color?", done: false }]);
    s.agents.updateRun(r.id, { status: "running" });
    s.inbox.sync();
    expect(list(s).items.filter((x) => x.kind === "question")).toEqual([]);
  });

  it("stabile ID je Ereignis auf zwei Geräten", () => {
    const a = setup(), b = setup();
    const r = a.agents.assign({ agentID: MAIN_AGENT_ID }, "X");
    a.agents.updateRun(r.id, { status: "needsYou", approval: { callID: "c9", name: "send_mail", arguments: {} } });
    b.agents.createRun({ ...a.agents.run(r.id)!.data, instructions: fixed`X`, system: EMPTY }, r.id);
    a.inbox.sync();
    b.inbox.sync();
    expect(list(a).items.map((x) => [x.id, x.sources.notificationIDs])).toEqual(list(b).items.map((x) => [x.id, x.sources.notificationIDs]));
    expect(list(a).items[0]!.id).toBe(`approval:${r.id}:c9`);
  });
});

describe("Deduplizierung und Quellen", () => {
  it("fehlgeschlagener Lauf: ein Eintrag mit seiner Benachrichtigung, Vorschlag dazu bleibt eigener Eintrag", () => {
    const s = setup();
    const r = s.agents.assign({ agentID: MAIN_AGENT_ID }, "Research competitors");
    s.agents.updateRun(r.id, { status: "failed", result: "No model is set up." });
    s.inbox.sync();
    const items = list(s).items;
    const failed = items.filter((x) => x.kind === "agentError");
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ id: `failed:${r.id}`, target: { type: "run", id: r.id } });
    expect(failed[0]!.sources.notificationIDs).toHaveLength(1);
    expect(items.filter((x) => x.id.startsWith("notification:"))).toEqual([]);
  });

  it("Aufgabe in Prüfung faltet „fertig“ ihrer Läufe; Antwort auf Erwähnung wird eine eigene Meldung", async () => {
    const s = setup();
    const link = new TaskRowAgents(s.store, s.agents, { remoteDelayMs: () => 0 });
    s.store.observe((c) => link.noteChange(c));
    const a = s.agents.createAgent({ name: "Researcher" });
    const c = createTaskTracker(s.store, { parent: "w" });
    const row = addRow(s.store, c.databaseID)!;
    s.store.setText(row, "Compare calendar APIs");
    setValue(s.store, row, c.properties.assignee, pv("person", [agentPerson(a.id)]));
    await tick();
    const run = s.agents.runs().find((x) => x.data.taskRowID === row)!;
    s.agents.updateRun(run.id, { status: "done", result: "CalDAV." });
    await tick();
    link.flush();
    const { runs } = addTaskComment(s.agents, row, "@Researcher why?");
    s.agents.updateRun(runs[0]!.id, { status: "done", result: "Because it is open." });
    replyFromRun(s.agents, s.agents.run(runs[0]!.id)!);
    s.inbox.sync();
    const items = list(s).items;
    const review = items.find((x) => x.kind === "review")!;
    expect(review).toMatchObject({ id: `review:${row}`, target: { type: "row", id: row } });
    expect(review.sources.notificationIDs).toHaveLength(2);
    const mention = items.find((x) => x.kind === "mention")!;
    expect(mention).toMatchObject({ title: "Researcher replied", body: "Because it is open.", target: { type: "row", id: row } });
    expect(items.filter((x) => x.kind === "done")).toEqual([]);
    expect(queryInbox(inboxItems(s.store, s.now()), { target: { type: "row", id: row } }).items.map((x) => x.kind).sort()).toEqual(["mention", "review"]);
  });
});

describe("Kommentare an Seiten", () => {
  it("ein Gast kommentiert: eine Meldung zur Seite; eigene Kommentare und gelöschte Seiten melden sich nicht", () => {
    const s = setup();
    const page = createPage(s.store, { title: "Offer" });
    postPageComment(s.store, page, { author: "owner", name: "Owner" }, "My own note");
    const root = postPageComment(s.store, page, { author: "link", name: "Guest" }, "Price is missing")!;
    s.inbox.sync();
    s.inbox.sync();
    expect(list(s).items).toMatchObject([{ kind: "comment", title: "Guest commented", body: "Price is missing", target: { type: "page", id: page } }]);
    s.inbox.done(s.inbox.notifications().map((n) => n.id));
    postPageComment(s.store, page, { author: "user", name: "Lea" }, "Added", root.id);
    s.inbox.sync();
    expect(list(s).items.map((x) => x.title)).toEqual(["Lea replied"]);

    // Kommentar an einer Textstelle: die Meldung kennt den Block, auch für Antworten.
    s.inbox.done(s.inbox.notifications().map((n) => n.id));
    const placed = postPageComment(s.store, page, { author: "link", name: "Guest" }, "Which month?", undefined, { blockID: "b1", quote: "in March", start: 3 })!;
    s.inbox.sync();
    expect(list(s).items).toMatchObject([{ target: { type: "page", id: page, blockID: "b1" } }]);
    s.inbox.done(s.inbox.notifications().map((n) => n.id));
    postPageComment(s.store, page, { author: "user", name: "Lea" }, "May", placed.id);
    s.inbox.sync();
    expect(list(s).items).toMatchObject([{ title: "Lea replied", target: { type: "page", id: page, blockID: "b1" } }]);
    s.inbox.done(s.inbox.notifications().map((n) => n.id));

    const gone = createPage(s.store, { title: "Old" });
    postPageComment(s.store, gone, { author: "link", name: "Guest" }, "Hello");
    trashPages(s.store, [gone]);
    s.inbox.sync();
    expect(s.inbox.notifications().some((n) => n.data.target?.id === gone)).toBe(false);
  });

  it("bearbeitet, gelöscht oder selbst erledigt: die Meldung zieht nach und entsteht nicht neu", () => {
    const s = setup();
    const page = createPage(s.store, { title: "Offer" });
    const lea: CommentViewer = { author: "user", authorID: "u1", name: "Lea", canComment: true, moderate: false };
    const a = postPageComment(s.store, page, lea, "Prise is missing")!, b = postPageComment(s.store, page, lea, "Second")!, c = postPageComment(s.store, page, lea, "Third")!;
    s.inbox.sync();
    expect(changePageComment(s.store, page, a.id, lea, { body: "Price is missing" })).toBe("ok");
    expect(changePageComment(s.store, page, b.id, lea, { remove: true })).toBe("ok");
    // Erledigt ein Gast sein Gespräch, soll der Besitzer trotzdem noch davon lesen.
    expect(changePageComment(s.store, page, c.id, lea, { resolved: true })).toBe("ok");
    s.inbox.sync();
    const open = () => s.inbox.notifications().filter((n) => n.data.state !== "done").map((n) => n.data.body).sort();
    expect(open()).toEqual(["Price is missing", "Third"]);
    changePageComment(s.store, page, c.id, commentOwner(), { resolved: false });
    changePageComment(s.store, page, c.id, commentOwner(), { resolved: true });
    s.inbox.sync();
    expect(open()).toEqual(["Price is missing"]);
  });

  it("Kommentar an einer Textstelle merkt sich Block und Wortlaut; Antworten und ungültige Stellen nicht", () => {
    const s = setup();
    const page = createPage(s.store, { title: "Offer" });
    const guest = { author: "link" as const, name: "Guest" };
    const anchor = { blockID: "b1", quote: "in March", start: 11 };
    const root = postPageComment(s.store, page, guest, "April is safer", undefined, { ...anchor, extra: "x" })!;
    expect(root.anchor).toEqual(anchor);
    expect(postPageComment(s.store, page, guest, "Yes", root.id, anchor)).toBeUndefined();
    expect(postPageComment(s.store, page, guest, "Yes", root.id)).not.toHaveProperty("anchor");
    for (const bad of [null, "b1", { ...anchor, quote: " " }, { ...anchor, quote: "x".repeat(1001) }, { ...anchor, start: -1 }, { ...anchor, blockID: "" }])
      expect(postPageComment(s.store, page, guest, "Hi", undefined, bad)).toBeUndefined();
    expect(pageDiscussion(s.store, page).map((c) => c.anchor)).toEqual([anchor, undefined]);
  });

  it("wer was darf: Eigenes bearbeiten, ein Gespräch mit fremden Antworten löscht nur der Besitzer, Link-Gäste ändern nichts", () => {
    const s = setup();
    const page = createPage(s.store, { title: "Offer" });
    const user = (id: string): CommentViewer => ({ author: "user", authorID: id, name: id, canComment: true, moderate: false });
    const guest: CommentViewer = { author: "link", name: "Guest", canComment: true, moderate: false };
    const [lea, jo] = [user("lea"), user("jo")];
    const root = postPageComment(s.store, page, lea, "Question")!;
    const reply = postPageComment(s.store, page, jo, "Answer", root.id)!;
    const viaLink = postPageComment(s.store, page, guest, "Hi")!;
    const can = (who: CommentViewer, id: string) => { const c = pageDiscussion(s.store, page, who).find((x) => x.id === id)!; return [c.canEdit, c.canDelete, c.canResolve]; };
    expect(can(lea, root.id)).toEqual([true, false, true]);
    expect(can(jo, reply.id)).toEqual([true, true, false]);
    expect(can(guest, viaLink.id)).toEqual([false, false, true]);
    expect(can(commentOwner(), root.id)).toEqual([false, true, true]);
    expect(can({ ...lea, canComment: false }, root.id)).toEqual([false, false, false]);
    expect(changePageComment(s.store, page, root.id, jo, { body: "x" })).toBe("forbidden");
    expect(changePageComment(s.store, page, viaLink.id, guest, { remove: true })).toBe("forbidden");
    expect(changePageComment(s.store, createPage(s.store, { title: "Other" }), root.id, commentOwner(), { remove: true })).toBe("missing");
    // Eine Antwort öffnet ein erledigtes Gespräch wieder; Kommentare nennen nie die Kennung des Mitglieds.
    changePageComment(s.store, page, root.id, jo, { resolved: true });
    expect(pageDiscussion(s.store, page)[0]).toMatchObject({ resolvedBy: "jo" });
    postPageComment(s.store, page, lea, "One more", root.id);
    expect(pageDiscussion(s.store, page)[0]).not.toHaveProperty("resolvedAtMs");
    expect(JSON.stringify(pageDiscussion(s.store, page, lea))).not.toContain("authorID");
    changePageComment(s.store, page, root.id, commentOwner(), { remove: true });
    expect(pageDiscussion(s.store, page).map((c) => c.body)).toEqual(["Hi"]);
  });
});

describe("Fälligkeiten", () => {
  it("fällige Zeile: Meldung und Regel-Vorschlag derselben Zeile ergeben einen Eintrag", () => {
    const s = setup();
    const c = createTaskTracker(s.store, { parent: "w" });
    const row = addRow(s.store, c.databaseID)!;
    s.store.setText(row, "Send invoice");
    setValue(s.store, row, c.properties.due, pv("date", { start: fromMs(T0 - 2 * 86_400_000), includeTime: false } as never));
    s.inbox.sync();
    expect(s.inbox.suggestions().some((x) => x.data.about?.[0]?.id === row)).toBe(true);
    const items = list(s).items.filter((x) => x.target?.id === row);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "due", group: "attention" });
    expect(items[0]!.sources.suggestionID).toBeDefined();
  });
});

describe("gelesen, erledigt, archiviert", () => {
  it("Vorschlag verworfen = archiviert, erledigt = done; Standard zeigt beide nicht", () => {
    const s = setup();
    const r = s.agents.assign({ agentID: MAIN_AGENT_ID }, "Research competitors");
    s.agents.updateRun(r.id, { status: "failed" });
    s.inbox.sync();
    const sug = s.inbox.suggestions()[0]!;
    s.inbox.settleSuggestion(sug.id, "dismissed");
    expect(list(s).items.find((x) => x.kind === "suggestion")).toBeUndefined();
    expect(list(s, { includeArchived: true }).items.find((x) => x.kind === "suggestion")).toMatchObject({ archived: true, done: false, actions: ["open", "undo"] });
    const err = list(s).items.find((x) => x.kind === "agentError")!;
    s.inbox.seen(err.sources.notificationIDs);
    expect(list(s).items.find((x) => x.kind === "agentError")).toMatchObject({ read: true, done: false });
    expect(list(s, { unreadOnly: true }).items.find((x) => x.kind === "agentError")).toBeUndefined();
    s.inbox.done(err.sources.notificationIDs);
    expect(list(s).items.find((x) => x.kind === "agentError")).toBeUndefined();
    expect(list(s, { includeDone: true }).items.find((x) => x.kind === "agentError")).toMatchObject({ done: true });
  });
});

describe("Neustart und Schreibschutz", () => {
  it("gleiche Einträge nach Neustart; schreibgeschützt lesbar", () => {
    const persistence = new MemoryPersistence();
    const s = setup(persistence);
    const r = s.agents.assign({ agentID: MAIN_AGENT_ID }, "X");
    s.agents.updateRun(r.id, { status: "failed" });
    s.agents.createTask("Ask me");
    s.inbox.sync();
    const before = JSON.stringify(list(s));
    const s2 = setup(persistence);
    Object.defineProperty(s2.store, "isReadOnly", { get: () => true });
    expect(JSON.stringify(list(s2))).toBe(before);
  });
});

describe("GitHub-Issues landen still in Tasks (28.12.2026)", () => {
  const importIssue = (s: ReturnType<typeof setup>, id: string, actionID = "github-triage") => {
    const task: TaskData = { ...newTask("Review this GitHub issue", s.store.now(), "GitHub"), state: "question",
      question: { text: "Send the issue title and link to your planning model?", actionID, options: ["Plan a response", "File as note"] },
      githubIssue: { repo: "studio/site", number: 7, title: "Export does nothing", state: "open", updatedAt: T0, receivedAt: T0 } };
    s.store.transact("GitHub issue", (tx) => putRecord(s.store, tx, TASK_TYPE, id, "Export does nothing", task), { undoable: false });
  };
  const asks = (s: ReturnType<typeof setup>) => {
    s.inbox.sync();
    return {
      home: homeModel({ snapshot: s.agents.snapshot(), approvals: [], nowMs: s.now(), frame: "today" }).needsYou.length,
      inbox: list(s).items.filter((i) => i.kind === "question").length,
      open: s.inbox.notifications().filter((n) => n.data.state !== "done").length,
      suggested: s.inbox.suggestions().filter((x) => x.data.status === "open" && x.data.action === "reply").length,
    };
  };
  const none = { home: 0, inbox: 0, open: 0, suggested: 0 };

  it("ein neues Issue fragt nirgends von selbst; eine spätere Frage zum selben Issue schon", () => {
    const s = setup();
    importIssue(s, "issue");
    expect(asks(s)).toEqual(none);
    importIssue(s, "issue", "a1");
    expect(asks(s)).toEqual({ home: 1, inbox: 1, open: 1, suggested: 1 });
  });

  it("Benachrichtigung und Vorschlag aus älteren Versionen räumt der nächste Abgleich weg, der Auftrag bleibt", () => {
    const s = setup();
    importIssue(s, "issue", "a1");
    expect(asks(s).open).toBe(1);
    importIssue(s, "issue");
    expect(asks(s)).toEqual(none);
    expect(s.agents.task("issue").data).toMatchObject({ state: "question", question: { actionID: "github-triage" } });
  });
});
