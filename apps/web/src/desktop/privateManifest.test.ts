// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

const { show, check, ask, restart } = vi.hoisted(() => ({
  show: vi.fn(), check: vi.fn(), ask: vi.fn(), restart: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-updater", () => ({ check }));
vi.mock("@tauri-apps/api/app", () => ({ getName: async () => "Based Next", getVersion: async () => "0.1.773" }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: restart }));
vi.mock("../shell/prompts.js", async original => ({ ...await original<object>(), askUser: ask, showMessage: show }));
vi.mock("../shell/beta.js", async original => ({ ...await original<object>(), CHANNEL: "dev" }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each([true, false])("keeps a missing private manifest off the public release list (interactive: %s)", async interactive => {
  const request = vi.fn(async () => { throw Error("offline"); });
  vi.stubGlobal("fetch", request);
  check.mockRejectedValueOnce(Error("404 Not Found"));
  const { checkForUpdates } = await import("../desktop.js");
  await checkForUpdates({ interactive });
  expect(check).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
  expect(ask).not.toHaveBeenCalled();
  expect(restart).not.toHaveBeenCalled();
  expect(show).toHaveBeenCalledTimes(interactive ? 1 : 0);
  if (interactive) {
    const [message, options] = show.mock.calls[0]!;
    expect(message).toContain("Based Next 0.1.773");
    expect(message).toContain("private Mac updater");
    expect(message).not.toMatch(/https?:|next-latest|DMG|up to date/i);
    expect(options).toEqual({ title: "Updates" });
  }
});
