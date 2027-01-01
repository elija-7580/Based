// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AgentSnapshot } from "@based/brain";
import type { ShellState } from "../worker/client.js";
import type { SyncConfig } from "../worker/protocol.js";
import type { History } from "../shell/router.js";
import { ActivityToggle, ProjectActivity, useProjectActivity } from "./ProjectActivity.js";

const scope = vi.hoisted(() => ({ guest: false, shelf: false, device: "first", server: undefined as SyncConfig | undefined, call: vi.fn() }));
vi.mock("../shell/storage.js", () => ({
  syncConfig: { get: () => scope.server, subscribe: () => () => undefined, unread: () => false },
  deviceNode: { get: () => scope.device },
}));
vi.mock("../shell/guest.js", () => ({ isGuest: () => scope.guest }));
vi.mock("../shell/account.js", () => ({ call: scope.call }));
vi.mock("./ArtifactWorkspace.js", () => ({ useShelfOpen: () => scope.shelf }));

const navigate = vi.fn();
const stores = new Map<string, string>();
let root: Root, host: HTMLElement;
const run = (id: string, projectID: string, status = "needsYou") => ({
  id, name: id, createdAt: 1, updatedAt: 2,
  data: { v: 1, projectID, kind: "subagent", agentID: "a", status, title: id, startedAt: 1, costEUR: 0 },
});
const runs = [run("First request", "one"), run("Second request", "two"), run("Background", "one", "running")];
function Harness({ id, source }: { id: string; source: typeof runs }) {
  const snap = { projects: [{ id: "one", name: "One", data: { codeFolder: "/example" } }, { id: "two", name: "Two" }], tasks: [], runs: source } as unknown as AgentSnapshot;
  const state = { ready: true, agents: snap, status: { state: scope.server ? "synced" : "local" } } as ShellState;
  const activity = useProjectActivity(state, id, true);
  return <>
    <ActivityToggle activity={activity} />
    <ProjectActivity activity={activity} snap={snap} history={{ navigate } as unknown as History} />
  </>;
}
const render = (id = "one", source = runs) => flushSync(() => root.render(<Harness id={id} source={source} />));
const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.startsWith(label) || b.getAttribute("aria-label") === label);
const click = (label: string) => flushSync(() => button(label)!.click());
const panel = () => host.querySelector("aside");
const preview = async () => {
  await vi.waitFor(() => expect(button("Show project activity")).toBeTruthy());
  click("Show project activity");
};
beforeEach(() => {
  scope.device = "first"; scope.server = undefined; scope.guest = scope.shelf = false;
  scope.call.mockReset(); stores.clear(); navigate.mockReset();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stores.get(key) ?? null,
    setItem: (key: string, value: string) => stores.set(key, value),
    removeItem: (key: string) => stores.delete(key),
  });
  host = document.createElement("main"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { root.unmount(); host.remove(); vi.unstubAllGlobals(); });

test("live project source opens the original run, follows changes and unpins without a workspace write", async () => {
  render(); await preview();
  expect(panel()?.textContent).toContain("First request");
  expect(panel()?.textContent).not.toContain("Second request");
  expect(stores.size).toBe(0);
  click("First request");
  expect(navigate).toHaveBeenCalledWith({ name: "agent", id: "First request" });
  click("Pin view on this device");
  expect([...stores.values()]).toEqual(["needsYou"]);
  render("one", runs.slice(1));
  expect(panel()?.textContent).toContain("Nothing needs you");
  click("Working");
  expect(panel()?.textContent).toContain("Background");
  click("Replace pinned view");
  expect([...stores.values()]).toEqual(["running"]);
  click("Unpin view");
  expect(stores.size).toBe(0);
  expect(panel()).toBeNull();
  expect(scope.call).not.toHaveBeenCalled();
});

