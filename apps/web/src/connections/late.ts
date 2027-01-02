// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die eingebauten Verbindungen nachladen und anmelden. Sie bringen AI-Code mit (Modelle, MCP), den die Beta nicht vorab
// ablegt. Die Einstellungen binden sie deshalb nicht fest ein und öffnen auch offline (#1013).
import type { StoreClient } from "../worker/client.js";

/** Fertig, sobald die Quellen angemeldet sind. Kommt der Code nicht an, fehlen sie nur; der nächste Aufruf versucht es neu. */
export function loadConnections(client: StoreClient): Promise<void> {
  return import("./builtin.js").then((m) => m.registerBuiltinConnections(client), () => undefined);
}
