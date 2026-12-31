// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";

vi.mock("../mobile/nativeInbox.js", () => ({ nativePort: () => undefined }));

it("preserves startup E2E configuration before and after the lazy server module loads", async () => {
  // Native pairing is a fixed startup import even in the browser. The existing E2E hook is synchronous.
  await import("../mobile/nativePairing.js");
  const hook = (globalThis as {
    __basedLocalServerTest?: (patch: { status?: "running"; token?: string; enabled?: boolean; url?: string }) => void;
  }).__basedLocalServerTest;
  expect(hook).toBeTypeOf("function");
  const url = "https://example.com";
  expect(hook!({ status: "running", token: "fixture-first", url })).toBeUndefined();
  expect(hook!({ enabled: true, token: "fixture-second" })).toBeUndefined();
  expect(hook!({ enabled: false })).toBeUndefined();
  const { localServer } = await import("./localServer.js");
  expect(localServer().getState()).toMatchObject({ status: "running", enabled: false, url });
  expect(await localServer().syncConfig()).toEqual({ url, token: "fixture-second" });
  const listener = vi.fn();
  const off = localServer().subscribe(listener);
  try {
    expect(hook!({ enabled: true })).toBeUndefined();
    expect(localServer().getState().enabled).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(await localServer().syncConfig()).toEqual({ url, token: "fixture-second" });
  } finally { off(); }
});
