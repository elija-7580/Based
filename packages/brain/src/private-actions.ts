// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { z } from "zod";
import type { ToolHost } from "./engine.js";

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
export const actionRequest = z.discriminatedUnion("op", [
  z.object({ op: z.literal("request"), action: id }).strict(),
  z.object({ op: z.literal("status"), id: z.string().uuid() }).strict(),
]);
export const actionReceipt = z.object({ id: z.string().uuid(), action: id,
  status: z.enum(["pending","running","succeeded","failed","expired","denied"]) }).strict();
export const actionCatalog = z.object({
  actions: z.array(z.object({ id, title: z.string().max(96), destination: z.string().max(640),
    latest: actionReceipt.optional(), fields: z.array(z.string().max(96)).max(17) }).strict()).max(120),
}).strict();
export const approvalOrigin = z.string().refine(value => {
  try {
    const u = new URL(value);
    return value === u.origin && u.protocol === "https:" && !u.port && /^[a-z0-9.-]+$/.test(u.hostname);
  } catch { return false; }
});
export type PrivateRequest = z.infer<typeof actionRequest>;
export type PrivateReceipt = z.infer<typeof actionReceipt>;
export type Catalog = z.infer<typeof actionCatalog>;

export function privateTools(catalog: Catalog, send: (msg: PrivateRequest, signal?: AbortSignal) => Promise<PrivateReceipt>): ToolHost | undefined {
  const actions = actionCatalog.parse(catalog).actions.map(({ id, title, destination, fields }) => ({ id, title, destination, fields }));
  if (!actions.length) return;
  const names = actions.map(a => a.id);
  const guidance = " Never request values, credentials or approval links in chat. Direct the user to Private actions in chat for pending requests.";
  return {
    specs: [
      { name: "private_actions", description: "List permitted private actions, fixed destinations and field labels." + guidance,
        inputSchema: { type: "object", properties: {}, additionalProperties: false } },
      { name: "private_request", description: "Request one configured operation. A standing grant may execute immediately. Pending is not success. Do not resubmit." + guidance,
        inputSchema: { type: "object", properties: { action: { type: "string", enum: names } }, required: ["action"], additionalProperties: false } },
      { name: "private_status", description: "Check an existing private action by request ID. Succeeded means HTTP 2xx or SSH exit zero." + guidance,
        inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false } },
    ],
    isWrite: name => name === "private_request",
    async call(name, input, signal) {
      try {
        signal?.throwIfAborted();
        if (name === "private_actions") {
          z.object({}).strict().parse(input);
          return { text: JSON.stringify(actions), isError: false };
        }
        if (name !== "private_request" && name !== "private_status" || !input || typeof input !== "object" || Array.isArray(input) || "op" in input) throw new Error();
        const msg = actionRequest.parse({ ...input, op: name === "private_request" ? "request" : "status" });
        if (msg.op === "request" && !names.includes(msg.action)) throw new Error();
        const result = actionReceipt.parse(await send(msg, signal));
        if (!names.includes(result.action) || (msg.op === "status" ? msg.id !== result.id : msg.action !== result.action)) throw new Error();
        return { text: JSON.stringify(result), isError: ["failed","expired","denied"].includes(result.status) };
      } catch { return { text: "Private action unavailable. Check Private actions before retrying.", isError: true }; }
    },
  };
}
