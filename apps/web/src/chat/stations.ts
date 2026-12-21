// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { stationTools, type Action, type Station, type StationReply } from "@based/brain/stations";
import type { StoreClient } from "../worker/client.js";
import { serverAccess } from "../mail/store.js";

export async function connectStations(signal: AbortSignal) {
  const bound = await serverAccess();
  if (!bound) return;
  const request = async (body?: object, abort?: AbortSignal) => {
    const active = await serverAccess();
    if (active?.url !== bound.url || active.token !== bound.token) throw new Error("Server changed.");
    const response = await fetch(bound.url.replace(/\/+$/, "") + "/stations/v1", {
      method: body ? "POST" : "GET", ...(body ? { body: JSON.stringify(body) } : {}),
      headers: { Authorization: "Bearer " + bound.token, "Content-Type": "application/json" },
      signal: abort ?? null, cache: "no-store", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
    });
    if (response.status === 404 && !body) return { devices: [] };
    if (!response.ok) throw new Error("Device offline or access denied.");
    return response.json();
  };
  const { devices } = await request(undefined, signal) as { devices: Station[] };
  if (!Array.isArray(devices)) return;
  return {
    devices,
    act: async (device: string, agent: string, action: Action, abort?: AbortSignal): Promise<StationReply> => {
      const result = await request({ device, agent, action }, abort) as StationReply;
      if (result.error) throw new Error(result.text);
      return result;
    },
  };
}

export type Connection = NonNullable<Awaited<ReturnType<typeof connectStations>>>;

export async function connectedTools(client: StoreClient, agent: string, allowed?: string[]) {
  if (client.getState().status.state === "readonly") return;
  const current = await connectStations(AbortSignal.timeout(1800)).catch(() => undefined);
  if (!current) return;
  return stationTools(current.devices.filter(d => d.agents.includes(agent) && (!allowed || allowed.includes(d.id))),
    async (device, action, signal) => {
      if (client.getState().status.state === "readonly") throw new Error("Read only.");
      return current.act(device, agent, action, signal);
    });
}
