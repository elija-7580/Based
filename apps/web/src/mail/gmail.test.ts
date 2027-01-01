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

it.each(["config", "start", "finish", "labels", "workspace"] as const)("drops %s results after the Based account changes", async action => {
  const prior = server.token;
  try {
    vi.stubGlobal("fetch", async () => {
      server.token = "next";
      return Response.json({ account: { email: "private@example.test" } });
    });
    await expect(gmailRequest(server, action, {})).rejects.toThrow("Your Based server changed");
  } finally { server.token = prior; }
});

it("does not display an old account's denial message to the new account", async () => {
  const prior = server.token;
  try {
    vi.stubGlobal("fetch", async () => {
      server.token = "next";
      return Response.json({ error: "private@example.test" }, { status: 403 });
    });
    await expect(gmailRequest(server, "finish", {})).rejects.toThrow("Your Based server changed");
  } finally { server.token = prior; }
});
