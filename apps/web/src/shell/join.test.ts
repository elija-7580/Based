// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";
import { inspectWorkspace, joinTarget } from "./join.js";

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
