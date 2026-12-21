// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { createSocket, type Socket } from "node:dgram";
import { readFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";

const GROUP = "239.255.71.90";
const PORT = 47935;
const NONCE = 24;
const TAG = 32;

interface Discovery {
  mode: "listen" | "connect";
  host?: string | undefined;
  port: number;
  space: string;
  keyFile: string;
}

function local(ip: string) {
  return isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|127\.)/.test(ip);
}

function interfaces() {
  const hosts = new Set(["127.0.0.1"]);
  try {
    for (const nic of Object.values(networkInterfaces()).flat()) {
      if (nic && local(nic.address)) hosts.add(nic.address);
    }
  } catch { /* In a restricted process only try the loopback network. */ }
  return hosts;
}

function close(socket: Socket) {
  try { socket.close(); } catch { /* already closed or never bound */ }
}

/**
 * Locate an already paired listener on this LAN. Only the datagram source is
 * eligible. Never accept a claimed endpoint, URL, port, certificate or device ID.
 * The subsequent connection still requires the pinned TLS identity.
 */
export function startPeerDiscovery(options: Discovery) {
  const { mode, host, space, port, keyFile } = options;
  if (mode === "listen" && (!host || !local(host))) throw new Error("Discovery needs a private IPv4 listener address.");
  const key = Buffer.from(hkdfSync("sha256", readFileSync(keyFile), space, "based.peer.discovery.v1/" + port, 32));
  const mac = (context: string, nonce: Buffer) => createHmac("sha256", key).update(context).update(nonce).digest();
  const sockets = new Set<Socket>();
  let stopped = false;
  let failed = false;
  let cancel: (() => void) | undefined;
  let last: { ip: string; expires: number } | undefined;
  let pending: Promise<string> | undefined;
  const open = (reuseAddr = false) => {
    const socket = createSocket({ type: "udp4", reuseAddr });
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => {
      if (mode === "listen") failed = true;
      close(socket);
    });
    return socket;
  };

  if (mode === "listen" && host) {
    const listener = open(true);
    listener.on("message", (data, sender) => {
      if (stopped || failed || !local(sender.address) || !sender.port || data.length !== NONCE + TAG) return;
      const nonce = data.subarray(0, NONCE);
      if (!timingSafeEqual(mac("request/" + sender.address, nonce), data.subarray(NONCE))) return;
      // Bind a separate source on multihomed hosts, so the authenticated reply
      // always originates from the same interface as the pinned TCP listener.
      reply.send(mac("response/" + host, nonce), sender.port, sender.address, () => {});
    });
    const reply = open();
    reply.bind(0, host, () => {
      if (stopped) return;
      listener.bind(PORT, "0.0.0.0", () => {
        if (stopped) return;
        try { listener.addMembership(GROUP, host); }
        catch { failed = true; close(listener); }
      });
    });
  }

  async function resolve() {
    if (stopped || failed) throw new Error("LAN discovery unavailable");
    if (mode === "listen") return host!;
    if (last && last.expires > Date.now()) return last.ip;
    if (pending) return pending;
    pending = new Promise<string>((accept, reject) => {
      const nonce = randomBytes(NONCE);
      const finish = (address?: string) => {
        if (!cancel) return;
        cancel = undefined;
        clearTimeout(timer);
        for (const retry of retries) clearTimeout(retry);
        for (const socket of sockets) close(socket);
        if (!address) return reject(new Error("Paired listener unavailable on this LAN"));
        last = { ip: address, expires: Date.now() + 15_000 };
        accept(address);
      };
      cancel = () => finish();
      const timer = setTimeout(() => finish(), 1500);
      const retries = new Set<ReturnType<typeof setTimeout>>();
      for (const ip of interfaces()) {
        const socket = open();
        socket.on("message", (data, sender) => {
          if (stopped || !local(sender.address) || data.length !== TAG) return;
          if (timingSafeEqual(mac("response/" + sender.address, nonce), data)) finish(sender.address);
        });
        socket.bind(0, ip, () => {
          if (stopped || !cancel) return;
          try {
            socket.setMulticastInterface(ip);
            socket.setMulticastTTL(1);
            const packet = Buffer.concat([nonce, mac("request/" + ip, nonce)]);
            const send = () => {
              if (!stopped && cancel && sockets.has(socket)) socket.send(packet, PORT, GROUP, () => {});
            };
            send();
            retries.add(setTimeout(send, 350));
          } catch { close(socket); }
        });
      }
    }).finally(() => { pending = undefined; });
    return pending;
  }

  return {
    resolve,
    stop() {
      stopped = true;
      cancel?.();
      for (const socket of sockets) close(socket);
    },
  };
}
