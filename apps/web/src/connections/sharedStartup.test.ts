// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it, vi } from "vitest";
import { SharedAccountsClient } from "./shared.js";

const loadSignIn = vi.hoisted(() => vi.fn(() => ({})));
vi.mock("../mail/googleSignIn.js", loadSignIn);

it("checks shared accounts for chat without loading the sign-in window", async () => {
  const client = new SharedAccountsClient({
    server: () => ({ url: "https://based.example", token: "fixture" }),
    fetch: async () => Response.json({ manage: true, googleWorkspace: true }),
  });
  await client.refresh();
  expect(client.getState().googleWorkspace).toBe(true);
  expect(loadSignIn).not.toHaveBeenCalled();
});
