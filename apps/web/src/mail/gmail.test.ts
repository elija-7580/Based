// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";

const server = { url: "https://s", token: "t" };
vi.mock("./store.js", () => ({ serverAccess: async () => server }));
const { gmailRequest } = await import("./gmail.js");
afterEach(() => vi.unstubAllGlobals());

it("ohne Antwort des Servers steht am Formular ein Satz, nicht der Text des Browsers", async () => {
  vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
  await expect(gmailRequest(server, "start", {})).rejects.toThrow("Your Based server could not be reached. Check the connection and try again.");
});
