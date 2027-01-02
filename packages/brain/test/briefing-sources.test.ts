// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { said } from "../src/index.js";
import { addRow, ensureWorkspaceTasks, MemoryPersistence, objectLink, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { AgentStore, fromMs, MAIN_AGENT_ID } from "../src/index.js";
import { putRecord } from "../src/agents/records.js";
import { calendarBriefing } from "../src/calendar/tool.js";
import { OBJECT_LINK_TYPE, objectLinkID } from "../src/domain/links.js";
import { briefingChanges, workspaceSources, type BriefingCursor } from "../src/home/sources.js";
import { linkMailSources, mailBriefingSources, MailError, mailSourceID, mailToolHost } from "../src/mail/index.js";
import { dailyOverview } from "../src/tools/dailyOverview.js";
import { account, fakeMail, message } from "./mail-fake.js";

const day = 86_400_000, now = Date.UTC(2026, 11, 28, 10);
const workspace = (at = now) => new WorkspaceStore({ node: "briefing", persistence: new MemoryPersistence(), now: () => fromMs(at) });
const inbox = () => account("a1", "demo@example.org", { syncedAt: now });

it("keeps all 13 outcomes after a three-day pause and acknowledges only successful delivery", () => {
  const store = workspace(now - 2 * day);
  const agents = new AgentStore(store, () => now - 2 * day);
  const runs = Array.from({ length: 13 }, (_, i) => agents.createRun({ kind: "subagent", status: "done",
    agentID: MAIN_AGENT_ID, title: "Result " + i, result: "Outcome " + i, instructions: "PRIVATE" }));
  const previous = [{ source: "agent", account: "workspace", fetchedMs: now - 3 * day, seen: [] }];
  const revision = store.revision;
  const text = dailyOverview(store, now, { previous });
  expect(text).toContain("## Finished (13)");
  for (const run of runs) expect(text).toContain(objectLink({ type: "run", id: run.id }));
  expect(text).not.toContain("PRIVATE");
  expect(dailyOverview(store, now, { previous, agent: false })).not.toContain("Outcome");
  expect(dailyOverview(store, now)).not.toContain("Outcome");
  const { next } = briefingChanges(workspaceSources(store, now, previous), previous);
  expect(dailyOverview(store, now + 100, { previous: next })).not.toContain("Outcome");
  expect(JSON.stringify(next)).not.toMatch(/PRIVATE|Outcome|Result/);
  expect(store.revision).toBe(revision);
});

it("shows new project progress once while retaining the goal", () => {
  const store = workspace(), agents = new AgentStore(store, () => now);
  const projectID = agents.createProject("Layout", { goal: "Release a guide" }).id;
  agents.createRun({ kind: "subagent", status: "done", agentID: MAIN_AGENT_ID, projectID, title: "Proof", result: "Print approved" });
  expect(dailyOverview(store, now).match(/Print approved/g)).toHaveLength(1);
  const { next } = briefingChanges(workspaceSources(store, now));
  const later = dailyOverview(store, now + 1000, { previous: next });
  expect(later).toContain("Release a guide");
  expect(later).not.toContain("Print approved");
});

it("includes relevant user turns and Notion references only within scope, without claiming a live sync", () => {
  const store = workspace(), agents = new AgentStore(store, () => now);
  const id = addRow(store, ensureWorkspaceTasks(store)!.databaseID, { title: "Proof" })!;
  const source = "notion:12345678-1234-4234-8234-123456789012";
  store.transact("Link", tx => putRecord(store, tx, OBJECT_LINK_TYPE, objectLinkID(id, source), "",
    { v: 1, a: { type: "notion", id: source }, b: { type: "task", id } }));
  const turn = agents.say(said("I'll send " + objectLink({ type: "task", id })));
  agents.updateRun(turn.id, { status: "done" });
  const status = agents.say("What matters today?");
  agents.updateRun(status.id, { status: "done" });
  expect(workspaceSources(store, now).map(s => s.source)).not.toContain("chat");
  expect(workspaceSources(store, now).map(s => s.source)).not.toContain("notion");
  const allowed = workspaceSources(store, now, [], undefined, { conversation: true, notion: true });
  expect(allowed.find(s => s.source === "chat")?.items).toMatchObject([{ id: turn.id, taskRowID: id, direction: "out" }]);
  expect(allowed.find(s => s.source === "notion")).toMatchObject({ gap: expect.stringContaining("Linked pages only"),
    items: [{ title: "Notion link" }] });
});

it("keeps the previous complete fetch through a partial folder read and delivers a late hit once", async () => {
  const api = fakeMail([inbox(), account("a2", "other@example.org", { syncedAt: now })], [
    message("read", { threadId: "t", unread: false, date: now - 10 }),
    message("own", { folder: "sent", date: now - 100 }),
    message("late", { folder: "archive", unread: false, date: now - 3 * day - 500 }),
    message("other", { accountId: "a2", threadId: "t", date: now - 15 }),
  ]);
  api.folders = async () => [];
  const threads = api.threads;
  api.threads = async q => {
    if (q?.accountId === "a1" && q.folder === "archive") throw new MailError("PRIVATE", 503);
    return threads(q);
  };
  const last = now - 3 * day;
  const previous: BriefingCursor[] = [{ source: "mail", account: "a1", fetchedMs: last, shownMs: last - 900, seen: [] }];
  const sources = await mailBriefingSources(api, now, previous);
  expect(sources[0]).toMatchObject({ fromMs: last - day, gap: expect.stringContaining("archive") });
  expect(sources[0]!.items.map(i => [i.folder, i.direction])).toEqual([["inbox", "in"], ["sent", "out"]]);
  expect(sources[1]!.items[0]!.id).not.toBe(sources[0]!.items[0]!.id);
  expect(sources[1]!.gap).toBeUndefined();
  const delivered = briefingChanges(sources, previous);
  expect(delivered.next[0]).toMatchObject({ fetchedMs: last, shownMs: now, gapFromMs: last - day });
  expect(JSON.stringify(delivered.next)).not.toMatch(/PRIVATE|example.org|Hello/);
  api.threads = threads;
  api.messages[0] = { ...api.messages[0]!, id: "moved", folder: "archive" };
  const recovered = briefingChanges(await mailBriefingSources(api, now + day, delivered.next), delivered.next);
  expect(recovered.changes[0]!.items.map(i => i.id)).toEqual([mailSourceID("a1", "t-late")]);
  expect(recovered.next[0]!.gapFromMs).toBeUndefined();
  const quiet = briefingChanges(await mailBriefingSources(api, now + day, recovered.next), recovered.next, false);
  expect(quiet.changes.flatMap(c => c.items)).toHaveLength(0);
  expect(quiet.next[1]).toMatchObject({ fetchedMs: now, shownMs: now });
  expect(api.log).toEqual([]);
});

it("continues across equal timestamps without opening an unverified custom folder", async () => {
  const api = fakeMail([inbox()], Array.from({ length: 101 }, (_, i) =>
    message(String(100 + i), { date: now - 500, unread: false })));
  api.folders = async () => [{ accountId: "a1", name: "Deals", path: "Deals", role: "other", unread: 2, total: 3 }];
  const [source] = await mailBriefingSources(api, now);
  expect(source!.items).toHaveLength(101);
  expect(source!.gap).toContain("Deals");
  expect(api.queries.every(q => q.before && q.q?.startsWith("after:") && q.folder !== "Deals")).toBe(true);
  expect(api.queries.some(q => q.beforeId === "t-199")).toBe(true);
  expect(api.log).toEqual([]);
});

it("resolves the account-specific task link in the worker without changing the mailbox or task", async () => {
  const api = fakeMail([inbox()], [message("note", { date: now - 1 })]);
  api.folders = async () => [];
  const store = workspace();
  const id = addRow(store, ensureWorkspaceTasks(store)!.databaseID, { title: "Guide" })!;
  const source = mailSourceID("a1", "t-note");
  store.transact("Link", tx => putRecord(store, tx, OBJECT_LINK_TYPE, objectLinkID(id, source), "",
    { v: 1, a: { type: "mail", id: source }, b: { type: "task", id } }));
  const revision = store.revision;
  const sources = await mailBriefingSources(api, now);
  expect(sources[0]!.items[0]!.taskRowID).toBeUndefined();
  const linked = linkMailSources(store, sources), href = objectLink({ type: "mail", id: "t-note" });
  expect(linked[0]!.items[0]).toMatchObject({ taskRowID: id, href });
  expect(dailyOverview(store, now, { sources: linked })).toContain(href);
  const earlier = dailyOverview(store, now, { mail: true });
  expect(earlier).toContain("Open the original mail from the task");
  expect(earlier).not.toContain(objectLink({ type: "mail", id: source }));
  expect(store.revision).toBe(revision);
  expect(api.log).toEqual([]);
});

it("keeps useful search hits on a temporary failure, withholding the entire account on denial", async () => {
  const api = fakeMail([inbox()], [message("1", { subject: "Offer A", date: now }), message("2", { subject: "Offer B", date: now - 50 })]);
  const threads = api.threads;
  let status = 503;
  api.folders = async () => [];
  api.threads = async q => {
    if (q?.folder === "archive") throw new MailError("PRIVATE", status);
    return threads(q);
  };
  const host = mailToolHost(api), query = { query: "offer", limit: 1 };
  const page = await host.call("mail_list", query);
  expect(page.text).toContain("Offer A");
  expect(page.text).toContain("Unavailable: archive");
  expect(page.text).not.toMatch(/PRIVATE|beforeId/);
  status = 403;
  const denied = await host.call("mail_list", query);
  expect(denied.isError).toBe(true);
  expect(denied.text).not.toMatch(/Offer|PRIVATE/);
  expect((await mailBriefingSources(api, now))[0]).toMatchObject({ items: [], gap: expect.stringContaining("denied") });
  expect(api.log).toEqual([]);
});

it("keeps a disconnected calendar unknown even if the workspace calendar is empty", () => {
  const source = calendarBriefing("team", "Team", undefined, now, "UTC");
  const text = dailyOverview(workspace(), now, { calendar: true, sources: [source] });
  expect(text).toContain("Connected calendar availability unknown");
  expect(text).toContain("Calendar unavailable");
  expect(text).not.toContain("free");
  expect(briefingChanges([source]).next[0]!.fetchedMs).toBeUndefined();
});
