// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Spricht mit Based über `POST /mcp` (docs/mcp.md): dieselben Werkzeuge und Rückfragen wie für jede verbundene App,
// deshalb braucht der Server für den Clipper keine Änderung.

/** Obergrenze für den Inhalt eines Clips (Zeichen). */
export const MAX_MARKDOWN = 200_000;
/** Titel: die Grenze, die Based für eine Aufnahme im Eingang setzt. */
const MAX_TITLE = 180;
const TIMEOUT_MS = 30_000;
const ID = "[0-9A-Fa-f-]{36}";

/** Die Befehle, die das Token je Ziel braucht. Mehr ruft die Erweiterung nicht auf. */
export const COMMANDS = {
  inbox: ["capture_idea", "append_markdown"],
  page: ["list_pages", "search", "create_page"],
  database: ["list_databases", "database_schema", "add_row", "append_markdown"],
};

/** `code`: „token“ (Zugang gilt nicht mehr), „approval“ (Based fragt erst nach), „offline“ (nicht erreichbar). */
export class ClipError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

/** „based.example.com“, „https://host/mcp“ … → Basisadresse. Ohne TLS nur auf diesem Rechner (das Token ginge sonst offen übers Netz). */
export function serverURL(input) {
  let text = String(input ?? "").trim();
  if (!text) throw new ClipError("Enter your server address.");
  const local = /^(localhost|127\.0\.0\.1)(?=[:/]|$)/i;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = (local.test(text) ? "http://" : "https://") + text;
  let url;
  try { url = new URL(text); } catch { throw new ClipError("That isn’t a server address. It looks like based.example.com."); }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local.test(url.hostname))) throw new ClipError("Use an https:// address. Without it the token could be read on the way.");
  return url.origin + url.pathname.replace(/\/+$/, "").replace(/\/mcp$/, "");
}

