// BSD-162/197/133: Zeitbogen (Lage aus Zeit, Kollisionen, Ring-Belegung, Zeitmarken) und Abbildung der Records auf
// die Startseite (Auftragskarte in ihren Zuständen, welcher Auftrag am Composer steht, Bogen-Buckets, Kosten,
// Begrüßungssatz, Agent-/Projekt-Detail).
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it, vi } from "vitest";
import { AgentStore, fromMs, MAIN_AGENT_ID, type AgentSnapshot, type Rec, type RunData, type ScheduleData, type TaskData, type TaskView } from "../src/index.js";
import { createDatabase, keysBetween, pv, setValue } from "@based/core";
import { CRM_BLOCK_ID } from "../src/crm/customers.js";
import {
  finishedSince, homeList, agentDetail, doneValue, dueItems, dueState, groupByProject, showCost, arcGeometry, arcStageHeight, fitArcWidth, arcPath, arcPoint, arcTicks, composerTask, costLine, frameStart, greetingSentence, homeModel, overlaps, placeSide,
  projectDetail, ringLayout, taskCard, timeToT, visibleTicks, type HomeModel, BRIEF_DAYS, briefChartLabel, briefLabel, briefWindow, dayStart, morningBrief,
} from "../src/home/index.js";

const NOW = new Date(2026, 10, 10, 18, 0).getTime();
const min = 60_000, hour = 60 * min;
const sw = (ms: number) => fromMs(ms);

function task(id: string, patch: Partial<TaskData> & { at?: number } = {}): TaskView {
  const at = sw(patch.at ?? NOW - 10 * min);
  const { at: _a, ...rest } = patch;
  return { id, title: rest.input ?? id, data: { v: 1, state: "received", input: id, createdAt: at, updatedAt: at, attempts: 0, log: [{ at, text: "Received" }], ...rest } };
}

function run(id: string, patch: Partial<RunData> & { startMs?: number; endMs?: number } = {}): Rec<RunData> {
  const { startMs = NOW - 20 * min, endMs, ...rest } = patch;
  const data: RunData = { v: 1, kind: "subagent", status: "running", agentID: MAIN_AGENT_ID, title: id, startedAt: sw(startMs), usage: { inputTokens: 100, outputTokens: 20, costUSD: 0 }, costEUR: 0, ...rest };
  if (endMs !== undefined) data.endedAt = sw(endMs);
  return { id, name: data.title, data, createdAt: data.startedAt, updatedAt: data.startedAt };
}

function schedule(id: string, nextMs: number, when = "daily 06:30"): Rec<ScheduleData> {
  return { id, name: id, data: { v: 1, when, prompt: id, agentID: MAIN_AGENT_ID, enabled: true, nextAt: sw(nextMs) }, createdAt: 0, updatedAt: 0 };
}

function snap(p: Partial<AgentSnapshot> = {}): AgentSnapshot {
  return { tasks: [], runs: [], projects: [], schedules: [], main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } }, spentEUR: 0, ...p };
}

const CARD = { w: 220, h: 72 }, APEX = { w: 300, h: 128 }, RING = { w: 200, h: 80 };

