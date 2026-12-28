// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { AiConfig } from "../chat/aiConfig.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { ModelState } from "./ModelState.js";

test("model status distinguishes loading, missing configuration, runtime failure and a scripted engine", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const secrets = new SecretStore(memoryKV());
  const config = new AiConfig({ storage: { getItem: () => null, setItem: vi.fn() }, secrets: () => secrets });
  const onSetup = vi.fn();
  const render = (ready: boolean) => flushSync(() => root.render(
    <ModelState context="chat" config={config} ready={ready} onSetup={onSetup} />,
  ));
  try {
    render(false);
    expect(config.getState().loaded).toBe(false);
    expect(host.textContent).toBe("");
    await vi.waitFor(() => expect(host.textContent).toContain("No model set up"));
    host.querySelector("button")!.click();
    expect(onSetup).toHaveBeenCalledWith({ name: "settings", page: "agents" });
    render(true);
    expect(host.textContent).toBe("");
    render(false);
    flushSync(() => config.setProvider("ollama", { models: ["local"] }));
    expect(host.textContent).toContain("unavailable");
    expect(host.textContent).not.toContain("No model set up");
    render(true);
    expect(host.textContent).toBe("");
  } finally {
    root.unmount();
  }
});

test("Ist der Server nicht erreichbar, führt „Sync & server…“ zu Sync und nicht zu den Agenten", () => {
  const host = document.createElement("div"), root = createRoot(host), onSetup = vi.fn();
  const config = new AiConfig({ storage: { getItem: () => null, setItem: vi.fn() }, secrets: () => new SecretStore(memoryKV()) });
  let reachable = false;
  vi.spyOn(config, "getState").mockReturnValue({ ...config.getState(), loaded: true });
  vi.spyOn(config, "serverModel").mockReturnValue({} as never);
  vi.spyOn(config, "needsDeviceModel").mockReturnValue(false);
  vi.spyOn(config, "serverReachable").mockImplementation(() => reachable);
  const press = () => { flushSync(() => root.render(<ModelState key={String(reachable)} context="chat" config={config} ready={false} onSetup={onSetup} />)); host.querySelector("button")!.click(); };
  press();
  expect(onSetup).toHaveBeenLastCalledWith({ name: "settings", page: "sync" });
  reachable = true;
  press();
  expect(onSetup).toHaveBeenLastCalledWith({ name: "settings", page: "agents" });
  root.unmount();
});
