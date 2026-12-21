// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// A single encrypted workspace log shared between two owner devices. No proxy, URLs, auth
// headers, credentials or general file operations from Based's HTTP server cross this port.
import { randomUUID, X509Certificate } from "node:crypto";
import { constants, readFileSync, statSync } from "node:fs";
import { link, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer, request } from "node:https";
import type { IncomingMessage } from "node:http";
import type { TLSSocket } from "node:tls";
import type { FolderTarget } from "@based/sync";

export interface PeerAddress {
  host: string;
  port: number;
  cert: string;
  privateKey: string;
  peerCert: string;
}

const MAX_BYTES = 48 * 1024 * 1024;
const SEGMENT = /^\d{12}\.jsonl$/;
const HASH = /^[a-f0-9]{64}$/;

export function requirePrivateFile(path: string) {
  const stat = statSync(path);
  if (!stat.isFile() || (process.platform !== "win32" && (stat.mode & 0o077))) {
    throw new Error("Peer secrets must be private regular files (chmod 600).");
  }
}

function credentials(address: PeerAddress) {
  requirePrivateFile(address.privateKey);
  const cert = readFileSync(address.cert);
  const peer = new X509Certificate(readFileSync(address.peerCert));
  if (peer.fingerprint256 === new X509Certificate(cert).fingerprint256) throw new Error("Use two different peer certificates.");
  return {
    pin: peer.fingerprint256,
    tls: {
      key: readFileSync(address.privateKey), cert, ca: peer.toString(),
      minVersion: "TLSv1.3" as const, rejectUnauthorized: true,
    },
  };
}

// Flat namespace inside a dedicated directory. No user-controlled directories or symlinks.
// Segments are immutable. The owner of a cursor may publish a newer one atomically.
export function encryptedLog(dir: string, devices: string[]): FolderTarget {
  const file = (path: string) => {
    const parts = path.split("/");
    if (parts.length === 2 && parts[0] === "assets" && HASH.test(parts[1]!)) return join(dir, "asset." + parts[1]);
    if (parts.length === 3 && parts[0] === "devices" && devices.includes(parts[1]!) &&
        (SEGMENT.test(parts[2]!) || parts[2] === "cursor.json")) return join(dir, parts[1] + "." + parts[2]);
    if (path === "manifest") return join(dir, "manifest");
    throw new Error("Unknown peer object");
  };
  return {
    async list(path) {
      if (path === "devices") return devices;
      let prefix: string;
      if (path === "assets") prefix = "asset.";
      else {
        const id = devices.find(d => path === "devices/" + d);
        if (!id) throw new Error("Unknown peer device");
        prefix = id + ".";
      }
      const names = (await readdir(dir)).filter(n => n.startsWith(prefix)).map(n => n.slice(prefix.length));
      return names.filter(n => path === "assets" ? HASH.test(n) : SEGMENT.test(n) || n === "cursor.json");
    },
    async read(path) {
      const fd = await open(file(path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await fd.stat();
        if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("Invalid peer object");
        return await fd.readFile();
      } finally { await fd.close(); }
    },
    async write(path, bytes) {
      if (bytes.length > MAX_BYTES) throw new Error("Peer object too large");
      const dest = file(path);
      const tmp = join(dir, randomUUID() + ".tmp");
      try {
        await writeFile(tmp, bytes, { flag: "wx", mode: 0o600, flush: true });
        if (path.endsWith("/cursor.json")) await rename(tmp, dest);
        else await link(tmp, dest);
      } finally { await rm(tmp, { force: true }); }
    },
  };
}

async function receive(stream: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > MAX_BYTES) throw new Error("Peer object too large");
    parts.push(chunk);
  }
  return Buffer.concat(parts, length);
}

export async function listenPeer(address: PeerAddress, target: FolderTarget, writer: string) {
  const { pin, tls } = credentials(address);
  const server = createServer({ ...tls, requestCert: true, handshakeTimeout: 8_000, requestTimeout: 30_000 }, async (req, res) => {
    const socket = req.socket as TLSSocket;
    if (!socket.authorized || socket.getPeerCertificate().fingerprint256 !== pin) {
      res.writeHead(403).end();
      return;
    }
    try {
      const url = req.url ?? "";
      if (req.method === "GET" && url.startsWith("/list/")) {
        res.end(JSON.stringify(await target.list(url.slice(6))));
      } else if (req.method === "GET" && url.startsWith("/data/")) {
        res.end(await target.read(url.slice(6)));
      } else if (req.method === "PUT" && (url.startsWith("/data/devices/" + writer + "/") || url.startsWith("/data/assets/"))) {
        await target.write(url.slice(6), await receive(req));
        res.writeHead(204).end();
      } else res.writeHead(403).end();
    } catch { res.writeHead(400).end(); }
  });
  server.maxConnections = 8;
  server.setTimeout(30_000);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(address.port, address.host, () => resolve());
  });
  return {
    port: (server.address() as { port: number }).port,
    stop() { server.close(); server.closeAllConnections(); },
  };
}

export function connectPeer(address: PeerAddress, signal: AbortSignal): FolderTarget {
  const { pin, tls } = credentials(address);
  const call = (path: string, data?: Uint8Array) => new Promise<Buffer>((resolve, reject) => {
    if (data && data.length > MAX_BYTES) return reject(new Error("Peer object too large"));
    const req = request({
      ...tls, hostname: address.host, port: address.port, method: data ? "PUT" : "GET", path,
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), agent: false,
      // The out-of-band peer certificate identifies the device, even if its IP changes.
      checkServerIdentity: (_host, cert) => cert.fingerprint256 === pin ? undefined : new Error("Peer certificate mismatch"),
    }, res => {
      if (res.statusCode !== (data ? 204 : 200)) {
        res.destroy();
        reject(new Error("Peer operation rejected"));
      } else receive(res).then(resolve, reject);
    });
    req.on("error", reject);
    req.end(data);
  });
  return {
    async list(path) {
      const names: unknown = JSON.parse((await call("/list/" + path)).toString());
      if (!Array.isArray(names) || !names.every(n => typeof n === "string")) throw new Error("Invalid peer list");
      return names;
    },
    read: path => call("/data/" + path),
    write: async (path, bytes) => { await call("/data/" + path, bytes); },
  };
}
