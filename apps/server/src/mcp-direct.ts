// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Kurzer Weg für die zwei häufigsten MCP-Anfragen (tools/call, tools/list) über POST /mcp. Über das SDK baut jede
// Anfrage einen Server, eine Transport-Schicht und eine Web-Anfrage auf und prüft dieselbe Nachricht viermal; bei
// Dutzenden Agenten zugleich ist das der größte Teil der Rechenzeit. Hier wird eine gewöhnliche, gültige Anfrage
// direkt beantwortet, Byte für Byte wie über das SDK (Test mcp-direct.test.ts vergleicht beide).
//
// Alles andere geht unverändert über das SDK: Stapel, Benachrichtigungen, initialize, Ressourcen, Prompts, Aufgaben
// (`task`), fehlende oder fremde Header und jede Nachricht, die nicht genau der Form entspricht. Fehlertexte für
// ungültige Anfragen kommen deshalb weiter vom SDK. Hier wird nichts zwischen Anfragen gemerkt.
import type { IncomingMessage, ServerResponse } from "node:http";
import { SUPPORTED_PROTOCOL_VERSIONS, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";

const RELATED_TASK = "io.modelcontextprotocol/related-task";

export type DirectRequest = { id: string | number } & ({ method: "tools/list" } | { method: "tools/call"; name: string; args: Record<string, unknown> | undefined });

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isID = (v: unknown): v is string | number => typeof v === "string" || Number.isSafeInteger(v);

/** Die Anfrage, wenn sie den kurzen Weg nehmen darf; sonst `undefined` (dann über das SDK). */
export function directRequest(headers: IncomingMessage["headers"], message: unknown): DirectRequest | undefined {
  const accept = headers.accept;
  // Beide Arten müssen genannt sein, sonst lehnt das SDK mit 406 ab.
  if (!accept?.includes("application/json") || !accept.includes("text/event-stream")) return undefined;
  if (headers["content-type"] !== "application/json" && !/^application\/json; ?charset=utf-8$/i.test(headers["content-type"] ?? "")) return undefined;
  const version = headers["mcp-protocol-version"];
  if (version !== undefined && (typeof version !== "string" || !SUPPORTED_PROTOCOL_VERSIONS.includes(version))) return undefined;

  if (!isObject(message) || message.jsonrpc !== "2.0" || !isID(message.id)) return undefined;
  for (const key in message) if (key !== "jsonrpc" && key !== "id" && key !== "method" && key !== "params") return undefined;
  const { id, method, params } = message;
  if (params !== undefined) {
    if (!isObject(params) || params.task !== undefined) return undefined;
    const meta = params._meta;
    if (meta !== undefined && (!isObject(meta) || meta[RELATED_TASK] !== undefined || (meta.progressToken !== undefined && !isID(meta.progressToken)))) return undefined;
  }
  if (method === "tools/list") return params === undefined || params.cursor === undefined || typeof params.cursor === "string" ? { id, method } : undefined;
  if (method !== "tools/call" || params === undefined || typeof params.name !== "string") return undefined;
  const args = params.arguments;
  if (args !== undefined && (!isObject(args) || Object.hasOwn(args, "__proto__"))) return undefined;
  return { id, method, name: params.name, args };
}

/** Die Werkzeuge einer Anfrage, mit den Rechten genau dieses Aufrufers (`mcpToolHandlers` in mcp.ts). */
export interface DirectHandlers {
  /** Die Werkzeugliste als fertiges JSON. */
  listJSON(): string;
  call(name: string, args: Record<string, unknown> | undefined): Promise<CallToolResult>;
}

export async function answerDirect(res: ServerResponse, req: DirectRequest, tools: DirectHandlers): Promise<void> {
  let body: string;
  try {
    const result = req.method === "tools/list" ? `{"tools":${tools.listJSON()}}` : JSON.stringify(await tools.call(req.name, req.args));
    body = `{"result":${result},"jsonrpc":"2.0","id":${JSON.stringify(req.id)}}`;
  } catch (e) {
    // Wie `Protocol._onrequest`: ein geworfener Fehler wird zur JSON-RPC-Fehlermeldung.
    const error = e as { code?: unknown; message?: string; data?: unknown };
    body = JSON.stringify({ jsonrpc: "2.0", id: req.id, error: { code: Number.isSafeInteger(error.code) ? error.code : -32603, message: error.message ?? "Internal error", ...(error.data !== undefined ? { data: error.data } : {}) } });
  }
  // Der Client hat inzwischen aufgelegt: niemand liest die Antwort.
  if (res.destroyed || res.headersSent) return;
  res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}
