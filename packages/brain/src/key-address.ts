// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wohin ein Schlüssel für ein Modell gehen darf. App und Server fragen hier, damit beide dieselbe Antwort geben.

/** Namen, die nur im eigenen Netz etwas bedeuten (RFC 6762 Anhang G, RFC 8375, Tailscale, FRITZ!Box). */
const OWN_NAMES = /(^|\.)(localhost|local|localdomain|internal|intranet|private|corp|lan|home|home\.arpa|ts\.net|fritz\.box)$/;

/** Dieses Gerät, das eigene Netz oder das Tailnet. Aufgelöst wird nicht: Namen zählen nach ihrer Endung. */
function ownNetwork(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (v4) {
    const a = Number(v4[1]), b = Number(v4[2]);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (host.includes(":")) {
    const mapped = /^::ffff:([0-9a-f]+):[0-9a-f]+$/.exec(host);
    if (mapped) { const hi = parseInt(mapped[1]!, 16); return ownNetwork(`${hi >> 8}.${hi & 255}.0.0`); }
    return host === "::" || host === "::1" || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
  }
  return !host.includes(".") || OWN_NAMES.test(host);
}

/** Zeigt die Adresse auf dieses Gerät selbst? Das eigene Netz zählt nicht: dort kann jeder Dienst laufen, auch einer mit Preis. */
export function isLoopback(server: string): boolean {
  try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(server.trim()).hostname); } catch { return false; }
}

export const KEY_NEEDS_HTTPS = "Use an https:// address. Based sends a key over http only inside your own network.";

/** Unverschlüsselt über das offene Internet? Dorthin geht kein Schlüssel (Ollama, LM Studio & Co. im eigenen Netz schon). */
export function keyNeedsHttps(server: string): boolean {
  try {
    const url = new URL(server.trim());
    return url.protocol === "http:" && !ownNetwork(url.hostname);
  } catch { return false; }
}
