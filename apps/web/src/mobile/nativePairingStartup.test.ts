// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";

const port = vi.hoisted(() => ({ postMessage: vi.fn() }));
vi.mock("./nativeInbox.js", () => ({ nativePort: () => port }));
vi.mock("../desktop/localServer.js", () => {
  throw new Error("Native pairing must not load the desktop server");
});

it("receives a one-time native pairing link before the desktop server is loaded", async () => {
  const { subscribeNativePairing } = await import("./nativePairing.js");
  const link = "based://pair?url=https%3A%2F%2Fexample.com&token=bdp_fixture";
  const receive = vi.fn();
  const url = location.href;
  port.postMessage.mockResolvedValueOnce(link);
  const stop = subscribeNativePairing(receive);
  try {
    await vi.waitFor(() => expect(receive).toHaveBeenCalledExactlyOnceWith(link));
    expect(port.postMessage).toHaveBeenCalledExactlyOnceWith({ op: "pair" });
    expect(location.href).toBe(url);
  } finally { stop(); }
});
