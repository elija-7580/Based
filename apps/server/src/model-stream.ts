// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { AIError, ModelPolicyError, validChatImages, type ChatMessage, type ToolSpec } from "@based/brain";
import type { ServerAgents } from "./agent-engine.js";
import { error, type Route, type Router } from "./router.js";

// Die App behält die Werkzeugschleife samt Regeln, Freigaben und Redaction. Nur der Modellaufruf läuft hier.
export function registerModelStream(router: Router, models: ServerAgents) {
  const stream = (pictures: boolean): Route["handler"] => async ({ body, signal, res }) => {
    let data: { ref: string; messages: ChatMessage[]; tools: ToolSpec[]; maxTokens: number; cache?: { prefix?: unknown } };
    try { data = JSON.parse(body.toString("utf8")); }
    catch { return error("Invalid model request.", 400); }
    if (!data || typeof data.ref !== "string" || !Array.isArray(data.messages) || !Array.isArray(data.tools)
      || !Number.isSafeInteger(data.maxTokens) || data.maxTokens < 1 || data.maxTokens > 131072) return error("Invalid model request.", 400);
    if (data.messages.some(m => !m || typeof m !== "object")) return error("Invalid model request.", 400);
    const turns = data.messages.filter(m => m.images !== undefined);
    // The current user turn can be followed by tool messages in a multi-step request.
    if (pictures ? turns.length !== 1 || turns[0] !== data.messages.findLast(m => m.role === "user")
        || !validChatImages(turns[0]?.images) : turns.length !== 0) return error("Invalid picture request.", 400);
    let route;
    try { route = await models.chatProvider(data.ref); }
    catch (e) {
      if (e instanceof ModelPolicyError) return error(e.message, 403);
      throw e;
    }
    if (!route) return error("Model changed. Refresh the connection and retry.", 409);
    if (pictures && !route.provider.imageInput) return error("This provider cannot receive pictures.", 400);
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
  };
  router.add("POST", "/agents/v1/model", stream(false));
  router.add("POST", "/agents/v1/model-images", stream(true), { bodyLimit: 9 * 1024 * 1024 });
}
