// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { addRow, ensureWorkspaceTasks, MemoryPersistence, pv, rowsOf, setValue, WorkspaceStore } from "@based/core";
import {
  addTaskComment, AgentRunner, AgentStore, bindBriefingReaders, ChatStore, CHECK_IN_ID, combineToolHosts,
  commitmentStates, domain, fromMs, isCheckIn, MAIN_AGENT_ID, putRecord, ScriptedEngine, WorkspaceTools,
  type ChatRequest, type ScriptStep,
  briefText,
} from "@based/brain";
import { mailBriefingSources, mailSourceID, mailToolHost } from "@based/brain/mail";
import { expect, it } from "vitest";
import { account, fakeMail, message } from "../../../packages/brain/test/mail-fake.js";
import { storeRunBackend } from "../src/scheduler.js";

const hour = 3_600_000, start = Date.UTC(2026, 11, 30, 10);
const daily = (request: ChatRequest) => String(request.history?.at(-1)?.content ?? "");

it("one decision, a draft and one late update across two days, then no chat or model turn", async () => {
  let now = start;
  const persistence = new MemoryPersistence();
  const me = account("a1", "demo@example.org", { syncedAt: now });
  const api = fakeMail([me], [message("proposal", { date: start - hour, subject: "Proofs", text: "Freitag ist bestätigt.", unread: false })]);
  api.folders = async () => [];
  const threads = api.threads;
  api.threads = async q => {
    if (q?.folder === "archive" && now < start + 24 * hour) throw new Error("Archive offline");
    return threads(q);
  };
  const prompts: ChatRequest[] = [], approvals: string[] = [];
  let script: ScriptStep[] = [{ text: "Freitag oder Montag?" }];
  function open() {
    const store = new WorkspaceStore({ node: "days", persistence, now: () => fromMs(now) });
    const agents = new AgentStore(store, () => now), chats = new ChatStore(store), tools = new WorkspaceTools(store, { commitmentApprovals: true });
    expect(tools.def("manage_commitment")?.write).toBe(true);
    agents.pollBriefing = () => true;
    bindBriefingReaders(store, {
      mail: (ms, previous) => mailBriefingSources(api, ms, previous, store),
      calendars: async ms => [{ source: "calendar", account: "studio", fromMs: ms, toMs: ms + 24 * hour, observedMs: ms,
        items: ms < start + hour ? [{ id: "layout", title: "Layout review", atMs: start + hour, href: "based://event/layout" }] : [] }],
    });
    const runner = new AgentRunner({
      backend: storeRunBackend(agents, chats), now: () => now, approvals: "wait",
      engine: ({ runID, policy }) => new ScriptedEngine({
        policy, tools: combineToolHosts(tools.host(runID), mailToolHost(api, { now: () => now })),
        script: r => { prompts.push(r); return script; },
      }),
    });
    const cycle = async () => {
      await runner.tick();
      for (let i = 0; i < 500 && runner.activeRuns.length; i++) {
        for (const { runID, call } of runner.pendingApprovals) {
          expect(["manage_commitment", "mail_draft"]).toContain(call.name);
          approvals.push(call.name);
          await runner.approve(runID, call.id, true);
        }
        await new Promise(resolve => setTimeout(resolve, 1));
      }
      expect(runner.activeRuns).toEqual([]);
      expect(agents.runs().filter(r => r.data.status === "failed")).toEqual([]);
    };
    return { store, agents, chats, cycle };
  }

  const one = open();
  const db = one.store.databases.get(ensureWorkspaceTasks(one.store)!.databaseID)!;
  const date = db.properties.find(p => p.type === "date" && /due/i.test(p.name))!;
  const id = addRow(one.store, db.id, { title: "Check proofs" })!;
  setValue(one.store, id, date.id, pv("date", { start: fromMs(+new Date(2027, 0, 1)), includeTime: false, remind: true }));
  const source = mailSourceID("a1", "t-proposal");
  one.store.transact("Link test conversation", tx => putRecord(one.store, tx, domain.OBJECT_LINK_TYPE, domain.objectLinkID(id, source), "",
    { v: 1, a: { type: "mail", id: source }, b: { type: "task", id } }));
  addTaskComment(one.agents, id, "Wie wäre es mit Montag?", undefined, { author: "person:studio" });
  const project = one.agents.createProject("Poster", { goal: "Publish proofs" });
  expect(one.agents.schedules().some(s => s.id === CHECK_IN_ID)).toBe(false);
  now += 1000;
  const first = one.agents.say("Was ist heute wichtig?");
  await one.cycle();
  const briefing = daily(prompts[0]!);
  expect(briefing).toContain("Freitag ist bestätigt.");
  expect(briefing).toContain("Wie wäre es mit Montag?");
  expect(briefing.match(/Keep Friday.+Monday.+\?/g)).toHaveLength(1);
  expect(briefing).toContain("Layout review");
  expect(briefing).toContain("Incomplete mail coverage: archive");
  const key = /Choice key ([\w-]+)/.exec(briefing)![1]!;
  const stamp = one.agents.run(first.id)!.data.briefing!;
  expect(stamp.cursors.find(c => c.source === "mail")).toMatchObject({ gapFromMs: now - 24 * hour, shownMs: now });
  expect(JSON.stringify(stamp)).not.toContain("Proofs");
  expect(JSON.stringify(one.chats.load(one.agents.run(first.id)!.data.chatID!))).not.toContain("Layout review");

  now += 1000;
  one.agents.say("Montag. Morgen um 11 Uhr nachfassen.");
  script = [
    { tool: "manage_commitment", input: { op: "resolve", id, key, choice: "accept" } },
    { tool: "manage_commitment", input: { op: "follow", id, due: new Date(start + 24 * hour).toISOString() } },
    { text: "Montag ist vermerkt." },
  ];
  await one.cycle();
  expect(daily(prompts[1]!)).toContain(key);
  expect(daily(prompts[1]!)).toContain(id);
  expect(approvals).toEqual(["manage_commitment", "manage_commitment"]);
  expect(commitmentStates(one.store, [], now)).toMatchObject([{ followUp: { status: "waiting" } }]);
  now += 1000;
  one.agents.say("Bereite eine Antwort vor.");
  script = [{ tool: "mail_draft", input: { reply_to: "proposal", text: "Montag passt." } }, { text: "Entwurf gespeichert." }];
  await one.cycle();
  expect(api.log.filter(e => e.op === "draft")).toHaveLength(1);
  one.agents.setCheckIn({ enabled: true, everyHours: 1 }, "Europe/Vienna");
  const chatCount = one.chats.list().length;

  now = start + 25 * hour;
  const two = open();
  expect(rowsOf(two.store, db.id)).toHaveLength(1);
  expect(two.store.blocks.get(id)!.values![date.id]).toMatchObject({ date: { _0: { day: "2027-01-04", remind: true } } });
  me.syncedAt = now;
  api.messages.push(message("late", { folder: "Archive", subject: "Late proof", text: "Blue background", date: start - hour }));
  addTaskComment(two.agents, id, "Montag passt.", undefined, { author: "person:studio" });
  two.agents.createRun({ kind: "subagent", agentID: MAIN_AGENT_ID, status: "done", projectID: project.id, title: "Review", result: "Proofs ready" });
  now += 1000;
  script = [{ text: "Korrekturabzug bereit. Der Archivtreffer ist da." }];
  await two.cycle();
  const resumed = daily(prompts.at(-1)!);
  expect(resumed).toContain("2027-01-04");
  expect(resumed.match(/Late proof/g)).toHaveLength(1);
  expect(resumed.match(/Proofs ready/g)).toHaveLength(1);
  expect(resumed).not.toMatch(/Keep Friday|Unsent draft|No matching reply|Freitag ist bestätigt/);
  expect(commitmentStates(two.store, [], now)).toMatchObject([{ followUp: { status: "answered" } }]);
  const count = prompts.length;
  now += hour;
  me.syncedAt = now;
  await two.cycle();
  expect(prompts).toHaveLength(count);
  expect(two.agents.runs().filter(r => isCheckIn(r.data) && !r.data.quiet)).toHaveLength(1);
  expect(two.chats.list()).toHaveLength(chatCount);
  expect(api.log.filter(e => e.op === "send")).toEqual([]);
});

