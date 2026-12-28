// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Dienste (28.12.2026, Elijá: „einfach deine eigenen Services zu verbinden, auch wenn sie nur lokal laufen“),
// der Teil ohne Oberfläche: wo ein Dienst laufen kann, wie das Geprüfte abgelegt wird und die Brücke zum Mac.
//
// Erreicht der Based-Server den Dienst selbst, liegt alles dort. Läuft er nur auf diesem Mac oder in dessen Netz, liegen
// Adresse und Anmeldung am Server der Mac-App; der Based-Server bekommt nur einen Schlüssel, und der Mac holt Aufrufe
// ab, solange Based dort läuft (apps/server/src/bridge.ts). Es wird nichts nach außen geöffnet.
import { loopbackHost, type Connection, type ConnectionPatch, type NewConnection } from "@based/brain";
import type { McpRuntime } from "../chat/mcp.js";
import { localServer, newToken } from "../desktop/localServer.js";
import { secretVault, syncConfig } from "../shell/storage.js";
import { serverPlace } from "./model.js";
import { sharedAccounts, SharedAccountsClient, type OwnFound } from "./shared.js";

/** Schlüssel der Brücke im verschlüsselten Speicher dieses Geräts. */
const KEY_REF = "bridge:key";
const MISSING_KEY = "based.bridge.missing";
const WEEK_MS = 7 * 24 * 60 * 60_000;

const origin = (url: string) => { try { const u = new URL(url); return `${u.protocol}//${loopbackHost(u.hostname) ? "localhost" : u.hostname}:${u.port}`; } catch { return url; } };

let macToken: string | undefined;
/** Server dieses Macs, wenn der Arbeitsbereich an einem anderen hängt. Sonst ist er selbst der Based-Server. */
function macServer(): { url: string; token: string } | undefined {
  const s = localServer().getState(), sync = syncConfig.get()?.url;
  if (s.status !== "running" || !s.url || !macToken || !sync) return undefined;
  return [s.url, ...(s.tailnetUrls ?? [])].some((u) => origin(u) === origin(sync)) ? undefined : { url: s.url, token: macToken };
}

let mac: SharedAccountsClient | undefined;
function macAccounts(): SharedAccountsClient {
  if (mac) return mac;
  const client = new SharedAccountsClient({ server: macServer });
  mac = client;
  const look = () => {
    if (localServer().getState().status !== "running") { macToken = undefined; void client.refresh(true); return; }
    void localServer().token().then((t) => { if (t !== macToken) { macToken = t; return client.refresh(true); } return client.refresh(); }).catch(() => undefined);
  };
  localServer().subscribe(look);
  syncConfig.subscribe(look);
  const bridge = () => void syncBridge().catch(() => undefined);
  client.subscribe(bridge);
  sharedAccounts().subscribe(bridge);
  look();
  return client;
}

async function bridgeKey(create: boolean): Promise<string | undefined> {
  const saved = await secretVault().getSecret(KEY_REF);
  if (saved || !create) return saved;
  const key = newToken();
  await secretVault().setSecret(KEY_REF, key);
  return key;
}

