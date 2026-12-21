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
import { passkeys } from "../../../deploy/private-actions/src/passkey.mjs";
import { createBroker } from "../../../deploy/private-actions/src/broker.mjs";
import { digest, openState } from "../../../deploy/private-actions/src/state.mjs";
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
const state = openState();
const pairingCode = state.pair();
const { agent, owner } = servers(config, state, createBroker(config, async (_c, _a, manual) => {
  received++;
  return manual.get("number") === sample;
}, Date.now, state.audit));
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
  const keyBrowser = await chromium.launch();
  let keyPage;
  try {
    for (const browserType of [chromium, webkit]) {
      const browser = browserType === chromium ? keyBrowser : await browserType.launch();
      try {
        const { actions } = await chat();
        const result = await chat({ op: "request", action: actions[0].id });
        assert.equal(result.status, "pending");
        const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        if (browserType === chromium) {
          keyPage = page;
          const cdp = await page.context().newCDPSession(page);
          await cdp.send("WebAuthn.enable");
          await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal",
            hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
        } else {
          // WebKit has no CDP authenticator. Use the same test credential through Chromium.
          await page.exposeFunction("testAssertion", opts => keyPage.evaluate(async json => {
            const publicKey = globalThis.PublicKeyCredential.parseRequestOptionsFromJSON(json);
            return (await globalThis.navigator.credentials.get({ publicKey })).toJSON();
          }, opts));
          await page.addInitScript(() => {
            Object.defineProperty(globalThis, "PublicKeyCredential", { value: { parseRequestOptionsFromJSON: options => options } });
            Object.defineProperty(globalThis.navigator, "credentials", { value: { get: async ({ publicKey }) => {
              const value = await globalThis.testAssertion(publicKey);
              return { toJSON: () => value };
            } } });
          });
        }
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
        if (browserType === chromium) {
          await page.getByText("Set up this account").click();
          await page.getByLabel("Pairing code").fill(pairingCode);
          await page.getByText("Create passkey").click();
        } else await page.getByText("Unlock with passkey").click();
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
        if (browserType === chromium) {
          const keys = passkeys(config.ownerOrigin, state);
          const message = { op: "approve", id: result.id, standing: false, manual: [{ key: "number", value: sample }] };
          const challenge = async () => {
            const { ticket, options } = await keys.begin({ purpose: "approve", binding: digest(JSON.stringify(message)) }, "session-one");
            const response = await page.evaluate(async json => {
              const publicKey = globalThis.PublicKeyCredential.parseRequestOptionsFromJSON(json);
              return (await globalThis.navigator.credentials.get({ publicKey })).toJSON();
            }, options);
            return { ticket, response };
          };
          const altered = await challenge();
          await assert.rejects(keys.verify(altered, "session-one", { ...message, standing: true }));
          await assert.rejects(keys.verify(altered, "session-one", message));
          await assert.rejects(keys.verify(await challenge(), "session-two", message));
          await assert.rejects(keys.verify(await challenge(), "session-one", { ...message, manual: [] }));
          const proof = await challenge();
          await keys.verify(proof, "session-one", message);
          await assert.rejects(keys.verify(proof, "session-one", message));
        }
        assert.ok(!JSON.stringify(state.recent()).includes(sample));
        console.log(browserType.name(), "private handoff verified");
      } finally { if (browserType === webkit) await browser.close(); }
    }
    assert.equal(received, 2);
  } finally { await keyBrowser.close(); }
} finally {
  state.close();
  for (const server of [agent, owner, app]) server.close();
  await rm(dir, { recursive: true, force: true });
}
