// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { request as directRequest } from "node:http";
import { z } from "zod";
import { actionCatalog, actionReceipt, actionRequest, approvalOrigin, privateTools, type PrivateRequest } from "@based/brain/private-actions";
import { error, json, type Router } from "./router.js";
import { id, privateConfig, requireAccess } from "./stations/config.js";

const bridge = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), port: z.number().int().min(1024).max(65535),
  ownerOrigin: approvalOrigin, clients: z.array(id),
}).strict();

async function connect(file: string, agent: string, device?: string, run?: string) {
  const config = await privateConfig(file, bridge);
  const basedURL = process.env.BASED_PUBLIC_URL;
  requireAccess(!basedURL || new URL(basedURL).origin !== config.ownerOrigin);
  requireAccess(device === undefined || config.clients.includes(device));
  const request = async (body: PrivateRequest | { op: "list" }, signal?: AbortSignal) => {
    const timeout = AbortSignal.timeout(2500);
    // The bridge credential must never leave loopback, even on a server with HTTP_PROXY.
    const payload = JSON.stringify({ ...body, agent, ...(device ? { scope: "device:" + device } : run ? { scope: "run:" + run } : {}) });
    return new Promise<unknown>((resolve, reject) => {
      const fail = () => reject(new Error("Private actions unavailable."));
      const req = directRequest({
        hostname: "127.0.0.1", port: config.port, method: "POST", path: "/agent", agent: false,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.token, "Content-Length": Buffer.byteLength(payload) },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      }, res => {
        if (res.statusCode !== 200) { res.destroy(); fail(); return; }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 1048576) { res.destroy(); fail(); return; }
          chunks.push(chunk);
        });
        res.on("error", fail);
        res.on("end", () => {
          try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
          catch { fail(); }
        });
      });
      req.on("error", fail);
      req.end(payload);
    });
  };
  return {
    ownerOrigin: config.ownerOrigin,
    catalog: async (signal?: AbortSignal) => actionCatalog.parse(await request({ op: "list" }, signal)),
    send: async (msg: PrivateRequest, signal?: AbortSignal) => actionReceipt.parse(await request(actionRequest.parse(msg), signal)),
  };
}

export function registerPrivateActions(router: Router, file?: string) {
  if (!file) return;
  for (const method of ["GET", "POST"]) {
    router.add(method, "/private-actions/v1", async ({ body, caller, signal, res }) => {
      res.setHeader("Cache-Control", "no-store");
      try {
        requireAccess(caller?.kind === "owner");
        const client = await connect(file, "chat", caller.device);
        if (method === "GET") return json({ ...await client.catalog(signal), ownerOrigin: client.ownerOrigin });
        return json(await client.send(actionRequest.parse(JSON.parse(body.toString())), signal));
      } catch { return error("Private actions unavailable.", 403); }
    }, { bodyLimit: 512 });
  }
}

export async function serverPrivateTools(file: string | undefined, agent: string, allowed: (action: string) => boolean, run: string) {
  if (!file || !id.safeParse(run).success || !z.string().uuid().safeParse(agent).success) return;
  try {
    const { actions } = await (await connect(file, agent, undefined, run)).catalog();
    return privateTools({ actions: actions.filter(a => allowed(a.id)) }, async (msg, signal) => {
      const client = await connect(file, agent, undefined, run);
      if (msg.op === "request") requireAccess(allowed(msg.action));
      const receipt = await client.send(msg, signal);
      requireAccess(allowed(receipt.action));
      return receipt;
    });
  } catch { return; }
}
