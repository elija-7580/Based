#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Static app only. Never serve a workspace, user data, source maps, or a caller-supplied filesystem path.
import { createReadStream, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { pipeline } from "node:stream";

const media = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".png": "image/png", ".avif": "image/avif",
  ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8", ".pdf": "application/pdf",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".mp4": "video/mp4",
  ".bin": "application/octet-stream", ".onnx": "application/octet-stream",
};

export function portableServer(dist, control) {
  const files = new Map();
  function index(folder, prefix) {
    for (const item of readdirSync(folder, { withFileTypes: true })) {
      if (item.name.startsWith(".")) continue;
      const file = join(folder, item.name);
      const key = prefix + item.name;
      if (item.isDirectory()) index(file, key + "/");
      if (item.isFile() && Object.hasOwn(media, extname(file))) files.set(key, file);
    }
  }
  index(dist, "/");
  if (!files.has("/index.html")) throw new Error("Based ist unvollständig. Bitte das gesamte ZIP entpacken.");
  files.set("/", files.get("/index.html"));
  return createServer((request, response) => {
    const stop = (code) => response.writeHead(code).end();
    if (request.headers.host !== "127.0.0.1:" + request.socket.localPort) return stop(403);
    if (control && request.url.startsWith("/__based-control/")) return control(request, response);
    if (!["GET", "HEAD"].includes(request.method)) {
      response.setHeader("Allow", "GET, HEAD");
      return stop(405);
    }
    let path;
    try { path = decodeURIComponent(request.url.split("?")[0]); } catch { return stop(400); }
    const file = files.get(path);
    if (!file) return stop(404);
    const size = statSync(file, { throwIfNoEntry: false })?.size;
    if (size === undefined) return stop(404);
    response.writeHead(200, {
      "Content-Type": media[extname(file)], "Content-Length": size,
      "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "frame-ancestors 'none'",
    });
    if (request.method === "HEAD") return response.end();
    pipeline(createReadStream(file), response, () => {});
  });
}
