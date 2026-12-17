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
