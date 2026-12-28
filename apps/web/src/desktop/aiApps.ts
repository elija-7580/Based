// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-581: „Connect AI apps“ – was ein MCP-Client (Claude Code, Claude Desktop, Cursor) zum Verbinden braucht.
// Zwei Ziele, derselbe MCP (`POST /mcp`, gleiche Werkzeuge):
// - „This Mac“: der Client startet `based mcp` (stdio). Kein Token in fremden Dateien; `based` findet den lokalen
//   Server der App selbst (Discovery-Datei, Token 0600).
// - „Server“ (Based Cloud oder eigener based-server): je Client ein eigenes, widerrufbares Token (`bdm_…`), einmal gezeigt im kopierten Befehl.
// Reine Funktionen (getestet); die Ansicht steht in AIAppsSection.tsx.

import { relative } from "../shell/format.js";

export type AIAppTarget = "mac" | "server";
export type AIAppClient = "claude-code" | "claude-desktop" | "cursor" | "codex" | "opencode";

export const AI_APP_CLIENTS: readonly { id: AIAppClient; name: string; kind: "command" | "json" | "toml" }[] = [
  { id: "claude-code", name: "Claude Code", kind: "command" },
  { id: "claude-desktop", name: "Claude Desktop", kind: "json" },
  { id: "cursor", name: "Cursor", kind: "json" },
  { id: "codex", name: "Codex", kind: "toml" },
  { id: "opencode", name: "OpenCode", kind: "json" },
];

/** Name des Eintrags im Client (Claude Code: `claude mcp add <name>`, JSON: Schlüssel unter `mcpServers`). */
export const MCP_ENTRY = "based";

/** Coding-Programme, die `based connect` am Mac ganz einrichtet: Zugang, Anleitung und Stand der Aufgaben (28.12.2026). */
const CODING: Partial<Record<AIAppClient, string>> = { "claude-code": "claude", codex: "codex", opencode: "opencode" };

/** Wo der Client den Eintrag einfügt (ein Satz unter dem Schnipsel). */
export function whereToPaste(client: AIAppClient, target: AIAppTarget): string {
  if (target === "mac" && CODING[client]) return "Run it in Terminal. It can then take your tasks and report back.";
  switch (client) {
    case "claude-code": return "Run it in Terminal. Claude Code then lists Based under /mcp.";
    case "claude-desktop": return "In Claude Desktop: Settings → Developer → Edit Config. Add it to claude_desktop_config.json and restart Claude.";
    case "codex": return "Add the Based entry to your private ~/.codex/config.toml and restart Codex.";
    case "cursor": return "In Cursor: Settings → MCP → Add new global MCP server. Add it to mcp.json.";
    case "opencode": return "Add it to ~/.config/opencode/opencode.json and restart OpenCode.";
  }
}

/** Wohin das Kopierte gehört, für „Copied. Paste it into …“. */
export const pasteTarget = (client: AIAppClient, target: AIAppTarget): string =>
  client === "claude-code" || (target === "mac" && CODING[client]) ? "Terminal" : AI_APP_CLIENTS.find((c) => c.id === client)!.name;

/**
 * Based ist das eine Gedächtnis; das eigene einer App kann Based nicht abschalten, nur sagen, wo es geht (Stand 28.12.2026:
 * support.claude.com 11817273, code.claude.com/docs/en/memory, learn.chatgpt.com/docs/customization/memories).
 * Cursor hat dafür keine verlässlich belegte Einstellung, dort steht nichts.
 */
export function ownMemoryOff(client: AIAppClient): string | undefined {
  switch (client) {
    case "claude-code": return "To remember things only in Based, type /memory in Claude Code and turn auto memory off.";
    case "claude-desktop": return "To remember things only in Based, pause memory in Claude: Settings → Your Claude → Generate memory from chats.";
    case "codex": return "To remember things only in Based, keep Codex memories off: Settings → Personalization. They are off by default.";
    case "cursor": case "opencode": return undefined;
  }
}

