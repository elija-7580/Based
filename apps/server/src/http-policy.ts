// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { IncomingMessage, ServerOptions, ServerResponse } from "node:http";

// Gleiche Parser- und Zeitgrenzen auch am öffentlichen Teilungsport.
export const httpDefaults = {
  insecureHTTPParser: false,
  maxHeaderSize: 16 * 1024,
  requestTimeout: 120_000,
  headersTimeout: 30_000,
  keepAliveTimeout: 5_000,
} satisfies ServerOptions;

export function privateResponse(res: ServerResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
}

// Native Clients senden teils keinen Origin. Die Anmeldung folgt für alle Verbindungen.
export function allowUpgrade(req: Pick<IncomingMessage, "headers">, origins: readonly string[]): boolean {
  const origin = req.headers.origin;
  return origin === undefined || (origin !== "" && origin !== "null" && origins.includes(origin));
}
