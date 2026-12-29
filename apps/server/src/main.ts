// based-server (TypeScript) – Einstieg. Sync v2 + MCP über HTTP, oder MCP über stdio.
//   pnpm --filter @based/server start -- --token <secret> [--db based.sqlite] [--port 8787] [--host 0.0.0.0]
//   pnpm --filter @based/server start -- --stdio --db based.sqlite        (MCP für Desktop-Clients)
// Konfiguration auch über BASED_TOKEN, BASED_DB, BASED_PORT, BASED_HOST, BASED_NODE, BASED_PUBLIC_URL, BASED_SHARE_URL, BASED_SHARE_PORT,
// BASED_LOG_LEVEL, BASED_CODING_ROOTS (Ordner mit „:“ getrennt), BASED_CODING_ENV, BASED_CHANNEL (beta: Discovery-Datei
// der Based Beta, BSD-455). Ohne Token startet der HTTP-Server nicht (Exit-Code 2).
import { peerPinnedOnly, startPeerSync } from "./peer-sync.js";
import { dirname, join, resolve } from "node:path";
import { providerUsage } from "./runtime-account-routes.js";
import { AssetStore } from "./assets.js";
import { readFileSync } from "node:fs";
import { isAgentDeviceID, CLI_AGENTS, CodingSessions, DEFAULT_AGENTS, type AcpMcpServer, type ChatConnections, type AgentDefinition, type ToolHost } from "@based/brain";
import { spawnAgent, which } from "@based/brain/acp-node";
import { homedir, totalmem } from "node:os";
import nodeModule from "node:module";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { revertPropertyRecords } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { AuditLog } from "./audit.js";
import { OwnerAccount } from "./account.js";
import { CompanyLogin } from "./company-login.js";
import { OWNER_ACCOUNT, SignInVault, signInKeyFile, TwoFactor } from "./two-factor.js";
import { McpGrants } from "./mcp-oauth.js";
import { OwnerDevices } from "./devices.js";
import { createApp } from "./app.js";
import { githubOptions } from "./github.js";
import type { RunRedaction } from "./run-redaction.js";
import { ServerAgents } from "./agent-engine.js";
import { CliChecks } from "./cli-checks.js";
import { claudeSignInFor, type CodingHost } from "./plan-backend.js";
import type { MailApi } from "@based/brain/mail";
import type { WorkspaceStore } from "@based/core";
import { SharedAccounts, sharedAccountFiles } from "./shared-accounts.js";
import type { AgentBrowser } from "./agent-browser/index.js";
import type { SharedConnectionTools } from "./shared-tools.js";
import { cloudSource } from "./cloud-folders.js";
import { desktopChannel } from "@based/core";
import { liveSession, SelfAccess } from "./self-access.js";
import { DockerSandboxProvider, LocalSandboxProvider, SandboxManager } from "./sandbox.js";
import { createLogger, fileLog, parseLogLevel, type Logger } from "./log.js";
import { lifecycle, LOCAL_STOP_LIMIT_MS, STOP_LIMIT_MS } from "./lifecycle.js";
import { createMcpServer, mcpToolList } from "./mcp.js";
import { Pages, BETA_REQUEST_PLACE } from "./pages.js";
import { loginPathFile, loginShellPath, newLocalToken, portInUseMessage, removeLocalDiscovery, replaceStaleLocal, useLoginPath, writeLocalDiscovery } from "./local.js";
import { tailnetAddresses, urlFor } from "./tailnet.js";
import { SyncService } from "./sync.js";
import { whisperFromEnv } from "./transcribe.js";
import { defaultModelsDir } from "./models.js";
import { BrainIndex, defaultVectorsFile } from "./brain-index.js";

/**
 * Auf einem Server liegt das Protokoll zusätzlich neben der Datenbank: `docker compose logs` beginnt nach jedem Update
 * von vorn. `BASED_LOG_DIR` ändert den Ordner, `off` schaltet ab. Die Mac-App führt ihr eigenes Protokoll.
 */
export function logFolder(env: string | undefined, o: { db: string; local: boolean }): string | undefined {
  if (env === "off") return undefined;
  if (env) return resolve(env);
  return o.local || o.db === ":memory:" ? undefined : join(dirname(resolve(o.db)), "logs");
}

/** Ab Node 22.10; mit der Node des Nutzers (≥ 22) kann sie fehlen. */
const flushCompileCache = (nodeModule as { flushCompileCache?: () => void }).flushCompileCache;

