// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { brainSettings } from "../brain/settings.js";
import type { StoreClient } from "../worker/client.js";

/** One persistent conversation across Home, the panel and full chat. Call after checking pasted credentials. */
export function sendMainTurn(client: Pick<StoreClient, "agents">, text: string, context?: string) {
  return client.agents({ op: "say", text, id: crypto.randomUUID(), ...(context ? { context } : {}),
    ...(brainSettings().getState().memories.decide !== false ? { keepDecisions: true } : {}) });
}
