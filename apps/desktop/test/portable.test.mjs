// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { once } from "node:events";
import { portableServer } from "../portable/serve-portable.mjs";

test("preview has its own bundle, no updater, and a separate build directory", () => {
  const config = (name) => JSON.parse(readFileSync(new URL("../src-tauri/" + name, import.meta.url), "utf8"));
  const preview = config("tauri.preview.conf.json");
  assert.equal(preview.identifier, "com.friedrich-ulrich.based.preview");
  assert.notEqual(preview.identifier, config("tauri.conf.json").identifier);
  assert.equal(preview.build.frontendDist, "../.cache/preview-web");
  assert.equal(preview.build.beforeBuildCommand, null);
  assert.deepEqual(preview.plugins.updater.endpoints, []);
  assert.equal(preview.bundle.createUpdaterArtifacts, false);
});

test("portable server restricts host, method and file paths and serves PWA assets with the correct MIME types", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "based-portable-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const assets = {
    "index.html": "text/html",
    "based-sw.js": "text/javascript",
    "manifest.webmanifest": "application/manifest+json",
    "app.mjs": "text/javascript",
    "app.css": "text/css",
    "worker.wasm": "application/wasm",
    "icon.png": "image/png",
    "font.woff2": "font/woff2",
  };
  for (const file of [...Object.keys(assets), ".private.json", "app.js.map"]) writeFileSync(join(dir, file), "data");
  symlinkSync(join(dir, "index.html"), join(dir, "link.html"));
  const server = portableServer(dir);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const port = server.address().port;
  const send = (path, options) => new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, ...options }, async (res) => {
      let body = "";
      for await (const chunk of res) body += chunk;
      resolve({ status: res.statusCode, headers: res.headers, body });
    }).on("error", reject).end();
  });
  for (const [file, mime] of Object.entries(assets)) {
    const result = await send("/" + file + "?v=2");
    assert.equal(result.status, 200);
    assert.equal(result.headers["content-type"].split(";")[0], mime);
    assert.equal(result.headers["cache-control"], "no-cache");
    assert.equal(result.body, "data");
  }
  assert.equal((await send("/")).body, "data");
  assert.equal((await send("/", { method: "HEAD" })).body, "");
  assert.equal((await send("/", { method: "PUT" })).status, 405);
  assert.equal((await send("/", { headers: { host: "untrusted.example" } })).status, 403);
  for (const path of ["/.private.json", "/link.html", "/app.js.map", "/../index.html", "/%2e%2e%2findex.html", "/unknown"]) {
    assert.equal((await send(path)).status, 404);
  }
  assert.equal((await send("/%")).status, 400);
});

test("server environment isolates credentials, ports, storage and cloud folders", async () => {
  const { serverEnvironment, data, webURL } = await import("../portable/runtime.mjs");
  const env = serverEnvironment({
    BASED_TAILNET: "1", BASED_SHARE_PORT: "9001", BASED_PUBLIC_URL: "https://example.com",
    BASED_PROJECT_MODEL: "ollama/test", BASED_OLLAMA_URL: "http://127.0.0.1:9", BASED_GITHUB_PROJECTS: "{}",
    BASED_CHANNEL: "next", BASED_TOKEN: "old", BASED_DB: "/tmp/existing.sqlite", BASED_CLOUD_ROOTS: "[]",
  }, "temporary");
  assert.equal(env.BASED_CHANNEL, "portable");
  assert.equal(env.BASED_DB, join(data, "local-server.sqlite"));
  assert.equal(env.BASED_CLOUD_ROOTS_FILE, join(data, "connected-folders.json"));
  assert.equal(env.BASED_TOKEN, "temporary");
  assert.equal(env.BASED_APP_ORIGIN, webURL);
  assert.equal(env.BASED_PROJECT_MODEL, "ollama/test");
  assert.equal(env.BASED_OLLAMA_URL, "http://127.0.0.1:9");
  assert.equal(env.BASED_GITHUB_PROJECTS, "{}");
  for (const key of ["BASED_PUBLIC_URL", "BASED_TAILNET", "BASED_SHARE_PORT", "BASED_CLOUD_ROOTS"]) assert.equal(env[key], undefined);
});

test("autostart descriptions use the user session, opaque paths and no credentials", async () => {
  const { serviceConfig } = await import("../portable/service.mjs");
  const mac = serviceConfig("darwin", "/Users/user", "/dir & tools/node", "/dir<2>/based-local.mjs", 503);
  assert.equal(mac.path, "/Users/user/Library/LaunchAgents/com.friedrich-ulrich.based.portable.plist");
  assert.match(mac.text, /dir &amp; tools/);
  assert.match(mac.text, /dir&lt;2&gt;/);
  assert.deepEqual(mac.enable, [["/bin/launchctl", "bootstrap", "gui/503", mac.path]]);
  const linux = serviceConfig("linux", "/home/u", "/opt/my programs/node", "/a%b/based-local.mjs", 1000);
  assert.match(linux.text, /ExecStart="\/opt\/my programs\/node" "\/a%%b\/based-local.mjs" "serve" "--no-open"/);
  assert.deepEqual(linux.enable[1], ["systemctl", "--user", "enable", "--now", "based-portable.service"]);
  assert.doesNotMatch(mac.text + linux.text, /token|password|secret|sudo/i);
  assert.throws(() => serviceConfig("linux", "/tmp", "/bin/node", "foo\nExecStart=bad", 1));
});
