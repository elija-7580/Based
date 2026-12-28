// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CodingScreen } from "./CodingScreen.js";

const connection = { url: "https://coding.example", token: "test" };
const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const state = {
  agents: [], sessions: [], selected: undefined, events: [], items: [], loading: false,
  inbox: [{ id: "request", agent: "Test", title: "cat notes.txt", argument: "cat notes.txt", options: [] }],
};
const model = {
  client: { opts: { ...connection, fetch } }, watch: () => () => undefined, refreshSessions: vi.fn(),
  getState: () => state, subscribe: () => () => {},
};
vi.mock("./connection.js", () => ({
  useCodingConnection: () => ({ connection }),
  codingModelFor: () => model,
}));

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});

it("shows an approval argument separately even when the title is identical", async () => {
  fetch.mockImplementation(async url => Response.json(url.endsWith("/accounts") ? { accounts: [] } : []));
  await act(async () => root.render(<CodingScreen />));
  expect(host.querySelector("[data-testid=coding-permission] .coding-mono")?.textContent).toBe("cat notes.txt");
});

it("offers an explicit retry only for a failed reset, then refreshes the sessions when it starts", async () => {
  vi.useFakeTimers();
  const failed = { id: "one", agentId: "claude", at: Date.now() - 10_000, failed: true };
  const waiting = { id: "two", agentId: "codex", at: Date.now() + 60_000, failed: false };
  let runs = [failed, waiting];
  const actions: [string, unknown][] = [];
  fetch.mockImplementation(async (url, init) => {
    if (url.endsWith("/accounts")) return Response.json({ accounts: [] });
    if (init.method === "POST") {
      actions.push([url, JSON.parse(String(init.body))]);
      runs = url.endsWith("/one") ? [{ ...failed, failed: false }, waiting] : [];
    }
    return Response.json(runs);
  });
  await act(async () => root.render(<CodingScreen />));
  const section = host.querySelector('[aria-label="Scheduled sessions"]')!;
  const buttons = (text: string) => [...section.querySelectorAll("button")].filter(b => b.textContent === text);
  expect(section.textContent).toContain("claude · Could not resume");
  expect(section.textContent).toContain("codex · Waiting for a reset");
  expect(buttons("Try again")).toHaveLength(1);
  expect(buttons("Stop")).toHaveLength(2);
  expect(actions).toEqual([]);
  await act(async () => buttons("Try again")[0]!.click());
  expect(actions).toEqual([["https://coding.example/coding/resets/one", { action: "retry" }]]);
  expect(buttons("Try again")).toHaveLength(0);
  expect(section.textContent).toContain("claude · Waiting for a reset");
  runs = [waiting];
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(model.refreshSessions).toHaveBeenCalledOnce();
  expect(section.textContent).not.toContain("claude");
  await act(async () => buttons("Stop")[0]!.click());
  expect(actions[1]).toEqual(["https://coding.example/coding/resets/two", { action: "stop" }]);
  expect(section.isConnected).toBe(false);
});
