// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createSocket } from "node:dgram";
import { once } from "node:events";
import { createServer } from "node:net";

/**
 * Freier Port für den Server, der erst Sekunden später darauf lauscht. Bewusst unter dem Bereich, aus dem das System
 * Ports für `listen(0)` vergibt (Linux ab 32768): sonst bekommt ihn in der Zwischenzeit ein Test nebenan, und der
 * Client landet mit falschem Token auf dessen Server (401 in der CI, 25.12.2026). Je Vitest-Pool ein eigener Block.
 */
export async function freePort(): Promise<number> {
  const block = 20_000 + (Number(process.env.VITEST_POOL_ID ?? 0) % 40) * 200;
  for (let i = 0; i < 200; i++) {
    const port = block + (nextPort++ % 200);
    // Parallele Vitest-Läufe vergeben dieselben Pool-IDs. Ein UDP-Socket auf derselben Nummer hält
    // sie für diesen Worker reserviert, auch während eines TCP-Neustarts. Beim Prozessende gibt das
    // System die Reservierung frei. Der eigentliche Server kann den TCP-Port jederzeit selbst binden.
    const lease = createSocket("udp4");
    lease.bind(port, "127.0.0.1");
    try {
      await once(lease, "listening");
    } catch (error) {
      lease.close();
      if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") continue;
      throw error;
    }
    lease.unref();
    const s = createServer();
    const free = await new Promise<boolean>((r) => { s.once("error", () => r(false)); s.listen(port, "127.0.0.1", () => r(true)); });
    if (!free) { lease.close(); continue; }
    await new Promise((r) => s.close(r));
    return port;
  }
  throw new Error("no free port for the test server");
}
let nextPort = process.pid % 200;
