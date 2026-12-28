// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { foldTranscript, type StoredChatEvent } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ChatMessages, PREVIEW_UNCHECKED } from "./ChatMessages.js";
import type { PendingApproval } from "./controller.js";

const turn = (text: string, done: boolean): StoredChatEvent[] => [
  { type: "userMessage", text }, { type: "toolUse", id: "call_0", name: "create_page", input: { title: text } },
  ...(done ? [{ type: "toolResult", id: "call_0", output: "ok", isError: false }, { type: "result", text: "", isError: false }] : [{ type: "permissionRequest", id: "call_0", name: "create_page" }]),
];

it("asks once, in the running answer, and answers exactly that request after its preview arrived", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host), onAnswer = vi.fn();
  const items = foldTranscript([...turn("one", true), ...turn("two", false)]).items;
  const show = (p: Partial<PendingApproval>) => flushSync(() => root.render(<ChatMessages items={items} running empty={null} onRetry={() => undefined} onAnswer={onAnswer}
    approvals={[{ key: "approval-7", call: { id: "call_0", name: "create_page", arguments: { title: "two" } }, resolve: () => undefined, ...p }]} />));
  const allow = () => [...host.querySelectorAll<HTMLButtonElement>("[data-testid=chat-approval] button")].filter((b) => b.textContent?.includes("Allow"));
  try {
    show({ checking: true });
    expect(allow()).toHaveLength(1);
    allow()[0]!.click();
    expect(onAnswer).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Checking what would change…");
    show({ checking: false, unchecked: true });
    expect(host.textContent).toContain(PREVIEW_UNCHECKED);
    expect(host.querySelector("[data-testid=request-preview]")?.textContent).toContain('"title": "two"');
    [...host.querySelectorAll<HTMLButtonElement>("[data-testid=chat-approval] button")].find((b) => b.textContent?.includes("Deny"))!.click();
    expect(onAnswer).toHaveBeenCalledWith("approval-7", false);
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); }
});

it("does not show a step as running after the answer was cut off, and says what to check before Retry", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const mail: StoredChatEvent[] = [{ type: "userMessage", text: "send it" }, { type: "toolUse", id: "call_0", name: "send_mail", input: { to: "ada@example.com" } }];
  const read: StoredChatEvent[] = [{ type: "userMessage", text: "look" }, { type: "toolUse", id: "call_0", name: "search_pages", input: { query: "a" } }];
  const show = (events: StoredChatEvent[], p: { running?: boolean; resumable?: boolean }) => flushSync(() => root.render(<ChatMessages items={foldTranscript(events).items} running={p.running ?? false}
    resumable={p.resumable ?? true} empty={null} approvals={[]} onRetry={() => undefined} onAnswer={() => undefined} />));
  try {
    show(mail, {});
    expect(host.querySelector(".chat-step")?.textContent).toContain("Not confirmed");
    expect(host.textContent).toContain("may already be done. Check before you retry.");
    // Whether it was allowed before the app went away is not stored, so it may have run as well.
    show([...mail, { type: "permissionRequest", id: "call_0", name: "send_mail", input: { to: "ada@example.com" } } as StoredChatEvent], {});
    expect(host.querySelector(".chat-step")?.textContent).toContain("Not confirmed");
    expect(host.textContent).toContain("may already be done. Check before you retry.");
    // Another window can still be working on it.
    show(mail, { resumable: false });
    expect(host.textContent).not.toContain("Not confirmed");
    show(mail, { running: true });
    expect(host.textContent).not.toContain("Not confirmed");
    show([...mail, ...read], { running: true });
    expect(host.textContent).toContain("Not confirmed");
    show(read, {});
    expect(host.textContent).not.toContain("Check before you retry");
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); }
});

it("ein langes Gespräch steht ohne `chat` (CLI, Coding) gleich ganz da, im Chat zuerst mit den neuesten Nachrichten", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const items = foldTranscript(Array.from({ length: 20 }, (_, i) => turn(`note ${i}`, true)).flat()).items;
  const shown = (chat?: string) => {
    const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
    try {
      flushSync(() => root.render(<ChatMessages chat={chat} items={items} running={false} empty={null} approvals={[]} onRetry={() => undefined} onAnswer={() => undefined} />));
      return host.querySelectorAll('[data-testid="user-message"], [data-testid="assistant-message"]').length;
    } finally { root.unmount(); host.remove(); }
  };
  try {
    expect(shown()).toBe(40);
    expect(shown("c1")).toBe(8);
  } finally { vi.unstubAllGlobals(); }
});

it("M221: eine leere Antwort sagt es und bietet Retry an", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host), onRetry = vi.fn();
  const items = foldTranscript([{ type: "userMessage", text: "Hello" }, { type: "result", text: "", isError: false }]).items;
  try {
    flushSync(() => root.render(<ChatMessages items={items} running={false} empty={null} approvals={[]} onRetry={onRetry} onAnswer={() => undefined} />));
    expect(host.textContent).toContain("The model sent an empty answer");
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Retry"))!.click();
    expect(onRetry).toHaveBeenCalledOnce();
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); }
});
