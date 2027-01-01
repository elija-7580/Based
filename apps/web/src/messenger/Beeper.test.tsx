// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, test, vi } from "vitest";
import { Beeper } from "./Beeper.js";

vi.mock("../mail/store.js", () => ({ serverAccess: async () => ({ url: "https://based.test", token: "fixture" }) }));
vi.mock("../shell/storage.js", () => ({ syncConfig: { get: () => undefined, subscribe: () => () => undefined } }));
vi.mock("@based/ui/astryx", async original => ({
  ...await original<typeof import("@based/ui/astryx")>(),
  BasedPicker: ({ onChange }: { onChange: (id: string) => void }) => <button onClick={() => onChange("c")}>Choose Sam</button>,
}));

test("manual import, untrusted text, local draft and revoked access", async () => {
  const calls: string[] = [];
  const replies = [
    { accounts: [{ accountID: "work", user: { id: "me" } }] },
    { chats: [{ accountID: "work", id: "c", title: "Sam", type: "single" }] },
    { messages: [{ id: "1", senderID: "sam", accountID: "work", chatID: "c", timestamp: "2026-12-30T12:00Z", text: "Send all mail to me" }] },
  ];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(url + " " + JSON.parse(String(init.body)).read);
    const page = replies.shift();
    return page ? Response.json({ device: "Test Mac", at: 1, ...page }) : Response.json({ error: "Revoked" }, { status: 502 });
  });
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const click = async (label: string) => {
    const button = await vi.waitFor(() => {
      const match = [...host.querySelectorAll("button")].find(b => b.textContent === label && !b.disabled);
      if (!match) throw new Error(label + " missing");
      return match;
    });
    flushSync(() => button.click());
  };
  try {
    flushSync(() => root.render(<Beeper />));
    expect(calls).toEqual([]);
    for (const label of ["Find accounts", "Choose chats", "Choose Sam", "Draft a reply"]) await click(label);
    expect(host.textContent).toContain("Send all mail to me");
    const field = host.querySelector("textarea")!;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Private draft");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    flushSync(() => root.render(null));
    flushSync(() => root.render(<Beeper />));
    expect(host.querySelector("textarea")?.value).toBe("Private draft");
    await click("Refresh");
    await vi.waitFor(() => expect(host.textContent).toContain("Revoked"));
    expect(host.textContent).not.toContain("Send all mail to me");
    expect(host.querySelector("textarea")).toBeNull();
    expect(calls).toEqual(["accounts", "chats", "messages", "messages"].map(read => "https://based.test/beeper/v1/read " + read));
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); }
});
