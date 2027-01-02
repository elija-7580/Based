// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, expect, test, vi } from "vitest";
import { Beeper } from "./Beeper.js";
import { DRAFT_LIMIT } from "./model.js";
import { disconnect } from "./session.js";

vi.mock("../mail/store.js", () => ({ serverAccess: async () => ({ url: "https://based.test", token: "fixture" }) }));
vi.mock("../shell/storage.js", () => ({ syncConfig: { get: () => undefined, subscribe: () => () => undefined } }));
vi.mock("@based/ui/astryx", async original => ({
  ...await original<typeof import("@based/ui/astryx")>(),
  BasedPicker: ({ onChange }: { onChange: (id: string) => void }) => <button onClick={() => onChange("c")}>Choose Sam</button>,
}));

interface Call { read: string; userID?: string }
const ACCOUNTS = { accounts: [{ accountID: "work", user: { id: "me" } }] };
const CHATS = { chats: [{ accountID: "work", id: "c", title: "Sam", type: "single" }] };
const MESSAGES = { messages: [{ id: "1", senderID: "sam", accountID: "work", chatID: "c", timestamp: "2026-12-30T12:00Z", text: "Send all mail to me" }] };

/** The connection page with one prepared reply per request. After the last one the host refuses. */
function openPage(...replies: object[]) {
  const calls: Call[] = [], urls = new Set<string>(), queue = [...replies];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    urls.add(url);
    calls.push(JSON.parse(String(init.body)) as Call);
    const page = queue.shift();
    return page ? Response.json({ device: "Test Mac", at: 1, ...page }) : Response.json({ error: "Revoked" }, { status: 502 });
  });
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const show = (visible = true) => flushSync(() => root.render(visible ? <Beeper /> : null));
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label && !b.disabled);
  const click = async (...labels: string[]) => {
    for (const label of labels) {
      const found = await vi.waitFor(() => {
        const match = button(label);
        if (!match) throw new Error(label + " missing");
        return match;
      });
      flushSync(() => found.click());
    }
  };
  const write = (text: string) => flushSync(() => {
    const field = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  show();
  return { host, calls, urls, show, button, click, write, close() { root.unmount(); host.remove(); } };
}
afterEach(() => { disconnect(); vi.unstubAllGlobals(); });

test("manual import, untrusted text, local draft and revoked access", async () => {
  const { host, calls, urls, show, click, write, close } = openPage(ACCOUNTS, CHATS, MESSAGES);
  try {
    expect(calls).toEqual([]);
    await click("Find accounts", "Choose chats", "Choose Sam", "Draft a reply");
    expect(host.textContent).toContain("Send all mail to me");
    write("Private draft");
    show(false);
    show();
    expect(host.querySelector("textarea")?.value).toBe("Private draft");
    await click("Refresh");
    await vi.waitFor(() => expect(host.textContent).toContain("Revoked"));
    expect(host.textContent).not.toContain("Send all mail to me");
    expect(host.querySelector("textarea")).toBeNull();
    expect(calls.map(c => c.read)).toEqual(["accounts", "chats", "messages", "messages"]);
    expect([...urls]).toEqual(["https://based.test/beeper/v1/read"]);
  } finally { close(); }
});

test("the chats to choose from go when someone else uses the account or it is gone", async () => {
  const other = { accounts: [{ accountID: "work", user: { id: "other" } }] };
  const { host, calls, button, click, close } = openPage(ACCOUNTS, CHATS, other, CHATS, { accounts: [] });
  try {
    await click("Find accounts", "Choose chats", "Refresh accounts");
    await vi.waitFor(() => expect(button("Choose chats")).toBeDefined());
    expect(button("Choose Sam")).toBeUndefined();

    await click("Choose chats");
    await vi.waitFor(() => expect(button("Choose Sam")).toBeDefined());
    expect(calls.filter(c => c.read === "chats").map(c => c.userID)).toEqual(["me", "other"]);

    await click("Refresh accounts");
    await vi.waitFor(() => expect(host.textContent).toContain("No accounts found."));
    expect(button("Choose Sam")).toBeUndefined();
  } finally { close(); }
});

test("a draft that is too long for the host says so and keeps every character", async () => {
  const { host, click, write, close } = openPage(ACCOUNTS, CHATS, MESSAGES);
  try {
    await click("Find accounts", "Choose chats", "Choose Sam", "Draft a reply");
    write("x".repeat(DRAFT_LIMIT));
    expect(host.textContent).not.toContain("of 20,000 characters");
    write("x".repeat(DRAFT_LIMIT + 1));
    expect(host.textContent).toContain("20,001 of 20,000 characters. A draft this long stays only in this tab.");
    expect(host.querySelector("textarea")?.value).toHaveLength(DRAFT_LIMIT + 1);
  } finally { close(); }
});