describe("Zeitbogen: Geometrie", () => {
  const g = arcGeometry(CARD, APEX, RING);

  it("Zeit → Lage: Enden des Zeitrahmens, now oben", () => {
    expect(timeToT(NOW, NOW, "today")).toBe(0.5);
    expect(timeToT(NOW - 6 * hour, NOW, "today")).toBe(0);
    expect(timeToT(NOW + 6 * hour, NOW, "today")).toBe(1);
    expect(timeToT(NOW - 6 * hour, NOW, "week")).toBeGreaterThan(0.4);
    const top = arcPoint(g, 0.5);
    expect(top.x).toBeCloseTo(g.cx);
    expect(top.y).toBeCloseTo(g.cy - g.r);
    expect(arcPoint(g, 0).y).toBeCloseTo(g.cy);
    expect(arcPoint(g, 0).x).toBeLessThan(arcPoint(g, 1).x);
  });

  it("Bogen passt in die Breite; innerer Ring liegt unter der Scheitel-Karte", () => {
    expect(g.cx - g.r - CARD.w / 2).toBeGreaterThanOrEqual(0);
    expect(g.cy - g.r - APEX.h / 2).toBeGreaterThanOrEqual(0);
    const apex = { x: g.cx, y: g.cy - g.r, ...APEX };
    const ringTop = { ...arcPoint(g, 0.5, g.innerR), ...RING };
    expect(overlaps(apex, ringTop)).toBe(false);
    expect(arcPath(g)).toMatch(/^M [\d.]+ [\d.]+ A /);
  });

  it("Karten einer Seite überdecken sich nie, bleiben in Zeitfolge, Überlauf wird gezählt", () => {
    const apex = { x: g.cx, y: g.cy - g.r, ...APEX };
    // zehn Karten im Abstand von 5 Minuten: drängen sich vor dem Scheitel
    const items = Array.from({ length: 10 }, (_, i) => ({ id: "d" + i, t: timeToT(NOW - (i + 1) * 5 * min, NOW, "today") }));
    const r = placeSide(items, "done", g, CARD, [apex]);
    expect(r.placed.length).toBeGreaterThan(1);
    expect(r.placed.length + r.overflow.length).toBe(10);
    for (const a of r.placed) {
      expect(overlaps(a.box, apex)).toBe(false);
      expect(a.t).toBeLessThan(0.5);
      for (const b of r.placed) if (a !== b) expect(overlaps(a.box, b.box)).toBe(false);
    }
    // Reihenfolge: neuere näher am Scheitel
    const ts = r.placed.map((p) => p.t);
    expect([...ts].sort((a, b) => b - a)).toEqual(ts);
    // außerhalb des Zeitrahmens → Überlauf
    const far = placeSide([{ id: "old", t: -0.2 }], "done", g, CARD);
    expect(far.overflow).toEqual(["old"]);
  });

  it("Geplantes liegt rechts", () => {
    const r = placeSide([{ id: "p", t: timeToT(NOW + 3 * hour, NOW, "today") }], "planned", g, CARD);
    expect(r.placed[0]!.box.x).toBeGreaterThan(g.cx);
  });

  it("innerer Ring: eine Karte oben, mehrere verteilt, zu viele → Überlauf", () => {
    const one = ringLayout(["a"], g, RING);
    expect(one.placed[0]!.box.x).toBeCloseTo(g.cx);
    const three = ringLayout(["a", "b", "c"], g, RING);
    expect(three.placed.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(three.placed[0]!.box.x).toBeLessThan(three.placed[2]!.box.x);
    const many = ringLayout(Array.from({ length: 12 }, (_, i) => "r" + i), g, RING);
    expect(many.placed.length).toBeLessThan(12);
    // Scheitel belegt: die eine Karte weicht seitlich aus statt zu verschwinden
    const top = ringLayout(["a"], g, RING, [{ ...arcPoint(g, 0.5, g.innerR), w: 40, h: 40 }]);
    expect(top.placed).toHaveLength(1);
    expect(top.placed[0]!.t).toBeLessThan(0.5);
    expect(many.placed.length + many.overflow.length).toBe(12);
    for (const a of many.placed) for (const b of many.placed) if (a !== b) expect(overlaps(a.box, b.box, 8)).toBe(false);
  });

  it("Zeitmarken: −6 h … now … +6 h; verdeckte fallen weg", () => {
    const ticks = arcTicks(g, "today");
    expect(ticks.map((t) => t.label)).toEqual(["−6 h", "−3 h", "now", "+3 h", "+6 h"]);
    expect(arcTicks(g, "week").map((t) => t.label)[0]).toBe("−3.5 d");
    const nowTick = ticks.find((t) => t.now)!;
    expect(visibleTicks(ticks, [{ x: nowTick.at.x, y: nowTick.at.y, w: 100, h: 40 }]).some((t) => t.now)).toBe(false);
  });
});

describe("Auftragskarte: Zustände", () => {
  it("received mit Wartegrund, understanding, question, proposal über Budget", () => {
    expect(taskCard(task("a", { waiting: "offline" }), []).head).toBe("Saved · waiting: offline");
    expect(taskCard(task("a", { state: "understanding" }), []).phase).toBe("understanding");
    const q = taskCard(task("q", { state: "question", question: { text: "Which project?", options: ["Publit", "Based", "New project"] } }), []);
    expect(q.phase).toBe("question");
    expect(q.question?.options).toEqual(["Publit", "Based", "New project"]);
    const p = taskCard(task("p", {
      state: "proposal", proposal: ["≈ 0.40 € is above the 0.20 € limit per task"],
      plan: { summary: "", actions: [{ id: "a1", type: "spawn_agent", title: "Research", instructions: "x", estimateEUR: 0.4, reason: "", confidence: 0.8 }] }, decisions: { a1: "propose" },
    }), []);
    expect(p.phase).toBe("proposal");
    expect(p.aboutBudget).toBe(true);
    expect(p.canConfirm).toBe(true);
    expect(p.plan[0]).toMatchObject({ needsOK: true, blocked: false });
    const blocked = taskCard(task("b", { state: "proposal", proposal: ["blocked by rule"], plan: { summary: "", actions: [{ id: "a1", type: "schedule", title: "x", when: "daily 07:30", reason: "", confidence: 1 }] }, decisions: { a1: "deny" } }), []);
    expect(blocked.canConfirm).toBe(false);
    expect(blocked.aboutBudget).toBe(false);
  });

  it("erledigt mit Undo und Seite, reine Frage, an Agenten übergeben, Fallback", () => {
    const done = taskCard(task("d", {
      state: "done", result: "Page “Tea”", undo: [{ key: "block:x", before: null, after: "1" }],
      plan: { summary: "", actions: [{ id: "a1", type: "create_page", title: "Tea", reason: "", confidence: 1 }] }, targets: { a1: "page-1" }, applied: ["a1"],
    }), []);
    expect(done).toMatchObject({ phase: "done", canUndo: true, pageID: "page-1", flight: "done" });
    const ans = taskCard(task("q", { state: "done", answer: "Lisbon", result: "Answered", plan: { summary: "", actions: [{ id: "a1", type: "answer", text: "Lisbon", reason: "", confidence: 1 }] } }), []);
    expect(ans.phase).toBe("answered");
    expect(ans.answer).toBe("Lisbon");
    const handed = taskCard(task("h", { state: "done", plan: { summary: "", actions: [{ id: "a1", type: "spawn_agent", title: "R", instructions: "x", reason: "", confidence: 1 }] } }), [run("r1", { taskID: "h" })]);
    expect(handed).toMatchObject({ phase: "handedOff", runID: "r1", flight: "ring" });
    const sched = taskCard(task("s", { state: "done", plan: { summary: "", actions: [{ id: "a1", type: "schedule", title: "Water", when: "daily 07:30", reason: "", confidence: 1 }] } }), []);
    expect(sched.flight).toBe("planned");
    expect(taskCard(task("f", { state: "filed", result: "Filed as a note in Inbox" }), []).phase).toBe("fallback");
    expect(taskCard(task("f", { state: "failed", error: "boom" }), []).error).toBe("boom");
  });

  it("plan_graph: Vorschlag zeigt Schritte nach Wellen mit Rolle und Vorgängern; nach Go übergeben", () => {
    const action = { id: "a1", type: "plan_graph" as const, title: "Launch", reason: "", confidence: 0.8, estimateEUR: 1.6, nodes: [
      { id: "a", title: "Landing page", role: "implementer" as const }, { id: "b", title: "Press kit", role: "implementer" as const, agent: "Writer" },
      { id: "c", title: "Review", role: "reviewer" as const, depends_on: ["a", "b"] },
    ] };
    const p = taskCard(task("g", { state: "proposal", proposal: ["Plan “Launch” starts 3 agents after your OK"], plan: { summary: "", actions: [action] }, decisions: { a1: "propose" } }), []);
    expect(p).toMatchObject({ phase: "proposal", canConfirm: true, aboutBudget: false });
    expect(p.plan[0]!.label).toBe("Plan “Launch” · 3 steps in 2 waves · up to 1.60 €");
    expect(p.plan[0]!.graph).toEqual([
      { wave: 1, steps: [{ id: "a", title: "Landing page", role: "implementer", after: [] }, { id: "b", title: "Press kit", role: "implementer", agent: "Writer", after: [] }] },
      { wave: 2, steps: [{ id: "c", title: "Review", role: "reviewer", after: ["Landing page", "Press kit"] }] },
    ]);
    const handed = taskCard(task("g", { state: "done", plan: { summary: "", actions: [action] }, applied: ["a1"] }), [run("r1", { taskID: "g" })]);
    expect(handed).toMatchObject({ phase: "handedOff", runID: "r1", flight: "ring" });
  });

  it("Composer-Karte: neuester offener Auftrag; Erledigtes bleibt kurz (Undo), dann fliegt es; weggelegt nie", () => {
    const busy = task("new", { state: "understanding", at: NOW - min });
    expect(composerTask([task("old", { state: "done", at: NOW - hour }), busy], [], NOW, new Set()).id).toBe("new");
    const justDone = task("d", { state: "done", at: NOW - 2000 });
    const c = composerTask([justDone], [], NOW, new Set());
    expect(c.id).toBe("d");
    expect(c.until).toBe(NOW - 2000 + 8000);
    expect(composerTask([justDone], [], NOW + 9000, new Set()).id).toBeUndefined();
    expect(composerTask([busy], [], NOW, new Set(["new"])).id).toBeUndefined();
    const handed = task("h", { state: "done", at: NOW - 1000, plan: { summary: "", actions: [{ id: "a1", type: "spawn_agent", title: "R", instructions: "x", reason: "", confidence: 1 }] } });
    expect(composerTask([handed], [run("r", { taskID: "h" })], NOW, new Set()).id).toBeUndefined();
    expect(composerTask([], [], NOW, new Set())).toEqual({});
  });

  it("Composer-Karte: Aufträge von außen (GitHub, MCP) stehen nicht am Composer, sondern zählen unter „Needs you“", () => {
    const question = { text: "Plan a response?", options: ["Plan a response", "File as note"] };
    const issue12 = task("gh12", { state: "question", source: "GitHub", question, at: NOW - 2 * min });
    const issue13 = task("gh13", { state: "question", source: "GitHub", question, at: NOW - min });
    const mcp = task("mcp", { state: "question", source: "mcp", question, at: NOW - 1000 });
    expect(composerTask([issue12, issue13, mcp], [], NOW, new Set())).toEqual({});
    // der eigene Auftrag bleibt am Composer, auch wenn danach ein Issue hereinkommt
    const own = task("own", { state: "understanding", source: "composer", at: NOW - 3 * min });
    const c = composerTask([own, issue12, issue13], [], NOW, new Set());
    expect(c.id).toBe("own");
    const m = homeModel({ snapshot: snap({ tasks: [own, issue12, issue13] }), approvals: [], nowMs: NOW, frame: "today", ...(c.id ? { composerID: c.id } : {}) });
    expect(m.needsYou.map((n) => n.id).sort()).toEqual(["task:gh12", "task:gh13"]);
    // Titel der Anfrage ist das Issue, nicht die Anweisung an das Planungsmodell
    const gh = task("gh", { state: "question", source: "GitHub", question, input: "Review this GitHub issue and propose a response.\n{\"url\":\"x\"}",
      githubIssue: { repo: "publit/app", number: 12, title: "Departures board shows wrong platform", state: "open", updatedAt: 0, receivedAt: 0 } });
    expect(taskCard(gh, []).input).toBe("publit/app #12 · Departures board shows wrong platform");
    expect(taskCard(own, []).input).toBe("own");
  });
});

describe("Startseite: Bogen, Kopf, Begrüßung", () => {
  it("frischer Workspace ist leer und sagt es ehrlich", () => {
    const m = homeModel({ snapshot: snap(), approvals: [], nowMs: NOW, frame: "today" });
    expect(m.empty).toBe(true);
    expect(greetingSentence(m, NOW)[0]!.text).toMatch(/Nothing is running yet/);
    expect(costLine(m, "today")).toBe("today 0.00 €");
  });

  it("Buckets: erledigt links (ohne Composer-Karte, Läufe statt ihres Auftrags), Needs you, Ring, geplant, Überlauf", () => {
    const s = snap({
      tasks: [
        task("page", { state: "done", at: NOW - hour, result: "Page", plan: { summary: "", actions: [{ id: "a1", type: "create_page", title: "Tea", reason: "", confidence: 1 }] }, targets: { a1: "p1" } }),
        task("composer", { state: "understanding", at: NOW - min }),
        task("ask", { state: "question", question: { text: "Which project?", options: ["A", "B"] } }),
        task("spawn", { state: "done", at: NOW - 30 * min }),
        task("ancient", { state: "done", at: NOW - 30 * hour }),
        task("undone", { state: "undone", at: NOW - hour }),
      ],
      runs: [
        run("main-composer", { kind: "main", taskID: "composer" }),
        run("main-other", { kind: "main", taskID: "other", startMs: NOW - 2 * min }),
        run("research", { taskID: "spawn", startMs: NOW - 25 * min, costEUR: 0.12, budgetEUR: 0.4 }),
        run("finished", { taskID: "spawn", status: "done", startMs: NOW - 3 * hour, endMs: NOW - 2 * hour, result: "Found 3", costEUR: 0.3 }),
        run("waiting", { status: "needsYou" }),
        run("chat", { kind: "chat", costEUR: 1 }),
      ],
      schedules: [schedule("brief", NOW + 2 * hour), schedule("weekly", NOW + 3 * 24 * hour)],
    });
    const m = homeModel({ snapshot: s, approvals: [{ runID: "waiting", callID: "c1", name: "create_page" }], active: ["waiting"], nowMs: NOW, frame: "today", composerID: "composer" });
    expect(m.empty).toBe(false);
    expect(m.done.map((c) => c.id)).toEqual(["task:page", "run:finished"]);
    expect(m.done[0]!.pageID).toBe("p1");
    expect(m.earlier).toBe(1);
    // BSD-278: „waiting“ steht oben als Needs you und nicht zusätzlich im Ring
    expect(m.running.map((r) => r.runID)).toEqual(["research", "main-other"]);
    expect(m.running[0]!.share).toBeCloseTo(0.3);
    expect(m.needsYou.map((n) => n.kind)).toEqual(["approval", "task"]);
    expect(m.planned.map((c) => c.title)).toEqual(["brief"]);
    expect(m.later).toBe(1);
    expect(m.costEUR).toBeCloseTo(1.42);
    expect(costLine(m, "today")).toBe("today 1.42 €");
    // Woche: das Geplante in 3 Tagen ist drin
    expect(homeModel({ snapshot: s, approvals: [], nowMs: NOW, frame: "week" }).planned).toHaveLength(2);
  });

  it("verwaiste Freigabe nach Neuladen: Lauf wartet, keine Anfrage im Speicher → eigener Needs-you-Eintrag", () => {
    const m = homeModel({ snapshot: snap({ runs: [run("w", { status: "needsYou" })] }), approvals: [], active: [], nowMs: NOW, frame: "today" });
    expect(m.needsYou).toEqual([{ kind: "stale", id: "stale:w", runID: "w", title: "w" }]);
  });

  it("ein Lauf, der nicht mehr fragen kann, nennt seine Bitte in Worten wie der Eingang", () => {
    const approval = { callID: "c", name: "trash_page", arguments: { id: "p" } };
    const m = homeModel({ snapshot: snap({ runs: [run("w", { status: "needsYou", approval } as never), run("x", { status: "needsYou" })] }), approvals: [], active: [], nowMs: NOW, frame: "today" });
    const contexts = homeList({ model: m, nowMs: NOW }).items.map((i) => i.context);
    expect(contexts).toEqual(["Wants to move a page to the Trash", "Closed before you answered"]);
  });

  it("eine Idee, die auf ihr Transkript wartet, braucht niemanden: kein Needs-you-Eintrag", () => {
    const idea = run("i", { status: "needsYou", captureIdea: { receiptID: "r", sourceID: "s" } });
    const m = homeModel({ snapshot: snap({ runs: [idea, run("w", { status: "needsYou" })] }), approvals: [], active: [], nowMs: NOW, frame: "today" });
    expect(m.needsYou.map((n) => n.id)).toEqual(["stale:w"]);
  });

  it("Abo-Anteil nur, wenn eingetragen", () => {
    const m = homeModel({ snapshot: snap({ main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" }, subscription: { name: "Claude", share: 0.06 } } }), approvals: [], nowMs: NOW, frame: "month" });
    expect(costLine(m, "month")).toBe("this month 0.00 € · 6% Claude");
  });

  it("Begrüßung: fertige Seite mit Marker, laufende Agenten, Needs you, nächster Termin", () => {
    const m: HomeModel = {
      done: [{ id: "task:a", kind: "task", title: "Tea", atMs: NOW - hour, state: "done", pageID: "p1" }, { id: "task:b", kind: "task", title: "B", atMs: NOW - 2 * hour, state: "done" }],
      planned: [{ id: "schedule:s", kind: "schedule", title: "Daily brief", atMs: new Date(2026, 10, 10, 23, 0).getTime(), state: "planned" }],
      running: [{ id: "run:r", runID: "r", title: "R", kind: "subagent", status: "running", startedMs: NOW, costEUR: 0 }],
      needsYou: [{ kind: "stale", id: "x", runID: "x", title: "x" }], earlier: 0, later: 0, costEUR: 0, empty: false,
    };
    const seg = greetingSentence(m, NOW, (id) => (id === "p1" ? "Green tea" : undefined));
    expect(seg.map((s) => s.text).join("")).toBe("Based finished Green tea and 1 more task; 1 agent is working; one thing needs you; next up at 23:00: Daily brief.");
    expect(seg.find((s) => s.marker)).toMatchObject({ text: "Green tea", pageID: "p1" });
    expect(greetingSentence({ ...m, done: [], planned: [], running: [], needsYou: [] }, NOW).map((s) => s.text).join("")).toMatch(/quiet day/);
  });

  it("Zeitrahmen-Beginn: heute 0:00, Montag, Monatsanfang", () => {
    expect(new Date(frameStart("today", NOW)).getHours()).toBe(0);
    expect(new Date(frameStart("week", NOW)).getDay()).toBe(1);
    expect(new Date(frameStart("month", NOW)).getDate()).toBe(1);
  });
});

describe("Detailseiten", () => {
  it("Agent-Detail: Kennzahlen, Baum, Ziel, Protokoll, Timeline mit Jetzt-Linie", () => {
    const t = task("t", { state: "done", at: NOW - 30 * min, projectID: "proj", log: [{ at: sw(NOW - 30 * min), text: "Received" }, { at: sw(NOW - 29 * min), text: "Done: Started agent" }] });
    const s = snap({
      tasks: [t],
      projects: [{ id: "proj", name: "Publit", data: { v: 1, status: "active", createdAt: 0, budgetEUR: 20 }, createdAt: 0, updatedAt: 0 }],
      runs: [
        run("main", { kind: "main", taskID: "t", status: "done", startMs: NOW - 30 * min, endMs: NOW - 29 * min }),
        run("r", { taskID: "t", projectID: "proj", startMs: NOW - 28 * min, costEUR: 0.12, budgetEUR: 0.4, model: "Sonnet" }),
        run("child", { parentID: "r", startMs: NOW - 10 * min }),
      ],
    });
    s.tasks[0]!.data.runID = "main";
    const d = agentDetail("r", s, NOW)!;
    expect(d.title).toBe("r");
    expect(d.kindLabel).toBe("Agent");
    expect(d.project?.name).toBe("Publit");
    expect(d.metrics.map((m) => m.label)).toEqual(["Runtime", "Cost", "Tokens"]);
    expect(d.metrics[0]!.value).toBe("28m 00s");
    expect(d.metrics[1]).toMatchObject({ value: "0.12 €", sub: "of 0.40 € for this run" });
    // Die Kostengrundlage steht neben der Grenze; ohne beides bleibt die Zeile leer.
    s.runs.push(run("guess", { costEUR: 0.1, budgetEUR: 0.4, usage: { inputTokens: 1, outputTokens: 1, costUSD: 0.1, costBasis: "unknown" } }),
      run("local", { usage: { inputTokens: 1, outputTokens: 1, costUSD: 0, costBasis: "local" } }));
    const costSub = (id: string) => agentDetail(id, s, NOW)!.metrics[1]!.sub;
    expect(["guess", "local", "child"].map(costSub)).toEqual(["of 0.40 € for this run · API price unknown", "Local", undefined]);
    expect(d.tree.map((n) => [n.label, n.depth])).toEqual([["Main agent", 0], ["r", 1], ["child", 2]]);
    expect(d.lands).toEqual([{ label: "Project Publit", projectID: "proj" }]);
    expect(d.live.map((l) => l.verb)).toEqual(["Received", "Done", "Started"]);
    // Das Ergebnis steht auf der Seite des Laufs; das Protokoll wiederholt es nicht und zeigt kein Markdown (25.12.2026)
    s.runs.push(run("md", { status: "done", startMs: NOW - 5 * min, endMs: NOW - 4 * min, instructions: "## Venue\n\nFind a **venue**", result: "**What I checked:**\n- **Mail:** nothing" }));
    expect(agentDetail("md", s, NOW)!.live.map((l) => [l.verb, l.text])).toEqual([["Started", "Find a venue"], ["Done", "after 1m 00s"]]);
    expect(d.timeline.lanes.map((l) => l.label)).toEqual(["Main agent", "r", "child"]);
    expect(d.timeline.now).toBeGreaterThan(80);
    expect(d.timeline.now).toBeLessThanOrEqual(100);
    for (const l of d.timeline.lanes) for (const b of l.bars) expect(b.left + b.width).toBeLessThanOrEqual(100.01);
    expect(d.timeline.lanes[1]!.bars[0]!.kind).toBe("running");
    expect(agentDetail("missing", s, NOW)).toBeUndefined();
  });

  it("Projekt-Detail: Kennzahlen, gelandete Aufträge, Updates, als Nächstes, Timeline 2 Wochen zurück", () => {
    const s = snap({
      projects: [{ id: "p", name: "Based", data: { v: 1, status: "active", createdAt: 0 }, createdAt: 0, updatedAt: 0 }],
      tasks: [task("note", { state: "done", projectID: "p", at: NOW - hour, plan: { summary: "", actions: [{ id: "a", type: "file_to_project", note: "idea", projectID: "p", reason: "", confidence: 1 }] }, result: "Filed into Based" })],
      runs: [run("live", { projectID: "p" }), run("old", { projectID: "p", status: "done", startMs: NOW - 2 * 24 * hour, endMs: NOW - 47 * hour, result: "ok", costEUR: 0.5 })],
      schedules: [{ ...schedule("weekly", NOW + 24 * hour, "weekly mon 09:00"), data: { ...schedule("weekly", NOW + 24 * hour).data, projectID: "p" } }],
    });
    const d = projectDetail("p", s, NOW)!;
    expect(d.metrics.map((m) => `${m.label}=${m.value}`)).toEqual(["Running=1", "Done this week=2", "Planned=1", "Budget November=0.50 €"]);
    expect(d.landed[0]).toMatchObject({ taskID: "note", target: "Filed into Based" });
    expect(d.updates.map((u) => u.id)).toEqual(["task:note", "run:old"]);
    expect(d.upNext.map((x) => x.id)).toEqual(["weekly"]);
    expect(d.timeline.lanes.map((l) => l.label)).toEqual(["Main agent", "live", "old", "weekly"]);
    expect(d.timeline.lanes[0]!.bars[0]!.dot).toBe(true);
    expect(d.timeline.now).toBeCloseTo((14 * 24 + 18) / (22 * 24) * 100, 0);
    expect(projectDetail("nope", s, NOW)).toBeUndefined();
  });

  it("passt zu echten Records aus dem AgentStore", () => {
    let t = fromMs(NOW);
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
    const agents = new AgentStore(store, () => NOW);
    const created = agents.createTask("Buy milk tomorrow");
    agents.apply(created.id, { type: "understand" });
    const s = agents.snapshot();
    const m = homeModel({ snapshot: s, approvals: [], nowMs: NOW, frame: "today", composerID: created.id });
    expect(m.empty).toBe(false);
    expect(m.running).toHaveLength(0);
    expect(composerTask(s.tasks, s.runs, NOW, new Set()).id).toBe(created.id);
    expect(taskCard(s.tasks[0]!, s.runs).phase).toBe("understanding");
    const m2 = homeModel({ snapshot: s, approvals: [], nowMs: NOW, frame: "today" });
    expect(m2.running.map((r) => r.kind)).toEqual(["main"]);
  });
});

describe("BSD-278: Startseite – Ring ohne Doppelkarte, fällige Aufgaben, Erledigtes nach Projekt, Kosten", () => {
  it("Hauptagent eines Auftrags mit Rückfrage und Lauf mit Freigabe stehen nur oben, nicht im Ring", () => {
    const s = snap({
      tasks: [task("ask", { state: "question", question: { text: "Which?", options: ["A"] } })],
      runs: [run("main-ask", { kind: "main", taskID: "ask" }), run("sub", { status: "needsYou" }), run("free")],
    });
    const m = homeModel({ snapshot: s, approvals: [{ runID: "sub", callID: "c", name: "create_page" }], active: ["sub"], nowMs: NOW, frame: "today" });
    expect(m.needsYou.map((n) => n.id)).toEqual(["approval:sub:c", "task:ask"]);
    expect(m.running.map((r) => r.runID)).toEqual(["free"]);
  });

  it("Erledigtes desselben Projekts wird ab zwei Karten gebündelt, neueste zuerst; Einzelne bleiben", () => {
    const s = snap({
      projects: [{ id: "pub", name: "Publit", data: { v: 1 } as never, createdAt: 0, updatedAt: 0 }],
      tasks: [
        task("a", { state: "done", at: NOW - hour, projectID: "pub" }),
        task("b", { state: "done", at: NOW - 2 * hour, projectID: "pub" }),
        task("c", { state: "failed", at: NOW - 3 * hour, projectID: "pub" }),
        task("solo", { state: "done", at: NOW - 30 * min }),
      ],
    });
    const m = homeModel({ snapshot: s, approvals: [], nowMs: NOW, frame: "today" });
    expect(m.done.map((c) => c.id)).toEqual(["task:solo", "group:pub"]);
    const g = m.done[1]!;
    expect(g).toMatchObject({ kind: "group", title: "Publit · 2 done", atMs: NOW - hour, detail: "1 not done", projectID: "pub" });
    expect(g.items!.map((c) => c.id)).toEqual(["task:a", "task:b", "task:c"]);
    // Begrüßung zählt die Einzelnen in der Gruppe
    expect(greetingSentence(m, NOW).map((x) => x.text).join("")).toContain("Based finished 3 tasks today");
    // eine einzelne Projektkarte bleibt einzeln
    expect(groupByProject([{ id: "x", kind: "task", title: "x", atMs: 1, state: "done", projectID: "p" }], () => "P").map((c) => c.kind)).toEqual(["task"]);
  });

  it("Kosten im Kopf nur bei > 0 oder mit Agent-Details", () => {
    expect(showCost({ costEUR: 0 }, false)).toBe(false);
    expect(showCost({ costEUR: 0 }, true)).toBe(true);
    expect(showCost({ costEUR: 0.002 }, false)).toBe(true);
  });

  it("fällige Zeilen liegen rechts: ganztägig/überfällig auf now, Zeitpunkt in der Zukunft an seiner Zeit; Begrüßung nennt sie", () => {
    const due = [
      { rowID: "r1", title: "Pay rent", databaseID: "d", databaseTitle: "Tasks", dueMs: new Date(2026, 10, 10).getTime(), allDay: true },
      { rowID: "r2", title: "Call", databaseID: "d", databaseTitle: "Tasks", dueMs: NOW - hour, allDay: false },
      { rowID: "r3", title: "Ship", databaseID: "d", databaseTitle: "Tasks", dueMs: NOW + 2 * hour, allDay: false },
    ];
    const m = homeModel({ snapshot: snap(), approvals: [], nowMs: NOW, frame: "today", due });
    expect(m.empty).toBe(false);
    expect(m.planned.map((c) => [c.id, c.atMs - NOW, c.allDay ?? false, c.overdue ?? false])).toEqual([
      ["due:r1", 0, true, false], ["due:r2", 0, false, true], ["due:r3", 2 * hour, false, false],
    ]);
    expect(m.planned[0]).toMatchObject({ kind: "due", pageID: "r1", detail: "Tasks", state: "planned" });
    expect(greetingSentence(m, NOW).map((x) => x.text).join("")).toBe("Due today: Pay rent.");
  });

  it("dueItems: Datenbanken mit Datum + Status/Checkbox; erledigte, Vorlagen, Papierkorb, ohne Datum und außerhalb des Fensters fallen weg", () => {
    let t = 0;
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
    const mk = (title: string, props: { id: string; name: string; type: string }[]) => {
      const made = createDatabase(store, { parent: "w", title, viewType: "board", sampleRows: 0, undoable: false });
      const db = structuredClone(store.databases.get(made.databaseID)!);
      if (props.some((p) => p.type === "checkbox")) db.properties = db.properties.filter((p) => p.type !== "status");
      db.properties.push(...props);
      store.transact("schema", (tx) => tx.put({ kind: "database", data: db }), { undoable: false });
      return store.databases.get(made.databaseID)!;
    };
    const day = new Date(NOW);
    day.setHours(0, 0, 0, 0);
    const from = day.getTime(), to = NOW + 6 * hour;
    const withStatus = mk("Tasks", [{ id: "due", name: "Due", type: "date" }]);
    const st = withStatus.properties.find((p) => p.type === "status")!;
    const [open, , done] = st.options!.map((o) => o.id);
    const boxes = mk("Chores", [{ id: "when", name: "When", type: "date" }, { id: "ok", name: "Done", type: "checkbox" }]);
    const noDate = mk("Notes", []);
    const rows: [string, string, Record<string, unknown>, Record<string, unknown>?][] = [
      [withStatus.id, "Pay rent", { [st.id]: { status: { _0: open } }, due: { date: { _0: { start: fromMs(from), includeTime: false } } } }],
      [withStatus.id, "Finished", { [st.id]: { status: { _0: done } }, due: { date: { _0: { start: fromMs(from), includeTime: false } } } }],
      [withStatus.id, "Next week", { due: { date: { _0: { start: fromMs(NOW + 100 * hour), includeTime: true } } } }],
      [withStatus.id, "Template", { due: { date: { _0: { start: fromMs(NOW), includeTime: true } } } }, { isTemplate: true }],
      [boxes.id, "Water plants", { ok: { checkbox: { _0: false } }, when: { date: { _0: { start: fromMs(NOW + hour), includeTime: true } } } }],
      [boxes.id, "Taken out", { ok: { checkbox: { _0: true } }, when: { date: { _0: { start: fromMs(NOW + hour), includeTime: true } } } }],
      [noDate.id, "No date", {}],
    ];
    const keys = keysBetween(rows.length, undefined, undefined);
    store.transact("rows", (tx) => rows.forEach(([db, text, values, props], i) => tx.put({ kind: "block", data: {
      id: "row" + i, type: "page", parent: "d:" + db, sk: keys[i]!, text, createdAt: 0, updatedAt: 0, values: values as never, ...(props ? { props } : {}),
    } })), { undoable: false });
    const got = dueItems(store, from, to);
    expect(got.map((d) => [d.title, d.databaseTitle, d.allDay])).toEqual([["Pay rent", "Tasks", true], ["Water plants", "Chores", false]]);
    expect(got[0]!.dueMs).toBe(from);

    // Startseite, „e“: der Erledigt-Wert der Datenbank macht die Zeile nicht mehr fällig – und lässt sich zurücknehmen
    expect(doneValue(noDate)).toBeUndefined();
    const s = doneValue(withStatus)!, c = doneValue(boxes)!;
    expect(s).toEqual({ propertyID: st.id, kind: "status", value: done });
    expect(c).toEqual({ propertyID: "ok", kind: "checkbox", value: true });
    setValue(store, "row0", s.propertyID, pv(s.kind, s.value));
    setValue(store, "row4", c.propertyID, pv(c.kind, c.value));
    expect(dueItems(store, from, to)).toEqual([]);
    // Einzeln gefragt gibt es auch die erledigte Zeile noch, mit dem Zeitpunkt der letzten Änderung
    expect(dueState(store, "row0")).toEqual({ title: "Pay rent", done: true, dueMs: from, changedMs: expect.any(Number) as number });
    expect(dueState(store, "missing")).toBeNull();
    store.undo();
    expect(dueItems(store, from, to).map((d) => d.title)).toEqual(["Water plants"]);

    // 11.12.2026: Start und Due – fällig ist Due, nicht Start; Datenbanken von Customers zählen nie.
    const both = mk("Project plan", [{ id: "start", name: "Start", type: "date" }, { id: "due2", name: "Due", type: "date" }]);
    const crm = mk("Companies", [{ id: "last", name: "Last interacted", type: "date" }]);
    store.transact("crm", (tx) => tx.put({ kind: "block", data: { ...store.blocks.get(crm.blockID)!, parent: "b:" + CRM_BLOCK_ID } }), { undoable: false });
    const k2 = keysBetween(2, undefined, undefined);
    store.transact("rows2", (tx) => {
      tx.put({ kind: "block", data: { id: "plan", type: "page", parent: "d:" + both.id, sk: k2[0]!, text: "Launch", createdAt: 0, updatedAt: 0,
        values: { start: { date: { _0: { start: fromMs(NOW + hour), includeTime: true } } }, due2: { date: { _0: { start: fromMs(NOW + 200 * hour), includeTime: true } } } } as never } });
      tx.put({ kind: "block", data: { id: "acme", type: "page", parent: "d:" + crm.id, sk: k2[1]!, text: "Acme", createdAt: 0, updatedAt: 0,
        values: { last: { date: { _0: { start: fromMs(NOW + hour), includeTime: true } } } } as never } });
    }, { undoable: false });
    expect(dueItems(store, from, to).map((d) => d.title)).toEqual(["Water plants"]);

    // 24.12.2026: Ein Status ohne Erledigt-Gruppe lässt sich nicht abhaken – so eine Liste ist keine Aufgabenliste.
    const journal = mk("Journal", [{ id: "day", name: "Date", type: "date" }]);
    const plain = structuredClone(journal);
    const stage = plain.properties.find((p) => p.type === "status")!;
    stage.statusGroups = [{ id: "g1", name: "Draft", optionIDs: stage.options!.map((o) => o.id) }] as never;
    store.transact("schema2", (tx) => tx.put({ kind: "database", data: plain }), { undoable: false });
    store.transact("rows3", (tx) => tx.put({ kind: "block", data: { id: "entry", type: "page", parent: "d:" + journal.id, sk: k2[0]!, text: "Review of the year", createdAt: 0, updatedAt: 0,
      values: { day: { date: { _0: { start: fromMs(NOW + hour), includeTime: true } } } } as never } }), { undoable: false });
    expect(doneValue(store.databases.get(journal.id)!)).toBeUndefined();
    expect(dueItems(store, from, to).map((d) => d.title)).toEqual(["Water plants"]);
  });
});

// Feinschliff 11.11.: Der Bogen passt sich der Fensterhöhe an, damit der Composer ohne Scrollen sichtbar bleibt.
describe("fitArcWidth", () => {
  const card = { w: 236, h: 60 }, apex = { w: 316, h: 124 }, ring = { w: 200, h: 72 };
  const h = (w: number) => arcStageHeight(w, card, apex, ring);

  it("lässt die volle Breite, wenn die Höhe reicht oder unbekannt ist", () => {
    expect(fitArcWidth(972, undefined, card, apex, ring)).toBe(972);
    expect(fitArcWidth(972, h(972), card, apex, ring)).toBe(972);
    expect(fitArcWidth(972, 2000, card, apex, ring)).toBe(972);
    expect(fitArcWidth(972, 0, card, apex, ring)).toBe(972);
  });

  it("wird schmaler, bis die Bühne in die Höhe passt, und nutzt die Höhe fast ganz aus", () => {
    const max = h(972) - 60;
    const w = fitArcWidth(972, max, card, apex, ring);
    expect(w).toBeLessThan(972);
    expect(h(w)).toBeLessThanOrEqual(max);
    expect(h(w + 2)).toBeGreaterThan(max);
  });

  it("unterschreitet die Mindestbreite nicht und wird nie breiter als der Platz", () => {
    expect(fitArcWidth(972, 50, card, apex, ring)).toBe(560);
    expect(fitArcWidth(400, 50, card, apex, ring)).toBe(400);
  });

  it("die Bühnenhöhe wächst mit der Breite (Voraussetzung für die Suche)", () => {
    for (let w = 320; w < 1200; w += 40) expect(h(w + 40)).toBeGreaterThan(h(w));
  });
});

describe("Good morning: Überblick über Fälliges (brief.ts)", () => {
  const at = new Date(2026, 11, 11, 8, 30).getTime(); // Freitag
  const due = (rowID: string, dueMs: number, allDay = false) => ({ rowID, title: rowID, databaseID: "db", databaseTitle: "Tasks", dueMs, allDay });
  const d = (day: number, h = 0) => new Date(2026, 11, day, h).getTime();

  it("teilt in überfällig, heute, kommende Tage und zählt je Tag", () => {
    const b = morningBrief([due("late", d(9, 12)), due("gone", d(11, 7)), due("allday", d(11), true), due("sat", d(12, 9)), due("thu", d(17, 23)), due("far", d(18))], at);
    expect(b.overdue.map((x) => x.rowID)).toEqual(["late"]);
    expect(b.today.map((x) => x.rowID)).toEqual(["allday", "gone"]); // Uhrzeit vorbei, aber heute: nicht überfällig
    expect(b.upcoming.map((x) => x.rowID)).toEqual(["sat", "thu"]); // Tag 8 liegt außerhalb
    expect(b.days.map((x) => x.count)).toEqual([2, 1, 0, 0, 0, 0, 1]);
    expect(b.days.map((x) => x.label)).toEqual(["Fri", "Sat", "Sun", "Mon", "Tue", "Wed", "Thu"]);
    expect(b.days[0]!.today).toBe(true);
    expect(b.peak).toBe(2);
    expect(b.empty).toBe(false);
    expect(b.date).toBe("Friday, December 11");
    expect(briefChartLabel(b)).toBe("Due per day: today 2, Sat 1, Sun 0, Mon 0, Tue 0, Wed 0, Thu 1");
  });

  it("ohne Fälliges: leer, Balkenhöhe teilt nie durch null", () => {
    const b = morningBrief([], at);
    expect(b.empty).toBe(true);
    expect(b.peak).toBe(1);
    expect(b.days).toHaveLength(BRIEF_DAYS);
  });

  it("Fenster und Tage folgen dem Kalender, auch über die Zeitumstellung", () => {
    const w = briefWindow(at);
    expect(w.todayMs).toBe(d(11));
    expect(w.toMs).toBe(d(18) - 1);
    expect(new Date(w.fromMs).getHours()).toBe(0);
    const spring = new Date(2026, 2, 28, 12).getTime(); // 29.3.2026: Sommerzeit in Europa
    for (let i = 0; i < 3; i++) expect(new Date(dayStart(spring, i)).getHours()).toBe(0);
  });

  it("Beschriftungen", () => {
    expect(briefLabel("overdue", 3)).toBe("3 overdue");
    expect(briefLabel("overdue", 50, true)).toBe("50+ overdue");
    expect(briefLabel("today", 1)).toBe("1 due today");
    expect(briefLabel("upcoming", 5)).toBe("5 in the next 6 days");
  });
});

describe("Project handoffs on Home", () => {
  it("counts only the working specialist and explains dependencies and reserved budget", () => {
    const s = snap({
      tasks: [task("website", { state: "delegated", runID: "main", delegatedRunIDs: ["photos", "layout"] }),
        task("blocked", { runID: "waiting", waiting: "No connection" })],
      runs: [run("main", { kind: "main", taskID: "website" }), run("waiting", { kind: "main", taskID: "blocked" }),
        run("photos", { taskID: "website" }), run("layout", { status: "queued", taskID: "website", dependsOn: ["photos"] }),
        run("mail", { status: "queued", dependsOn: ["missing"] }),
        run("report", { status: "queued", result: "Waiting for budget reserved by another run." })],
    });
    const m = homeModel({ snapshot: s, approvals: [], nowMs: NOW, frame: "today" });
    expect(m.running.map((r) => r.runID)).toEqual(["photos"]);
    expect(m.queued?.map((r) => r.waitingFor)).toEqual(["Waiting for photos", "Blocked by a missing step", "Waiting for budget reserved by another run."]);
  });

  it("a finished step is not a completed goal and only this attempt's steps can be reviewed", () => {
    const t = task("website", { state: "question", delegatedRunIDs: ["layout", "photos", "other"], question: { text: "Review?", options: [] } });
    const runs = [run("photos", { taskID: "website", status: "done" }), run("layout", { taskID: "website", status: "failed" }),
      run("previous", { taskID: "website", status: "cancelled" }), run("other", { taskID: "someone-else", status: "cancelled" })];
    expect(taskCard(t, runs).reviewSteps?.map((r) => r.id)).toEqual(["layout", "photos"]);
    const m = homeModel({ snapshot: snap({ tasks: [t], runs }), approvals: [], nowMs: NOW, frame: "today" });
    const sentence = greetingSentence(m, NOW).map((s) => s.text).join("");
    expect(sentence).toContain("1 step finished today");
    expect(sentence).not.toContain("1 task");
  });
});

it("only an accepted project goal counts as complete when its steps have finished", () => {
  const s = snap({
    projects: [{ id: "p", name: "Studio", data: { status: "active", v: 1, createdAt: 0 }, createdAt: 0, updatedAt: 0 }],
    tasks: [task("site", { state: "question", projectID: "p", delegatedRunIDs: ["photos", "layout"] })],
    runs: ["photos", "layout"].map((id) => run(id, { projectID: "p", taskID: "site", status: "done" })),
  });
  const completed = () => projectDetail("p", s, NOW)!.metrics.find((m) => m.label === "Done this week")!.value;
  expect(completed()).toBe("0");
  s.tasks[0]!.data.state = "done";
  expect(completed()).toBe("1");
});

it("pages the available finished records beyond Home's 24-hour and 200-request windows", () => {
  let time = NOW - 72 * hour;
  const store = new WorkspaceStore({ node: "a", persistence: new MemoryPersistence(), now: () => fromMs(time) });
  const agents = new AgentStore(store, () => time);
  const sinceMs = time;
  const old = agents.createTask("Weekend");
  agents.fileNote(old.id, "Saved");
  time += hour;
  for (let i = 0; i < 201; i++) agents.createTask("Pending " + i);
  expect(agents.tasks().some(t => t.id === old.id)).toBe(false);
  const job = (title: string, end: number) => agents.createRun({
    kind: "schedule", title, status: "done", endedAt: fromMs(end), agentID: MAIN_AGENT_ID, result: title + " result",
  });
  job("Before", sinceMs - 1);
  job("Future", NOW + 1);
  const same = Array.from({ length: 213 }, (_, i) => job("Reminder " + i, time).id).sort();
  const task = agents.createTask("Delegation");
  agents.fileNote(task.id, "Saved");
  const delegated = agents.createRun({ kind: "subagent", title: "Delegate", agentID: MAIN_AGENT_ID, status: "failed",
    endedAt: fromMs(NOW), taskID: task.id, result: "Login expired" });
  for (const kind of ["main", "chat"] as const) agents.createRun({ kind, status: "done", title: kind, agentID: MAIN_AGENT_ID });
  const query = { sinceMs, limit: 4 };
  let page = finishedSince(agents, query, NOW);
  expect(page.items[0]).toMatchObject({ runID: delegated.id, taskID: task.id, context: "Login expired", atMs: NOW });
  const items = [...page.items];
  expect(page.nextCursor).toBeDefined();
  for (const cursor of [
    { ...page.nextCursor!, throughMs: NOW + 1 }, { ...page.nextCursor!, atMs: sinceMs - 1 },
    { ...page.nextCursor!, atMs: NOW + 1 }, { ...page.nextCursor!, id: "" },
  ]) expect(() => finishedSince(agents, { ...query, cursor }, NOW)).toThrow();
  expect(() => finishedSince(agents, { ...query, sinceMs: 0, cursor: page.nextCursor! }, NOW)).toThrow();
  const later = job("Later", NOW + 2);
  agents.updateRun(same.at(-1)!, { result: "Updated detail" });
  const reads = vi.spyOn(agents, "runs");
  while (page.nextCursor) {
    expect(items.length).toBeLessThan(same.length + 2);
    page = finishedSince(agents, { ...query, cursor: page.nextCursor }, NOW + hour);
    expect(page.throughMs).toBe(NOW);
    items.push(...page.items);
    expect(finishedSince(agents, { sinceMs: NOW + 2 }, NOW + hour).items.map(i => i.runID)).toEqual([later.id]);
  }
  expect(items.map(i => i.runID ?? i.taskID)).toEqual([delegated.id, ...same, old.id]);
  expect(items.at(-2)?.context).toBe("Updated detail");
  expect(reads).toHaveBeenCalledTimes(1);
  reads.mockRestore();
  expect(items.at(-1)).toMatchObject({ atMs: sinceMs, card: { state: "filed" } });
  expect(finishedSince(agents, { sinceMs: NOW + 3 }, NOW + hour)).toMatchObject({ items: [], source: "local" });
  for (const limit of [0, -1, 1.5, 101, NaN]) expect(() => finishedSince(agents, { sinceMs, limit }, NOW)).toThrow();
  expect(() => finishedSince(agents, { sinceMs: NaN }, NOW)).toThrow();
});

it("keeps project details and the 24-hour and ten-item bounds in the short Home list", () => {
  const projectID = "launch";
  const done = task("ask", { state: "done", projectID, result: "Prepared", at: NOW });
  const boundary = task("day", { state: "done", at: NOW - 24 * hour });
  const earlier = task("old", { state: "done", at: NOW - 24 * hour - 1 });
  const short = (runs: Rec<RunData>[]) => homeList({ nowMs: NOW, model: homeModel({
    nowMs: NOW, frame: "week", approvals: [], snapshot: snap({ tasks: [done, boundary, earlier], runs }),
  }) }).items;
  const main = run("main", { kind: "main", taskID: done.id, status: "done", endMs: NOW });
  expect(short([main]).map(i => i.taskID)).toEqual(["ask", "day"]);
  const answered = task("answer", { state: "done", answer: "Yes", projectID, at: NOW });
  const linked = run("answer-mirror", { kind: "main", taskID: answered.id, status: "done", endMs: NOW, result: "Mirror" });
  const view = homeModel({ snapshot: snap({ tasks: [answered], runs: [linked] }), approvals: [], nowMs: NOW, frame: "week", projectName: () => "Launch" });
  expect(view.done).toMatchObject([{ taskID: answered.id, projectID, detail: "Answered" }]);
  const recent = Array.from({ length: 14 }, (_, i) => run("r" + i, { status: "done", endMs: NOW - (i + 1) * min }));
  const items = short([main, ...recent]);
  expect(items).toHaveLength(10);
  expect(items[0]).toMatchObject({ taskID: done.id, context: "Prepared", projectID, card: { state: "done", projectID } });
  expect(items.slice(1).map(i => i.runID)).toEqual(recent.slice(0, 9).map(r => r.id));
});

describe("Home decisions", () => {
  const needs = (tasks: TaskView[], project = "Atlas") => {
    const model = homeModel({ snapshot: snap({ tasks }), projectName: id => id === "p" ? project : undefined,
      approvals: [], nowMs: NOW, frame: "today" });
    return homeList({ model, nowMs: NOW }).items.filter(i => i.group === "needs");
  };

  it("shows the actual question with the project and request, then clears it when answered", () => {
    const q = task("q", { input: "And now?", state: "question", projectID: "p", question: { text: "Which date works?", options: ["Monday", "Friday"] } });
    expect(needs([q])).toMatchObject([{ key: "task:q", title: "Which date works?", context: "Atlas · And now?", taskID: "q", projectID: "p" }]);
    expect(needs([q], "Launch")[0]).toMatchObject({ key: "task:q", context: "Launch · And now?" });
    expect(needs([task("q", { state: "done", answer: "Friday" })])).toEqual([]);
  });

  it("shows the proposed effect, excludes blocked actions and retains the original request", () => {
    const q = task("proposal", { input: "Organize", state: "proposal", decisions: { a1: "deny", a2: "propose" },
      plan: { summary: "", actions: [
        { id: "a1", type: "schedule", title: "Blocked", when: "daily 07:30", reason: "", confidence: 1 },
        { id: "a2", type: "schedule", title: "Review", when: "daily 09:00", reason: "", confidence: 1 },
      ] } });
    expect(needs([q])).toMatchObject([{ title: "Schedule “Review” · daily 09:00", context: "Organize", key: "task:proposal" }]);
  });

  it("shows the number of remaining changes without counting steps already applied", () => {
    const q = task("proposal", { input: "Plan the week", state: "proposal", applied: ["a1"],
      plan: { summary: "", actions: ["Monday", "Tuesday", "Friday"].map((title, i) => ({
        id: "a" + (i + 1), type: "schedule" as const, title, when: "daily 09:00", reason: "", confidence: 1,
      })) } });
    expect(needs([q])[0]?.title).toBe("Schedule “Tuesday” · daily 09:00 + 1 more");
  });

  it("keeps two identical questions distinct without repeating the question as context", () => {
    const question = { text: "Which file?", options: ["A", "B"] };
    const items = needs(["a", "b"].map(id => task(id, { input: question.text, state: "question", question })));
    expect(items.map(i => i.key).sort()).toEqual(["task:a", "task:b"]);
    expect(items.every(i => i.title === question.text && !i.context?.includes(question.text))).toBe(true);
  });
});

it("keeps the approval that was shown on Home even if the run snapshot already contains its successor", () => {
  const expected = { callID: "one", name: "create_page", arguments: { title: "Test" }, server: "first" };
  const waiting = run("waiting", { status: "needsYou", approval: { ...expected, server: "second" } });
  const approvals = [{ runID: waiting.id, callID: expected.callID, name: expected.name, input: expected.arguments, expected }];
  const m = homeModel({ snapshot: snap({ runs: [waiting] }), approvals, nowMs: NOW, frame: "today" });
  expect(m.needsYou[0]).toMatchObject({ kind: "approval", expected, args: expected.arguments });
});
