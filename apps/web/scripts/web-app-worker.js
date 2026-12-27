// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
/* global __BASED_SHELL_FILES__, __BASED_SHELL_REVISION__ */

// This worker serves only known, byte-verified release files. No user document, guest URL, provider, API or
// authentication response is ever inserted into CacheStorage. Workspaces continue to live in the store worker.
const { caches } = globalThis;
const scope = globalThis.registration.scope;
const prefix = "based-shell-v1:" + scope + "|";
const current = prefix + __BASED_SHELL_REVISION__;
const assets = new Map(__BASED_SHELL_FILES__.map(([path, digest, mode]) => [new URL(path, scope).href, { digest, mode }]));
const index = new URL("index.html", scope).href;

async function verified(url, digest) {
  const request = new Request(url, {
    integrity: "sha256-" + digest, mode: "same-origin", credentials: "same-origin",
    redirect: "error", cache: "no-cache", referrerPolicy: "no-referrer",
  });
  if (!request.integrity) throw new Error("Shell integrity checks unavailable");
  const response = await fetch(request);
  if (response.status !== 200) throw new Error("Incomplete Based shell");
  return response;
}

async function install() {
  const cache = await caches.open(current);
  const pending = [...assets].filter(([, entry]) => entry.mode !== "lazy");
  // Request integrity is checked by the browser before caching, including on hosts behind a login page.
  // Bound concurrency on phones. Wait for in-flight writes before removing a failed revision.
  async function fill() {
    while (pending.length) {
      const [url, entry] = pending.pop();
      const response = await verified(url, entry.digest);
      await cache.put(url, response);
    }
  }
  const jobs = await Promise.allSettled(Array.from({ length: 6 }, fill));
  if (jobs.some((job) => job.status === "rejected")) {
    await caches.delete(current);
    throw new Error("Could not install the complete Based shell");
  }
}
globalThis.addEventListener("install", (event) => event.waitUntil(install()));

// Normal waiting lifecycle: never replace a tab's code or force a reload while its local edits are in flight.
globalThis.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((key) => key.startsWith(prefix) && key !== current).map((key) => caches.delete(key)))));
});

// The very first page was loaded before this worker existed and would go past the cache until it is reloaded: offline,
// a view it has not opened yet then fails although it is stored. That page asks once it can (src/shell/webApp.ts).
globalThis.addEventListener("message", (event) => {
  if (event.data === "based-claim") event.waitUntil(globalThis.clients.claim());
});

// A cache that never answers must not hold up the start: after this long the network serves the file.
const CACHE_WAIT_MS = 3000;

async function read(url) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, CACHE_WAIT_MS); });
  try { return await Promise.race([caches.match(url, { cacheName: current }), late]); }
  catch { return undefined; }
  finally { clearTimeout(timer); }
}

// Once opened, deferred views work offline too. Never persist an unverified fallback response.
async function asset(request) {
  const cached = await read(request.url);
  if (cached) return cached;
  const entry = assets.get(request.url);
  if (entry.mode !== "lazy") return fetch(request);
  const response = await verified(request.url, entry.digest);
  try { await (await caches.open(current)).put(request.url, response.clone()); }
  catch { /* Cache pressure should not block a view while online. */ }
  return response;
}

async function navigate(request) {
  try {
    // The host decides online access and serves the latest release. Never mask an explicit HTTP refusal.
    return await fetch(request);
  } catch (error) {
    const shell = await read(index);
    if (shell) return shell;
    throw error;
  }
}

globalThis.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || req.headers.has("range") || req.headers.has("authorization")) return;
  if (req.mode === "navigate") {
    const path = req.url.split("#", 1)[0];
    if (path === scope || path === index) event.respondWith(navigate(req));
    return;
  }
  if (req.url !== index && assets.has(req.url)) {
    event.respondWith(asset(req));
  }
});
