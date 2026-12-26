// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { AgentPlanData, Rec, RunData, RunStatus } from "@based/brain";
import { describe, expect, it } from "vitest";
import { fitTileW, wavesInView, GRID, graphStart, layoutGraph, moveInGraph, parseEuro, planBudgetView, planColumns, planDeletable, planNameFromGoal, planRows, raisedBudget, retryable } from "./planGraph.js";

const plan = (status: AgentPlanData["status"], withRuns = false): AgentPlanData => ({
  v: 1, status, createdAt: 1,
  nodes: [
    { id: "a", title: "Research", role: "researcher", ...(withRuns ? { runID: "r-a" } : {}) },
    { id: "b", title: "Outline", ...(withRuns ? { runID: "r-b" } : {}) },
    { id: "c", title: "Write", dependsOn: ["a", "b"], ...(withRuns ? { runID: "r-c" } : {}) },
    { id: "d", title: "Review", role: "reviewer", dependsOn: ["c"], ...(withRuns ? { runID: "r-d" } : {}) },
  ],
});

const run = (id: string, status: RunStatus, dependsOn: string[] = [], costEUR = 0): Rec<RunData> =>
  ({ id, name: id, data: { kind: "subagent", status, agentID: "main", title: id, startedAt: 1, costEUR, dependsOn } } as unknown as Rec<RunData>);

describe("Plans: Wellen und Kacheln", () => {
  it("Entwurf: Spalten aus den Knoten, Welle nach den Abhängigkeiten, alles „Not started“", () => {
    const cols = planColumns(plan("draft"), []);
    expect(cols.map((c) => c.wave)).toEqual([1, 2, 3]);
    expect(cols[0]!.tiles.map((t) => t.key)).toEqual(["a", "b"]);
    expect(cols.flatMap((c) => c.tiles).every((t) => t.tone === "draft" && !t.runID)).toBe(true);
    expect(cols[0]!.tiles[0]!.agent).toBe("Main agent");
    expect(cols[0]!.tiles[0]!.role).toBe("researcher");
  });

  it("gestartet: Status aus den Läufen, blockiert hinter einem Fehler, Kosten je Welle", () => {
    const runs = [run("r-a", "done", [], 0.1), run("r-b", "failed", [], 0.05), run("r-c", "queued", ["r-a", "r-b"]), run("r-d", "queued", ["r-c"])];
    const cols = planColumns(plan("started", true), runs);
    expect(cols[0]!.costEUR).toBeCloseTo(0.15);
    expect(cols[0]!.done).toBe(1);
    const c = cols[1]!.tiles[0]!;
    expect(c.tone).toBe("blocked");
    expect(c.blockedBy).toEqual(["b"]);
    expect(cols[2]!.tiles[0]!.tone).toBe("waiting");
    expect(retryable(plan("started", true), cols).map((t) => t.key)).toEqual(["b"]);
    expect(retryable(plan("cancelled", true), cols)).toEqual([]);
  });

  it("Reihenfolge in der Spalte folgt den Vorgängern (weniger Kreuzungen)", () => {
    const p: AgentPlanData = { v: 1, status: "draft", createdAt: 1, nodes: [
      { id: "x", title: "X" }, { id: "y", title: "Y" },
      { id: "fromY", title: "from Y", dependsOn: ["y"] }, { id: "fromX", title: "from X", dependsOn: ["x"] },
    ] };
    expect(planColumns(p, [])[1]!.tiles.map((t) => t.key)).toEqual(["fromX", "fromY"]);
  });
});

