// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Adresse für jedes Ding in Based (Plan „Based benutzbar machen“, Etappe 1, 12.12.2026): Seiten, Aufgaben,
// Personen, Calls, Mails, Dateien, Agenten … haben dieselbe Form `based://<art>/<id>`. App, Editor, Chat und der
// MCP-Server lesen sie gleich; `based://page/<id>` gab es schon (interop/html.ts `pageURL`) und bleibt gültig.
// Rein, ohne DOM: Was eine Art in der App öffnet, steht in apps/web (shell/objects.ts).

/** Objektarten mit eigener Adresse. Offen: unbekannte Arten aus neueren Versionen werden durchgereicht. */
export const OBJECT_TYPES = [
  "page", "task", "project", "person", "company", "call", "mail", "event", "file", "folder",
  "agent", "squad", "run", "routine", "plan", "chat",
] as const;
export type KnownObjectType = (typeof OBJECT_TYPES)[number];

export interface ObjectLinkRef {
  type: string;
  id: string;
  /** Sprungziel in einer Seite (Block). */
  block?: string;
}

const TYPE_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** `based://<art>/<id>` (mit `#<block>` für einen Block auf einer Seite). */
export function objectLink(ref: ObjectLinkRef): string {
  if (!TYPE_RE.test(ref.type)) throw new Error(`objectLink: bad type ${ref.type}`);
  return `based://${ref.type}/${encodeURIComponent(ref.id)}${ref.block ? "#" + encodeURIComponent(ref.block) : ""}`;
}

/** Liest `based://<art>/<id>[#block]`; alles andere (auch `based://pair?…`) ergibt `undefined`. */
export function parseObjectLink(raw: string): ObjectLinkRef | undefined {
  const s = raw.trim();
  const m = /^based:\/\/([a-z][a-z0-9-]{0,31})\/([^?#\s]+)(?:#([^\s]+))?$/i.exec(s);
  if (!m) return undefined;
  const type = m[1]!.toLowerCase();
  // `based://docs/…`, `based://handoff/…` usw. sind Ressourcen, keine Objekte.
  if (type === "docs" || type === "handoff" || type === "pair" || type === "instructions.md") return undefined;
  const rawID = m[2]!.replace(/\/+$/, "");
  if (!rawID || rawID.includes("/")) return undefined;
  let id: string, block: string | undefined;
  try {
    id = decodeURIComponent(rawID);
    block = m[3] ? decodeURIComponent(m[3]) : undefined;
  } catch {
    return undefined;
  }
  if (!id) return undefined;
  // Alte Form `based://block/<id>` meinte einen Block ohne Seite: als Seite lesen, wie pageIDFromLink.
  return { type: type === "block" ? "page" : type, id, ...(block ? { block } : {}) };
}

/**
 * Seiten-ID aus einem eingefügten Link: `based://page/<id>` oder eine Adresse der App mit `#page-<id>` (Browser,
 * Mac-App `tauri://localhost/#page-…`, Teilen-Link). Für das Einfügen als Erwähnung im Editor.
 */
export function pageIDOfLink(raw: string): string | undefined {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return undefined;
  const ref = parseObjectLink(s);
  if (ref) return ref.type === "page" ? ref.id : undefined;
  const m = /^[a-z][a-z0-9+.-]*:\/\/[^#]*#\/?page-([^/?#\s]+)/i.exec(s);
  if (!m) return undefined;
  try { return decodeURIComponent(m[1]!); } catch { return undefined; }
}
