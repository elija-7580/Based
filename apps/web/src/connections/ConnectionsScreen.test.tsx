// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { aiSetting } from "../shell/ai.js";
import type { StoreClient } from "../worker/client.js";
import { ConnectionsScreen } from "./ConnectionsScreen.js";
import { registerConnectionSource } from "./sources.js";

vi.mock("./builtin.js", () => ({ MARKET_ORDER: [], registerBuiltinConnections: () => {} }));
vi.mock("./serverAgents.js", () => ({ registerServerAgentConnections: () => {} }));

test("MCP view keeps the catalogue out of the way and opens details without reconnecting", () => {
  const reconnect = vi.fn();
  const dispose = registerConnectionSource({
    id: "local", subscribe: () => () => {}, getVersion: () => 1,
    items: () => [{ id: "tool:demo", name: "Tracker", group: "tools", icon: "link", state: "reconnect",
      Edit: () => <p>Server address</p>, actions: [{ id: "reconnect", label: "Reconnect", run: reconnect }] }],
    offers: () => [{ id: "tool:example", group: "tools", icon: "link", purpose: "Example", name: "Example server", Form: () => null }],
  });
  const status = { state: "local" };
  const client = { subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient;
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const prev = aiSetting.get();
  aiSetting.set(true);
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const click = (label: string) => flushSync(() =>
    [...host.querySelectorAll<HTMLElement>("button, [role=radio], strong")].find((b) => b.textContent?.trim() === label)!.click());
  try {
    flushSync(() => root.render(<ConnectionsScreen client={client} embedded />));
    expect(host.textContent).toContain("Example server");
    click("MCP servers");
    expect(host.textContent).not.toContain("Example server");
    expect(host.textContent).toContain("Tracker");
    click("Browse integrations");
    expect(host.textContent).toContain("Example server");
    click("Hide integrations");
    click("Tracker");
    expect(document.querySelector("[data-testid=connection-dialog]")?.textContent).toContain("Server address");
    expect(reconnect).not.toHaveBeenCalled();
  } finally {
    root.unmount();
    host.remove();
    dispose();
    aiSetting.set(prev);
    Object.assign(proto, { showModal, close });
  }
});
