// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { browserToolHost } from "../src/agentBrowser.js";

it("stops a cancelled or retargeted approval before acting in the browser", async () => {
  const held = { id: "a", site: "example.org", button: "Submit", sends: "Test" };
  const act = vi.fn(async () => ({ text: "Ready", held }));
  const host = browserToolHost(act, { agent: "one" });
  const input = await host.settle!("browser_send", {});
  expect(await host.call("browser_send", { ...held, agent: "two" })).toMatchObject({ isError: true });
  await expect(host.call("browser_send", input, AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
  await expect(host.settle!("browser_handoff", {}, AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
  expect(act).toHaveBeenCalledTimes(1);
});

it("does not offer approval after cancellation during the page check", async () => {
  const controller = new AbortController();
  const host = browserToolHost(async () => {
    controller.abort();
    return { text: "Ready", held: { id: "a", site: "example.org", button: "Submit", sends: "Test" } };
  }, { agent: "one" });
  await expect(host.settle!("browser_send", {}, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
});
