// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { syncConfig } from "../shell/storage.js";
import { mount } from "../shell/testDom.js";
import { ConnectAIAppsDialog } from "./AIAppsSection.js";

let ui: ReturnType<typeof mount> | undefined;
afterEach(() => { ui?.unmount(); ui = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function open(answer: (path: string, method: string) => Response | undefined) {
  const saved = { url: "https://a.example", token: "bdo_me" };
  vi.spyOn(syncConfig, "get").mockReturnValue(saved);
  const request = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.slice(saved.url.length);
    return answer(path, init.method ?? "GET") ?? (path.endsWith("/commands") ? Response.json({ commands: [{ name: "search", group: "pages", write: false, approval: "none", available: true }] })
      : Response.json({ devices: [{ id: "me", name: "My Mac", createdAt: 1 }, { id: "mcp-1", name: "Cursor", createdAt: 1, scope: "mcp" }], current: "me" }));
  });
  vi.stubGlobal("fetch", request);
  ui = mount(<ConnectAIAppsDialog open initialTarget="server" onClose={() => {}} onOpenSync={() => {}} />);
  return request;
}

it("this device cannot revoke its own access, others can be revoked", async () => {
  open(() => undefined);
  await vi.waitFor(() => expect(ui!.button("Revoke Cursor")).toBeDefined());
  expect(ui!.text()).toContain("Owner access · This device");
  expect(ui!.button("Revoke My Mac")).toBeUndefined();
});

it("a new app may read and save memories, nothing else", async () => {
  const c = (name: string, write: boolean, available = true) => ({ name, group: "x", write, approval: "none", available });
  const request = open((path, method) => path.endsWith("/commands") ? Response.json({ commands: [c("search", false), c("remember", true), c("create_page", true), c("mail_read", false, false)] })
    : path === "/devices/mcp" && method === "POST" ? Response.json({ token: "bdm_ok", device: { id: "new" } }) : undefined);
  await vi.waitFor(() => expect(ui!.text()).toContain("2 commands · 1 write"));
  ui!.press("Copy setup for Claude Code");
  await vi.waitFor(() => expect(ui!.text()).toContain("turn auto memory off"));
  const sent = request.mock.calls.find(([url, init]) => url.endsWith("/devices/mcp") && init?.method === "POST")![1]!.body as string;
  expect(JSON.parse(sent)).toMatchObject({ commands: ["search", "remember"] });
});

it("reports a refused revoke and keeps the app listed", async () => {
  open((_, method) => method === "DELETE" ? Response.json({}, { status: 500 }) : undefined);
  await vi.waitFor(() => expect(ui!.button("Revoke Cursor")).toBeDefined());
  ui!.press("Revoke Cursor");
  ui!.press("Revoke");
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("500"));
  expect(ui!.button("Revoke Cursor")).toBeDefined();
});

it("removes a token again when the server issued a wider one than asked for", async () => {
  const request = open((path, method) => path === "/devices/mcp" && method === "POST" ? Response.json({ token: "bdo_wide", device: { id: "wide" } }) : undefined);
  await vi.waitFor(() => expect([...document.querySelectorAll<HTMLButtonElement>("button")].some((b) => /Copy setup/.test(b.textContent ?? "") && !b.disabled && b.getAttribute("aria-disabled") !== "true")).toBe(true));
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => /Copy setup/.test(b.textContent ?? ""))!.click();
  await vi.waitFor(() => expect(request.mock.calls.some(([url, init]) => url.endsWith("/devices/wide") && init?.method === "DELETE")).toBe(true));
  await vi.waitFor(() => expect(ui!.text()).toContain("did not issue an MCP-only token"));
});