it("keeps a silent read available once on request and rechecks permissions after an asynchronous fetch", async () => {
  let now = start;
  const store = new WorkspaceStore({ node: "scope", persistence: new MemoryPersistence(), now: () => fromMs(now) });
  const agents = new AgentStore(store, () => now), chats = new ChatStore(store);
  const backend = storeRunBackend(agents, chats);
  let reads = 0;
  bindBriefingReaders(store, {
    mail: async () => {
      reads++;
      if (reads === 5) agents.saveMain(d => { d.permissions.rules = "deny based.mail_read"; });
      return [{ source: "mail", account: "account", label: "Test account", fromMs: start - hour, toMs: now,
        items: [{ id: "m", title: reads === 5 ? "Revoked content" : "Quiet update", atMs: start, href: "based://mail/m" }] }];
    },
  });
  const read = async (id: string) => {
    expect(agents.claimRun(id, "local")).toBe(true);
    const result = await backend.briefing!(id, now);
    expect(result).toBeDefined();
    return result!;
  };
  agents.setCheckIn({ enabled: true, everyHours: 1 }, "Europe/Vienna");
  agents.pollBriefing = () => true;
  const check = agents.fireDueSchedule(CHECK_IN_ID)!.id;
  const first = await read(check);
  expect(briefText(first.text)).toContain("Quiet update");
  expect(briefText(first.text)).toContain("Connected calendar availability unknown");
  agents.updateRun(check, { status: "done", quiet: true, briefing: first.silent, lease: null });
  now += hour;
  const second = agents.fireDueSchedule(CHECK_IN_ID)!.id;
  const quiet = await read(second);
  expect(quiet.unchanged).toBe(true);
  expect(quiet.silent.cursors.find(c => c.source === "mail")?.shownMs).toBeUndefined();
  agents.updateRun(second, { status: "done", quiet: true, briefing: quiet.silent, lease: null });
  const manual = async () => {
    now += 1000;
    const run = agents.say("Was hat sich seit gestern geändert?");
    const result = await read(run.id);
    agents.updateRun(run.id, { status: "done", result: "Checked.", briefing: result.receipt, lease: null });
    return briefText(result.text);
  };
  expect(await manual()).toContain("Quiet update");
  expect(await manual()).not.toContain("Quiet update");
  expect(await manual()).not.toMatch(/Revoked content|Test account/);
  expect(await manual()).toContain("Access unavailable");
  expect(reads).toBe(5);
  expect(chats.list()).toHaveLength(0);
});
