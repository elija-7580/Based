// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Optional integration smoke. Requires the isolated dependencies in deploy/private-actions.
import { chromium, webkit } from "playwright-core";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, request } from "node:http";
import { createBroker } from "../../../deploy/private-actions/src/broker.mjs";
import { policy } from "../../../deploy/private-actions/src/policy.mjs";
import { servers, token } from "../../../deploy/private-actions/src/server.mjs";
import { silentLogger } from "../src/log.ts";
import { Router } from "../src/router.ts";
import { registerPrivateActions } from "../src/private-actions.ts";

const config = policy.parse({ ownerOrigin: "https://approve.test", ownerToken: token(), requestToken: token(),
  actions: [{ id: "verify", title: "Verify account", kind: "https", agents: ["chat"], origin: "https://api.test",
    method: "POST", path: "/verify", fields: [{ key: "number", label: "Insurance number", source: { from: "prompt" } }] }] });
const sample = token();
let received = 0;
const { agent, owner } = servers(config, createBroker(config, async (_c, _a, manual) => {
  received++;
  return manual.get("number") === sample;
}));
const dir = await mkdtemp(join(tmpdir(), "private-flow-"));
const file = join(dir, "bridge");
const user = token();
const router = new Router({ token: user, log: silentLogger });
registerPrivateActions(router, file);
const app = createServer((req,res) => void router.handle(req,res));
async function listen(server) {
  server.listen(0,"127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}
try {
  config.agentPort = await listen(agent);
  const ownerPort = await listen(owner);
  await writeFile(file, JSON.stringify({ token: config.requestToken, port: config.agentPort, ownerOrigin: config.ownerOrigin, clients: [] }), { mode: 0o600 });
  const endpoint = "http://127.0.0.1:" + await listen(app) + "/private-actions/v1";
  async function chat(body) {
    const res = await fetch(endpoint, { method: body ? "POST" : "GET", body: JSON.stringify(body), headers: { Authorization: "Bearer " + user } });
    assert.equal(res.status,200);
    const text = await res.text();
    for (const v of [sample,config.ownerToken,config.requestToken]) assert.ok(!text.includes(v));
    return JSON.parse(text);
  }
  for (const browserType of [chromium, webkit]) {
    const browser = await browserType.launch();
    try {
      const { actions } = await chat();
      const result = await chat({ op: "request", action: actions[0].id });
      assert.equal(result.status, "pending");
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      // Simulate the TLS terminator. Forward browser headers and the production CSP unchanged.
      await page.route(config.ownerOrigin + "/**", async route => {
        const req = route.request();
        const body = req.postDataBuffer();
        const headers = { ...req.headers(), host: "approve.test", "content-length": body?.length ?? 0 };
        const response = await new Promise((resolve,reject) => {
          const outbound = request({ method: req.method(), host: "127.0.0.1", port: ownerPort, path: new URL(req.url()).pathname, headers },
            async res => {
              let data = "";
              for await (const part of res) data += part;
              const keep = Object.entries(res.headers).filter(([name]) => !["transfer-encoding","connection","keep-alive"].includes(name));
              resolve({ status: res.statusCode, headers: Object.fromEntries(keep), body: data });
            });
          outbound.on("error", reject);
          outbound.end(body);
        });
        await route.fulfill(response);
      });
      await page.goto(config.ownerOrigin);
      await page.getByLabel("Approval key").fill(config.ownerToken);
      await page.getByText("Unlock for 10 minutes").click();
      await page.getByLabel(/Insurance number/).waitFor({ timeout: 8000 });
      if (process.env.BASED_SCREENSHOTS === "1" && browserType === chromium) {
        for (const [width, height] of [[390,844],[900,600],[1280,820],[1728,1000]]) {
          for (const colorScheme of ["light","dark"]) {
            await page.setViewportSize({ width, height });
            await page.emulateMedia({ colorScheme });
            await page.screenshot({ fullPage: true, path: "../../docs/design/screens/approval-" + width + "-" + colorScheme + ".png" });
          }
        }
      }
      await page.getByLabel(/Insurance number/).fill(sample);
      await page.getByRole("button", { name: "Approve once" }).click();
      await page.locator("article").filter({ hasText: result.id }).getByText("chat · succeeded").waitFor({ timeout: 8000 });
      assert.equal((await chat({ op: "status", id: result.id })).status, "succeeded");
      assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
      assert.ok(!(await page.content()).includes(sample));
      console.log(browserType.name(), "private handoff verified");
    } finally { await browser.close(); }
  }
  assert.equal(received, 2);
} finally {
  for (const server of [agent, owner, app]) server.close();
  await rm(dir, { recursive: true, force: true });
}
