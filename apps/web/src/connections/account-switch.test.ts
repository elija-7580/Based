// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { SharedAccountsClient } from "./shared.js";

it.each(["calendar", "drive", "kdrive", "proposals"])("discards a late %s response even after switching back", async kind => {
  let token = "first";
  let release!: (response: Response) => void;
  let signal: AbortSignal | undefined;
  const client = new SharedAccountsClient({
    server: () => ({ url: "https://based.example", token }),
    fetch: async (url, init) => {
      if (String(url).endsWith("/connections/v1")) return Response.json({ manage: token === "first" });
      signal = init?.signal ?? undefined;
      return new Promise<Response>(resolve => { release = resolve; });
    },
  });
  const result = kind === "calendar" ? client.fetchCalendar("same")
    : kind === "drive" ? client.driveFile("same", "file")
    : kind === "kdrive" ? client.kDriveFile("file", "same")
    : client.notionProposals("same");
  expect(signal?.aborted).toBe(false);
  token = "second";
  await client.refresh();
  expect(signal?.aborted).toBe(true);
  expect(client.canShare()).toBe(false);
  token = "first";
  await client.refresh();
  expect(client.canShare()).toBe(true);
  release(Response.json([]));
  await expect(result).rejects.toThrow();
});
