// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { actionCatalog, actionReceipt, approvalOrigin, privateTools, type PrivateRequest } from "@based/brain/private-actions";
import { serverAccess } from "../mail/store.js";
import type { StoreClient } from "../worker/client.js";

export async function connectPrivateActions(client: StoreClient, signal: AbortSignal) {
  const bound = await serverAccess();
  if (!bound || client.getState().status.state === "readonly") return;
  const request = async (msg?: PrivateRequest, abort?: AbortSignal) => {
    const active = await serverAccess();
    if (client.getState().status.state === "readonly" || active?.url !== bound.url || active.token !== bound.token) throw new Error();
    const limit = AbortSignal.timeout(5000);
    const res = await fetch(bound.url.replace(/\/+$/, "") + "/private-actions/v1", {
      method: msg ? "POST" : "GET", ...(msg ? { body: JSON.stringify(msg) } : {}),
      headers: { Authorization: "Bearer " + bound.token, "Content-Type": "application/json" },
      signal: abort ? AbortSignal.any([limit, abort]) : limit, cache: "no-store", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
    });
    if (!res.ok) throw new Error();
    return res.json();
  };
  const result = await request(undefined, signal);
  const ownerOrigin = approvalOrigin.parse(result.ownerOrigin);
  if (ownerOrigin === globalThis.location.origin || ownerOrigin === new URL(bound.url, globalThis.location.href).origin) throw new Error();
  return {
    ownerOrigin,
    catalog: actionCatalog.parse({ actions: result.actions }),
    send: async (msg: PrivateRequest, abort?: AbortSignal) => actionReceipt.parse(await request(msg, abort)),
  };
}

export async function chatPrivateTools(client: StoreClient) {
  try {
    const current = await connectPrivateActions(client, AbortSignal.timeout(1800));
    return current && privateTools(current.catalog, current.send);
  } catch { return; }
}
