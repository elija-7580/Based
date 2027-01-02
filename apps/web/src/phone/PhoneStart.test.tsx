// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import type { HomeItem } from "@based/brain/home";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { answers, PhoneStart } from "./PhoneStart.js";

const HOUR = 3_600_000, now = Date.UTC(2026, 11, 26, 12);
const task = (id: string, asked: number, answered: number) => ({ id, title: id, data: { v: 1, state: "done", input: id, answer: "Yes.", createdAt: swift(now - asked * HOUR), updatedAt: swift(now - answered * HOUR), attempts: 1, log: [] } });
/** Zeiten der Aufträge sind Swift-Sekunden (seit 2001). */
const swift = (ms: number) => ms / 1000 - 978_307_200;

it("Antworten zählen ab der Antwort, nicht ab der Frage (Astra Pro P7-038)", () => {
  const snap = { tasks: [task("quick", 1, 1), task("slow", 25, 0.1), task("old", 26, 25)], runs: [] } as unknown as AgentSnapshot;
  const found = answers(snap, now, new Set());
  expect(found.map((a) => a.id)).toEqual(["slow", "quick"]);
  expect(Math.round((now - found[0]!.at) / 60_000)).toBe(6);
});

it.each([[false, "46 more today"], [true, "46+ more today"]])("ein gekürzter Tag nennt keine genaue Zahl (%s)", (cut, text) => {
  const items = Array.from({ length: 50 }, (_, i) => ({ key: "t" + i, kind: "task", title: "Job " + i, group: "today", at: now })) as unknown as HomeItem[];
  const none = () => undefined;
  const host = document.createElement("main"), root = createRoot(host);
  flushSync(() => root.render(<PhoneStart name="Home" pages={[]} snap={undefined} items={items} cut={cut} now={now} ai={false} approvals={null} onOpenPage={none} onNavigate={none}
    onItem={none} onDone={none} onAgenda={none} onCustomize={none} onRefresh={async () => undefined} />));
  expect(host.querySelector("[data-testid=phone-all-agenda]")?.textContent).toContain(text);
  root.unmount();
});

it("sagt nur bei anderen Agenten, wer arbeitet, und erklärt sein Menü nicht (elements.md v13, Punkt 15)", () => {
  const runs = [{ id: "r1", data: { agentID: MAIN_AGENT_ID } }, { id: "r2", data: { agentID: "a1" } }];
  const snap = { tasks: [], runs, agents: [{ id: "a1", name: "Researcher" }] } as unknown as AgentSnapshot;
  const items = runs.map((r) => ({ key: r.id, kind: "running", title: "Job " + r.id, group: "running", atMs: now, runID: r.id })) as unknown as HomeItem[];
  const none = () => undefined;
  const host = document.createElement("main"), root = createRoot(host);
  document.body.append(host);
  flushSync(() => root.render(<PhoneStart name="Home" pages={[]} snap={snap} items={items} now={now} ai approvals={null} onOpenPage={none} onNavigate={none}
    onItem={none} onDone={none} onAgenda={none} onBriefing={none} onCustomize={none} onRefresh={async () => undefined} />));
  expect([...host.querySelectorAll("[data-testid=phone-running] .based-phone-row-text")].map((r) => [...r.children].map((c) => c.textContent))).toEqual([["Job r1"], ["Job r2", "Researcher"]]);
  flushSync(() => host.querySelector<HTMLElement>("[aria-label=More]")!.click());
  expect([...document.querySelectorAll("[role=menuitem]")].map((i) => i.textContent)).toEqual(["Agenda", "Print briefing…", "Customize Home…", "Settings"]);
  root.unmount();
  host.remove();
});
