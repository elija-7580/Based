// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { lookup } from "node:dns";
import { isIP } from "node:net";

export const plainAddress = (address: string) => address.replace(/^::ffff:(?=\d+\.)/i, "").replace(/%.*$/, "");

/** Einzelne direkte Gegenstellen, keine ganzen privaten Netze. Leer schaltet Forwarding ab. */
export function proxyPeers(value = "127.0.0.1,::1"): Set<string> {
  const peers = new Set<string>();
  for (const entry of value.split(",")) {
    const address = plainAddress(entry.trim());
    if (!address) continue;
    if (!isIP(address)) throw new Error("BASED_TRUSTED_PROXIES expects comma-separated IP addresses");
    peers.add(address);
  }
  return peers;
}

const fixed = proxyPeers(process.env.BASED_TRUSTED_PROXIES);
// Compose kann Caddy nach einem Update eine neue Adresse geben. Nur den konfigurierten
// Dienst auflösen, nie einen Wert aus einer Anfrage. Bei DNS-Fehlern nur feste IPs nutzen.
const service = process.env.BASED_TRUSTED_PROXY_SERVICE?.trim();
let resolved = new Set<string>();
if (service) {
  const refresh = () => lookup(service, { all: true }, (error, records) => {
    resolved = new Set(error ? [] : records.map(({ address }) => plainAddress(address)));
    setTimeout(refresh, 30_000).unref();
  });
  refresh();
}
export function trustedProxy(peer: string): boolean {
  return fixed.has(peer) || resolved.has(peer);
}
