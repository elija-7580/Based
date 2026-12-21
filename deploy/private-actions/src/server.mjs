// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createBroker } from "./broker.mjs";

export const token = () => randomBytes(32).toString("base64url");
const assets = new Map([["/", "index.html", "text/html"], ["/owner.mjs","owner.mjs","text/javascript"], ["/owner.css","owner.css","text/css"]]
  .map(([path,file,type]) => [path, { type, data: readFileSync(new URL(file, import.meta.url)) }]));
const security = {
  "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer", "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
function check(ok) { if (!ok) throw new Error("Denied."); }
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
export function servers(config, broker = createBroker(config)) {
  const sessions = new Map();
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
      for (const [value, expiry] of sessions) if (expiry <= Date.now()) sessions.delete(value);
      if (req.url === "/login") {
        authenticate(authorization, config.ownerToken);
        check(Object.keys(await read(req, 8)).length === 0 && sessions.size < 64);
        const session = token();
        sessions.set("Bearer " + session, Date.now() + 600000);
        return reply(JSON.stringify({ session }));
      }
      check(sessions.has(authorization));
      if (req.url === "/logout") {
        sessions.delete(authorization);
        return reply("{}");
      }
      check(req.url === "/owner");
      const msg = await read(req, 1200000);
      check(sessions.get(authorization) > Date.now());
      return reply(JSON.stringify(broker.owner(msg)));
    } catch {
      reply("{}", 403);
    }
  });
  return { agent: make(false), owner: make(true) };
}