export interface Options {
  db: string;
  port: number;
  host: string;
  token: string;
  node: string;
  /** BSD-30: Workspace auf Properties als eigene Records umstellen (einmalig; danach Protokoll 3). */
  propertyRecords: boolean;
  /** BSD-30, Rückweg: die Datei zurück ins alte Format bringen und beenden. */
  revertPropertyRecords: boolean;
  /** Based-Konto entfernen (verlorenes Passwort ohne Codes); das Haupt-Token gilt danach wieder überall. */
  accountReset: boolean;
  stdio: boolean;
  publicURL: string | undefined;
  /** Etappe 6: öffentliche Adresse des Tors (z. B. https://<host>.ts.net:8443); Teilen-Links nennen sie. */
  shareURL: string | undefined;
  /** Etappe 6: Port des öffentlichen Tors (nur Teilen, an 127.0.0.1; davor Tailscale Funnel). */
  sharePort: number | undefined;
  /** BSD-235: Web-Client für den Gast-Modus („Open in Based“ auf Access-Links). */
  webURL: string | undefined;
  /** Ordner für Dateien (Standard: neben der Datenbank). */
  assetsDir: string | undefined;
  /** Größte Datei in MiB. */
  maxAssetMB: number | undefined;
  /** Wie viel ein Gast insgesamt hochladen darf, in MiB (0 = unbegrenzt). */
  guestStorageMB: number | undefined;
  /** Sandbox pro Lauf: docker, local oder aus (Standard). */
  sandbox: "docker" | "local" | undefined;
  /** Ordner für Snapshot-Archive (Standard: `<db>.sandbox`). */
  sandboxDir: string | undefined;
  /** BSD-223: Ordner, in denen Coding-Agenten laufen dürfen (leer = Coding-Agenten aus). */
  codingRoots: string[];
  /** BSD-223: pro Agent freigegebene Umgebungsvariablen (`claude=ANTHROPIC_API_KEY,gemini=GEMINI_API_KEY`). */
  codingEnv: Record<string, string[]>;
  /** BSD-223: JSON-Datei mit eigenen bzw. geänderten Agenten (Liste von AgentDefinition-Teilen, nach `id` gemischt). */
  codingAgents: string | undefined;
  /** BSD-138: Sidecar der Desktop-App – nur 127.0.0.1, freier Port, Discovery-Datei für die CLI, Ende mit stdin. */
  local: boolean;
  /** BSD-315: zusätzlich auf den Tailscale-Adressen dieses Rechners lauschen (nie 0.0.0.0). */
  tailnet: boolean;
  /** BSD-274: Ordner für automatische Backups. */
  backupDir: string | undefined;
  /** BSD-449: BASED_BACKUP_CREATE=0 – gewählter Ordner, nie selbst anlegen. */
  backupCreate: boolean;
  /** Ordner mit dem Stand des Backup-Dienstes (docker-compose, backup-status.ts). */
  backupStatusDir: string | undefined;
  /** BSD-334: Sync-Ordner (iCloud Drive) und Kennung dieses Geräts darin (Standard: --node). */
  folderSync: string | undefined;
  folderDevice: string | undefined;
}

export const USAGE = "usage: based-server --token <secret> [--db based.sqlite] [--port 8787] [--host 0.0.0.0] [--node server] [--property-records | --revert-property-records] [--account-reset] [--public-url https://…] [--share-url https://… --share-port 8788] [--web-url https://…] [--assets <dir>] [--max-asset-mb 100] [--guest-storage-mb 5120] [--sandbox docker|local] [--sandbox-dir <dir>] [--coding-root <dir>]… [--coding-agents agents.json] [--local [--tailnet]] [--backups <dir>] [--folder-sync <dir> [--folder-device <id>]] | --stdio [--db …]";

