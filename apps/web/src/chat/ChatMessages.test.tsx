// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { foldTranscript, type StoredChatEvent } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ChatMessages, PREVIEW_UNCHECKED, usageLine } from "./ChatMessages.js";
import type { PendingApproval } from "./controller.js";

const turn = (text: string, done: boolean): StoredChatEvent[] => [
  { type: "userMessage", text }, { type: "toolUse", id: "call_0", name: "create_page", input: { title: text } },
  ...(done ? [{ type: "toolResult", id: "call_0", output: "ok", isError: false }, { type: "result", text: "", isError: false }] : [{ type: "permissionRequest", id: "call_0", name: "create_page" }]),
];

it("names the cost basis next to an amount and leaves known prices and older answers unchanged", () => {
  const usage = { inputTokens: 10_000, outputTokens: 2_000, costUSD: 0.05, estimated: true };
  const known = usageLine(usage);
  expect(known).toMatch(/ tokens · ~/);
  expect(known).not.toMatch(/API price unknown|Subscription|Local/);
  expect(usageLine({ ...usage, costBasis: "api" })).toBe(known);
  expect(usageLine({ ...usage, costBasis: "unknown" })).toBe(known + " · API price unknown");
  expect(usageLine({ ...usage, costUSD: 0, costBasis: "local" })).toMatch(/^\S+ tokens · Local$/);
  expect(usageLine({ ...usage, costUSD: 0, costBasis: "subscription" })).toMatch(/^\S+ tokens · Subscription$/);
});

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

it("keeps the answer and one live decision visible above thirty completed technical steps", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host), onAnswer = vi.fn();
  const events: StoredChatEvent[] = [{ type: "userMessage", text: "Check the build" }];
  for (let i = 0; i < 30; i++) {
    const id = "step-" + i;
    events.push({ type: "toolUse", id, name: i % 2 ? "node check.js" : "Guardian Review", input: { kind: i % 2 ? "execute" : "think" } },
      { type: "toolResult", id, output: "success " + i, isError: false });
  }
  events.push({ type: "toolUse", id: "failed", name: "node lint.js", input: { kind: "execute" } },
    { type: "toolResult", id: "failed", output: "One check failed", isError: true },
    { type: "text", text: "The report is ready." },
    { type: "toolUse", id: "pending", name: "create_page", input: { title: "Report" } },
    { type: "permissionRequest", id: "pending", name: "create_page" });
  const items = foldTranscript(events).items;
  try {
    flushSync(() => root.render(<ChatMessages items={items} running empty={null} onRetry={vi.fn()} onAnswer={onAnswer} actions={{ busy: false, rewrite: vi.fn() }}
      approvals={[{ key: "pending-once", call: { id: "pending", name: "create_page", arguments: { title: "Report" } }, resolve: vi.fn() }]} />));
    // #690: collapsed, only the decision stands; the commands are one line.
    expect(host.querySelectorAll("[data-testid=tool-card]")).toHaveLength(1);
    expect(host.querySelector("[data-testid=chat-activity]")?.textContent).toContain("1 didn’t work");
    flushSync(() => [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")?.startsWith("Show details"))!.click());
    const trace = host.querySelector<HTMLElement>('[data-testid=tool-card][data-count="30"]')!;
    expect(trace?.textContent).toContain("Checks and commands");
    expect(host.textContent).toContain("The report is ready.");
    expect(host.querySelectorAll("[data-testid=chat-approval]")).toHaveLength(1);
    expect(host.querySelectorAll('[data-testid=tool-card][data-status=failed]')).toHaveLength(1);
    expect(host.querySelectorAll("[data-testid=tool-card]")).toHaveLength(3);
    flushSync(() => trace.querySelector("button")!.click());
    const details = trace.querySelectorAll("[data-testid=tool-card]");
    expect(details).toHaveLength(30);
    expect(details[0]?.textContent).toContain("Safety review");
    expect(details[29]?.textContent).toContain("Run command");
    flushSync(() => trace.querySelector("button")!.click());
    expect(host.querySelectorAll("[data-testid=tool-card]")).toHaveLength(3);
    expect(onAnswer).not.toHaveBeenCalled();
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); }
});
