// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { fromMs, newTask, type AgentSnapshot } from "@based/brain";
import { AgentRequest } from "./AgentRequest.js";

test("the request shows the actual question, respects read-only and sends only the selected answer", async () => {
  const now = Date.now();
  const snap: AgentSnapshot = {
    tasks: [{ id: "q", title: "Schedule call", data: { ...newTask("Schedule call", fromMs(now)), state: "question",
      question: { text: "Which day?", options: ["Monday", "Tuesday", "File as note"] } } }],
    runs: [], projects: [], schedules: [], spentEUR: 0, main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } },
  };
  const runner = { answer: vi.fn(async () => {}), confirm: vi.fn(async () => {}), dismiss: vi.fn(async () => {}) };
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const render = (readOnly: boolean) => flushSync(() => root.render(<AgentRequest snap={snap} task={snap.tasks[0]!} readOnly={readOnly} runner={runner} onSettings={vi.fn()} />));
  const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  try {
    render(true);
    expect(host.textContent).toContain("Which day?");
    expect(button("Tuesday")).toBeUndefined();
    render(false);
    expect([...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "File as note")).toHaveLength(1);
    expect(runner.answer).not.toHaveBeenCalled();
    flushSync(() => button("Tuesday")!.click());
    expect(runner.answer).toHaveBeenCalledExactlyOnceWith("q", "Tuesday");
    expect(runner.confirm).not.toHaveBeenCalled();
    expect(runner.dismiss).not.toHaveBeenCalled();
  } finally { root.unmount(); host.remove(); }
});