describe("Plans: Lage auf der Fläche", () => {
  it("Kacheln im Raster, Pfeile vom rechten Rand zum linken Rand, Farbe nach dem Vorgänger", () => {
    const runs = [run("r-a", "done"), run("r-b", "failed"), run("r-c", "queued", ["r-a", "r-b"]), run("r-d", "queued", ["r-c"])];
    const l = layoutGraph(planColumns(plan("started", true), runs));
    const { tileW, tileH, colGap, rowGap, head } = GRID;
    expect(l.width).toBe(3 * tileW + 2 * colGap);
    expect(l.height).toBe(head + 2 * tileH + rowGap);
    expect(l.headers.map((h) => h.x)).toEqual([0, tileW + colGap, 2 * (tileW + colGap)]);
    const b = l.tiles.find((t) => t.key === "b")!;
    expect(b).toMatchObject({ col: 0, row: 1, x: 0, y: head + tileH + rowGap });
    expect(l.edges).toHaveLength(3);
    const ac = l.edges.find((e) => e.from === "a" && e.to === "c")!;
    expect(ac.tone).toBe("done");
    expect(ac.path.startsWith(`M${tileW} ${head + tileH / 2} C`)).toBe(true);
    expect(ac.path.endsWith(`${tileW + colGap} ${head + tileH / 2}`)).toBe(true);
    expect(l.edges.find((e) => e.from === "b")!.tone).toBe("blocked");
    expect(l.edges.find((e) => e.from === "c")!.tone).toBe("open");
  });

  it("leerer Plan: keine Fläche", () => {
    expect(layoutGraph([])).toMatchObject({ width: 0, tiles: [], edges: [] });
  });
});

describe("Plans: Tastatur im Graphen", () => {
  it("h/l wechseln die Welle und behalten die Zeile, j/k bleiben in der Spalte", () => {
    const sizes = [2, 1, 3];
    expect(moveInGraph(sizes, { col: 0, row: 1 }, "l")).toEqual({ col: 1, row: 0 });
    expect(moveInGraph(sizes, { col: 1, row: 0 }, "ArrowRight")).toEqual({ col: 2, row: 0 });
    expect(moveInGraph(sizes, { col: 2, row: 2 }, "h")).toEqual({ col: 1, row: 0 });
    expect(moveInGraph(sizes, { col: 0, row: 0 }, "h")).toEqual({ col: 0, row: 0 });
    expect(moveInGraph(sizes, { col: 2, row: 2 }, "j")).toEqual({ col: 2, row: 2 });
    expect(moveInGraph(sizes, { col: 2, row: 2 }, "K")).toEqual({ col: 2, row: 1 });
    expect(moveInGraph(sizes, { col: 0, row: 0 }, "x")).toBeUndefined();
  });

  it("die Tastatur fängt beim Schritt an, der Aufmerksamkeit braucht", () => {
    const runs = [run("r-a", "done"), run("r-b", "failed"), run("r-c", "queued", ["r-a", "r-b"]), run("r-d", "queued", ["r-c"])];
    expect(graphStart(planColumns(plan("started", true), runs))).toEqual({ col: 0, row: 1 });
    expect(graphStart(planColumns(plan("draft"), []))).toEqual({ col: 0, row: 0 });
  });
});

describe("Plans: Liste", () => {
  it("aktive Pläne oben, Fortschritt und Kosten in einer Zeile", () => {
    const rows = planRows({
      plans: [
        { id: "p1", name: "Draft plan", data: { ...plan("draft"), createdAt: 5 } },
        { id: "p2", name: "Launch", data: { ...plan("started", true), budgetEUR: 5, createdAt: 2 } },
      ] as unknown as Rec<AgentPlanData>[],
      runs: [run("r-a", "done", [], 0.42), run("r-b", "running"), run("r-c", "queued", ["r-a", "r-b"]), run("r-d", "queued", ["r-c"])],
    });
    expect(rows.map((r) => r.id)).toEqual(["p2", "p1"]);
    expect(rows[0]!.detail).toBe("Running · 1 of 4 done · €0.42 of €5.00");
    expect(rows[1]!.detail).toBe("Draft · 0 of 4 done");
  });
});

