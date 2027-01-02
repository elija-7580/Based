// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { CHECK_IN_ID, CHECK_IN_ROLE, fromMs, MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { objectLink } from "@based/core";
import { expect, it, vi } from "vitest";
import { onOpenLinks } from "../shell/openLinks.js";
import { later, mount, settle } from "../shell/testDom.js";
import { DailyBriefLink } from "./DailyBriefLink.js";
import { TaskContext } from "./TaskContext.js";

const nowMs = +new Date(2026, 11, 31, 12);
function check(result: string, offset: number, quiet = false): AgentSnapshot["runs"][number] {
  const at = fromMs(nowMs + offset);
  return { id: String(at), name: "Check-in", createdAt: at, updatedAt: at, data: {
    v: 1, title: "Check-in", agentID: MAIN_AGENT_ID, kind: "schedule", role: CHECK_IN_ROLE, scheduleID: CHECK_IN_ID,
    usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, costEUR: 0,
    status: "done", startedAt: at, endedAt: at, conversation: "main", result, quiet,
  } };
}

it("opens only the main chat, with the most recent visible update for this day", () => {
  const go = vi.fn();
  const runs = [check("Please **reply** today.", -5000), check("Stale", -9000), check("Quiet", -1000, true),
    check("NOTHING", -500), check("Later", 5000)];
  const view = mount(<DailyBriefLink runs={runs} nowMs={nowMs} onNavigate={go} />);
  try {
    expect(view.text()).toContain("Please reply today.");
    expect(view.text()).not.toMatch(/Stale|Quiet|NOTHING|Later/);
    view.host.querySelector("button")!.click();
    expect(go).toHaveBeenCalledExactlyOnceWith({ name: "chat", id: "main" });
    const manual = check("The review is due.", -1200);
    manual.data.kind = "chat";
    delete manual.data.scheduleID;
    delete manual.data.role;
    manual.data.briefing = { atMs: nowMs - 1200, cursors: [], attention: [] };
    view.render(<DailyBriefLink runs={[...runs, manual]} nowMs={nowMs} onNavigate={go} />);
    expect(view.text()).toContain("The review is due.");
    view.render(<DailyBriefLink runs={runs} nowMs={nowMs + 86_400_000} onNavigate={go} />);
    expect(view.host.innerHTML).toBe("");
  } finally { view.unmount(); }
});

const resolveSource = vi.hoisted(() => vi.fn());
vi.mock("../mail/store.js", () => ({ mailStore: () => ({ resolveSource }) }));

it("opens the original turn and resolved mail thread, with no fallback account if resolution failed", async () => {
  const open = vi.fn();
  const off = onOpenLinks(open);
  const view = mount(<TaskContext priority={{ reason: "Due today", next: "Finish the task", rank: 0, sources: [
    { kind: "mail", id: "mail:opaque", atMs: nowMs - 1000 },
    { kind: "chat", turn: true, id: "turn", atMs: nowMs, label: "Deadline: 2026-12-30 → 2026-12-31" },
  ] }} />);
  try {
    expect(view.text()).toContain("Deadline: 2026-12-30 → 2026-12-31");
    expect(view.text()).not.toContain("opaque");
    const [mail, chat] = view.host.querySelectorAll("button");
    chat!.click();
    expect(open).toHaveBeenLastCalledWith(objectLink({ type: "run", id: "turn" }));
    resolveSource.mockResolvedValueOnce("verified").mockRejectedValueOnce(new Error("unavailable"));
    mail!.click();
    await settle();
    expect(resolveSource).toHaveBeenCalledWith("mail:opaque");
    expect(open).toHaveBeenLastCalledWith(objectLink({ type: "mail", id: "verified" }));
    mail!.click();
    await settle();
    expect(open).toHaveBeenCalledTimes(2);
    expect(view.text()).toContain("original mail account");
    const pending = later<string>();
    resolveSource.mockReturnValueOnce(pending.promise);
    mail!.click();
    await settle();
    chat!.click();
    pending.resolve("late");
    await settle();
    expect(open).toHaveBeenCalledTimes(3);
    expect(open).toHaveBeenLastCalledWith(objectLink({ type: "run", id: "turn" }));
  } finally { off(); view.unmount(); }
});

it("shows a late message once, opens the local source and drops withdrawn previews", async () => {
  const { connect, disconnect, receive } = await import("../messenger/session.js");
  const chat = { id: "c", accountID: "work", title: "Sam", type: "single" };
  const page = { at: nowMs, cursor: null, messages: [{ id: "a", chatID: "c", accountID: "work", senderID: "sam",
    timestamp: new Date(nowMs - 86400000).toISOString(), isSender: false, text: "Moved to Monday" }] };
  connect("Test Mac", [{ accountID: "work", user: { id: "me" } }]);
  receive(chat, page, false);
  const go = vi.fn();
  const view = mount(<DailyBriefLink runs={[]} nowMs={nowMs} onNavigate={go} />);
  try {
    expect(view.text()).toContain("Moved to Monday");
    view.host.querySelector("button")!.click();
    expect(go).toHaveBeenCalledExactlyOnceWith({ name: "notifications" });
    receive(chat, page, false);
    await settle();
    expect(view.text()).not.toContain("Moved to Monday");
    receive(chat, { ...page, messages: [{ ...page.messages[0]!, text: "Moved to Tuesday" }] }, false);
    await settle();
    expect(view.text()).toContain("Moved to Tuesday");
    disconnect();
    await settle();
    expect(view.text()).not.toContain("Moved to Tuesday");
  } finally { view.unmount(); disconnect(); }
});

it("bundles the moved date of a linked task and still opens every single message behind it", async () => {
  const { connect, disconnect, receive, snapshot, updateThread } = await import("../messenger/session.js");
  const chat = { id: "c", accountID: "work", title: "Sam", type: "single" };
  const message = (id: string, minutes: number, isSender: boolean, text: string) => ({ id, chatID: "c", accountID: "work", text, isSender,
    senderID: isSender ? "me" : "sam", timestamp: new Date(nowMs - minutes * 60_000).toISOString() });
  connect("Test Mac", [{ accountID: "work", user: { id: "me" } }]);
  receive(chat, { at: nowMs, cursor: null, messages: [message("b", 10, true, "Ja, passt"), message("a", 20, false, "Die Lieferung kommt Montag statt Freitag.")] }, false);
  updateThread(snapshot()!.threads[0]!, { notes: new Map([["a", { task: "t" }]]) });
  const task = { id: "t", title: "Lieferung bis Freitag prüfen", data: { state: "open" } } as AgentSnapshot["tasks"][number];
  const go = vi.fn();
  const view = mount(<DailyBriefLink runs={[]} tasks={[task]} nowMs={nowMs} onNavigate={go} />);
  try {
    expect(view.text()).toContain("Freitag → Montag, you confirmed");
    expect(view.text()).not.toContain("Ja, passt");
    view.press("Show 2 sources · " + task.title);
    const answer = [...view.host.querySelectorAll("button")].filter(b => b.textContent?.includes("Ja, passt"));
    expect(answer).toHaveLength(1);
    answer[0]!.click();
    expect(snapshot()?.target?.id).toBe("b");
    expect(go).toHaveBeenCalledExactlyOnceWith({ name: "notifications" });
  } finally { view.unmount(); disconnect(); }
});