const shellQuote = (s: string) => (/^[\w@%+=:,./~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
/** JSON mit zwei Leerzeichen, kurze Listen in einer Zeile (`"args": ["mcp"]`) – passt ohne Rollen in den Dialog. */
const json = (v: unknown) => JSON.stringify(v, null, 2).replace(/\[\s+([^[\]{}]*?)\s+\]/g, (_, inner: string) => `[${inner.split(/,\s+/).join(", ")}]`);

/**
 * „This Mac“: der Client startet den Befehl `based mcp`. `command` ist der installierte Starter (absoluter Pfad, weil
 * Claude Desktop und Cursor den PATH der Shell nicht kennen) oder sonst der Befehlsname. Coding-Programme richtet
 * `based connect` ein; einen vorhandenen Eintrag „based“ lässt es stehen.
 */
export function macSetup(client: AIAppClient, command: string): string {
  const program = CODING[client];
  if (program) return `${shellQuote(command)} connect ${program}`;
  return json({ mcpServers: { [MCP_ENTRY]: { command, args: ["mcp"] } } });
}

/**
 * „Server“: eigenes Token je Client. Claude Code und Cursor sprechen Streamable HTTP direkt; Claude Desktop startet
 * `based mcp` mit Adresse und Token in der Umgebung (seine Konfigurationsdatei kennt keine HTTP-Header).
 */
export function serverSetup(client: AIAppClient, url: string, token: string, command: string): string {
  const endpoint = `${url.replace(/\/+$/, "")}/mcp`;
  if (client === "codex") return `[mcp_servers.${MCP_ENTRY}]\nurl = ${JSON.stringify(endpoint)}\nhttp_headers = { Authorization = ${JSON.stringify("Bearer " + token)} }`;
  if (client === "claude-code") return `claude mcp add --scope user --transport http ${MCP_ENTRY} ${shellQuote(endpoint)} --header ${shellQuote(`Authorization: Bearer ${token}`)}`;
  if (client === "opencode") return json({ mcp: { [MCP_ENTRY]: { type: "remote", url: endpoint, enabled: true, headers: { Authorization: `Bearer ${token}` } } } });
  if (client === "cursor") return json({ mcpServers: { [MCP_ENTRY]: { url: endpoint, headers: { Authorization: `Bearer ${token}` } } } });
  return json({ mcpServers: { [MCP_ENTRY]: { command, args: ["mcp"], env: { BASED_URL: url.replace(/\/+$/, ""), BASED_TOKEN: token } } } });
}

/** Name des Tokens auf dem Server (Liste „Apps and devices“): „Claude Code“, bei Wiederholung „Claude Code 2“. */
export function tokenName(client: AIAppClient, existing: readonly string[]): string {
  const base = AI_APP_CLIENTS.find((c) => c.id === client)!.name;
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** Ein eigener Server taugt als Ziel, wenn die App mit einem Server synchronisiert, der nicht der lokale ist. */
export function serverTarget(sync: { url: string; token: string } | undefined, localURL: string | undefined): { url: string; token: string } | undefined {
  if (!sync || !sync.url || !sync.token) return undefined;
  if (localURL && sync.url.replace(/\/+$/, "") === localURL.replace(/\/+$/, "")) return undefined;
  return { url: sync.url.replace(/\/+$/, ""), token: sync.token };
}

/** BSD-609: Zeit einer Rückfrage in der Liste „Requests from AI apps“: „just now“, „5 min ago“, „yesterday“, „on 3 Nov“. */
export function askedWhen(at: number, now = new Date()): string {
  const r = relative(new Date(at), now);
  if (r === "just now") return r;
  if (/^\d+ (min|h)$/.test(r)) return `${r} ago`;
  if (r === "Yesterday") return "yesterday";
  return `on ${r}`;
}
