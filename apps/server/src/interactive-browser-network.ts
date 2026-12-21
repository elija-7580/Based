// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIPv4, isIP } from "node:net";
import { isPrivateAddress } from "./web-research.js";

/** Only DNS names on HTTPS/443. Match parsed origins, never prefixes or wildcard hosts. */
export function browserURL(value: string): URL | undefined {
  if (!value || value.length > 2048 || /[\s\\]/.test(value)) return;
  let url: URL;
  try { url = new URL(value); } catch { return; }
  if (url.protocol !== "https:" || url.username || url.password || url.port || isIP(url.hostname)
    || !/^(?:[a-z\d-]+\.)+[a-z]{2,}$/.test(url.hostname)
    || /\.(?:localhost|local|internal|ts\.net|home\.arpa|lan|onion|invalid)$/.test(url.hostname)) return;
  return url;
}

export function browserOrigins(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  const origins = new Set<string>();
  for (const part of value.split(",")) {
    const raw = part.trim(), url = browserURL(raw);
    if (!url || (raw !== url.origin && raw !== url.origin + "/")) return [];
    origins.add(url.origin);
  }
  return [...origins];
}

export function publicBrowserAddress(address: string): boolean {
  // IPv4-only transport. Exclude special-purpose/documentation ranges in addition to the research tool's list.
  return isIPv4(address) && !isPrivateAddress(address) && !/^(?:192\.0\.2|192\.88\.99|198\.51\.100|203\.0\.113)\./.test(address);
}

export interface BrowserForm { body: Buffer; type: string }
export interface BrowserResponse { status: number; body: Buffer; headers: Record<string, string> }

/** Each request gets a dedicated TLS connection to the validated IP. Never follow Location or copy browser credentials. */
export async function browserFetch(url: URL, signal: AbortSignal, form?: BrowserForm, allowed: () => boolean = () => true): Promise<BrowserResponse> {
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  const addr = addresses[0]?.address;
  if (!addr || addresses.some(a => !publicBrowserAddress(a.address))) throw Error("Public IPv4 required");
  signal.throwIfAborted();
  if (!allowed()) throw Error("Browser access revoked");
  return new Promise<BrowserResponse>((resolve, reject) => {
    const req = request({
      hostname: addr, servername: url.hostname, port: 443, path: url.pathname + url.search, agent: false, rejectUnauthorized: true,
      signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]), method: form ? "POST" : "GET",
      headers: {
        host: url.hostname, "accept-encoding": "identity", "user-agent": "BasedBrowser/1.0",
        ...(form ? { "content-type": form.type, "content-length": form.body.length, origin: url.origin } : {}),
      },
    }, res => {
      const status = res.statusCode ?? 0;
      res.on("error", reject);
      if (status < 200 || status >= 300 || res.headers["content-disposition"] || (res.headers["content-encoding"] ?? "identity") !== "identity") {
        res.destroy();
        reject(Error("Unsupported response"));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 3 * 1024 * 1024) res.destroy(Error("Response too large"));
        else chunks.push(chunk);
      });
      res.on("end", () => {
        const csp = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-src 'none'; object-src 'none'; worker-src 'none'; form-action 'self'; base-uri 'self'";
        resolve({ status, body: Buffer.concat(chunks), headers: {
          "content-type": res.headers["content-type"] ?? "text/plain", "x-content-type-options": "nosniff",
          "content-security-policy": [res.headers["content-security-policy"], csp].filter(Boolean).join(", "),
        } });
      });
    });
    req.on("error", reject);
    req.end(form?.body);
  });
}