/** Optionen aus Argumenten und Umgebung; wirft bei unbekannten Optionen. */
export function parseOptions(argv: string[], env: Record<string, string | undefined>): Options {
  const o: Options = {
    db: env.BASED_DB ?? "based.sqlite",
    port: Number(env.BASED_PORT ?? 8787),
    host: env.BASED_HOST ?? "0.0.0.0",
    token: env.BASED_TOKEN ?? "",
    node: env.BASED_NODE ?? "server",
    propertyRecords: env.BASED_PROPERTY_RECORDS === "1",
    revertPropertyRecords: false,
    accountReset: false,
    stdio: false,
    publicURL: env.BASED_PUBLIC_URL,
    shareURL: env.BASED_SHARE_URL || undefined,
    sharePort: env.BASED_SHARE_PORT ? Number(env.BASED_SHARE_PORT) : undefined,
    webURL: env.BASED_WEB_URL,
    assetsDir: env.BASED_ASSETS_DIR,
    maxAssetMB: env.BASED_MAX_ASSET_MB ? Number(env.BASED_MAX_ASSET_MB) : undefined,
    guestStorageMB: env.BASED_GUEST_STORAGE_MB ? Number(env.BASED_GUEST_STORAGE_MB) : undefined,
    sandbox: undefined,
    sandboxDir: env.BASED_SANDBOX_DIR,
    codingRoots: (env.BASED_CODING_ROOTS ?? "").split(":").filter((r) => r !== ""),
    codingEnv: parseCodingEnv(env.BASED_CODING_ENV, desktopChannel(env.BASED_CHANNEL) === "stable"),
    codingAgents: env.BASED_CODING_AGENTS,
    local: false,
    tailnet: env.BASED_TAILNET === "1",
    backupDir: env.BASED_BACKUP_DIR || undefined,
    backupCreate: env.BASED_BACKUP_CREATE !== "0",
    backupStatusDir: env.BASED_BACKUP_STATUS_DIR || undefined,
    folderSync: env.BASED_FOLDER_SYNC || undefined,
    folderDevice: env.BASED_FOLDER_DEVICE || undefined,
  };
  let portGiven = false;
  let sandbox = env.BASED_SANDBOX;
  const args = [...argv];
  const value = (name: string) => {
    const v = args.shift();
    if (v === undefined) throw new Error(`${name} needs a value`);
    return v;
  };
  while (args.length > 0) {
    const a = args.shift()!;
    switch (a) {
      case "--": break;
      case "--db": o.db = value(a); break;
      case "--port": o.port = Number(value(a)); portGiven = true; break;
      case "--host": o.host = value(a); break;
      case "--token": o.token = value(a); break;
      case "--node": o.node = value(a); break;
      case "--property-records": o.propertyRecords = true; break;
      case "--revert-property-records": o.revertPropertyRecords = true; break;
      case "--account-reset": o.accountReset = true; break;
      case "--public-url": o.publicURL = value(a); break;
      case "--share-url": o.shareURL = value(a); break;
      case "--share-port": o.sharePort = Number(value(a)); break;
      case "--web-url": o.webURL = value(a); break;
      case "--assets": o.assetsDir = value(a); break;
      case "--max-asset-mb": o.maxAssetMB = Number(value(a)); break;
      case "--guest-storage-mb": o.guestStorageMB = Number(value(a)); break;
      case "--sandbox": sandbox = value(a); break;
      case "--sandbox-dir": o.sandboxDir = value(a); break;
      case "--coding-root": o.codingRoots.push(value(a)); break;
      case "--coding-agents": o.codingAgents = value(a); break;
      case "--stdio": o.stdio = true; break;
      case "--local": o.local = true; break;
      case "--tailnet": o.tailnet = true; break;
      case "--backups": o.backupDir = value(a); break;
      case "--folder-sync": o.folderSync = value(a); break;
      case "--folder-device": o.folderDevice = value(a); break;
      default: throw new Error(`unknown option ${a}`);
    }
  }
  if (sandbox !== undefined && sandbox !== "" && sandbox !== "off") {
    if (sandbox !== "docker" && sandbox !== "local") throw new Error("--sandbox must be docker, local or off");
    o.sandbox = sandbox;
  }
  if (o.local) {
    // Nie nach außen: nur Loopback; ohne --port ein freier Port (die CLI findet ihn über die Discovery-Datei).
    if (o.stdio) throw new Error("--local and --stdio don't go together");
    o.host = "127.0.0.1";
    if (!portGiven) o.port = 0;
  }
  if (o.codingRoots.some((r) => !r.startsWith("/"))) throw new Error("--coding-root must be an absolute path");
  if (o.tailnet && !o.local) throw new Error("--tailnet only works with --local (the server listens on 127.0.0.1 and the Tailscale addresses)");
  if (!Number.isInteger(o.port) || o.port < 0 || o.port > 65535) throw new Error("--port must be 0…65535");
  if (o.maxAssetMB !== undefined && !(o.maxAssetMB > 0)) throw new Error("--max-asset-mb must be a positive number");
  if (o.guestStorageMB !== undefined && !(o.guestStorageMB >= 0 && Number.isFinite(o.guestStorageMB))) throw new Error("--guest-storage-mb must be 0 (no limit) or a positive number");
  if (o.folderSync !== undefined && !o.folderSync.startsWith("/")) throw new Error("--folder-sync must be an absolute path");
  if (o.folderDevice !== undefined && !/^[A-Za-z0-9_-]{1,64}$/.test(o.folderDevice)) throw new Error("--folder-device: letters, digits, - and _ only");
  if (o.folderDevice !== undefined && o.folderSync === undefined) throw new Error("--folder-device only works with --folder-sync");
  return o;
}

/** `claude=ANTHROPIC_API_KEY,gemini=GEMINI_API_KEY` → { claude: [...], gemini: [...] } (nur Namen, nie Werte). `ownLogin`: kein abgelegter Claude-Abo-Token (plan-backend.ts, `claudeSignIn`). */
export function parseCodingEnv(raw: string | undefined, ownLogin = false): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const part of (raw ?? "").split(/[,;\s]+/)) {
    const m = /^([A-Za-z0-9_-]+)=([A-Za-z_][A-Za-z0-9_]*)$/.exec(part);
    if (m && !(ownLogin && m[2] === "CLAUDE_CODE_OAUTH_TOKEN")) (out[m[1]!] ??= []).push(m[2]!);
  }
  return out;
}

