// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Eigene Datei ohne den HTML-Leser: Der Store-Worker sucht beim Start nach Links auf Seiten.
import { trimWS } from "./trim.js";

/** Grobe Nachbildung von Foundation `URL(string:)`: RFC-3986-Zerlegung, ungültige Zeichen → keine URL. */
function parseURL(s: string): { scheme?: string; host?: string; path: string; fragment?: string } | undefined {
  if (!s || /[\s"<>\\^`{|}]/u.test(s) || /[^\x21-\x7e]/.test(s)) return undefined;
  const m = /^(?:([A-Za-z][A-Za-z0-9+\-.]*):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/.exec(s);
  if (!m) return undefined;
  const r: { scheme?: string; host?: string; path: string; fragment?: string } = { path: m[3] ?? "" };
  if (m[1] !== undefined) r.scheme = m[1];
  if (m[2] !== undefined) {
    const auth = m[2].replace(/^.*@/, "").replace(/:\d*$/, "");
    if (auth) r.host = auth;
  }
  if (m[4] !== undefined) r.fragment = m[4];
  return r;
}

function lastPathComponent(path: string): string {
  if (!path) return "";
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) return "/";
  try { return decodeURIComponent(parts[parts.length - 1]!); } catch { return parts[parts.length - 1]!; }
}

/** Seiten-ID aus `based://page/<id>`, Notion-URL (`…-<32 hex>`) oder roher ID (Swift `PageLink.id(from:)`). */
export function pageIDFromLink(raw: string): string | undefined {
  const s = trimWS(raw);
  let candidate = s;
  const u = parseURL(s);
  if (u) {
    if (u.scheme === "based") {
      candidate = u.host === "page" || u.host === "block" ? lastPathComponent(u.path) : (u.host ?? lastPathComponent(u.path));
    } else if (u.fragment) {
      candidate = u.fragment;
    } else if (lastPathComponent(u.path) && u.scheme !== undefined) {
      candidate = lastPathComponent(u.path);
    }
  }
  const m = /[0-9a-fA-F]{32}$/.exec(candidate);
  if (m) candidate = m[0];
  const hex = candidate.replaceAll("-", "").toLowerCase();
  if (hex.length !== 32 || !/^[0-9a-f]+$/.test(hex)) return candidate ? candidate : undefined;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
