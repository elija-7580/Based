// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";
import { assertEmptyDevice, inspectWorkspace, joinTarget } from "./join.js";

it("validates the target before sending any credentials", async () => {
  const request = vi.fn();
  for (const url of ["http://outside.test", "http://127.attacker.test", "http://100.128.0.1", "https://x/?secret", "https://x/#a", "https://a:b@x"]) {
    await expect(inspectWorkspace({ url, token: "t" }, request)).rejects.toThrow();
  }
  expect(request).not.toHaveBeenCalled();
  expect(() => joinTarget({ url: "https://x", token: "bdm_app" })).toThrow();
});

it("checks read access without following redirects or uploading records", async () => {
  const input = { url: "http://100.64.0.1:8787", token: "bdo_test" };
  const request = vi.fn(async () => Response.json({ protocol: 3, seq: 0 }));
  expect(await inspectWorkspace(input, request)).toEqual(input);
  expect(request).toHaveBeenCalledWith(input.url + "/sync/v2/info", expect.objectContaining({ redirect: "error", headers: { Authorization: "Bearer bdo_test" } }));
  for (const response of [new Response("", { status: 401 }), Response.json({ protocol: 4, seq: 1 }), new Response("html")]) {
    await expect(inspectWorkspace(input, async () => response)).rejects.toThrow();
  }
});

it("exchanges a ticket for a device token without putting secrets in the URL", async () => {
  const { redeemPairing } = await import("./join.js");
  const code = vi.fn();
  const request = vi.fn().mockResolvedValueOnce(Response.json({ receipt: "bdr_test", code: "123456" }))
    .mockResolvedValueOnce(Response.json({ token: "bdo_ready" }, { status: 201 }));
  const target = await redeemPairing({ url: "https://s.test", token: "bdp_ticket" }, code, AbortSignal.timeout(2000), request);
  expect(target.token).toBe("bdo_ready");
  expect(code).toHaveBeenCalledWith("123456");
  expect(request.mock.calls.map(([url]) => url)).toEqual(["https://s.test/pairing/claim", "https://s.test/pairing/redeem"]);
});

it("keeps the receipt through a short network drop instead of claiming the code again", async () => {
  vi.useFakeTimers();
  try {
    const { redeemPairing, PairingUnreachable } = await import("./join.js");
    const request = vi.fn().mockResolvedValueOnce(Response.json({ receipt: "bdr_test", code: "123456" }))
      .mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(Response.json({ token: "bdo_ready" }, { status: 201 }));
    const done = redeemPairing({ url: "https://s.test", token: "bdp_ticket" }, vi.fn(), new AbortController().signal, request);
    await vi.advanceTimersByTimeAsync(1500);
    expect((await done).token).toBe("bdo_ready");
    expect(request.mock.calls.filter(([url]) => String(url).endsWith("/claim"))).toHaveLength(1);
    // Vor dem Beleg bleibt der Code beim Aufrufer, damit er ihn noch einmal versuchen kann.
    await expect(redeemPairing({ url: "https://s.test", token: "bdp_ticket" }, vi.fn(), new AbortController().signal, vi.fn().mockRejectedValue(new TypeError("offline")))).rejects.toBeInstanceOf(PairingUnreachable);
  } finally { vi.useRealTimers(); }
});

it("avoids a first-run merge when local files remain or storage cannot be checked", async () => {
  const directory = (...names: string[]) => async () => ({ async *keys() { yield* names; } });
  await expect(assertEmptyDevice(directory())).resolves.toBeUndefined();
  await expect(assertEmptyDevice(directory("based-diagnostics"))).resolves.toBeUndefined();
  await expect(assertEmptyDevice(directory("based-diagnostics", "pool"))).rejects.toThrow("local data");
  await expect(assertEmptyDevice(directory("based-diagnostics-old"))).rejects.toThrow("local data");
  await expect(assertEmptyDevice(directory("pool"))).rejects.toThrow("local data");
  await expect(assertEmptyDevice(async () => { throw new Error("blocked"); })).rejects.toThrow("local data");
});
