// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createServer } from "node:net";
import { once } from "node:events";
import { expect, it, vi } from "vitest";

it("parallele Testläufe teilen keinen Port, auch wenn der erste Server gerade neu startet", async () => {
  // Eigener Modulzustand, aber derselbe Startwert wie in einem zweiten Vitest-Lauf mit gleicher Pool-ID.
  const first = await import("./free-port.js");
  const port = await first.freePort();
  const server = createServer();
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  await new Promise<void>(resolve => server.close(() => resolve()));
  vi.resetModules();
  const second = await import("./free-port.js");
  expect(await second.freePort()).not.toBe(port);
});
