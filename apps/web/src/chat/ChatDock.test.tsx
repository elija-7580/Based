// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { History, Route } from "../shell/router.js";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { ChatDock } from "./ChatDock.js";
import { setMainInPanel } from "./panel.js";

const controller = { getState: () => ({ chatID: "different" }), follow: () => undefined };
vi.mock("./runtime.js", async () => ({ ...await import("./panel.js"), chatController: () => controller }));
vi.mock("./ChatView.js", () => ({ ChatView: () => null }));

let view: ReturnType<typeof mountView>;
afterEach(() => { view.close(); vi.unstubAllGlobals(); });

it.each([
  { name: "chat", projectID: "portfolio" },
  { name: "chat", id: "main" },
  { name: "chat", id: "different" },
] as const)("Shift+Mod+J docks and expands the same route %j over a previously open panel", (route) => {
  const state = { chats: [], agents: { runs: [] } };
  const client = { subscribe: () => () => undefined, getState: () => state } as unknown as StoreClient;
  const navigate = vi.fn(), leaveArea = vi.fn();
  const history = { route, navigate, leaveArea } as unknown as History;
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { setItem: storage.set.bind(storage), getItem: storage.get.bind(storage) });
  localStorage.setItem("based.chatOpen", "1");
  setMainInPanel(!("id" in route && route.id === "main"));
  const draw = (at: Route) => <ChatDock client={client} history={history} route={at} />;
  view = mountView(draw(route));
  const toggle = () => view.key(view.host, { key: "J", metaKey: true, shiftKey: true });
  toggle();
  expect(leaveArea).toHaveBeenCalledWith("chat");
  view.render(draw({ name: "library" }));
  expect(view.host.querySelector('[data-testid="chat-dock"]')).toBeTruthy();
  toggle();
  expect(navigate.mock.calls[0]?.[0]).toEqual(route);
});