/** Adresse ohne Protokoll, für Meldungen. */
export const hostOf = (server) => server.replace(/^https?:\/\//, "");
/** Für welchen Server ein wartender Clip war; die Angabe kann fehlen. */
export const meantFor = (server) => (server ? `This clip was meant for ${hostOf(server)}` : "It isn’t known which server this clip was meant for");

/** Das MCP-Token aus dem Feld; auch aus der ganzen Einrichtung, die Based kopiert. */
export function mcpToken(input) {
  const text = String(input ?? "").trim();
  if (!text) throw new ClipError("Enter your token.");
  const token = /\bbdm_[\w-]{16,}/.exec(text)?.[0];
  if (token) return token;
  if (/\bbdo_/.test(text)) throw new ClipError("This token has owner access. Create an MCP token for the clipper, it starts with bdm_.");
  throw new ClipError("The token from Based starts with bdm_.");
}

/**
 * Das Token für `server`: das eingegebene, sonst das gespeicherte. Ein gespeichertes gehört fest zu Schema, Host und Port,
 * für die es eingegeben wurde; an eine andere Adresse geht es nie.
 */
export function tokenFor(input, server, saved) {
  if (String(input ?? "").trim() || !saved.server || !saved.token) return mcpToken(input);
  if (new URL(saved.server).origin !== new URL(server).origin) throw new ClipError("This is a different address. Enter a token from that server.");
  return saved.token;
}

/** Ziele, für die alle Befehle erlaubt sind. */
export const allowedTargets = (commands) => Object.keys(COMMANDS).filter((kind) => COMMANDS[kind].every((c) => commands.includes(c)));

function refusal(status, host) {
  if (status === 401 || status === 403) return new ClipError("Based no longer accepts this token. It expired or was revoked. Enter a new one in Settings.", "token");
  if (status === 404 || status === 405) return new ClipError(`There is no Based server at ${host}. Check the address in Settings.`);
  if (status === 413) return new ClipError("This clip is too large for your server.");
  if (status === 429) return new ClipError("Too many attempts. Wait a minute, then try again.");
  return new ClipError(`${host} has a problem right now. Try again later.`, "offline");
}

/** Gibt `call(name, args)` → Text und `commands()` → Namen der erlaubten Befehle. */
export function client({ server, token }, fetcher = (...a) => fetch(...a)) {
  const base = serverURL(server), { host } = new URL(base);
  const request = async (query, method, params) => {
    let response, body;
    try {
      response = await fetcher(`${base}/mcp${query}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        // Keine Cookies, und das Token folgt keiner Umleitung zu einem anderen Server.
        credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new ClipError(e?.name === "TimeoutError" ? `${host} did not answer in time. Try again.` : `Can’t reach ${host}. Check your connection and the address.`, "offline");
    }
    if (!response.ok) throw refusal(response.status, host);
    // Bricht die Verbindung mitten in der Antwort ab, ist das kein falscher Server.
    try { body = await response.json(); } catch (e) { if (!(e instanceof SyntaxError)) throw new ClipError(`The connection to ${host} broke. Try again.`, "offline"); }
    if (body?.error) throw new ClipError(String(body.error.message ?? "Based could not do that."));
    if (!body?.result) throw refusal(404, host);
    return body.result;
  };
  const call = async (name, args = {}) => {
    const result = await request("", "tools/call", { name, arguments: args });
    const text = (result.content ?? []).map((c) => c.text ?? "").join("\n");
    if (!result.isError) return text;
    if (/not enabled for this MCP client/.test(text)) throw new ClipError(`The token may not use ${name}. Allow it in Based under Settings → Based MCP → Connect… → Server.`, "token");
    throw new ClipError(text || "Based could not do that.");
  };
  const commands = async () => ((await request("?tools=all", "tools/list", {})).tools ?? []).map((t) => t.name);
  return { call, commands };
}

/** Zeilen „- Titel (id: …)“ bzw. „Titel (id: …)“ aus list_pages, search und list_databases. */
export function parseTargets(text) {
  const line = new RegExp(`^(?:- )?(.*?) \\(id: (${ID})\\)`);
  return text.split("\n").flatMap((l) => {
    const m = line.exec(l);
    return m ? [{ id: m[2], name: m[1].replace(/^“|”$/g, "") }] : [];
  });
}

/** Erste Property vom Typ `url` aus der Tabelle von database_schema. */
export function urlProperty(schema) {
  for (const line of schema.split("\n")) {
    const cells = line.split(/(?<!\\)\|/).map((c) => c.trim());
    if (cells[2] === "url") return cells[1].replaceAll("\\|", "|");
  }
  return undefined;
}

const newID = (text) => new RegExp(`id: (${ID})`).exec(text)?.[1];

/** Adresse als Link, dann der Inhalt. Die Adresse steht nur hier, in jedem Ziel genau einmal. */
function body(clip) {
  // Spitze Klammern, Klammern und Leerzeichen würden das Linkziel beenden.
  const href = clip.url.replace(/[()\s<>]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
  const label = clip.url.replace(/[*_`~[\]\\$<]/g, "\\$&");
  return `Source: [${label}](${href})\n\n${clip.markdown}${clip.cut ? "\n\n*Clip shortened: the page is too long.*" : ""}`.trim();
}

const NEEDS_APPROVAL = "Based asks you before this app may add anything here, and then only the title would arrive. The clip stays here. Save it to a page instead, or change the rule in Based.";

/**
 * Legt den Clip ab. `target`: { kind: "inbox" | "page" | "database", id? }. Gibt `{ id }` zurück; wartet der ganze Clip
 * in Based auf Zustimmung, `{ pending: true }`.
 * `captureID` macht die Aufnahme im Eingang wiederholbar. `created`/`onCreated`: Seite oder Zeile, die ein früherer
 * Versuch schon angelegt hat; dann fehlt nur noch der Inhalt.
 */
export async function saveClip(call, clip, target, { captureID = crypto.randomUUID(), created, onCreated } = {}) {
  const title = clip.title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE) || "Untitled";
  const markdown = body(clip);
  if (target.kind === "page") {
    const reply = await call("create_page", { parent: target.id, title, markdown });
    return reply.startsWith("Created") ? { id: newID(reply) } : { pending: true };
  }
  let id = created;
  if (!id && target.kind === "database") {
    const property = urlProperty(await call("database_schema", { id: target.id }));
    const reply = await call("add_row", { id: target.id, title, ...(property ? { values: { [property]: clip.url } } : {}) });
    if (!reply.startsWith("Added")) throw new ClipError(NEEDS_APPROVAL, "approval");
    id = newID(reply);
  } else if (!id) {
    // Der Eingang nimmt nur kurzen Text: der Titel als Aufnahme, Adresse und Inhalt folgen als Blöcke.
    const reply = await call("capture_idea", { capture_id: captureID, text: title });
    try { id = JSON.parse(reply).pageID; } catch { throw new ClipError(NEEDS_APPROVAL, "approval"); }
  }
  await onCreated?.(id);
  const reply = await call("append_markdown", { id, markdown });
  return reply.startsWith("Appended") ? { id } : { pending: true };
}