let told = "";
/** Dem Server dieses Macs sagen, für welchen Based-Server er Aufrufe abholt. Ohne eigenen Dienst hier: für keinen. */
async function syncBridge(): Promise<void> {
  const at = macServer(), sync = syncConfig.get(), remote = sharedAccounts().getState();
  if (!at || !sync?.url) { told = ""; return; }
  const waiting = remote.connections.filter((c) => c.auth === "bridge").map((c) => c.id).sort();
  const wanted = remote.available && remote.own?.manage === true && macAccounts().getState().connections.some((c) => c.own?.bridge && waiting.includes(c.id));
  // Ist der Based-Server gerade nur nicht zu erreichen, versucht es der Mac von selbst weiter.
  if (!wanted && (!remote.available || remote.unreachable)) return;
  const key = wanted ? await bridgeKey(false) : undefined;
  const now = key ? JSON.stringify([at, sync.url, sync.token, key, waiting]) : JSON.stringify([at, "off"]);
  if (now === told) return;
  told = now;
  const r = await fetch(`${at.url}/local/bridge`, {
    method: key ? "PUT" : "DELETE", headers: { Authorization: `Bearer ${at.token}`, ...(key ? { "Content-Type": "application/json" } : {}) },
    ...(key ? { body: JSON.stringify({ url: sync.url, token: sync.token, key }) } : {}), signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
  if (!r?.ok) { if (told === now) told = ""; return; }
  // Der Mac meldet sich gleich beim Based-Server: danach zeigt die Liste ihn als erreichbar.
  if (key) setTimeout(() => void sharedAccounts().refresh(true), 1500);
}

/** Für die Laufzeit (chat/mcp.ts): Entfernen am Mac und Aufräumen dort, wo es niemand sonst tut. */
export function ownOnMac() {
  const client = macAccounts();
  const listed = (id: string) => client.getState().connections.some((c) => c.id === id && c.own?.bridge);
  return {
    remove: async (id: string) => { if (listed(id)) await client.removeConnection(id).catch(() => undefined); },
    /** Auf einem anderen Gerät entfernt: nach einer Woche vergisst auch der Mac den Dienst samt Anmeldung. */
    tidy: (known: ReadonlySet<string>) => {
      const remote = sharedAccounts().getState();
      if (!remote.available || remote.unreachable) return;
      const gone = client.getState().connections.filter((c) => c.own?.bridge && !known.has(c.id) && !remote.connections.some((x) => x.id === c.id));
      let since: Record<string, number> = {};
      try { since = JSON.parse(localStorage.getItem(MISSING_KEY) ?? "{}") as Record<string, number>; } catch { /* neu zählen */ }
      const next = Object.fromEntries(gone.map((c) => [c.id, since[c.id] ?? Date.now()]));
      try { if (JSON.stringify(next) !== JSON.stringify(since)) localStorage.setItem(MISSING_KEY, JSON.stringify(next)); } catch { return; }
      for (const [id, at] of Object.entries(next)) if (Date.now() - at > WEEK_MS) void client.removeConnection(id).catch(() => undefined);
    },
  };
}

// MARK: Wo ein Dienst laufen kann

/** `server`: der Based-Server erreicht ihn. `mac`: nur dieser Mac, der ihn für alle anderen bereithält. */
export interface OwnPlace { id: "server" | "mac"; label: string; computer?: string; programs: boolean; client: SharedAccountsClient }

export function ownPlaces(): OwnPlace[] {
  const place = (id: OwnPlace["id"], client: SharedAccountsClient): OwnPlace[] => {
    const own = client.getState().own;
    if (!own?.manage) return [];
    return [{ id, label: id === "mac" ? "This Mac" : own.computer ?? "Based server", programs: own.programs, client, ...(own.computer ? { computer: own.computer } : {}) }];
  };
  const server = place("server", sharedAccounts());
  return server.length ? [...server, ...place("mac", macAccounts())] : [];
}
export function subscribeOwnPlaces(fn: () => void): () => void {
  const a = sharedAccounts().subscribe(fn), b = macAccounts().subscribe(fn);
  return () => { a(); b(); };
}
export const ownPlacesVersion = () => JSON.stringify(ownPlaces().map((p) => [p.id, p.label, p.programs]));
/** Eintrag eines Dienstes dort, wo seine Anmeldung liegt, und von wo aus er sich ändern lässt. */
export function ownHome(c: Connection): OwnPlace | undefined {
  return ownPlaces().reverse().find((p) => { const row = p.client.find(c); return row?.own && row.auth !== "bridge"; });
}

/** Warum hier keiner eingetragen werden kann. */
export function ownBlocked(): string {
  const s = sharedAccounts().getState();
  if (!sharedAccounts().url()) return "Connect your Based server first (Settings → Sync & server). It keeps the sign-in and reaches the service for all your devices and agents.";
  if (s.unreachable) return "Your Based server could not be reached. Try again.";
  if (s.available && !s.own) return "Update your Based server to add your own services.";
  return "Only the owner of this Based server can add services, on a signed-in device.";
}

// MARK: Ablegen

/** Zeilen „NAME=value“. Meldung statt Werten, wenn eine Zeile nicht passt. */
export function readVariables(text: string): { env: Record<string, string> } | { problem: string } {
  const env: Record<string, string> = {};
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!m) return { problem: "Write one variable per line, as NAME=value." };
    env[m[1]!] = m[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
  return { env };
}

export interface OwnInput { name: string; found: OwnFound; place: OwnPlace; readOnly: boolean; command?: readonly string[] | undefined }

async function store(id: string, { found, place, readOnly }: OwnInput, before?: OwnPlace): Promise<void> {
  const ticket = { ticket: found.ticket, ...(readOnly ? { readOnly } : {}) };
  if (place.id === "server") {
    await place.client.putOwn(id, ticket);
    if (before?.id === "mac") await before.client.removeConnection(id);
    return;
  }
  const key = (await bridgeKey(true))!;
  await place.client.putOwn(id, { ...ticket, bridge: key });
  try {
    await sharedAccounts().putBridge(id, {
      url: found.service === "program" ? `program:${id}` : found.url, key, computer: place.computer ?? "Mac", service: found.service,
      actions: found.described ? found.total : 0, ...(readOnly ? { readOnly } : {}),
    });
  } catch (e) {
    if (!before) await place.client.removeConnection(id).catch(() => undefined);
    throw e;
  }
  await syncBridge();
}
const target = ({ name, found, command }: OwnInput) => ({
  name: name.trim(), service: found.service,
  ...(found.service === "program" ? { command: command![0]!, args: command!.slice(1) } : { url: found.url }),
});

export function addOwnService(rt: McpRuntime, input: OwnInput, agents: boolean): Promise<Connection> {
  const record: NewConnection = { ...target(input), transport: input.found.service === "program" ? "stdio" : "http", exposeToAgents: agents, ...(input.place.computer ? { computer: input.place.computer } : {}) };
  return rt.addOwn(record, (id) => store(id, input));
}
export function updateOwnService(rt: McpRuntime, c: Connection, input: OwnInput): Promise<void> {
  const patch: ConnectionPatch = { ...target(input), computer: input.place.computer ?? null };
  return rt.updateOwn(c.id, patch, (id) => store(id, input, ownHome(c)));
}

/** Satz unter der Wahl, wo der Dienst läuft. */
export const placeHint = (p: OwnPlace): string => p.id === "mac"
  ? `Based reaches it through ${p.computer ?? "this Mac"}, for all your devices and agents, while Based is open there.`
  : p.computer ? `Runs on or near ${p.computer}. Works while Based is open there.`
    : `Reached from ${serverPlace(sharedAccounts().url())}, also when your computer is off.`;
