// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createServer } from "node:http";
import { z } from "zod";
import { stationTools, type Action, type StationReply } from "@based/brain/stations";
import { createLogger } from "../log.js";
import { error, json, Router, type Caller } from "../router.js";
import { actionSchema, Denied, id, privateConfig, registry, requireAccess, type Config } from "./config.js";
import type { StationHost } from "./host.js";

const input = z.object({ agent: id, action: actionSchema }).strict();
const request = input.extend({ device: id });
const reply = z.object({ text: z.string().max(131072), jpeg: z.string().max(1800000).regex(/^[A-Za-z0-9+/]+=*$/).optional(), error: z.boolean().optional() });

export function companion(config: Config, host: StationHost) {
  const router = new Router({ token: config.token, log: createLogger({ category: "station" }) });
  router.add("POST", "/station/v1", async ({ body, signal }) => {
    try {
      const { agent, action } = input.parse(JSON.parse(body.toString()));
      return json(await host.act(agent, action as Action, signal));
    } catch (e) {
      return json({ error: true, text: e instanceof Denied ? e.message : "Check the device, permissions and browser session." });
    }
  }, { bodyLimit: 160000 });
  return createServer({ requestTimeout: 65000 }, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.headers.origin) { res.writeHead(403); res.end(); return; }
    void router.handle(req, res);
  });
}

async function targets(file: string, client?: string) {
  const entries = await privateConfig(file, registry);
  return entries.filter(t => client === undefined || t.clients.includes(client));
}

async function send(file: string, device: string, agent: string, action: Action, signal?: AbortSignal, client?: string): Promise<StationReply> {
  const target = (await targets(file, client)).find(t => t.id === device && t.agents.includes(agent));
  requireAccess(target);
  const deadline = AbortSignal.timeout(action.op === "status" || action.op === "preview" ? 5000 : 60000);
  const res = await fetch(target.url + "/station/v1", {
    method: "POST", redirect: "error", credentials: "omit",
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    headers: { authorization: "Bearer " + target.token, "content-type": "application/json" },
    body: JSON.stringify({ agent, action }),
  });
  requireAccess(res.ok);
  const parsed = reply.parse(await res.json());
  return { text: parsed.text, ...(parsed.error ? { error: true } : {}), ...(parsed.jpeg ? { jpeg: parsed.jpeg } : {}) };
}

const clientID = (caller: Caller<unknown> | undefined) => {
  requireAccess(caller?.kind === "owner");
  return caller.device;
};

// Only explicit controller IDs and the primary owner. No MCP credentials, share links or public gateway.
export function registerStations(router: Router, file: string | undefined) {
  if (!file) return;
  router.add("GET", "/stations/v1", async ({ caller, res }) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const devices = (await targets(file, clientID(caller))).map(({ id, name, agents }) => ({ id, name, agents }));
      return json({ devices });
    } catch { return error("Device registry unavailable.", 503); }
  });
  router.add("POST", "/stations/v1", async ({ body, caller, signal, res }) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const { device, agent, action } = request.parse(JSON.parse(body.toString()));
      return json(await send(file, device, agent, action as Action, signal, clientID(caller)));
    } catch (e) {
      return error(e instanceof Denied ? "Device access denied." : "Device offline or request failed.", e instanceof Denied ? 403 : 502);
    }
  }, { bodyLimit: 160000 });
}

export async function serverStationTools(file: string | undefined, agent: string, allowed: (device: string) => boolean) {
  if (!file) return;
  const list = await targets(file).catch(() => []);
  return stationTools(list.filter(t => t.agents.includes(agent) && allowed(t.id)),
    async (device, action, signal) => {
      requireAccess(allowed(device));
      return send(file, device, agent, action, signal);
    });
}
