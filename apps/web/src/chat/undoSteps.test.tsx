// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { foldTranscript, type StoredChatEvent } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ChatMessages, type ToolUndo } from "./ChatMessages.js";

const turn = (undo: string): StoredChatEvent[] => [
  { type: "userMessage", text: undo }, { type: "toolUse", id: "call_0", name: "create_page", input: { title: undo } },
  { type: "toolResult", id: "call_0", output: "ok", isError: false, undo }, { type: "result", text: "", isError: false },
];

it("shows the result of Undo at its own step only, and offers it again when it failed", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host), run = vi.fn();
  const items = foldTranscript([...turn("s:1"), ...turn("s:2")]).items;
  const show = (results: ToolUndo["results"]) => flushSync(() => root.render(<ChatMessages items={items} running={false} approvals={[]} empty={null} onRetry={() => undefined} onAnswer={() => undefined} undo={{ results, session: "s", run }} />));
  const buttons = () => [...host.querySelectorAll("[data-testid=tool-card]")].map((card) => [...card.querySelectorAll("button")].find((b) => b.textContent?.includes("Undo")));
  try {
    show({ "s:1": { text: "Undone.", ok: true } });
    expect(buttons().map(Boolean)).toEqual([false, true]);
    expect(host.querySelectorAll("[data-testid=tool-undone]")).toHaveLength(1);
    show({ "s:1": { text: "worker gone", ok: false } });
    expect(host.querySelector("[data-testid=tool-undo-failed]")?.textContent).toBe("worker gone");
    buttons()[0]!.click();
    expect(run).toHaveBeenCalledWith("s:1");
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); }
});
