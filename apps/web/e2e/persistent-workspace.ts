// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import type { BrowserType, Page } from "@playwright/test";

// On macOS persistent WebKit profiles can reuse OPFS for the same origin.
// Give each run its own loopback port without clearing another test's files.
export async function withWorkspaceOrigin(baseURL: string, run: (origin: string) => Promise<void>) {
  const target = new URL(baseURL);
  if (!["localhost", "127.0.0.1"].includes(target.hostname) || target.protocol !== "http:") throw new Error("Expected local preview");
  const sockets = new Set<Socket>();
  const server = createServer(client => {
    const upstream = connect(Number(target.port), target.hostname);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        sockets.delete(socket);
        (socket === client ? upstream : client).destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test port");
    await run("http://127.0.0.1:" + address.port);
  } finally {
    server.close();
    for (const socket of sockets) socket.destroy();
  }
}

export async function inWorkspace(browser: BrowserType, baseURL: string, run: (page: Page) => Promise<void>,
  afterRestart?: (page: Page) => Promise<void>) {
  await withWorkspaceOrigin(baseURL, async origin => {
    const profile = afterRestart ? await mkdtemp(join(tmpdir(), "based-restart-")) : "";
    try {
      for (const visit of afterRestart ? [run, afterRestart] : [run]) {
        const context = await browser.launchPersistentContext(profile, { baseURL: origin });
        try { await visit(context.pages()[0] ?? await context.newPage()); }
        finally { await context.close(); }
      }
    } finally {
      if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}
