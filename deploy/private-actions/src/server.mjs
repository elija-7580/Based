// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createBroker } from "./broker.mjs";

import { passkeys } from "./passkey.mjs";
import { check, token } from "./state.mjs";
export { token };
const assets = new Map([["/", "index.html", "text/html"], ["/owner.mjs","owner.mjs","text/javascript"], ["/owner.css","owner.css","text/css"]]
  .map(([path,file,type]) => [path, { type, data: readFileSync(new URL(file, import.meta.url)) }]));
const security = {
  "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer", "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

function authenticate(value, expected) {
  const a = Buffer.from(value ?? ""), b = Buffer.from("Bearer " + expected);
  check(a.length === b.length && timingSafeEqual(a,b));
}
async function read(req, max) {
  check(req.headers["content-type"] === "application/json" && Number(req.headers["content-length"]) <= max);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    check(size <= max);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
export function servers(config, state, broker = createBroker(config, undefined, Date.now, state.audit)) {
  const sessions = new Map(), keys = passkeys(config.ownerOrigin, state);
  // One operator. Count attempts across all connections, including through a reverse proxy.
  const attempts = [];
  const valid = key => {
    const session = sessions.get(key);
    check(session && session.expires > Date.now() && session.owner === state.enrolled()?.id);
  };
  const make = owner => createServer({ requestTimeout: 15000, headersTimeout: 8000, maxHeaderSize: 8192 }, async (req,res) => {
    const reply = (data, code = 200, type = "application/json") => {
      res.writeHead(code, { ...security, "Content-Type": type + "; charset=utf-8" });
      res.end(data);
    };
    try {
      const { host, origin, authorization } = req.headers;
      check(req.method === "POST" || (owner && req.method === "GET"));
      if (!owner) {
        check(!origin && req.url === "/agent" && host === "127.0.0.1:" + config.agentPort);
        authenticate(authorization, config.requestToken);
        return reply(JSON.stringify(broker.agent(await read(req, 1024))));
      }
      check(host === new URL(config.ownerOrigin).host);
      if (req.method === "GET") {
        const asset = assets.get(req.url);
        check(asset);
        return reply(asset.data, 200, asset.type);
      }
      check(origin === config.ownerOrigin);
      for (const [key, s] of sessions) if (s.expires <= Date.now()) sessions.delete(key);
      if (req.url === "/options" || req.url === "/verify") {
        const input = await read(req, 32768);
        const approval = req.url === "/options" && input?.purpose === "approve";
        if (approval) valid(authorization);
        else {
          while (attempts.length && attempts[0] <= Date.now() - 60000) attempts.shift();
          if (attempts.length >= 24) {
            if (attempts.length === 24) { attempts.push(Date.now()); state.audit("login-throttled"); }
            return reply("{}", 429);
          }
          attempts.push(Date.now());
        }
        try {
          if (req.url === "/options") return reply(JSON.stringify(await keys.begin(input,authorization)));
          const ownerID = await keys.verify(input);
          check(sessions.size < 32);
          state.audit("unlocked");
          const session = token();
          sessions.set("Bearer " + session, { expires: Date.now() + 600000, owner: ownerID });
          return reply(JSON.stringify({ session }));
        } catch (e) {
          state.audit("authentication-failed");
          throw e;
        }
      }
      valid(authorization);
      if (req.url === "/logout") {
        sessions.delete(authorization);
        state.audit("locked");
        return reply("{}");
      }
      check(req.url === "/owner");
      const { proof, ...msg } = await read(req, 1200000);
      valid(authorization);
      if (msg.op === "approve") {
        try { await keys.verify(proof, authorization, msg); }
        catch (e) { state.audit("approval-verification-failed"); throw e; }
        valid(authorization);
      }
      const response = broker.owner(msg);
      if (msg.op === "state") response.history = state.recent();
      if (msg.op === "stop") sessions.clear();
      return reply(JSON.stringify(response));
    } catch {
      reply("{}", 403);
    }
  });
  return { agent: make(false), owner: make(true) };
}