/** Standard-Agenten, mit einer Liste aus der Datei gemischt (gleiche `id` ändert, neue kommen dazu). */
export function mergeAgents(defaults: readonly AgentDefinition[], extra: unknown): AgentDefinition[] {
  const out = defaults.map((a) => ({ ...a }));
  if (!Array.isArray(extra)) throw new Error("--coding-agents: expected a JSON array of agents");
  for (const raw of extra as Record<string, unknown>[]) {
    const id = typeof raw?.id === "string" ? raw.id : "";
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("--coding-agents: every agent needs an id (letters, digits, - and _)");
    const strings = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : undefined);
    const env = raw.env && typeof raw.env === "object" ? Object.fromEntries(Object.entries(raw.env as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string> : undefined;
    const prev = out.find((a) => a.id === id);
    const next: AgentDefinition = {
      id,
      name: typeof raw.name === "string" ? raw.name : prev?.name ?? id,
      command: typeof raw.command === "string" ? raw.command : prev?.command ?? "",
      args: strings(raw.args) ?? prev?.args ?? [],
      env: env ?? prev?.env ?? {},
      icon: typeof raw.icon === "string" ? raw.icon : prev?.icon ?? "terminal",
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : prev?.enabled ?? true,
      note: typeof raw.note === "string" ? raw.note : prev?.note ?? "",
    };
    if (!next.command) throw new Error(`--coding-agents: agent ${id} needs a command`);
    if (prev) Object.assign(prev, next); else out.push(next);
  }
  return out;
}

/** Resolve the built-in adapters after the Mac sidecar has merged the login shell's PATH.
 * Discovery only looks up files. Explicit server commands and arguments take precedence. */
export async function serverAgentDefinitions(env: CodingHost["env"], overrides: unknown = []): Promise<AgentDefinition[]> {
  const extra = new Set(CLI_AGENTS.map(a => a.id));
  const base = [...DEFAULT_AGENTS.filter(a => !extra.has(a.id)), ...CLI_AGENTS.map(({ signIn: _s, ...a }) => a)];
  const agents = mergeAgents(base, overrides);
  return Promise.all(agents.map(async agent => {
    if (agent.id !== "claude" && agent.id !== "codex") return agent;
    if (Array.isArray(overrides) && overrides.some(o => o.id === agent.id && (o.command !== undefined || o.args !== undefined))) return agent;
    if (await which(agent.command, env)) return agent;
    const pkg = agent.id === "claude" ? "@zed-industries/claude-code-acp" : "@zed-industries/codex-acp";
    return { ...agent, command: "npx", args: ["-y", pkg] };
  }));
}

/** Coding-Agenten (Standard plus `--coding-agents`); Prozesse über `@based/brain/acp-node`. */
async function codingSessions(opts: Options, log: Logger, host: CodingHost, self: (connections?: ChatConnections, sessionID?: string) => AcpMcpServer[] = () => []): Promise<{ sessions: CodingSessions; lookAgain: () => Promise<void> }> {
  // Weitere CLIs (Copilot, Cursor, Goose …) stehen nur in der Liste, solange ihr Befehl im PATH liegt.
  const extra = new Set(CLI_AGENTS.map((a) => a.id));
  const overrides: unknown = opts.codingAgents ? JSON.parse(readFileSync(opts.codingAgents, "utf8")) : [];
  let agents = await serverAgentDefinitions(host.env, overrides);
  const present = new Set<string>();
  const probe = async () => {
    for (const a of agents) if (extra.has(a.id)) { if (await which(a.command, process.env)) present.add(a.id); else present.delete(a.id); }
  };
  void probe();
  setInterval(() => void probe(), 60_000).unref();
  const sessions = new CodingSessions({
    agents: () => agents.filter((a) => !extra.has(a.id) || present.has(a.id)),
    roots: opts.codingRoots,
    // BSD-257: Chat-Sitzungen (ChatGPT über Codex) bekommen die Werkzeuge des Workspaces über das eigene /mcp.
    chatMcpServers: self,
    // Eine bereite CLI kostet rund 100–200 MB: auf kleinen Rechnern keine.
    spareMs: Math.min(totalmem(), process.constrainedMemory() || Infinity) >= 3 * 2 ** 30 ? 5 * 60_000 : 0,
    loginKey: (id) => CliChecks.of(host).loginKey(id),
    connect: (agent, cwd, roots, permissions) =>
      spawnAgent(agent, { cwd, allowedRoots: roots, permissions, approvedEnv: opts.codingEnv[agent.id] ?? [], onLog: (l) => log.debug("coding agent stderr", { agent: agent.id, bytes: l.length }) }),
  });
  /** Programme noch einmal suchen (der PATH hat sich geändert). */
  const lookAgain = async () => {
    agents = await serverAgentDefinitions(host.env, overrides);
    await probe();
  };
  return { sessions, lookAgain };
}

/** /mcp dieses Servers für eine eigene Sitzung: welche Verbindungen sie sieht und welche Sitzung ruft (Schwärzen). */
export function chatMcpAddress(base: string, connections?: ChatConnections, sessionID?: string): string {
  const q = new URLSearchParams(connections === "chat" ? { connections } : connections ? { run: connections.run } : {});
  if (sessionID) q.set("session", sessionID);
  return `${base}/mcp${q.size > 0 ? `?${q}` : ""}`;
}

/** Verbindung einer eigenen Sitzung zu /mcp, mit einem Token nur für sie (self-access.ts). */
export function selfMcpServer(base: string, access: SelfAccess, connections?: ChatConnections, sessionID?: string): AcpMcpServer {
  const url = chatMcpAddress(base, connections, sessionID);
  return { name: "based", url, headers: { Authorization: `Bearer ${access.token(url)}` } };
}

/** Adresse, unter der der Server sich selbst erreicht (Wildcard → Loopback). */
export function selfHost(host: string): string {
  if (host === "0.0.0.0" || host === "::" || host === "") return "127.0.0.1";
  return host.includes(":") ? `[${host}]` : host;
}

/** Origin (scheme://host[:port]) von BASED_PUBLIC_URL. */
export function allowedOrigin(publicURL: string | undefined): string | undefined {
  if (!publicURL) return undefined;
  try {
    const u = new URL(publicURL);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/** Herkunft der Tauri-Apps und der lokalen iOS-App (apps/mobile/ios/Shared/AppRoutes.swift). */
export const APP_ORIGINS: readonly string[] = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost", "http://127.0.0.1:54781"];

/**
 * Origins, die einen Server im Netz aus einem Fenster ansprechen dürfen: BASED_PUBLIC_URL, die Based-Apps (sonst
 * scheitert jede Anfrage der Mac- und iPhone-App an CORS), die http(s)-Origins aus BASED_ALLOWED_ORIGINS (mit
 * Komma getrennt, z. B. ein selbst gehosteter Web-Client) und die Web-App aus BASED_WEB_URL. Der Token bleibt für jede Anfrage Pflicht; der Server
 * setzt keine Cookies, die etwas öffnen (nur share-routes.ts merkt sich damit einen Beitritt).
 */
export function serverOrigins(publicURL: string | undefined, extra: string | undefined, webURL?: string | undefined): string[] {
  const more = (extra ?? "").split(",").map((v) => allowedOrigin(v.trim())).filter((v): v is string => v !== undefined);
  const own = allowedOrigin(publicURL);
  // Die Web-App aus --web-url: Gäste öffnen geteilte Seiten dort, ihr Browser muss den Server ansprechen dürfen.
  const web = allowedOrigin(webURL);
  return [...new Set([...(own ? [own] : []), ...APP_ORIGINS, ...more, ...(web ? [web] : [])])];
}

/**
 * BSD-251: Herkunft der Desktop-App (BASED_APP_ORIGIN), die den lokalen Server (`--local`) aus ihrem Fenster
 * ansprechen darf – ohne das scheitert jede Anfrage der App an CORS. Nur die festen Adressen einer Tauri-Hülle bzw.
 * Loopback (Entwicklung), nie eine fremde Website. Der Token bleibt trotzdem Pflicht.
 */
export function localAppOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (value === "tauri://localhost") return value;
  try {
    const u = new URL(value);
    const loopback = u.hostname === "localhost" || u.hostname === "tauri.localhost" || u.hostname === "127.0.0.1";
    return (u.protocol === "http:" || u.protocol === "https:") && loopback && u.origin === value ? value : undefined;
  } catch {
    return undefined;
  }
}

function sandboxManager(opts: Options): SandboxManager {
  const snapshotDirectory = opts.sandboxDir ?? opts.db.replace(/(\.sqlite)?$/, ".sandbox");
  return new SandboxManager(opts.sandbox === "docker" ? new DockerSandboxProvider({ snapshotDirectory }) : new LocalSandboxProvider({ snapshotDirectory }));
}

/** `loginPath`: PATH der Login-Shell, wenn der Aufrufer die Shell schon gestartet hat (Beilage der Mac-App). */
export async function main(argv: string[] = process.argv.slice(2), loginPath?: Promise<string | undefined>) {
  let toFile: ((line: string) => void) | undefined;
  const log = createLogger({ minimum: parseLogLevel(process.env.BASED_LOG_LEVEL) ?? "info", write: (line) => { process.stderr.write(line + "\n"); toFile?.(line); } });
  let opts: Options;
  try {
    if (argv.includes("-h") || argv.includes("--help")) {
      process.stdout.write(USAGE + "\n");
      return;
    }
    opts = parseOptions(argv, process.env);
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n${USAGE}\n`);
    process.exit(2);
  }

  if (opts.revertPropertyRecords) {
    // BSD-30: Rückweg. Nur die Datei, kein Server; danach ohne --property-records starten.
    const db = openNodeDatabase(opts.db);
    const n = revertPropertyRecords(db);
    db.close();
    process.stderr.write(n > 0 ? `based-server: ${n} databases are back in the old format (${opts.db}).\n` : `based-server: ${opts.db} is in the old format already.\n`);
    return;
  }

  if (opts.accountReset) {
    // Passwort und Wiederherstellungs-Codes verloren: nur die Datei, kein Server. Wer an die Konsole des Servers
    // kommt, darf das. Arbeitsbereich und gekoppelte Geräte bleiben; nur Konto und dessen Anmeldungen verschwinden.
    const db = openNodeDatabase(opts.db);
    const resetDevices = new OwnerDevices(db);
    // Apps, die sich mit dem Konto verbunden haben (claude.ai), verlieren ihren Zugang mit.
    new McpGrants(db, resetDevices).removeAll();
    const resetAccount = new OwnerAccount(db), vault = new SignInVault(signInKeyFile(opts.db));
    const had = resetAccount.reset(resetDevices);
    // Zweiter Faktor und Firmen-Login des Besitzers gehen mit: Handy verloren ist ein Grund für diesen Befehl.
    new TwoFactor(db, resetAccount, vault).remove(OWNER_ACCOUNT);
    new CompanyLogin(db, vault).disconnect(OWNER_ACCOUNT);
    if (had) new AuditLog(db).add("account_reset", { actor: { kind: "server", label: "Server console" } });
    db.close();
    process.stderr.write(had ? `based-server: the account is removed (${opts.db}). The main token works from anywhere again; restart the server and set up a new account.\n` : `based-server: ${opts.db} has no account.\n`);
    return;
  }

  if (opts.stdio) {
    // stdio ist lokal (der Client startet den Prozess): kein Token nötig. stdout gehört dem Protokoll.
    const sync = new SyncService(openNodeDatabase(opts.db), { node: opts.node });
    // Dateien wie beim HTTP-Server neben der Datenbank (oder --assets): Agenten wählen Dateien aus und laden welche
    // hoch; lokale Pfade sind erlaubt, weil der Client auf diesem Rechner läuft.
    const persistent = opts.db !== ":memory:";
    const assets = persistent || opts.assetsDir ? new AssetStore(opts.assetsDir ?? opts.db.replace(/(\.sqlite)?$/, ".assets"), opts.maxAssetMB !== undefined ? { maxBytes: Math.round(opts.maxAssetMB * 1048576) } : {}) : undefined;
    const pages = new Pages(sync.store);
    // BSD-609: Based Notes Beta zeigt Rückfragen unter Einstellungen → Connect AI apps (BSD-608 lehnte sie ab).
    if (desktopChannel(process.env.BASED_CHANNEL) === "beta") pages.requestPlace = BETA_REQUEST_PLACE;
    // BSD-541: liegt das Embedding-Modell schon neben der Datenbank, sucht `recall` auch über stdio nach Bedeutung.
    const brain = new BrainIndex({ store: sync.store, pages, log, modelsDir: defaultModelsDir(opts.db), indexFile: defaultVectorsFile(opts.db) });
    void brain.start();
    // Der Client ist weg: Index sichern und das Modell beenden, damit der Prozess endet.
    process.stdin.once("end", () => brain.close());
    const server = createMcpServer(pages, { assets, localFiles: true, toolList: mcpToolList(process.env.BASED_MCP_TOOLS) });
    await server.connect(new StdioServerTransport());
    log.info("mcp on stdio", { db: opts.db });
    return;
  }

  if (!opts.token && opts.local) opts.token = newLocalToken();
  // BSD-138: als Beilage aus dem Finder gestartet → PATH der Login-Shell, damit Coding-Agenten gefunden werden.
  // Nennt die Shell inzwischen einen anderen PATH als beim letzten Start, gilt er ohne Neustart (`pathChanged`).
  let pathChanged: (() => Promise<void>) | undefined = undefined;
  let pathStale = false;
  if (opts.local) await useLoginPath({
    env: process.env, file: loginPathFile(opts.db), fresh: loginPath ?? loginShellPath(process.env.SHELL),
    changed: () => { pathStale = true; return pathChanged?.(); },
  });
  if (!opts.token) {
    process.stderr.write("based-server: no token. Set BASED_TOKEN or pass --token <secret>; the server does not start without one.\n");
    process.exit(2);
  }
  const logDir = logFolder(process.env.BASED_LOG_DIR, opts);
  if (logDir) toFile = fileLog(logDir, { failed: (error) => process.stderr.write(JSON.stringify({ t: new Date().toISOString(), level: "error", category: "server", message: "log file not written", error }) + "\n") });
  if (opts.token.length < 16) log.warning("token is shorter than 16 characters");

  const peerFile = process.env.BASED_PEER_CONFIG;
  if (peerFile && opts.folderSync) throw new Error("Choose either encrypted peer sync or folder sync.");
  const agentDeviceID = process.env.BASED_AGENT_DEVICE_ID ?? (peerFile ? opts.node : undefined);
  const agentPinnedOnly = peerFile ? peerPinnedOnly(peerFile, opts.node, agentDeviceID) : false;
  if (agentDeviceID !== undefined && !isAgentDeviceID(agentDeviceID)) {
    throw new Error("Invalid BASED_AGENT_DEVICE_ID. Use a unique device name with 1–64 letters, digits, dots, underscores or hyphens.");
  }
  const bound: { port?: number } = {};
  // Nie das Haupt-Token: die CLI und damit das Modell kann den Header lesen (self-access.ts).
  const selfAccess = new SelfAccess((id) => liveSession(coding, id));
  const selfMcp = (c?: ChatConnections, session?: string): AcpMcpServer[] => {
    if (!bound.port) return [];
    return [selfMcpServer(`http://${selfHost(opts.host)}:${bound.port}`, selfAccess, c, session)];
  };
  const codingHost: CodingHost = {
    home: homedir(), env: process.env, approvedEnv: opts.codingEnv, ...claudeSignInFor(process.env.BASED_CHANNEL, opts.local),
    ...(opts.local && opts.codingRoots[0] && { projectFolder: opts.codingRoots[0] }),
  };
  const started = opts.codingRoots.length > 0 ? await codingSessions(opts, log, codingHost, selfMcp) : undefined;
  const coding: CodingSessions | undefined = started?.sessions;
  // Outside the desktop sidecar, only an explicit private host file can grant background access.
  const cloudRoots = opts.local || process.env.BASED_CLOUD_ROOTS_FILE ? cloudSource(process.env) : undefined;
  const agentEnv: NodeJS.ProcessEnv = {
    ...process.env, BASED_AGENT_DEVICE_ID: agentDeviceID,
    BASED_PYTHON_DIR: process.env.BASED_PYTHON_DIR ?? (opts.db !== ":memory:" ? resolve(opts.db + ".python") : undefined),
  };
  pathChanged = async () => {
    agentEnv.PATH = process.env.PATH;
    await started?.lookAgain();
  };
  if (pathStale) await pathChanged();
  const shared = new SharedAccounts({ ...sharedAccountFiles(opts.db), programs: opts.local });
  const serverAgents = (store: WorkspaceStore, mail?: MailApi, calendar?: ToolHost, web?: ToolHost, github?: ToolHost, connections?: SharedConnectionTools, redaction?: RunRedaction, browser?: AgentBrowser) => new ServerAgents(store, { env: agentEnv, coding, codingHost, mail, calendar, web, github, cloudRoots, shared, connections, redaction, browser });
  const dummy = undefined as unknown as WorkspaceStore; // `configured` braucht den Store nicht
  const app = createApp({ selfAccess, agentPinnedOnly, shared, ...(agentDeviceID ? { agentDeviceID } : {}), token: opts.token, db: opts.db, node: opts.node, ...(desktopChannel(process.env.BASED_CHANNEL) === "beta" ? { requestPlace: BETA_REQUEST_PLACE } : {}), ...(opts.propertyRecords ? { propertyRecords: true } : {}), allowedOrigin: opts.local ? (allowedOrigin(opts.publicURL) ?? localAppOrigin(process.env.BASED_APP_ORIGIN)) : serverOrigins(opts.publicURL, process.env.BASED_ALLOWED_ORIGINS, opts.webURL),
    log,
    ...(opts.webURL ? { webURL: opts.webURL } : {}),
    ...(opts.shareURL ? { shareURL: opts.shareURL } : {}),
    ...(opts.publicURL ? { publicURL: opts.publicURL } : {}),
    // BSD-243 Teil 2: mit Modellzugang (Abo-Anmeldung einer CLI oder API-Key) führt der Server Läufe selbst aus.
    ...(serverAgents(dummy).configured ? { agentEngine: (store: WorkspaceStore, ctx: { mail?: MailApi | undefined; calendar?: ToolHost | undefined; web?: ToolHost | undefined; github?: ToolHost | undefined; connections?: SharedConnectionTools | undefined; redaction?: RunRedaction | undefined; browser?: AgentBrowser | undefined }) => serverAgents(store, ctx.mail, ctx.calendar, ctx.web, ctx.github, ctx.connections, ctx.redaction, ctx.browser).engine() } : {}),
    projectModel: serverAgents(dummy).projectModel(), github: githubOptions(process.env),
    agentModels: (store) => serverAgents(store),
    // Abo-Verbrauch der angemeldeten CLIs (Vorbild Orca): nur Prozente und Zeiten, nie ein Token
    planUsage: providerUsage(coding),
    // Wie lange eine offene App beim Transkribieren einer Sprachnotiz Vorrang hat (ms, Standard 20 000).
    ...(/^\d+$/.test(process.env.BASED_VOICE_GRACE_MS ?? "") ? { voiceGraceMs: Number(process.env.BASED_VOICE_GRACE_MS) } : {}),
    ...(whisperFromEnv(process.env, { local: opts.local }) ? { whisper: { ...whisperFromEnv(process.env, { local: opts.local })!, ...(defaultModelsDir(opts.db) ? { modelsDir: defaultModelsDir(opts.db)! } : {}) } } : {}),
    brain: { modelsDir: defaultModelsDir(opts.db), indexFile: defaultVectorsFile(opts.db), ...(process.env.BASED_EMBED_THREADS ? { threads: Number(process.env.BASED_EMBED_THREADS) || 1 } : {}) },
    ...(opts.local && cloudRoots ? { cloudRoots } : {}),
    runFolders: cloudRoots,
    ...(opts.assetsDir ? { assetsDir: opts.assetsDir } : {}),
    ...(opts.backupDir ? { backupDir: opts.backupDir, backupCreate: opts.backupCreate, ...(peerFile ? { backupDelay: 0 } : {}) } : {}),
    ...(opts.backupStatusDir ? { backupStatusDir: opts.backupStatusDir } : {}),
    // BSD-334: Gerätekennung im Ordner – ohne Angabe der Knotenname (nur erlaubte Zeichen)
    ...(opts.folderSync ? { folderSync: { dir: opts.folderSync, device: opts.folderDevice ?? (opts.node.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 64) || "server") } } : {}),
    ...(opts.maxAssetMB !== undefined ? { maxAssetBytes: Math.floor(opts.maxAssetMB * (1 << 20)) } : {}),
    ...(opts.guestStorageMB !== undefined ? { guestStorageBytes: Math.floor(opts.guestStorageMB * (1 << 20)) } : {}),
    ...(opts.sandbox ? { sandbox: sandboxManager(opts) } : {}),
    ...(coding ? { coding, codingHost } : {}),
  });
  // BSD-424: belegter Port (z. B. ein nach einem Absturz übrig gebliebener lokaler Server) war ein Absturz mit
  // Stacktrace – die App zeigte nur „exit 1 … Node.js v26“. Jetzt: eigenen alten Server ablösen, sonst klare Meldung.
  // BSD-455: Kanal der startenden App (Based Beta neben Based Next) – eigene Discovery-/Token-Datei.
  const channel = desktopChannel(process.env.BASED_CHANNEL);
  const listen = () => app.listen(opts.port, opts.host);
  const inUse = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code === "EADDRINUSE";
  let listening: { port: number };
  try {
    listening = await listen();
  } catch (e) {
    if (!inUse(e) || !opts.local) throw inUse(e) ? new Error(portInUseMessage(opts.port)) : e;
    const r = await replaceStaleLocal(homedir(), opts.port, process.env.BASED_LOCAL_OWNER ?? "based-server --local", {}, channel);
    if (r !== "replaced") throw new Error(portInUseMessage(opts.port));
    log.warning("replaced a stale local server on the same port", { port: opts.port });
    try { listening = await listen(); } catch (e2) { throw inUse(e2) ? new Error(portInUseMessage(opts.port)) : e2; }
  }
  const { port } = listening;
  bound.port = port;
  // Übersetzten Code für den nächsten Start ablegen (nur mit NODE_COMPILE_CACHE). Node tut das sonst erst beim Beenden,
  // und die Mac-App beendet ihre Beilage oft hart.
  setTimeout(() => flushCompileCache?.(), 20_000).unref();
  const peer = peerFile ? await startPeerSync(app, peerFile, log).catch(async error => {
    await app.close();
    throw error;
  }) : undefined;
  log.info("based-server listening", { host: opts.host, port, db: opts.db, routes: app.router.routes.length, impl: "ts" });
  app.pages.warm();
  if (opts.sharePort !== undefined && Number.isInteger(opts.sharePort) && opts.sharePort > 0) {
    // Etappe 6: nur Teilen; der Port hängt an Loopback, öffentlich wird er erst durch `tailscale funnel`
    const gate = await app.listenPublic(opts.sharePort, process.env.BASED_SHARE_HOST ?? "127.0.0.1");
    log.info("public share gate listening", { port: gate.port, url: opts.shareURL ? "set" : "missing" });
    if (!opts.shareURL) log.warning("public share gate without BASED_SHARE_URL: share links still use the tailnet address");
  }
  if (opts.local) {
    // BSD-138: für die CLI auffindbar; die Hülle liest die Adresse aus dieser Zeile (der Token steht nicht darin).
    const d = writeLocalDiscovery(homedir(), { port, token: opts.token, owner: process.env.BASED_LOCAL_OWNER ?? "based-server --local", channel });
    // BSD-315: im Tailnet erreichbar – nur auf den Tailscale-Adressen, gleicher Port.
    const tailnet: string[] = [];
    if (opts.tailnet) {
      for (const ip of tailnetAddresses()) {
        try { await app.listenAlso(port, ip); tailnet.push(urlFor(ip, port)); } catch (e) { log.warning("tailnet listen failed", { error: e instanceof Error ? e.name : "unknown" }); }
      }
      if (tailnet.length === 0) log.warning("tailnet: no Tailscale address found on this computer");
      else log.info("tailnet: also listening", { addresses: tailnet.length });
    }
    process.stdout.write(`BASED_LOCAL_READY ${JSON.stringify({ url: d.url, pid: d.pid, ...(opts.tailnet ? { tailnet } : {}) })}\n`);
  }

  const life = lifecycle({ log, limitMs: opts.local ? LOCAL_STOP_LIMIT_MS : STOP_LIMIT_MS, close: async () => {
    if (opts.local) removeLocalDiscovery(homedir(), process.pid, channel);
    try { await peer?.stop(); } finally { await app.close(); }
  } });
  process.on("SIGTERM", () => life.stop("SIGTERM"));
  process.on("SIGINT", () => life.stop("SIGINT"));
  process.on("unhandledRejection", life.rejected);
  process.on("uncaughtException", life.crashed);
  // Sidecar: endet die Hülle (stdin zu), endet auch der Server – kein verwaister Prozess, keine alte Discovery-Datei.
  if (opts.local) {
    process.stdin.on("end", () => life.stop("stdin closed"));
    process.stdin.on("error", () => life.stop("stdin closed"));
    process.stdin.resume();
  }
}

// Gebündelt (BSD-138, Sidecar) startet bin.ts; dort ist `__BASED_BUNDLED__` gesetzt (esbuild define).
declare const __BASED_BUNDLED__: boolean | undefined;
const isEntry = typeof __BASED_BUNDLED__ === "undefined" && process.argv[1] !== undefined && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isEntry) void main();
