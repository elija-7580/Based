// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// „Open run“ an einem Sicherheitshinweis (#855): Nur eine frische, vollständige Antwort für dieselbe Sitzung öffnet den Lauf.
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { later, mount, settle } from "../../shell/testDom.js";
import type { ShellState } from "../../worker/client.js";
import { ActivityLogSection } from "./ActivityLog.js";
import type { SettingsSectionProps } from "./registry.js";

interface Session { url: string; token: string }
const signedIn: Session = { url: "https://based.example.org", token: "t" };
const h = vi.hoisted(() => ({ session: undefined as { url: string; token: string } | undefined, listeners: new Set<() => void>() }));
vi.mock("../../shell/activityLog.js", async (load) => ({ ...(await load<object>()), readActivity: async () => ({ state: "ok", entries: [], more: false }), readRetention: async () => undefined }));
vi.mock("../../shell/storage.js", async (load) => ({ ...(await load<object>()), syncConfig: {
  subscribe: (f: () => void) => { h.listeners.add(f); return () => h.listeners.delete(f); }, get: () => h.session,
} }));

const LINK = "Open run: create page", ROW = "create page · 3 requests declined", UNCHECKED = "Some recent activity could not be checked.";
const notice = (values: object = {}) => ({ id: "d1", rule: "repeated_denial", first: 1000, last: 2000, count: 3, tool: "create_page", runID: "run-1", ...values });
const answer = (notices: object[] = [notice()], status = "ok") => Response.json({ status, notices });
const navigate = vi.fn(), request = vi.fn<() => Promise<Response>>();
const props = { client: {}, state: { titles: new Map() } as unknown as ShellState, navigate, appearance: {} } as unknown as SettingsSectionProps;
let ui: ReturnType<typeof mount>;

const show = async () => {
  ui = mount(<ActivityLogSection {...props} />);
  await settle();
  expect(ui.button(LINK)).toBeDefined();
};
beforeEach(() => {
  h.session = signedIn;
  request.mockImplementation(async () => answer());
  vi.stubGlobal("fetch", request);
});
afterEach(() => { ui.unmount(); h.listeners.clear(); navigate.mockReset(); request.mockReset(); vi.unstubAllGlobals(); });

it("opens the run once the server confirms the same notice again", async () => {
  await show();
  const checking = later<Response>();
  request.mockReturnValueOnce(checking.promise);
  ui.press(LINK);
  await settle();
  expect(navigate).not.toHaveBeenCalled();
  checking.resolve(answer([notice({ count: 4 })]));
  await settle();
  expect(navigate.mock.calls).toEqual([[{ name: "agent", id: "run-1" }]]);
});

it.each<[string, () => Promise<Response>, boolean]>([
  ["the connection fails", async () => { throw new TypeError("network"); }, true],
  ["the server fails", async () => Response.json({}, { status: 503 }), true],
  ["the answer is incomplete", async () => answer([notice()], "partial"), true],
  ["the answer is unreadable", async () => new Response("<html>"), true],
  ["access was refused", async () => Response.json({}, { status: 403 }), false],
  ["the session has ended", async () => Response.json({}, { status: 401 }), false],
  ["the notice is gone", async () => answer([]), false],
  ["the run is gone", async () => answer([notice({ runID: undefined })]), true],
])("does not open the known run and removes its link when %s", async (_, reply, keepsRow) => {
  await show();
  request.mockImplementationOnce(reply);
  ui.press(LINK);
  await settle();
  expect(navigate).not.toHaveBeenCalled();
  expect(ui.button(LINK)).toBeUndefined();
  expect(ui.text().includes(ROW)).toBe(keepsRow);
});

it("does not open another run that took the place of the one shown", async () => {
  await show();
  request.mockImplementation(async () => answer([notice({ runID: "run-2" })]));
  ui.press(LINK);
  await settle();
  expect(navigate).not.toHaveBeenCalled();
  ui.press(LINK);
  await settle();
  expect(navigate.mock.calls).toEqual([[{ name: "agent", id: "run-2" }]]);
});

it("removes the link after a failed refresh and offers it again after a complete one", async () => {
  await show();
  request.mockImplementationOnce(async () => Response.json({}, { status: 503 }));
  window.dispatchEvent(new Event("online"));
  await settle();
  expect(ui.button(LINK)).toBeUndefined();
  expect(ui.text()).toContain(ROW);
  expect(ui.text()).toContain(UNCHECKED);
  window.dispatchEvent(new Event("online"));
  await settle();
  expect(ui.button(LINK)).toBeDefined();
  expect(ui.text()).not.toContain(UNCHECKED);
});

it("checks and opens once on a double click", async () => {
  await show();
  const before = request.mock.calls.length, link = ui.button(LINK)!;
  // Beide Klicks kommen an, bevor React den Knopf sperrt.
  flushSync(() => { link.click(); link.click(); });
  await settle();
  expect(request.mock.calls.length - before).toBe(1);
  expect(navigate).toHaveBeenCalledTimes(1);
});

it("does not lose the click to a refresh that runs at the same time", async () => {
  await show();
  const old = later<Response>(), checking = later<Response>();
  request.mockReturnValueOnce(old.promise).mockReturnValueOnce(checking.promise);
  window.dispatchEvent(new Event("online"));
  ui.press(LINK);
  window.dispatchEvent(new Event("online"));
  expect(request).toHaveBeenCalledTimes(3);
  checking.resolve(answer());
  await settle();
  expect(navigate).toHaveBeenCalledTimes(1);
  // Die ältere Antwort kommt zuletzt und ändert nichts mehr.
  old.resolve(answer([]));
  await settle();
  expect(ui.text()).toContain(ROW);
});

it("opens nothing when the view was closed during the check", async () => {
  await show();
  const checking = later<Response>();
  request.mockReturnValueOnce(checking.promise);
  ui.press(LINK);
  ui.render(null);
  checking.resolve(answer());
  await settle();
  expect(navigate).not.toHaveBeenCalled();
});

it.each<[string, Session | undefined, boolean]>([
  ["another account signed in", { ...signedIn, token: "other" }, true],
  ["another account signed in and the view has not heard of it", { ...signedIn, token: "other" }, false],
  ["the server changed", { ...signedIn, url: "https://other.example.org" }, false],
  ["the session was signed out", undefined, false],
])("opens nothing with a late answer after %s", async (_, next, notified) => {
  await show();
  const checking = later<Response>();
  request.mockReturnValueOnce(checking.promise).mockImplementation(async () => answer([]));
  ui.press(LINK);
  h.session = next;
  if (notified) flushSync(() => h.listeners.forEach(f => f()));
  checking.resolve(answer());
  await settle();
  expect(navigate).not.toHaveBeenCalled();
  expect(ui.text()).not.toContain(ROW);
});
