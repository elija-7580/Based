// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentStore, causeOf, fromMs, routineRunID, saveQuickCapture, scheduleRunID, ScriptedEngine } from "@based/brain";
import { changeWorkspaceEvent } from "@based/brain/calendar";
import { addRow, appendTranscript, createMeeting, createPage, createTaskTracker, setMeetingStatus } from "@based/core";
import { expect, it, vi } from "vitest";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { auth, startApp } from "./helpers.js";
import { accountInput, ME } from "./mail-helpers.js";

// Same 144 inputs, once below the safety limit and once over it (60 event runs per hour).
it.each([75, 10])("accounts for each input once across replays and restarts, bursts %i minutes apart", async (minutes) => {
  const dir = mkdtempSync(join(tmpdir(), "based-soak-"));
  const transport = new FakeMailTransport();
  const inbox = transport.mailbox(ME);
  const calls: string[] = [];
  const expected: string[] = [];
  const schedules = new Map<string, string>();
  const previous = new Map<string, string>();
  const mailKeys = new Map<string, string>();
  const messageID = (wave: number, i: number) => "<input-" + wave + "-" + i + "@example.org>";
  const input = (event: string, subject: string, suffix = "") => {
    const key = event + ":" + subject + suffix;
    expected.push(routineRunID(schedules.get(event)!, key));
  };
  const batch = 6, rounds = 3, budgetEUR = 0.25;
  let now = Date.UTC(2026, 11, 17, 6);
  const interval = minutes * 60_000;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  const start = () => startApp({
    db: join(dir, "based.sqlite"), scheduleEvery: 3_600_000, nowMillis: () => now,
    mail: { transport, pollMs: 3_600_000 },
    agentEngine: () => ({ runID }) => new ScriptedEngine({
      script: () => { if (!runID) throw new Error("Missing run ID"); calls.push(runID); return [{ text: "Completed " + runID }]; },
    }),
  });
  let app = await start();
  const clocks: string[] = [];
  let timerCount = 0;
  const agents = () => new AgentStore(app.sync.store, () => now);
  const verify = async () => {
    // Only waiting for the runs, not measuring them: on a busy CI machine 48 runs took longer than 5 s (25.12.2026).
    const records = agents();
    const stopped = minutes === 10 ? Math.max(0, expected.length - timerCount - 60) : 0;
    // Auch auf die gestoppten Läufe warten: Der Server schreibt große Mengen in Portionen, sie können nach den fertigen kommen.
    await vi.waitFor(() => {
      const statuses = records.runs().map(r => r.data.status);
      expect(statuses.filter(s => s === "done")).toHaveLength(expected.length - stopped);
      expect(statuses.filter(s => s === "cancelled")).toHaveLength(stopped);
    }, { timeout: 20_000 });
    const runs = records.runs();
    expect(runs.map(r => r.id).sort()).toEqual([...expected].sort());
    expect(runs.filter(r => r.data.loopGuard)).toHaveLength(stopped);
    expect([...calls].sort()).toEqual(runs.filter(r => !r.data.loopGuard).map(r => r.id).sort());
    for (const { id, data } of runs) {
      const cause = causeOf(data)!;
      if (cause.kind === "schedule") expect(id).toBe(scheduleRunID(data.scheduleID!, Number(cause.dueAt)));
      else {
        expect(data.scheduleID).toBe(schedules.get(cause.event!));
        expect(id).toBe(routineRunID(data.scheduleID!, cause.key!));
        if (cause.event === "mail.received") {
          expect(mailKeys.has(cause.subjectID!)).toBe(true);
          expect(cause.key).toBe("mail.received:" + mailKeys.get(cause.subjectID!));
        } else expect(cause.key).toContain(cause.event + ":" + cause.subjectID);
      }
      if (previous.has(id)) expect(data.status).toBe(previous.get(id));
      previous.set(id, data.status);
      if (data.loopGuard) {
        expect(causeOf(data)?.kind).toBe("event");
        expect(data).toMatchObject({ budgetEUR, status: "cancelled", result: expect.stringContaining("60 runs from events") });
      } else expect(data).toMatchObject({ budgetEUR, status: "done", result: "Completed " + id });
    }
  };
  try {
    const account = await app.mail.addAccount(accountInput());
    await vi.waitFor(async () => expect((await app.mail.accounts())[0]?.state).toBe("connected"));
    const initial = agents();
    const created = createTaskTracker(initial.store, { parent: "w" }).databaseID;
    const changed = createTaskTracker(initial.store, { parent: "w" }).databaseID;
    const rows = Array.from({ length: rounds * batch }, () => addRow(initial.store, changed)!);
    for (let i = 0; i < batch; i++) clocks.push(initial.createSchedule("Time " + i, "every " + minutes + "m", "Review", { budgetEUR }).id);
    for (const trigger of [
      { event: "page.created", titleContains: "Soak page" }, { event: "row.created", databaseID: created },
      { event: "row.changed", databaseID: changed }, { event: "call.transcribed" }, { event: "capture.received" },
      { event: "calendar.event", leadMinutes: 15, serverCalendar: true }, { event: "mail.received", fromContains: "anna" },
    ] as const) schedules.set(trigger.event, initial.createSchedule(trigger.event, "", "Review", { budgetEUR, trigger: { kind: "event", ...trigger } }).id);

    for (let wave = 0; wave < rounds; wave++) {
      const store = app.sync.store;
      for (let i = 0; i < batch; i++) {
        await inbox.deliver({ messageId: messageID(wave, i), from: { address: "anna@example.org" }, subject: "Input " + wave + "-" + i, text: "Review", date: now + i });
      }
      await inbox.deliver({ from: { address: "other@example.org" }, subject: "Ignore " + wave, text: "No run" });
      await app.mail.syncAccount(account.id);
      const { threads } = await app.mail.threads();
      for (let i = 0; i < batch; i++) {
        const message = threads.find(t => t.subject === "Input " + wave + "-" + i)!;
        expect(message.messageIds).toHaveLength(1);
        const key = createHash("sha256").update(JSON.stringify([account.id, messageID(wave, i), "anna@example.org"])).digest("hex");
        mailKeys.set(message.messageIds[0]!, key);
        input("mail.received", key);
      }
      await verify();

      const captures = [];
      for (let i = 0; i < batch; i++) {
        const n = wave * batch + i;
        const page = createPage(store, { title: "Soak page " + n });
        const row = addRow(store, created)!;
        store.setText(row, "New " + n);
        store.setText(rows[n]!, "Changed " + n);
        const meeting = createMeeting(store, { parent: "b:" + page, title: "Call " + n });
        setMeetingStatus(store, meeting, "processing");
        appendTranscript(store, meeting, [{ id: "s", s: 0, e: 5, t: "Review " + n }]);
        setMeetingStatus(store, meeting, "done");
        const capture = { id: "watch-" + n, source: "watch" as const, at: now, text: "Idea " + n };
        captures.push(capture);
        const receipt = saveQuickCapture(store, capture);
        const event = changeWorkspaceEvent(store, { kind: "create", fields: {
          title: "Meeting " + n, startMs: now + interval + 10 * 60_000, endMs: now + interval + 30 * 60_000, zone: "UTC", allDay: false,
        } });
        input("page.created", page);
        input("row.created", row);
        input("row.changed", rows[n]!, ":" + store.blocks.get(rows[n]!)!.updatedAt);
        input("call.transcribed", meeting);
        input("capture.received", receipt);
        input("calendar.event", "workspace:" + event, ":" + (now + interval + 10 * 60_000));
      }
      // Shut down before the quiet period ends. Clock and meeting reminders fall due while offline.
      await app.close();
      now += interval;
      for (const id of clocks) expected.push(scheduleRunID(id, fromMs(now)));
      timerCount += clocks.length;
      app = await start();
      for (const capture of captures) saveQuickCapture(app.sync.store, capture);
      await app.mail.syncAccount(account.id);
      await app.scheduler.cycle();
      await verify();
      await app.scheduler.cycle();
      await verify();
    }
    await app.close();
    app = await start();
    await app.scheduler.cycle();
    expect(expected).toHaveLength(8 * rounds * batch);
    await verify();
    const client = new Client({ name: "soak", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp?tools=all"), { requestInit: { headers: auth } }));
    try {
      for (const run of agents().runs()) {
        const reply = await client.callTool({ name: "get_run", arguments: { run_id: run.id } });
        expect(reply.isError).not.toBe(true);
        const text = JSON.stringify(reply.content);
        expect(text).toContain("(id: " + run.id + ")");
        expect(text).toContain("Routine: " + run.data.scheduleID);
        expect(text).toContain(run.data.loopGuard ? "[Cancelled]" : "[Done]");
        expect(text).toContain(run.data.result);
      }
      for (const status of ["Queued", "Running"]) {
        const reply = await client.callTool({ name: "list_runs", arguments: { status } });
        expect(JSON.stringify(reply.content)).toContain("No runs with status " + status);
      }
    } finally { await client.close(); }
  } finally {
    clock.mockRestore();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

it("resumes a queued burst and never replays throttled inputs after the hour changes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-backlog-"));
  let now = Date.UTC(2026, 11, 17, 8);
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  const requests: string[] = [];
  const start = () => startApp({ db: join(dir, "based.sqlite"), scheduleEvery: 3_600_000,
    nowMillis: () => now, agentEngine: () => ({ runID }) => new ScriptedEngine({
      script: () => { if (!runID) throw new Error("Missing run ID"); requests.push(runID); return [{ text: "Reviewed " + runID }]; },
    }) });
  let app = await start();
  try {
    const before = new AgentStore(app.sync.store, () => now);
    const trigger = { kind: "event", event: "mail.received" } as const;
    const rule = before.createSchedule("Review", "", "Review", { trigger: { ...trigger, fromContains: "anna" }, budgetEUR: 0.25 });
    const zero = before.createSchedule("Stop", "", "No budget", { trigger: { ...trigger, fromContains: "ben" }, budgetEUR: 0 });
    const blocked = { account: "work", messageId: "blocked", subject: "Stop", from: { address: "ben@example.org" } };
    const blockedID = routineRunID(zero.id, "mail.received:blocked");
    const message = (n: number) => ({ account: "work", messageId: "mail-" + n, subject: "Review", from: { address: "anna@example.org" } });
    const ids = Array.from({ length: 24 }, (_, i) => routineRunID(rule.id, "mail.received:mail-" + i));
    const blocks = before.store.blocks;
    const scans = [vi.spyOn(blocks, "values"), vi.spyOn(blocks, "entries"), vi.spyOn(blocks, "keys"),
      vi.spyOn(blocks, "forEach"), vi.spyOn(blocks, Symbol.iterator)];
    expect(app.scheduler.mailReceived(blocked)).toBe(1);
    for (let i = 0; i < 23; i++) expect(app.scheduler.mailReceived(message(i))).toBe(1);
    for (const spy of scans) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
    expect(before.runs().filter(r => r.data.status === "queued")).toHaveLength(20);
    expect(requests).toHaveLength(0);
    await app.close();
    expect(requests).toHaveLength(0);
    app = await start();
    const current = new AgentStore(app.sync.store, () => now);
    await vi.waitFor(() => expect(current.runs().filter(r => r.data.status === "done")).toHaveLength(20), { timeout: 5000 });
    expect([...requests].sort()).toEqual(ids.slice(0, 20).sort());
    expect(current.run(blockedID)?.data).toMatchObject({ status: "cancelled", result: "Skipped: routine budget is zero" });
    now += 61 * 60_000;
    expect(app.scheduler.mailReceived(blocked)).toBe(0);
    for (let i = 0; i < 23; i++) expect(app.scheduler.mailReceived(message(i))).toBe(0);
    expect(app.scheduler.mailReceived(message(23))).toBe(1);
    await vi.waitFor(() => expect(current.runs().filter(r => r.data.status === "done")).toHaveLength(21), { timeout: 5000 });
    expect(current.runs().map(r => r.id).sort()).toEqual([...ids, blockedID].sort());
    for (const [i, id] of ids.entries()) {
      const data = current.run(id)!.data;
      if (i >= 20 && i < 23) expect(data).toMatchObject({ status: "cancelled", loopGuard: true, result: expect.stringContaining("20 times") });
      else expect(data).toMatchObject({ status: "done", result: "Reviewed " + id });
    }
    expect([...requests].sort()).toEqual([...ids.slice(0, 20), ids[23]!].sort());
  } finally {
    clock.mockRestore();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 15_000);
