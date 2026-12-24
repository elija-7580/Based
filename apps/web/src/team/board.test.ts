// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { newTask, fromMs, MAIN_AGENT_ID, type AgentSnapshot, type Rec, type RunData } from "@based/brain";
import { describe, expect, it } from "vitest";
import { agentRows } from "./model.js";
import { liveActivity, BOARD_LIMIT, boardColumns, boardStart, canRetry, canStop, columnCount, moveOnBoard, unreadIn, bulkOf } from "./board.js";

const NOW = 1_800_000_000_000;
const min = (n: number) => fromMs(NOW - n * 60_000);
const run = (id: string, patch: Partial<RunData>): Rec<RunData> => ({ id, name: id, createdAt: 0, updatedAt: 0, data: { v: 1, kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: id, startedAt: min(60), usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, costEUR: 0, ...patch } });
const snap = (p: Partial<AgentSnapshot> = {}): AgentSnapshot => ({ tasks: [], runs: [], projects: [], schedules: [], main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } }, spentEUR: 0, ...p });
const agent = (id: string, name: string) => ({ id, name, createdAt: 0, updatedAt: 0, data: { v: 1 as const, kind: "agent" as const, permissions: { mode: "askEdits" as const, rules: "" } } });

describe("Agents → Runs: Board", () => {
  const s = snap({
    agents: [agent("a1", "Researcher")],
    squads: [{ id: "q1", name: "Launch", createdAt: 0, updatedAt: 0, data: { v: 1, leaderID: "a1", memberIDs: [], createdAt: 0 } }],
    runs: [
      run("wait", { status: "needsYou", startedAt: min(5), approval: { callID: "c", name: "send_mail", arguments: {} } }),
      run("run-new", { agentID: "a1", status: "running", startedAt: min(3), instructions: "\nFind three sources\nmore", squadID: "q1" }),
      run("run-old", { status: "running", startedAt: min(30) }),
      run("queued", { status: "queued", startedAt: min(40), dependsOn: ["run-old"] }),
      run("done-old", { status: "done", startedAt: min(200), endedAt: min(180), result: "Old result" }),
      run("done-new", { status: "done", startedAt: min(20), endedAt: min(10), result: "Sent 3 mails.\nDetails …", costEUR: 0.42 }),
      run("failed", { status: "failed", startedAt: min(20), endedAt: min(15), result: "Model refused" }),
      run("stopped", { kind: "main", status: "cancelled", startedAt: min(20), endedAt: min(19) }),
      run("chat", { kind: "chat", status: "running" }),
      run("loop", { status: "cancelled", loopGuard: true }),
    ],
  });
  it("shows approvals, running work and blocked steps separately, excluding finished runs and chat", () => {
    const [review, working, queue] = liveActivity(s, NOW);
    expect(review.items.map((c) => [c.kind === "task" ? c.taskID : c.runID, c.preview])).toEqual([["wait", "Wants to send an email"]]);
    expect(working.items.map((c) => c.kind === "task" ? c.taskID : c.runID)).toEqual(["run-old", "run-new"]);
    expect(queue.items.map((c) => c.state)).toEqual(["Waits for earlier steps"]);
  });
  it("includes app approvals without rendering private tool arguments", () => {
    const app = run("external", { kind: "request", status: "needsYou", approval: { name: "create_page", callID: "c", arguments: { secret: "do not render" } } });
    const [review] = liveActivity(snap({ runs: [app] }), NOW);
    expect(review.items).toMatchObject([{ kind: "request", runID: "external" }]);
    expect(JSON.stringify(review)).not.toContain("do not render");
  });
  it("counts a pending decision once and keeps independent tools and offline requests visible", () => {
    const data = newTask("Plan today", min(10));
    const state = snap({
      tasks: [
        { id: "p", title: "Plan", data: { ...data, state: "proposal", proposal: ["Review changes"] } },
        { id: "q", title: "Check", data: { ...data, state: "question", question: { text: "When?", options: ["Now"] } } },
        { id: "w", title: "Later", data: { ...data, waiting: "offline" } },
        { id: "old", title: "Done", data: { ...data, state: "done" } },
      ],
      runs: [
        run("main", { kind: "main", status: "running", taskID: "p" }),
        run("independent", { status: "queued", taskID: "p", agentID: "other" }),
      ],
    });
    const [review, working, queued] = liveActivity(state, NOW);
    expect(review.items.map((i) => i.preview)).toEqual(["Review changes", "When?"]);
    expect(working.items).toHaveLength(0);
    expect(queued.items.map((i) => i.title)).toEqual(["independent", "Later"]);
    expect(agentRows(state, NOW)[0]).toMatchObject({ presence: "needsYou", open: 3 });
  });
  const cols = boardColumns(s, NOW);
  const ids = (i: number) => cols[i]!.cards.map((c) => c.runID);

  it("vier Spalten nach Zustand, ohne Chats und Schleifenschutz", () => {
    expect(cols.map((c) => c.label)).toEqual(["Needs you", "Working", "Done", "Failed"]);
    expect(ids(0)).toEqual(["wait"]);
    // laufende vor wartenden, jeweils am längsten offen zuerst
    expect(ids(1)).toEqual(["run-old", "run-new", "queued"]);
    // Fertiges neueste zuerst
    expect(ids(2)).toEqual(["done-new", "done-old"]);
    expect(ids(3)).toEqual(["failed", "stopped"]);
  });

  it("Karte: Zustand, Vorschau des letzten Stands, Herkunft, Kosten", () => {
    const by = (id: string) => cols.flatMap((c) => c.cards).find((c) => c.runID === id)!;
    expect(by("wait")).toMatchObject({ state: "Needs you · 5 min", preview: "Wants to send an email", agent: "Main agent" });
    expect(by("run-new")).toMatchObject({ state: "Working · 3 min", preview: "Find three sources", agent: "Researcher", origin: "Squad Launch" });
    expect(by("queued").state).toBe("Waits for earlier steps");
    // Auftrag = Titel: keine doppelte Zeile
    expect(boardColumns(snap({ runs: [run("x", { title: "Plan the week", instructions: "Plan the week." })] }), NOW)[1]!.cards[0]!.preview).toBe("");
    expect(by("done-new")).toMatchObject({ state: "Done · 10 min ago", preview: "Sent 3 mails.", costEUR: 0.42 });
    expect(by("failed")).toMatchObject({ state: "Failed · 15 min ago", preview: "Model refused" });
    expect(by("stopped").state).toBe("Stopped · 19 min ago");
  });

  it("Suche über Titel, Agent und Vorschau; Filter nach Agent", () => {
    expect(boardColumns(s, NOW, { query: "researcher" }).flatMap((c) => c.cards.map((x) => x.runID))).toEqual(["run-new"]);
    expect(boardColumns(s, NOW, { query: "SENT 3" }).flatMap((c) => c.cards.map((x) => x.runID))).toEqual(["done-new"]);
    expect(boardColumns(s, NOW, { agentID: "a1" }).flatMap((c) => c.cards.map((x) => x.runID))).toEqual(["run-new"]);
  });

  it("Fertiges nur die neuesten, die Zahl nennt alle", () => {
    const many = snap({ runs: Array.from({ length: BOARD_LIMIT + 5 }, (_, i) => run(`d${i}`, { status: "done", startedAt: min(i + 1), endedAt: min(i) })) });
    const done = boardColumns(many, NOW)[2]!;
    expect(done.cards).toHaveLength(BOARD_LIMIT);
    expect(done.cards[0]!.runID).toBe("d0");
    expect(columnCount(done)).toBe(`${BOARD_LIMIT} of ${BOARD_LIMIT + 5}`);
    expect(columnCount(cols[0]!)).toBe("1");
  });

  it("ungelesen: Benachrichtigungen zum Lauf oder zu seinem Auftrag, nur „unseen“", () => {
    const note = (id: string, state: "unseen" | "seen", target: { type: string; id: string }) => ({ id, name: id, createdAt: 0, updatedAt: 0, data: { v: 1 as const, kind: "runFinished", state, at: 0, key: "k", title: "t", target } });
    const s2 = snap({
      runs: [run("a", { status: "done" }), run("b", { status: "done", taskID: "t1" }), run("c", { status: "done" })],
      notifications: [note("n1", "unseen", { type: "run", id: "a" }), note("n2", "unseen", { type: "task", id: "t1" }), note("n3", "seen", { type: "run", id: "c" })],
    });
    const done = boardColumns(s2, NOW)[2]!;
    expect(Object.fromEntries(done.cards.map((c) => [c.runID, c.unread]))).toEqual({ a: ["n1"], b: ["n2"], c: [] });
    expect(unreadIn(done)).toBe(2);
  });

  it("Tastatur: H/L überspringen leere Spalten, J/K bleiben am Rand stehen", () => {
    const sizes = [1, 0, 3, 0];
    expect(boardStart(sizes)).toEqual({ col: 0, row: 0 });
    expect(boardStart([0, 0, 0, 0])).toBeUndefined();
    expect(moveOnBoard(sizes, { col: 0, row: 0 }, "l")).toEqual({ col: 2, row: 0 });
    expect(moveOnBoard(sizes, { col: 2, row: 2 }, "h")).toEqual({ col: 0, row: 0 });
    expect(moveOnBoard(sizes, { col: 2, row: 0 }, "ArrowRight")).toEqual({ col: 2, row: 0 });
    expect(moveOnBoard(sizes, { col: 2, row: 2 }, "j")).toEqual({ col: 2, row: 2 });
    expect(moveOnBoard(sizes, { col: 2, row: 1 }, "K")).toEqual({ col: 2, row: 0 });
    expect(moveOnBoard(sizes, { col: 2, row: 1 }, "x")).toBeUndefined();
  });

  it("Retry nur für gescheiterte Läufe, die der Runner startet; Stop für offene", () => {
    expect(canRetry({ status: "failed", kind: "subagent" })).toBe(true);
    expect(canRetry({ status: "cancelled", kind: "schedule" })).toBe(true);
    const unsafe = run("unsafe", { status: "failed", writeAttempt: "send_mail" });
    const safe = run("again", { status: "failed", retryCount: 2 });
    const batch = bulkOf(boardColumns(snap({ runs: [unsafe, safe] }), NOW).flatMap(c => c.cards));
    expect(batch.retry.map(c => [c.runID, c.attempt])).toEqual([["again", 2]]);
    expect(canRetry({ status: "cancelled", kind: "main" })).toBe(false);
    expect(canRetry({ status: "done", kind: "subagent" })).toBe(false);
    expect(canStop({ status: "needsYou" })).toBe(true);
    expect(canStop({ status: "done" })).toBe(false);
  });

  it("Sammelaktionen: was sich neu starten, anhalten, als gelesen markieren lässt", () => {
    const cards = boardColumns(s, NOW).flatMap((c) => c.cards);
    const b = bulkOf(cards);
    expect(b.retry.map((c) => c.runID)).toEqual(["failed"]);
    expect(b.stop.map((c) => c.runID).sort()).toEqual(["queued", "run-new", "run-old", "wait"]);
    expect(b.unread).toEqual([]);
  });
});
