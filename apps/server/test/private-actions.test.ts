// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { privateTools } from "@based/brain/private-actions";
import { registerPrivateActions, serverPrivateTools } from "../src/private-actions.js";
import { Router } from "../src/router.js";
import { silentLogger } from "../src/log.js";
import { get, post, startApp, TOKEN } from "./helpers.js";

const action = { id: "verify", title: "Verify account", fields: ["Account token"], destination: "GET https://api.test/status" };
const receipt = { action: action.id, id: "432e772e-d1a1-4000-8377-cfd14031c5e4", status: "pending" } as const;
const token = "r".repeat(43);
const ownerOrigin = "https://approve.test";
afterEach(() => vi.unstubAllEnvs());

it("agent tools only accept action names and receipts, never arbitrary fields, targets or raw replies", async () => {
  const send = vi.fn(async () => receipt);
  const tools = privateTools({ actions: [action] },send)!;
  expect(tools.isWrite?.("private_request")).toBe(true);
  expect((await tools.call("private_actions", {})).text).toContain("Account token");
  for (const args of [{ action: "missing" }, { action: "verify", value: "secret" }, { op: "list" }, { action: "verify", url: "https://other.test" }]) {
    expect((await tools.call("private_request", args)).isError).toBe(true);
  }
  expect(send).not.toHaveBeenCalled();
  expect(JSON.parse((await tools.call("private_request", { action: "verify" })).text)).toEqual(receipt);
  send.mockResolvedValueOnce(Object.assign({}, receipt, { response: "untrusted" }));
  expect((await tools.call("private_status", { id: receipt.id })).text).not.toContain("untrusted");
  send.mockRejectedValueOnce(new Error("untrusted"));
  expect((await tools.call("private_status", { id: receipt.id })).text).not.toContain("untrusted");
});

it("server binds chat, enforces device permissions, validates replies and rechecks live run access", async () => {
  const directory = mkdtempSync(join(tmpdir(), "based-private-"));
  const file = join(directory,"bridge");
  const calls: { agent: string; op: string }[] = [];
  let unexpected = false;
  const mock = createServer(async (req,res) => {
    if (req.headers.authorization !== "Bearer " + token || req.url !== "/agent") { res.writeHead(403); res.end(); return; }
    let raw = "";
    for await (const part of req) raw += part;
    const msg = JSON.parse(raw);
    calls.push(msg);
    res.end(JSON.stringify(msg.op === "list" ? { actions: [action] } : unexpected ? { ...receipt, raw: token } : receipt));
  }).listen(0,"127.0.0.1");
  await once(mock,"listening");
  const address = mock.address();
  if (!address || typeof address === "string") throw new Error();
  writeFileSync(file,JSON.stringify({ port: address.port, ownerOrigin, token, clients: ["mac"] }), { mode: 0o600 });
  vi.stubEnv("BASED_PRIVATE_ACTIONS_FILE", file);
  const app = await startApp();
  const router = new Router({ token: TOKEN, log: silentLogger, ownerDevice: t => t === "bdo_approved" ? "mac" : t === "bdo_unapproved" ? "pc" : undefined });
  registerPrivateActions(router,file);
  const device = createServer((req,res) => void router.handle(req,res)).listen(0,"127.0.0.1");
  await once(device, "listening");
  try {
    const url = app.url + "/private-actions/v1";
    expect((await get(url,{})).status).toBe(401);
    expect((await get(url)).body).toEqual({ ownerOrigin, actions: [action] });
    vi.stubEnv("BASED_PUBLIC_URL", ownerOrigin + "/");
    expect((await get(url)).status).toBe(403);
    vi.stubEnv("BASED_PUBLIC_URL", "https://based.test");
    const ask = { op: "request", action: "verify" };
    for (const extra of [{ agent: "worker" }, { secret: "forbidden" }, { op: "approve" }]) {
      expect((await post(url,{ ...ask,...extra })).status).toBe(403);
    }
    expect((await post(url,ask)).body).toEqual(receipt);
    expect(calls).toEqual([{ agent: "chat", op: "list" }, { agent: "chat", ...ask }]);
    const addr = device.address();
    if (!addr || typeof addr === "string") throw new Error();
    const endpoint = "http://127.0.0.1:" + addr.port + "/private-actions/v1";
    expect((await get(endpoint,{ Authorization: "Bearer bdo_unapproved" })).status).toBe(403);
    expect((await get(endpoint,{ Authorization: "Bearer bdo_approved" })).status).toBe(200);
    expect(calls.at(-1)).toEqual({ agent: "chat", op: "list", scope: "device:mac" });
    unexpected = true;
    const bad = await post(url, ask);
    expect(bad.status).toBe(403);
    expect(JSON.stringify(bad)).not.toContain(token);
    const agent = "00000000-0000-4000-8000-0000000a6e17";
    expect(await serverPrivateTools(file, "chat", () => true, "run1")).toBeUndefined();
    expect(await serverPrivateTools(file, agent, () => false, "run1")).toBeUndefined();
    let permitted = true;
    const tools = await serverPrivateTools(file, agent, id => permitted && id === "verify", "run1");
    permitted = false;
    expect((await tools!.call("private_request", { action: "verify" })).isError).toBe(true);
    expect(calls.at(-1)).toEqual({ op: "list", agent, scope: "run:run1" });
  } finally {
    await app.close();
    mock.close();
    device.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