test("reopening restores the pin only for its own project and device and yields to artifacts", async () => {
  render(); await preview(); click("Pin view on this device");
  root.unmount(); root = createRoot(host); render();
  await vi.waitFor(() => expect(panel()?.textContent).toContain("First request"));
  scope.shelf = true; render(); expect(panel()).toBeNull();
  scope.shelf = false; render("two"); expect(panel()).toBeNull();
  await preview();
  expect(panel()?.textContent).toContain("Second request");
  expect(panel()?.textContent).not.toContain("First request");
  scope.device = "second"; render(); expect(panel()).toBeNull();
  render("one"); await preview();
  expect(button("Pin view on this device")).toBeTruthy();
  render("missing"); expect(panel()).toBeNull();
});

test("the verified server account isolates pins, restricted and revoked access show no project data", async () => {
  const change = (login: string, role: string) => {
    scope.server = { url: "https://example.test", token: "synthetic-" + login };
    scope.call.mockResolvedValue({ ok: true, json: async () => ({ role, login }) });
    render();
  };
  change("admin1", "admin"); await preview(); click("Pin view on this device");
  expect([...stores.keys()].join()).not.toContain("admin1");
  change("admin2", "admin"); expect(panel()).toBeNull();
  await preview(); expect(button("Unpin view")).toBeUndefined();
  scope.call.mockResolvedValue({ ok: false });
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(panel()).toBeNull());
  change("member", "member");
  await vi.waitFor(() => expect(scope.call).toHaveBeenCalledTimes(4));
  expect(panel()).toBeNull();
  scope.guest = true; render();
  expect(button("Show project activity")).toBeUndefined();
});

test("an older identity reply cannot reveal a previous account's view", async () => {
  let resume!: (reply: Response) => void;
  scope.server = { url: "https://example.test", token: "synthetic" };
  scope.call.mockReturnValueOnce(new Promise(resolve => { resume = resolve; }));
  render();
  scope.server = { ...scope.server, token: "other" };
  scope.call.mockResolvedValue({ ok: false });
  render();
  resume(new Response(JSON.stringify({ role: "owner", login: "old" })));
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(button("Show project activity")).toBeUndefined();
  expect(panel()).toBeNull();
});

test("pull review requires an explicit start and invalidates the combined result on reorder", async () => {
  scope.server = { url: "https://example.test", token: "synthetic" };
  scope.call.mockResolvedValue({ ok: true, json: async () => ({ role: "owner", login: "owner" }) });
  const rows = [12, 17].map(number => ({ number, repository: "owner/app", target: "main", title: "Test change",
    head: String(number).repeat(20), base: "a".repeat(40), checks: "passing" }));
  const request = vi.fn().mockResolvedValueOnce(Response.json({ rows, checker: true }))
    .mockResolvedValueOnce(Response.json({ status: "failed", inputs: rows }));
  vi.stubGlobal("fetch", request);
  render(); await preview();
  click("Check pull requests together");
  const type = (index: number, value: string) => {
    const field = host.querySelectorAll("input")[index]!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    flushSync(() => field.dispatchEvent(new Event("input", { bubbles: true })));
  };
  type(0, "Owner/App"); type(1, "12, 12");
  expect(button("Load commits")!.disabled).toBe(true);
  type(1, "#12, 17"); click("Load commits");
  await vi.waitFor(() => expect(panel()?.textContent).toContain(rows[0]!.base));
  expect(panel()?.textContent).toContain(rows[1]!.head);
  expect(request).toHaveBeenCalledTimes(1);
  click("Check combination");
  await vi.waitFor(() => expect(panel()?.textContent).toContain("Combined · Checks failed"));
  expect(panel()?.textContent).toContain("CI passing");
  expect(JSON.parse(request.mock.calls[1]![1].body).expected.map((p: {number: number}) => p.number)).toEqual([12, 17]);
  type(1, "17, 12");
  expect(panel()?.textContent).toContain("Out of date");
  expect(button("Check combination")).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(2);
});
