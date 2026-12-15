// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { fromMs, newTask, type AgentSnapshot } from "@based/brain";
import { AgentOverview } from "./AgentOverview.js";

test("review opens the actual question, respects read-only and sends only the selected answer", async () => {
  // jsdom has dialog elements but does not implement the modal methods.
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const now = Date.now();
  const snap: AgentSnapshot = {
    tasks: [{ id: "q", title: "Schedule call", data: { ...newTask("Schedule call", fromMs(now)), state: "question",
      question: { text: "Which day?", options: ["Monday", "Tuesday"] } } }],
    runs: [], projects: [], schedules: [], spentEUR: 0, main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } },
  };
  const runner = { answer: vi.fn(async () => {}), confirm: vi.fn(async () => {}), dismiss: vi.fn(async () => {}) };
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const render = (readOnly: boolean) => flushSync(() => root.render(<AgentOverview snap={snap} now={now} readOnly={readOnly} runner={runner} onNavigate={vi.fn()} />));
  const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  try {
    render(true);
    flushSync(() => button("Review")!.click());
    expect(document.querySelector("dialog[open]")?.textContent).toContain("Which day?");
    expect(button("Tuesday")).toBeUndefined();
    render(false);
    expect(runner.answer).not.toHaveBeenCalled();
    flushSync(() => button("Tuesday")!.click());
    expect(runner.answer).toHaveBeenCalledExactlyOnceWith("q", "Tuesday");
    expect(runner.confirm).not.toHaveBeenCalled();
    expect(runner.dismiss).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.querySelector('[data-testid="agent-request"]')).toBeNull());
  } finally { root.unmount(); host.remove(); Object.assign(proto, { showModal, close }); }
});
