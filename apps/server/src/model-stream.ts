// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { AIError, type ChatMessage, type ToolSpec } from "@based/brain";
import type { ServerAgents } from "./agent-engine.js";
import { error, type Router } from "./router.js";

// Die App behält die Werkzeugschleife samt Regeln, Freigaben und Redaction. Nur der Modellaufruf läuft hier.
export function registerModelStream(router: Router, models: ServerAgents) {
  router.add("POST", "/agents/v1/model", async ({ body, signal, res }) => {
    let data: { ref: string; messages: ChatMessage[]; tools: ToolSpec[]; maxTokens: number; cache?: { prefix?: unknown } };
    try { data = JSON.parse(body.toString("utf8")); }
    catch { return error("Invalid model request.", 400); }
    if (!data || typeof data.ref !== "string" || !Array.isArray(data.messages) || !Array.isArray(data.tools)
      || !Number.isSafeInteger(data.maxTokens) || data.maxTokens < 1 || data.maxTokens > 131072) return error("Invalid model request.", 400);
    const route = await models.chatProvider(data.ref);
    if (!route) return error("Model changed. Refresh the connection and retry.", 409);
    res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
    const send = (frame: unknown) => { if (!signal.aborted) res.write(JSON.stringify(frame) + "\n"); };
    try {
      const result = await route.provider.stream(data.messages, {
        model: route.model, tools: data.tools, maxTokens: data.maxTokens, signal,
        ...(typeof data.cache?.prefix === "string" ? { cache: { prefix: data.cache.prefix } } : {}), onEvent: event => send({ event }),
      });
      send({ result });
    } catch (e) {
      // Anbieterfehler können Zugangsdaten oder Anfragedaten wiederholen.
      send({ error: e instanceof AIError && e.status ? "Model request failed (HTTP " + e.status + ")." : "Model request failed. Check the server connection." });
    } finally {
      res.end();
    }
    return undefined;
  });
}
