// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { executeTool } from "@based/brain";
import { expect, it, vi } from "vitest";
import { desktopControlHost } from "../src/desktop-control.js";
import type { DesktopAdapter } from "../src/desktop-control-native.js";

const app = "com.apple.calculator";
const config = { BASED_DESKTOP_APPS: JSON.stringify({ [app]: ["7", "+", "="] }) };
const tool = "local_app_control";
const inspect = { app, action: "inspect" };
const press = { app, action: "press", button: "+" };

function setup() {
  const env: Partial<typeof config> = { ...config };
  const desktop = {
    platform: "darwin", confirm: vi.fn(async (_message: string) => true),
    control: vi.fn(async (r: { press?: string }): Promise<string> => r.press ? "pressed" : '["7", "+", "7"]'),
  } satisfies DesktopAdapter;
  const allowed = vi.fn(() => true);
  return { desktop, env, host: desktopControlHost(env, desktop, allowed)!, allowed };
}

it("is absent by default and rejects invalid configuration as a whole", () => {
  const { desktop } = setup();
  for (const BASED_DESKTOP_APPS of ["", "[]", "{}", "[", '{"*":["Save"]}', '{"com.x":[]}', '{"com.x":["7"],"com.y":["a\\nb"]}', '{"com.x":["\u202eSave"]}', '{"com.x":["valid",3]}']) {
    expect(desktopControlHost({ BASED_DESKTOP_APPS }, desktop)).toBeUndefined();
  }
  const linux = { ...desktop, platform: "linux" } as const;
  expect(desktopControlHost(config, linux)).toBeUndefined();
  expect(desktopControlHost({ BASED_DESKTOP_APPS: '{"/usr/bin/gnome-calculator":["="]}' }, linux)).toBeDefined();
  expect(desktopControlHost({ BASED_DESKTOP_APPS: '{"/usr/bin/../tmp/tool":["x"]}' }, linux)).toBeUndefined();
});

it("rejects unknown tools, apps, commands and unapproved labels before bothering the user", async () => {
  const { desktop, host } = setup();
  for (const request of [null, [], { ...press, app: "com.apple.Terminal" }, { ...press, button: "Allow once" },
    { ...press, button: " +" }, { ...press, command: "other" }, { ...press, action: "type" },
    { ...inspect, button: "+" }, { app, action: "press" }]) {
    expect((await host.call(tool, request)).isError).toBe(true);
  }
  expect((await host.call("other", press)).isError).toBe(true);
  expect(desktop.confirm).not.toHaveBeenCalled();
  expect(desktop.control).not.toHaveBeenCalled();
});

it("exposes only unambiguous labels, asks locally for every step, and presses exactly once", async () => {
  const { desktop, host } = setup();
  expect(host.isWrite(tool)).toBe(true);
  expect(JSON.parse((await host.call(tool, inspect)).text)).toEqual({ app, buttons: ["+"] });
  const result = await host.call(tool, press);
  expect(JSON.parse(result.text)).toEqual({ app, pressed: "+" });
  expect(desktop.confirm).toHaveBeenCalledTimes(2);
  expect(desktop.confirm.mock.calls[1]?.[0]).toContain('"+"');
  expect(desktop.confirm.mock.calls[1]?.[0]).toContain(app);
  expect(desktop.control).toHaveBeenLastCalledWith({ app, buttons: ["+"], press: "+" }, undefined);
  expect(desktop.control).toHaveBeenCalledTimes(2);
});

it("never runs a denied or planned action, even under an allow rule in free mode", async () => {
  const { desktop, host } = setup();
  const call = { id: "step", name: tool, arguments: press };
  const signal = new AbortController().signal;
  const approve = vi.fn(async () => false);
  await executeTool(host, call, { mode: "plan", approve }, signal, () => {});
  expect(approve).not.toHaveBeenCalled();
  const result = await executeTool(host, call, { mode: "free", rules: () => "allow", approve }, signal, () => {});
  expect(result.isError).toBe(true);
  expect(approve).toHaveBeenCalledOnce();
  expect(desktop.confirm).not.toHaveBeenCalled();
  desktop.confirm.mockResolvedValueOnce(false);
  approve.mockResolvedValueOnce(true);
  expect((await executeTool(host, call, { mode: "free", approve }, signal, () => {})).isError).toBe(true);
  expect(desktop.confirm).toHaveBeenCalledOnce();
  expect(desktop.control).not.toHaveBeenCalled();
});

it("rejects overlapping requests, access revocation while waiting and abort", async () => {
  const { desktop, host, allowed, env } = setup();
  const other = setup();
  desktop.confirm.mockImplementationOnce(async () => {
    expect((await other.host.call(tool, inspect)).isError).toBe(true);
    allowed.mockReturnValue(false);
    return true;
  });
  expect((await host.call(tool, press)).isError).toBe(true);
  expect(other.desktop.confirm).not.toHaveBeenCalled();
  allowed.mockReturnValue(true);
  const controller = new AbortController();
  desktop.confirm.mockImplementationOnce(async () => { controller.abort(); return true; });
  expect((await host.call(tool, press, controller.signal)).isError).toBe(true);
  desktop.confirm.mockImplementationOnce(async () => { delete env.BASED_DESKTOP_APPS; return true; });
  expect((await host.call(tool, press)).isError).toBe(true);
  expect(desktop.control).not.toHaveBeenCalled();
});

it("does not return foreign labels or helper diagnostics and never retries a failed press", async () => {
  const { desktop, host } = setup();
  desktop.control.mockResolvedValueOnce('["7", "secret"]');
  const unexpected = await host.call(tool, inspect);
  expect(unexpected.isError).toBe(true);
  expect(unexpected.text).not.toContain("secret");
  desktop.control.mockRejectedValueOnce(new Error("secret"));
  const error = await host.call(tool, press);
  expect(error.isError).toBe(true);
  expect(error.text).not.toContain("secret");
  expect(error.text).toContain("Do not retry");
  expect(desktop.control).toHaveBeenCalledTimes(2);
});
