// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { afterEach, expect, it, vi } from "vitest";
import { companyLabel, finishCompanySignIn } from "./companySignIn.js";
import { readableSecret } from "./twoFactor.js";

afterEach(() => vi.unstubAllGlobals());

it("offers the company sign-in only when the server has one", async () => {
  const answer = (body: unknown, status = 200) => (async () => Response.json(body, { status })) as typeof fetch;
  expect(await companyLabel("https://sync.example", answer({ configured: true, label: "Firma" }))).toBe("Firma");
  expect(await companyLabel("https://sync.example", answer({ configured: false }))).toBeUndefined();
  expect(await companyLabel("https://old.example", answer({ error: "not found" }, 404))).toBeUndefined();
  expect(await companyLabel("https://down.example", (async () => { throw new Error("offline"); }) as typeof fetch)).toBeUndefined();
});

it("tells a new sign-in from a connected account and takes no other token", async () => {
  const answer = (body: unknown, status = 201) => vi.stubGlobal("fetch", async () => Response.json(body, { status }));
  answer({ token: "bdu_lena" });
  expect(await finishCompanySignIn("https://sync.example/", "t", "c")).toEqual({ url: "https://sync.example", token: "bdu_lena" });
  answer({ connected: true }, 200);
  expect(await finishCompanySignIn("https://sync.example", "t", "c")).toBeUndefined();
  answer({ token: "bdm_app" });
  await expect(finishCompanySignIn("https://sync.example", "t", "c")).rejects.toThrow(/Invalid response/);
  answer({ error: "This code is wrong." }, 401);
  await expect(finishCompanySignIn("https://sync.example", "t", "c")).rejects.toThrow("This code is wrong.");
});

it("writes the key in groups that can be typed", () => {
  expect(readableSecret("GEZDGNBVGY3TQOJQ")).toBe("GEZD GNBV GY3T QOJQ");
});
