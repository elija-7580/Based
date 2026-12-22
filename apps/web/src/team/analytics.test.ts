// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { fromMs, MAIN_AGENT_ID, type AgentSnapshot, type Rec, type RunData, type ScheduleData } from "@based/brain";
import { describe, expect, it } from "vitest";
import { analytics, buckets, bucketsLabel, chartLabel, compact, duration, euro, failureClass, heatmap, metricOf, metricText } from "./analytics.js";

const NOW = new Date(2026, 11, 11, 12, 0).getTime();
const at = (daysAgo: number, h = 9) => fromMs(new Date(2026, 11, 11 - daysAgo, h).getTime());
const run = (id: string, patch: Partial<RunData>): Rec<RunData> => ({
  id, name: id, createdAt: 0, updatedAt: 0,
  data: { v: 1, kind: "subagent", status: "done", agentID: MAIN_AGENT_ID, title: id, startedAt: at(0), usage: { inputTokens: 1000, outputTokens: 200, costUSD: 0 }, costEUR: 0.1, ...patch },
});
const snap = (runs: Rec<RunData>[], schedules: Rec<ScheduleData>[] = []): AgentSnapshot => ({
  tasks: [], runs, projects: [], schedules, spentEUR: 0, main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } },
  agents: [{ id: "a1", name: "Researcher", createdAt: 0, updatedAt: 0, data: { v: 1, kind: "custom", permissions: { mode: "askEdits", rules: "" } } }], squads: [],
} as unknown as AgentSnapshot);

describe("Analytics", () => {
  it("zählt Läufe im Zeitraum, je Tag, je Agent und je Modell; Chats und ältere Läufe zählen nicht", () => {
    const a = analytics(snap([
      run("r1", { agentID: "a1", model: "anthropic/claude-sonnet-5-5" }),
      run("r2", { agentID: "a1", status: "failed", model: "anthropic/claude-sonnet-5-5", startedAt: at(1) }),
      run("r3", { kind: "schedule", status: "running", startedAt: at(13) }),
      run("r4", { startedAt: at(14) }),
      run("r5", { kind: "chat" }),
      run("r6", { status: "queued", startedAt: at(30) }),
    ]), NOW);
    expect(a).toMatchObject({ runs: 3, done: 1, failed: 1, open: 2, costEUR: 0.3, tokens: 3600, successRate: 0.5, peak: 1, empty: false });
    expect(a.days).toHaveLength(14);
    expect(a.days.map((d) => d.count)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
    expect(a.days.at(-1)).toMatchObject({ today: true, label: "11 Dec" });
    expect(a.byAgent.map((r) => [r.name, r.runs, r.done, r.failed])).toEqual([["Researcher", 2, 1, 1], ["Main agent", 1, 0, 0]]);
    expect(a.byModel.map((r) => [r.name, r.runs])).toEqual([["anthropic/claude-sonnet-5-5", 2]]);
    expect(chartLabel(a)).toMatch(/^Runs per day, last 14 days: 28 Nov 1, .* 11 Dec 1$/);
  });

  it("leer: keine Quote, Höhe 1", () => {
    const a = analytics(snap([]), NOW);
    expect(a).toMatchObject({ runs: 0, empty: true, peak: 1, byAgent: [], byModel: [] });
    expect(a.successRate).toBeUndefined();
  });

  it("Zahlen kurz", () => {
    expect([compact(999), compact(1200), compact(2_000_000), compact(3_450_000), euro(0.5)]).toEqual(["999", "1.2k", "2M", "3.5M", "€0.50"]);
  });
});

describe("Analytics: Verlauf, Fehler, Aktivität", () => {
  const s = snap([
    run("r1", { agentID: "a1", endedAt: at(0, 10) }),
    run("r2", { agentID: "a1", status: "failed", result: "401 Unauthorized: check the API key", startedAt: at(1), endedAt: at(1, 9) }),
    run("r3", { agentID: "a1", status: "failed", result: "Request timed out", startedAt: at(1) }),
    run("r4", { status: "failed", result: "Something broke", startedAt: at(40) }),
    run("r5", { startedAt: at(200) }),
  ]);

  it("Größen je Tag und Zeile, Laufzeit, Fehlerquote und Gründe", () => {
    const a = analytics(s, NOW, 7);
    expect(a).toMatchObject({ runs: 3, failed: 2, runMs: 3_600_000, failureRate: 2 / 3, worst: { name: "Researcher", failed: 2 } });
    expect(a.failures.map((f) => [f.key, f.count])).toEqual([["auth", 1], ["timeout", 1]]);
    expect(buckets(a, "runs").map((b) => [b.value, b.failed]).slice(-2)).toEqual([[2, 2], [1, 0]]);
    expect(buckets(a, "time").at(-1)!.value).toBe(3_600_000);
    expect([metricText(3, "runs"), metricText(0.5, "cost"), metricText(1500, "tokens"), metricText(90_000, "time"), duration(5_400_000), duration(12_000)]).toEqual(["3", "€0.50", "1.5k", "2 min", "1.5 h", "12 s"]);
    expect(metricOf(a.byAgent[0]!, "tokens")).toBe(3600);
    expect([failureClass("Rate limit reached (429)"), failureClass("Over budget"), failureClass(undefined)]).toEqual(["rateLimit", "budget", "other"]);
    expect(failureClass("Interrupted — the server restarted while this ran.")).toBe("interrupted");
    // Abnahme 22. 12. 2026: weniger „Other“.
    expect([
      failureClass("Stopped: you declined create_page."), failureClass("Interrupted — Based was closed while this ran."),
      failureClass("HTTP 400: Your credit balance is too low to access the Anthropic API. (invalid_request_error)"),
      failureClass("HTTP 429: You exceeded your current quota. (insufficient_quota)"),
      failureClass("HTTP 500: Internal server error (api_error)"), failureClass("HTTP 529: Overloaded (overloaded_error)"),
      failureClass("HTTP 401: invalid x-api-key (authentication_error)"), failureClass("The model returned nothing."),
    ]).toEqual(["declined", "interrupted", "credits", "credits", "provider", "rateLimit", "auth", "other"]);
  });

  it("ab 31 Tagen Wochenbalken, der letzte endet heute", () => {
    const a = analytics(s, NOW, 90);
    const b = buckets(a, "runs");
    expect(b).toHaveLength(13);
    expect([b.at(-1)!.value, b.at(-1)!.today, b.reduce((n, x) => n + x.value, 0)]).toEqual([3, true, 4]);
    expect(bucketsLabel(a, "runs", b)).toMatch(/^Runs per week, last 90 days: /);
  });

  it("Aktivität: 26 Wochen ab Montag, Zukunft leer, Stufen am Höchstwert", () => {
    const h = heatmap(s, NOW);
    expect(h.weeks).toHaveLength(26);
    expect(h.weeks.every((w) => w.length === 7)).toBe(true);
    const last = h.weeks.at(-1)!; // 11.12.2026 ist ein Freitag
    expect(last.map((c) => [c.count, c.level, c.future])).toEqual([[0, 0, false], [0, 0, false], [0, 0, false], [2, 4, false], [1, 2, false], [0, 0, true], [0, 0, true]]);
    expect(h.total).toBe(4);
    expect(h.label).toBe("Activity, last 26 weeks: 4 runs, busiest day 10 Dec with 2");
  });
});