describe("Plans: Budget, Name, Löschen", () => {
  const rec = (data: AgentPlanData): Rec<AgentPlanData> => ({ id: "p", name: "P", data } as unknown as Rec<AgentPlanData>);
  const mine = (r: Rec<RunData>) => ({ ...r, data: { ...r.data, planID: "p" } }) as Rec<RunData>;

  it("Hinweis: Low-Modell ab 80 %, Stopp bei 100 % mit wartenden Schritten, nichts ohne Budget oder im Entwurf", () => {
    const started = { ...plan("started", true), budgetEUR: 1 };
    const runs = (cost: number) => [run("r-a", "done", [], cost), run("r-b", "done"), run("r-c", "queued", ["r-a", "r-b"]), run("r-d", "queued", ["r-c"])].map(mine);
    expect(planBudgetView(rec(started), runs(0.5))).toEqual({ spentEUR: 0.5, budgetEUR: 1, waiting: 2 });
    expect(planBudgetView(rec(started), runs(0.85)).notice).toBe("low");
    expect(planBudgetView(rec(started), runs(1.2))).toEqual({ spentEUR: 1.2, budgetEUR: 1, waiting: 2, notice: "stop" });
    expect(planBudgetView(rec({ ...started, budgetEUR: undefined }), runs(9)).notice).toBeUndefined();
    expect(planBudgetView(rec({ ...plan("draft"), budgetEUR: 1 }), []).notice).toBeUndefined();
  });

  it("Betrag: Punkt oder Komma, € davor oder dahinter; leer oder 0 heißt kein Budget", () => {
    expect(parseEuro("5")).toBe(5);
    expect(parseEuro("5,50")).toBe(5.5);
    expect(parseEuro("€ 2.25")).toBe(2.25);
    expect(parseEuro("3 €")).toBe(3);
    expect(parseEuro("")).toBeNull();
    expect(parseEuro("0")).toBeNull();
    expect(parseEuro("-1")).toBeUndefined();
    expect(parseEuro("five")).toBeUndefined();
    // Nur das Zeichen ist kein „kein Budget“: es entfernte sonst still das Limit.
    for (const t of ["€", " € ", "€€", "€ €"]) expect(parseEuro(t), t).toBeUndefined();
    expect(raisedBudget(5.2, 5)).toBe(10);
    expect(raisedBudget(0.4, undefined)).toBe(2);
  });

  it("Name aus dem Ziel, gekürzt am Wortende; Löschen nur ohne laufende Arbeit", () => {
    expect(planNameFromGoal("  Publish the launch post. ")).toBe("Publish the launch post");
    const long = planNameFromGoal("Compare the three best offline-first sync engines for a notes app with end-to-end encryption");
    expect(long.length).toBeLessThanOrEqual(61);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toMatch(/\s…$/);
    expect(["draft", "done", "failed", "cancelled"].every((s) => planDeletable(s as never))).toBe(true);
    expect(planDeletable("running") || planDeletable("needsYou")).toBe(false);
  });
});

describe("Platz für die Wellen (Astra, 26.12.2026, Befund 62)", () => {
  it("macht die Kacheln schmaler, bis alle Wellen passen, aber nicht unlesbar schmal", () => {
    expect(fitTileW(3, undefined)).toBe(GRID.tileW);
    expect(fitTileW(3, 300)).toBe(GRID.tileW);
    expect(fitTileW(3, 146)).toBe(42);
    expect(fitTileW(6, 146)).toBe(GRID.tileW);
  });
  it("sagt, welche Wellen ganz zu sehen sind", () => {
    expect(wavesInView(6, 52, 0, 146)).toEqual({ first: 0, last: 1 });
    expect(wavesInView(6, 52, 62, 146)).toEqual({ first: 1, last: 2 });
    expect(wavesInView(6, 52, 216, 146)).toEqual({ first: 4, last: 5 });
    expect(wavesInView(2, 52, 0, 30)).toEqual({ first: 0, last: 0 });
  });
});
