// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import type { BrowserType, Page } from "@playwright/test";

// On macOS persistent WebKit profiles can reuse OPFS for the same origin.
// Give each run its own loopback port without clearing another test's files.
export async function inWorkspace(browser: BrowserType, baseURL: string, run: (page: Page) => Promise<void>) {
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
    const context = await browser.launchPersistentContext("", { baseURL: "http://127.0.0.1:" + address.port });
    try { await run(context.pages()[0] ?? await context.newPage()); }
    finally { await context.close(); }
  } finally {
    server.close();
    for (const socket of sockets) socket.destroy();
  }
}
