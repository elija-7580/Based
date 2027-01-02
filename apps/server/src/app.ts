// Der TS-based-server als Ganzes: Routen (Sync v2, v1-Kompatibilität, MCP, Health) über einem SyncService.
import { briefFrom, surroundingsOf } from "@based/brain";
import { randomUUID } from "node:crypto";
import type { PlanUsage } from "./plan-usage.js";
import { createReadStream, mkdtempSync } from "node:fs";
import { pipeline, Transform } from "node:stream";
import { createServer, type Server } from "node:http";
import { httpDefaults, privateResponse } from "./http-policy.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { keyOf, parseKey, presenceName, StoreReadOnlyError, trashPages, trashedPages, type WorkspaceStore } from "@based/core";
import { type SqlDatabase } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { ASSET_CHUNK_LIMIT, ASSET_HASH, AssetError, AssetStore, assetHashesIn, parseRange, referencedAssets } from "./assets.js";
import { Collab, YStateStore } from "./collab.js";
import { createLogger, type Logger } from "./log.js";
import { NOBODY, RunAccess, runRights, type RunRights } from "./run-access.js";
import { RunOwners } from "./run-owners.js";
import { OnceRequests } from "./once.js";
import { clientAddress } from "./auth-guard.js";
import { RunClaims } from "./run-claims.js";
import { EffectLedger } from "./effect-ledger.js";
import { askMcpServer, clientActor, createMcpServer, INSTRUCTIONS, mcpInventory, mcpRuleRefusal, mcpToolHandlers, mcpToolList, SERVER_NAME, SERVER_VERSION, type McpServerOptions } from "./mcp.js";
import { answerModern, modernRequest } from "./mcp-modern.js";
import { answerDirect, directRequest } from "./mcp-direct.js";
import { Pages } from "./pages.js";
import { rankServerFacts } from "./memory-context.js";
import { error, json, LARGE_BODY_LIMIT, requestURL, Router, tokenEquals, type Caller, type Route, type RouteContext } from "./router.js";
import type { AgentRunnerOptions, CodingSessions, PtyFactory, ToolHost } from "@based/brain";
import { registerFormRoutes } from "./form-routes.js";
import { bookingToolHost, registerBookingRoutes, type BookingApi } from "./booking-routes.js";
import { registerCalendarRoutes } from "./calendar-routes.js";
import { RunFolders } from "./cloud-agent-tools.js";
import { sharedCalendarTools } from "./shared-calendar-tools.js";
import { registerOAuthRoutes } from "./oauth-routes.js";
import { ClientDocuments, type GetDocument } from "./mcp-client-document.js";
import { mcpChallenge, McpGrants, registerMcpOAuth, requestOrigin } from "./mcp-oauth.js";
import { mailBriefingSources, mailToolHost, type MailApi } from "@based/brain/mail";
import { pdfTextNode } from "./drive-tools.js";
import { noteMailContacts } from "@based/brain/crm";
import { AgentBrain, AgentStore, bindBriefingReaders, changesDuringCheckIn, combineToolHosts, isToolRequest, getRecord, RUN_NEW, RUN_TYPE, type RunData, runApprovedHostRequests } from "@based/brain";
import { registerPrivateActions } from "./private-actions.js";
import { AgentBrowser, registerAgentBrowser } from "./agent-browser/index.js";
import { registerStations } from "./stations/transport.js";
import { registerWebRoutes, webApi, type WebResearchOptions } from "./web-research.js";
import { webToolHost } from "@based/brain/research";
import { CalDavAccounts, caldavFiles, registerCalDavRoutes, type CalDavAccountsOptions } from "./caldav.js";
import { SharedAccounts, sharedAccountFiles } from "./shared-accounts.js";
import { approvedKDriveTools, kDrivePermits, kDriveTools } from "./kdrive-tools.js";
import { registerSharedAccounts } from "./shared-routes.js";
import { registerSecrets } from "./secret-routes.js";
import { approvedSecretTools, scopedSecretTools } from "./secrets.js";
import { RunRules, runScope, scopeRefusal, SharedConnectionTools, type ConnectionScope } from "./shared-tools.js";
import { registerBeeper } from "./beeper.js";
import { registerAccountRoutes } from "./accounts-routes.js";
import { mailTriage } from "./mail/triage.js";
import { AgentAddress } from "./mail/agent-address.js";
import { MailRoutines } from "./mail/routines.js";
import { createMailService, mailImageLoader, registerMailRoutes, type MailAppOptions, type MailService } from "./mail/index.js";
import { codingDeviceProbe } from "./coding-device-probe.js";
import { EverShared } from "./ever-shared.js";
import { registerCodingRoutes, type CodingHost } from "./coding-routes.js";
import { registerModelStream } from "./model-stream.js";
import { resolveServerModel, type ServerAgents, type ServerProviderStatus } from "./agent-engine.js";
import { TerminalSockets } from "./terminal-ws.js";
import { registerCloudFolders, type CloudSource } from "./cloud-folders.js";
import { registerPairing } from "./pairing.js";
import { PasswordWork } from "./password-work.js";
import { OwnerDevices } from "./devices.js";
import { OwnerAccount, canManage, isLoopbackRequest, registerAccount } from "./account.js";
import { registerAgentPolicy } from "./agent-policy.js";
import type { SelfAccess } from "./self-access.js";
import { MemberAccounts, memberOf, ownerOnlyRoute, registerMembers } from "./members.js";
import { securityNotices } from "./security-notifications.js";
import { AuditRetention, registerAuditRetention } from "./audit-retention.js";
import { BackupStatus, registerBackupStatus } from "./backup-status.js";
import { AuditLog, registerAudit, SERVER_ACTOR, type AuditActor } from "./audit.js";
import { BackupChanged, Backups, unreachableMessage } from "./backups.js";
import { FolderSyncService } from "./folder-sync.js";
import { registerSandboxRoutes } from "./sandbox-routes.js";
import { registerTranscribeRoutes, type WhisperConfig } from "./transcribe.js";
import { BrainIndex, registerBrainRoutes, type BrainIndexOptions } from "./brain-index.js";
import { ImageIndex, type ImageIndexOptions } from "./image-index.js";
import type { SandboxManager } from "./sandbox.js";
import { canEdit, ShareService } from "./share.js";
import { DEFAULT_GUEST_STORAGE_BYTES } from "./share-assets.js";
import { createGithub, githubFiles, type GitHubConfig } from "./github.js";
import { routineUsage } from "./runtime-account-routes.js";
import { APP_TOO_OLD, Scheduler } from "./scheduler.js";
import { PictureTurns } from "./picture-turns.js";
import { routineJournal } from "./routine-journal.js";
import { registerMailTasks } from "./mail/tasks.js";
import { registerCaptureIdeas } from "./capture-ideas.js";
import { registerVoiceTranscripts } from "./voice-transcripts.js";
import { registerCaptureTriage } from "./capture-triage.js";
import { shareTools, type ShareToolRun } from "./share-tools.js";
import { CompanyLogin, registerCompanyLogin } from "./company-login.js";
import { OWNER_ACCOUNT, registerTwoFactor, secondFactorCheck, SignInVault, signInKeyFile, TwoFactor } from "./two-factor.js";
import { registerRunRedaction, RunRedaction } from "./run-redaction.js";
import { enrollmentCheck, registerTwoFactorPolicy, TwoFactorPolicy } from "./two-factor-policy.js";
import { CardDav } from "./carddav.js";
import { registerContactRoutes } from "./contacts-routes.js";
import { ContactsSync, contactsFile, registerContactsSyncRoutes } from "./contacts-sync.js";
import { principalOf, registerShareRoutes } from "./share-routes.js";
import { registerThreadOrders } from "./thread-order-routes.js";
import type { SharePrincipal } from "./share.js";
import { BadRequest, ProtocolMismatch, PROTOCOL_HEADER, WaitLimit, decodePush, DEFAULT_PAGE, pageJSON, SyncService, TOMBSTONE_RETENTION_DAYS, type SyncServiceOptions } from "./sync.js";

/** What this server offers its own runs. `access` says which of it a run may use. */
export interface AgentEngineContext {
  mail?: MailApi | undefined;
  calendar?: ToolHost | undefined;
  web?: ToolHost | undefined;
  github?: ToolHost | undefined;
  connections?: SharedConnectionTools | undefined;
  redaction?: RunRedaction | undefined;
  browser?: AgentBrowser | undefined;
  access: RunRights;
}

export interface AppOptions extends SyncServiceOptions {
  cloudRoots?: CloudSource;
  /** Freigegebene Ordner für Läufe über ein Abo (CLOUD-FOLDERS.md); dieselbe Quelle wie für die API-Läufe. */
  runFolders?: CloudSource | undefined;
  token: string;
  /** BSD-609: wo Rückfragen in Based warten (Based Notes Beta: Einstellungen → Connect AI apps), für die Antwort an die KI-App. */
  requestPlace?: string | undefined;
  /** SQLite-Datei (Standard: im Speicher, nur für Tests). */
  db?: string | SqlDatabase;
  allowedOrigin?: string | readonly string[] | undefined;
  log?: Logger;
  /** Tombstone-GC kurz nach dem Start (`COMPACT_DELAY_MS`) und dann stündlich (Standard an). */
  compactEvery?: number | false;
  /** Y-Zustände für /collab (Standard: `<db>` mit Endung `.collab.sqlite`, bei In-Memory im Speicher). */
  collabDb?: string | SqlDatabase;
  /** Hocuspocus speichert nach so vielen ms Ruhe. */
  collabDebounce?: number;
  /** Abstand der Versuche, nicht gespeicherten Echtzeit-Text doch zu speichern (Tests). */
  collabRetryMs?: number;
  /** Höchstens so viele Bytes warten auf einen Leser von /collab (Standard 32 MiB). */
  collabMaxBacklog?: number;
  /** Ordner für Dateien (Standard: `<db>.assets` neben der Datenbank, bei In-Memory ein temporärer Ordner). */
  assetsDir?: string;
  /** Größte Datei in Bytes (Standard 100 MiB). */
  maxAssetBytes?: number;
  /** Wie viel ein Gast mit Bearbeiten-Rechten insgesamt hochladen darf (Bytes); 0 = unbegrenzt. */
  guestStorageBytes?: number;
  /** Sandboxen pro Lauf (BSD-161); ohne: keine /sandbox-Routen. */
  sandbox?: SandboxManager | undefined;
  /** Coding-Agent-Sitzungen (BSD-223); ohne: keine /coding-Routen. */
  coding?: CodingSessions | undefined;
  /** Long-Poll-Grenze für /coding in ms (Tests kürzer). */
  codingLongPollMs?: number;
  /** Kalender-Abos holen (Tests: eigene Namensauflösung und http). */
  calendar?: { lookup?: import("node:net").LookupFunction; allowHttp?: boolean };
  /** Rechner der Agenten (CLI-Verlauf, Setup-Doctor); ohne: diese Routen fehlen. */
  codingHost?: CodingHost | undefined;
  /** BSD-274: Ordner für automatische Backups (stündlich bei Änderungen, beim Beenden); ohne: keine. */
  backupDir?: string | undefined;
  /** BSD-449: gewählter Ordner – nie selbst anlegen (fehlt er, schlägt die Sicherung sichtbar fehl). Standard: anlegen. */
  backupCreate?: boolean;
  /** Ordner, in den der Backup-Dienst (deploy/backup.sh) seinen Stand schreibt; nur gelesen (backup-status.ts). */
  backupStatusDir?: string | undefined;
  /** BSD-334: Ordner-Sync (iCloud Drive) – Ordner und Kennung dieses Geräts; ohne: keiner. */
  folderSync?: { dir: string; device: string; intervalMs?: number } | undefined;
  /** Takt der Backups in ms (Tests); Standard 1 h. */
  backupEvery?: number;
  /** Abstand der ersten Sicherung zum Start in ms; Standard `FIRST_SNAPSHOT_MS`, mit Ordner- oder Geräte-Sync 0 (Stand vor dem Einmischen). */
  backupDelay?: number;
  /** BSD-314: PTY-Start für Terminals (Tests); `null` = kein Terminal; ohne Angabe node-pty. */
  ptySpawn?: PtyFactory | null;
  /** BSD-235: Adresse des Web-Clients; Access-Links bieten dann „Open in Based“ (Gast-Modus) an. */
  webURL?: string | undefined;
  /** Etappe 6: öffentliche Adresse des Tors (BASED_SHARE_URL); Teilen-Links und /share/v1/me nennen sie. */
  shareURL?: string | undefined;
  /** Adresse, unter der Clients diesen Server erreichen (BASED_PUBLIC_URL); für die MCP-Anmeldung, sonst aus der Anfrage. */
  publicURL?: string | undefined;
  /** BSD-243: Abstand der Zeitplan-Prüfung in ms (Standard 30 000; `false` = aus). */
  scheduleEvery?: number | false;
  /** Tests: Wartezeit auf einen zweiten Server desselben Workspaces (effect-ledger.ts, Standard 60 s). */
  otherServerMs?: number | undefined;
  runTimeoutMs?: number;
  projectModel?: import("@based/brain").ModelEngine | undefined;
  github?: GitHubConfig | undefined;
  /** BSD-243 Teil 2: Modell für Läufe auf dem Server (ohne: Läufe warten auf eine offene App). */
  /** `ctx.mail`: die Mail dieses Servers für die Werkzeuge der Läufe (fehlt mit `mail: false`). */
  /** Nur Tests: ein eigener Browser der Agenten. */
  agentBrowser?: ((db: SqlDatabase) => AgentBrowser) | undefined;
  agentEngine?: ((store: WorkspaceStore, ctx: AgentEngineContext) => AgentRunnerOptions["engine"]) | undefined;
  /** Zugang der eigenen Agenten-Sitzungen zu /mcp (self-access.ts); ohne: keiner. */
  selfAccess?: SelfAccess | undefined;
  /** Zustand der Anbieter für `GET /agents/v1/providers`. */
  agentModels?: (store: WorkspaceStore) => ServerAgents;
  agentProviders?: ((store: WorkspaceStore) => () => Promise<ServerProviderStatus[]>) | undefined;
  /** Abo-Verbrauch (Claude, ChatGPT) für `GET /agents/v1/usage` (plan-usage.ts); ohne: leere Liste. */
  planUsage?: (() => Promise<PlanUsage[]>) | undefined;
  /** BSD-231 Teil 3c: whisper.cpp für POST /local/transcribe (Meeting Notes); ohne: keine Route. */
  whisper?: WhisperConfig | undefined;
  /** Tests: wie lange der Server einer offenen App den Vortritt beim Transkribieren lässt (Standard 20 s). */
  voiceGraceMs?: number;
  /**
   * BSD-541: Suche nach Bedeutung für `recall` – Ordner der Modelldateien, Datei des Index; in Tests ein fertiger
   * Embedder. Ohne Angaben gibt es die Routen, aber kein Modell (recall nutzt Wörter und Nachbarn).
   */
  brain?: Pick<BrainIndexOptions, "modelsDir" | "indexFile" | "embedder" | "fetch" | "threads" | "pauseMs" | "retryMs"> | undefined;
  /**
   * Mail (docs/mail.md): IMAP/SMTP im Server, Zwischenspeicher `<db>.mail.sqlite`. Tests geben einen Transport (Attrappe)
   * und kürzere Takte; `false` = keine /mail/v1-Routen, der Dienst verbindet nie.
   */
  mail?: MailAppOptions | false | undefined;
  /** Kalender mit Schreibrecht über CalDAV (iCloud …): Konten in `<db>.caldav.json`; `false` = keine Routen. */
  caldav?: CalDavAccountsOptions | false | undefined;
  /** Anmeldungen, die für alle Geräte und die Agenten gelten (shared-accounts.ts). Ohne: neben der Datenbank. */
  shared?: SharedAccounts | undefined;
  /** Websuche und Seiten lesen (web-research.ts, /web/v1); `false` = keine Routen, kein Netz. */
  web?: WebResearchOptions | false | undefined;
  /** Holt die Beschreibung einer App, die sich bei der Anmeldung mit einer Adresse ausweist (Tests: ohne Netz). */
  clientDocument?: GetDocument | undefined;
  /** Bilder im Abruf (`ImageIndex`): Texterkennung und/oder Modell für Bildinhalt, Dateien der abgeleiteten Daten. */
  images?: Pick<ImageIndexOptions, "reader" | "embedder" | "textsFile" | "vectorsFile" | "pauseMs" | "retryMs"> | undefined;
}

export interface App {
  sync: SyncService;
  assets: AssetStore;
  /** Nicht mehr referenzierte Dateien aufräumen (läuft mit der Tombstone-GC; für Tests einzeln aufrufbar). */
  collectAssets(nowMillis?: number): { removed: number; marked: number; partials: number };
  pages: Pages;
  /** BSD-541: Vektor-Index für `recall` (läuft nur mit geladenem Modell). */
  brain: BrainIndex;
  /** Mail: Konten, Abgleich, `mail.received` (docs/mail.md); erfüllt `MailApi`. */
  mail: MailService;
  /** CalDAV-Konten (iCloud …) und ihre Werkzeuge. */
  caldav: CalDavAccounts;
  /** Buchungslinks als Werkzeuge für Agenten und MCP-Clients (booking-routes.ts). */
  bookingTools: ToolHost;
  /** Verbindungen, deren Anmeldung am Server liegt, als Werkzeuge. */
  connections: SharedConnectionTools;
  images: ImageIndex;
  /** Freigaben, Links, Veröffentlichen (docs/sharing.md). */
  share: ShareService;
  /** BSD-243: fällige Zeitpläne → Run-Records, auch ohne offene App. */
  scheduler: Scheduler;
  collab: Collab;
  /** BSD-334: Ordner-Sync, wenn eingeschaltet. */
  folderSync: FolderSyncService | undefined;
  router: Router;
  server: Server;
  log: Logger;
  /** Lauscht auf `port` (0 = frei wählen); gibt die Adresse zurück. */
  listen(port: number, host?: string): Promise<{ port: number; url: string }>;
  /** Etappe 6: das öffentliche Tor (nur Teilen), gedacht für Tailscale Funnel; siehe Router.handlePublic. */
  listenPublic(port: number, host?: string): Promise<{ port: number }>;
  /** BSD-315: zusätzlich auf einer weiteren Adresse lauschen (Tailscale), gleicher Port, gleiche Routen. */
  listenAlso(port: number, host: string): Promise<{ port: number }>;
  close(): Promise<void>;
}

/** Aufräumen nach dem Start; vor der ersten Sicherung, damit nicht beides zugleich rechnet. */
export const COMPACT_DELAY_MS = 5_000;
/** Modell für die Suche nach Bedeutung: erst antworten, dann laden. */
const MODEL_DELAY_MS = 2_000;

/** Ganzzahl ≥ 0 aus der Query, sonst BadRequest. */
function intParam(url: URL, name: string, fallback: number): number {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) throw new BadRequest(`${name} must be a non-negative integer`);
  return Number(raw);
}

function parseJSON(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new BadRequest("body is not JSON");
  }
}

export function createApp(opts: AppOptions): App {
  if (!opts.token) throw new Error("A token is required (BASED_TOKEN or --token)");
  const log = opts.log ?? createLogger();
  const db = typeof opts.db === "string" || opts.db === undefined ? openNodeDatabase(opts.db ?? ":memory:") : opts.db;
  const sync = new SyncService(db, { ...opts, executesTasks: !!opts.agentEngine,
    onReadOnly: (readOnly) => readOnly
      ? log.error("workspace is read-only: saving failed", { error: sync.store.writeFailure?.message.slice(0, 200) })
      : log.warning("workspace is writable again") });
  const pages = new Pages(sync.store);
  if (opts.requestPlace) pages.requestPlace = opts.requestPlace;
  const share = new ShareService(sync.store, sync.persistence, opts.nowMillis);
  share.onScopeChange = () => sync.wake();
  // Mail (docs/mail.md): vor dem Scheduler, damit Läufe auf dem Server die Mail-Werkzeuge bekommen.
  const mail = createMailService({ db: typeof opts.db === "string" ? opts.db : undefined, log, mail: opts.mail === false ? {} : opts.mail });
  const web = opts.web === false ? undefined : webApi(opts.web ?? {});
  // Google Calendar nimmt die Google-Anmeldung des Postfachs (mail.gmailCalendars); ohne Mail gibt es sie nicht.
  const caldav = new CalDavAccounts({ ...caldavFiles(typeof opts.db === "string" ? opts.db : undefined), ...(opts.caldav || {}), ...(opts.mail === false ? {} : { google: () => mail.gmailCalendars() }) });
  const ledger = new EffectLedger(db, opts.nowMillis, opts.otherServerMs);
  // GitHub (github.ts): vor dem Scheduler, damit Läufe auf dem Server die Werkzeuge bekommen. Token und Webhook-Geheimnis
  // der in Connections eingerichteten Verbindung liegen neben der Datenbank (`<db>.github.json`, versiegelt).
  const github = createGithub(sync.store, { projects: {}, ...githubFiles(typeof opts.db === "string" ? opts.db : undefined), ...(opts.shareURL ? { publicURL: opts.shareURL } : {}), ...opts.github, fromOthers: work => fromNobody(work), fromOwner: work => audit.during(() => SERVER_ACTOR, work) },
    opts.nowMillis ?? Date.now, ledger, !opts.agentPinnedOnly && opts.scheduleEvery !== false, db);
  const shared = opts.shared ?? new SharedAccounts(sharedAccountFiles(typeof opts.db === "string" ? opts.db : undefined));
  if (opts.mail !== false) shared.google = (input, signal) => mail.workspaceTool(input as Parameters<MailService["workspaceTool"]>[0], signal);
  if (opts.mail !== false) shared.googleDrive = (input, signal) => mail.driveFile(input, signal);
  const connections = new SharedConnectionTools(sync.store, shared);
  const sharedCalendars = sharedCalendarTools(sync.store, shared, { ...opts.calendar, ...(opts.nowMillis ? { now: opts.nowMillis } : {}) });
  bindBriefingReaders(sync.store, {
    allowed: runID => runAccess.personal(runID),
    ...(opts.mail === false ? {} : { mail: (now, previous) => mailBriefingSources(mail, now, previous, sync.store) }),
    calendars: async (now, zone) => (await Promise.all([
      sharedCalendars.briefing(now), opts.caldav === false ? [] : caldav.briefing(now, zone),
    ])).flat(),
  });
  const runFolders = opts.runFolders ? new RunFolders(sync.store, opts.runFolders) : undefined;
  // Buchungslinks als Werkzeuge: die Routen (und damit `bookingApi`) entstehen weiter unten, die Agenten schon hier.
  const booking: { api?: BookingApi } = {};
  const bookingTools = bookingToolHost(() => booking.api, { ...(opts.nowMillis ? { now: opts.nowMillis } : {}) });
  // Browser der Agenten: ab Werk aus, Schalter in den Einstellungen (docs/agent-browser.md)
  const agentBrowser = opts.agentBrowser?.(db) ?? AgentBrowser.from(db, typeof opts.db === "string" && opts.db !== ":memory:" ? opts.db.replace(/(\.sqlite)?$/, ".browser") : join(tmpdir(), `based-browser-${process.pid}`), process.env);
  const redaction = new RunRedaction(db, () => new AgentBrain(sync.store).personNames(), opts.nowMillis);
  const audit = new AuditLog(db, opts.nowMillis, log);
  // Accounts come right below. Asked for the first time once the app runs.
  const everShared = new EverShared(db, () => share.state);
  /** Text from somebody without an account: an issue, a booking. */
  const fromNobody = <T>(work: () => T): T => audit.during(() => ({ ...SERVER_ACTOR, sources: [NOBODY] }), work);
  const runAccess = new RunAccess(db, () => everShared.check());
  // Connections the owner set up for themselves: the routes refuse other accounts, and so do runs they started.
  const personalHosts = [mailToolHost(mail), caldav.tools, sharedCalendars, kDriveTools(shared, () => true), scopedSecretTools(shared.secrets, () => ({})), approvedSecretTools(shared.secrets), agentBrowser.approved]
    .filter((h): h is ToolHost => h !== undefined);
  const isPersonalTool = (name: string) => name.startsWith("mcp__") || personalHosts.some(h => h.specs.some(s => s.name === name));
  const mayUse = (id: string, tool: string) => !isPersonalTool(tool) || runAccess.personal(id);
  const rights = runRights(runAccess, isPersonalTool, (id, work) => {
    const actor = runAccess.actor(id, audit.actor(), SERVER_ACTOR);
    return audit.within(() => actor, work);
  });
  const rawEngine = opts.agentEngine?.(sync.store, { mail: opts.mail === false ? undefined : mail, calendar: combineToolHosts(...(opts.caldav === false ? [] : [caldav.tools]), bookingTools, sharedCalendars), ...(web ? { web: webToolHost(web) } : {}), github: github.tools, connections, redaction, browser: agentBrowser, access: rights });
  const engine = rawEngine && audit.guardAgentEngine(rawEngine);
  const triage = engine && opts.mail !== false ? mailTriage(mail, sync.store, engine, id => runAccess.personal(id)) : undefined;
  const rankFacts = process.env.BASED_AGENT_MEMORY_VECTORS === "1" ? rankServerFacts(pages) : undefined;
  // Weitere Konten (members.ts) und das Protokoll (audit.ts). Wer handelt, bestimmt der Router je Anfrage.
  const members = new MemberAccounts(db, opts.nowMillis);
  const unwatchRuns = runAccess.watch(sync.persistence, () => audit.actor(), sync.store);
  const owners = new RunOwners(db, opts.nowMillis);
  const pictures = new PictureTurns(sync.store);
  const scheduler = new Scheduler(sync.store, { deviceProbe: codingDeviceProbe(opts.coding, opts.codingHost?.env), takePictures: pictures.take, owner: owners.owner, deadOwner: owners.dead, rankFacts, ...(opts.agentPinnedOnly ? { pinnedOnly: true } : {}), ...(opts.agentDeviceID ? { deviceID: opts.agentDeviceID } : {}), log, ledger, journal: routineJournal(db), ...(opts.runTimeoutMs ? { runTimeoutMs: opts.runTimeoutMs } : {}), projectModel: opts.projectModel && redaction.around(opts.projectModel), ...(opts.nowMillis ? { now: opts.nowMillis } : {}), ...(opts.scheduleEvery ? { intervalMs: opts.scheduleEvery } : {}),
    // A folder can recover without changing the newest inbox message. Compare the actual
    // account snapshots on each allowed slot before spending a model turn.
    pollBriefing: () => !!((opts.mail !== false && mail.store.accounts().length) ||
      (opts.caldav !== false && caldav.accounts().length) || shared.calendars().some(c => !c.paused)),
    effectInput: (name, args) => effectInput(name, args),
    runAllowed: id => runAccess.allowed(id),
    runSources: { note: (id, brief) => runAccess.noteBrief(id, brief), withhold: (id, brief) => runAccess.withhold(id, brief), personal: id => runAccess.personal(id), computes: id => runAccess.computes(id), readsOthers: read => runAccess.readsOthers(read) },
    unasked: work => audit.during(() => SERVER_ACTOR, work),
    onBehalf: (id, work) => audit.during(() => runAccess.actor(id, SERVER_ACTOR, SERVER_ACTOR), work),
    unclearRoutines: ids => runAccess.takeUnclear(ids),
    personalRun: id => runAccess.personal(id),
    approverValid: (id, tool) => runAccess.allowed(id) && mayUse(id, tool) && !approverGone(audit.approver(id)),
    modelReady: async () => resolveServerModel(await providerStatus()).ready,
    ...(opts.coding && opts.agentModels ? { routineUsage: routineUsage(opts.coding, async () => {
      const choice = resolveServerModel(await providerStatus());
      return choice.ready && choice.source === "plan" ? choice.ref : undefined;
    }, opts.nowMillis) } : {}),
    ...(triage ?? (engine ? { engine } : {})) });
  if (opts.agentEngine) log.info("scheduler: runs execute on the server");
  const models = opts.agentModels?.(sync.store);
  const agentProviders = opts.agentProviders?.(sync.store);
  const providerStatus = async () => models ? models.status() : await agentProviders?.() ?? [];
  if (opts.scheduleEvery !== false) scheduler.start();
  // BSD-315: eigene Geräte des Besitzers (Handy im Tailnet) mit eigenem, widerrufbarem Token.
  const devices = new OwnerDevices(db);
  // Based-Konto (account.ts): Anmeldung mit E-Mail und Passwort; das Haupt-Token lässt sich damit von außen abschalten.
  const account = new OwnerAccount(db, opts.nowMillis);
  const isOwner = canManage(account);
  // Anmeldung für MCP-Clients ohne Token im Header (claude.ai): Tokens auf Zeit zu einem Eintrag der Geräteliste.
  const grants = new McpGrants(db, devices, opts.nowMillis);
  // Eine Freigabe gilt nur mit ihrem Eintrag: nimmt die Datenbank beides zurück, gilt auch im Speicher wieder der alte Stand.
  audit.undone.add(() => share.reload());
  share.later = (step) => audit.afterCommit(step);
  pages.onExport = ({ format, page }) => { audit.add("content_exported", { ...(page ? { target: { kind: "page", id: page } } : {}), detail: { format, agent: true } }); };
  // Zweiter Faktor (two-factor.ts) und Firmen-Login (company-login.ts). Beides ist aus, bis es jemand einschaltet; die
  // Schlüsseldatei entsteht erst dann.
  const clock = opts.nowMillis ? { now: opts.nowMillis } : {};
  const signInVault = new SignInVault(signInKeyFile(typeof opts.db === "string" ? opts.db : undefined));
  const twoFactor = new TwoFactor(db, account, signInVault, opts.nowMillis);
  const twoFactorPolicy = new TwoFactorPolicy(db, opts.nowMillis);
  const company = new CompanyLogin(db, signInVault, clock);
  const actorOf = (caller: Caller<unknown> | undefined): AuditActor => {
    if (!caller) return { kind: "unknown", label: "Someone" };
    const m = memberOf(members, caller);
    if (m) return { kind: m.role, id: m.id, label: m.login, account: m.id };
    if (caller.kind === "shared") {
      const p = caller.principal as SharePrincipal;
      return p.kind === "user" ? { kind: "guest", id: p.user.id, label: p.user.name } : p.kind === "link" ? { kind: "link", id: p.link.id, label: "Someone with a link" } : SERVER_ACTOR;
    }
    // Ein App-Zugang eines Admins gehört zu dessen Konto, handelt aber unter eigenem Namen.
    if (caller.kind === "mcp") return { kind: "app", id: caller.device, label: devices.name(caller.device) ?? "App", account: members.byDevice(caller.device)?.id };
    if (caller.device === undefined) return { kind: "token", label: "Server token" };
    return account.isSession(caller.device) ? { kind: "owner", id: "owner", label: account.state().login ?? "Owner" } : { kind: "device", id: caller.device, label: devices.name(caller.device) ?? "Device" };
  };
  const ownerToken = (t: string) => (account.tokenRemote() && tokenEquals(t, opts.token)) || devices.check(t) !== undefined;
  // Eine Datenbank pro Workspace. Die Kennung ist keine Berechtigung (docs/architecture/workspace-scope.md).
  db.run("INSERT OR IGNORE INTO meta(key, value) VALUES(?, ?)", ["server.workspace.id", new TextEncoder().encode(randomUUID())]);
  const workspaceID = sync.persistence.meta("server.workspace.id")!;
  const scopeOf = (caller: Caller<unknown> | undefined) => {
    if (!caller) return undefined;
    const member = memberOf(members, caller);
    if (member) return { workspaceID, memberID: `account-${member.id}`, role: member.role };
    if (caller.kind === "shared") {
      const p = caller.principal as SharePrincipal;
      if (p.kind === "user") return { workspaceID, memberID: `guest-${p.user.id}`, role: "guest" };
      if (p.kind === "link") return { workspaceID, memberID: `link-${p.link.id}`, role: "link" };
    }
    if (caller.kind === "mcp") return { workspaceID, memberID: `app-${caller.device}`, role: "app" };
    return { workspaceID, memberID: "owner", role: "owner" };
  };
  const router = new Router({ refuse: (caller, method, path, req) => {
    const workspace = req.headers["x-based-workspace"], member = req.headers["x-based-member"];
    if ((workspace !== undefined && workspace !== workspaceID) || (member !== undefined && member !== scopeOf(caller)?.memberID)) return "Workspace or account changed";
    // Server-wide connections are personal until a separate delegation can be proved.
    if (caller.kind !== "shared" && /^\/(?:connections\/v1|accounts\/v1|mail\/v1|calendar\/v1|contacts\/v1|cloud\/v1|agents\/v1\/capture-filing|local\/bridge)(?:\/|$)/.test(path)
      && members.byDevice(caller.device)) return "This connection belongs to another account";
    if (ownerOnlyRoute(method, path) && caller.kind === "owner" && members.byDevice(caller.device)) return "Only the owner can do this on this server";
    return undefined;
  }, within: (caller, run, at) => {
    const actor = actorOf(caller);
    return audit.within(() => actor, async () => {
      const result = await run();
      audit.noteRoute(at, result?.status, actor);
      return result;
    });
  }, once: new OnceRequests(ledger, log, opts.nowMillis), mainToken: (req) => account.tokenRemote() || isLoopbackRequest(req), token: opts.token, allowedOrigin: opts.allowedOrigin, log, sharedPrincipal: (t) => share.principal(t), ownerDevice: (t) => devices.check(t)?.id, selfMcp: (t, req) => opts.selfAccess?.accepts(t, req) === true, mcpClient: (t) => devices.check(t, "mcp")?.id ?? grants.device(t),
    challenge: (req, route, hadToken) => (route.path === "/mcp" ? mcpChallenge(requestOrigin(req, opts.publicURL), hadToken) : undefined) });
  const collabPath = opts.collabDb ?? (typeof opts.db === "string" && opts.db !== ":memory:" ? opts.db.replace(/(\.sqlite)?$/, ".collab.sqlite") : ":memory:");
  const collabDb = typeof collabPath === "string" ? openNodeDatabase(collabPath) : collabPath;
  const collab = new Collab({ store: sync.store, states: new YStateStore(collabDb), token: opts.token, acceptToken: ownerToken, knownToken: (t) => share.principal(t) !== undefined, guard: router.guard, log,
    guest: (t, pageID) => {
      const p = share.principal(t), who = p && ShareService.who(p), page = sync.store.blocks.get(pageID);
      if (!p || !who || !page || !share.canRead(p, { kind: "block", data: page })) return undefined;
      const role = share.rolePage(p, pageID);
      // Wie der Besitzer seinen Link nennt, bleibt bei ihm: Wer darüber kommt, heißt „Guest“.
      return role && { who, name: (p.kind === "user" ? presenceName(p.user.name) : undefined) ?? "Guest", write: canEdit(role) };
    },
    pushing: () => sync.pushing,
    guestWrote: ({ who, token }, blocks) => {
      runAccess.noteLive(who, blocks);
      return share.assets.beforePush(who, blocks.map((data) => ({ kind: "block", data })), [], (hash) => { const p = share.principal(token); return p !== undefined && share.canReadAsset(p, hash); });
    },
    ...(opts.collabMaxBacklog !== undefined ? { maxBacklog: opts.collabMaxBacklog } : {}),
    ...(opts.collabDebounce !== undefined ? { debounce: opts.collabDebounce } : {}),
    ...(opts.collabRetryMs !== undefined ? { unsavedRetryMs: opts.collabRetryMs } : {}) });
  sync.beforePush = (records) => collab.settle(records);
  sync.beforeReply = () => collab.flush();
  sync.unwritten = () => collab.unwritten();
  sync.isLive = (id, node) => collab.isLive(id, node);
  everShared.check();
  share.onAccessChange = () => { everShared.check(); collab.recheck(true); };

  const persistentDb = typeof opts.db === "string" && opts.db !== ":memory:";
  const temporaryAssets = !opts.assetsDir && !persistentDb;
  const assets = new AssetStore(
    opts.assetsDir ?? (persistentDb ? (opts.db as string).replace(/(\.sqlite)?$/, ".assets") : mkdtempSync(join(tmpdir(), "based-assets-"))),
    { ...(opts.maxAssetBytes !== undefined ? { maxBytes: opts.maxAssetBytes } : {}), ...(opts.nowMillis ? { nowMillis: opts.nowMillis } : {}) },
  );
  // Agenten-Werkzeuge zum Teilen; zugestimmte Rückfragen (Inbox in der App), die nur der Server ausführen kann.
  // Ein Link aus einer Rückfrage gehört dem Admin, dessen App sie gestellt oder der sie erlaubt hat, und endet mit ihm.
  // Dürfen Agenten frei arbeiten, läuft das Werkzeug ohne Rückfrage in der Anfrage der App selbst.
  let shareRun: ShareToolRun | undefined;
  pages.shareTools = shareTools(share, "", { run: () => shareRun ?? { creator: audit.actor().account }, audit });
  let requestTimer: ReturnType<typeof setTimeout> | undefined;
  // Mail und Kalender für MCP-Clients (docs/mcp.md „Email and calendar“); Senden/Einladen/Löschen nach „Allow“ im Eingang.
  // `mcpExtra` führt zugestimmte Rückfragen aus; die Liste für einen Client zeigt nur, was verbunden ist (`mcpTools`).
  const mailTools = opts.mail === false ? undefined : mailToolHost(mail, { pdf: pdfTextNode });
  const calendarTools = opts.caldav === false ? undefined : caldav.tools;
  const hostTools: ToolHost[] = [...(mailTools ? [mailTools] : []), ...(calendarTools ? [calendarTools] : []), bookingTools];
  const mcpExtra = hostTools.length ? combineToolHosts(...hostTools) : undefined;
  // `session`: eigene Chats und Läufe über ein Abo. Ihre CLI liest die Liste nur beim Start; ein später verbundenes
  // Postfach fehlte bis zum nächsten Chat. Ohne Konto sagt das Werkzeug selbst, dass keines verbunden ist.
  const mcpTools = async (session = false): Promise<ToolHost | undefined> => {
    const on: ToolHost[] = [];
    if (mailTools && (session || (await mail.accounts()).length)) on.push(mailTools);
    if (calendarTools && caldav.accounts().length) on.push(calendarTools);
    // Buchungslinks brauchen die öffentliche Adresse des Servers; ohne sie stünden Werkzeuge da, die nur scheitern.
    if (booking.api?.list().configured) on.push(bookingTools);
    return on.length ? combineToolHosts(...on) : undefined;
  };
  const runRules = new RunRules(sync.store, read => runAccess.readsOthers(read));
  // Läufe und Chats über ein Abo holen ihre Werkzeuge hier; sie sollen dasselbe können wie Läufe über einen API-Schlüssel.
  const planTools = async (runID: string | null, scope: () => ConnectionScope | undefined): Promise<ToolHost | undefined> => {
    if (runID && !runAccess.personal(runID)) return github.tools.specs.length ? github.tools : undefined;
    const on = [sharedCalendars, kDriveTools(shared, kDrivePermits(shared, scope)), scopedSecretTools(shared.secrets, scope), agentBrowser.planTools(sync.store, runID), ...(runID ? [github.tools, await runFolders?.host(runID)] : [])].filter((h) => h?.specs.length) as ToolHost[];
    return on.length ? combineToolHosts(...on) : undefined;
  };
  // Zugestimmte Rückfragen: auch die aus Läufen über ein Abo.
  const requestTools = combineToolHosts(...hostTools, github.tools, approvedKDriveTools(shared), approvedSecretTools(shared.secrets), agentBrowser.approved);
  // Emptying the trash has no explicit arguments. Bind approval to the actual set of trash entries as well.
  const effectInput = (name: string, input: unknown) => name === "empty_trash"
    ? { input, ids: trashedPages(sync.store).map(b => b.id).sort() }
    // Eine Freigabe gilt nur für die Verbindung, für die gefragt wurde, auch wenn inzwischen eine andere so heißt.
    : name.startsWith("mcp__") ? { input, connection: connections.connectionOf(name) ?? null } : input;
  /** Zugestimmt hat ein Admin, den es inzwischen nicht mehr gibt: nichts Neues mehr in seinem Namen anlegen. */
  const approverGone = (actor: AuditActor | undefined) => !!actor?.account && members.get(actor.account)?.role !== "admin";
  const effectGate = {
    // Zwischen Start und Ausführung kann eine Verbindung erst aufgebaut werden: hier zählt, was jetzt gilt.
    claim: (id: string, name: string, args: unknown) => runAccess.allowed(id) && mayUse(id, name) && !approverGone(audit.approver(id)) && !mcpRuleRefusal(sync.store, name, args, true) && ledger.claim(id, name, effectInput(name, args)),
    finish: (id: string, result: "done" | "uncertain") => ledger.finish(id, result),
  };
  const requests = new AgentStore(sync.store);
  const queued = new Set<string>();
  const failed = (id: string) => {
    log.warning("approved request failed", { id });
    try {
      const run = requests.run(id)?.data;
      if (run?.status === "queued" || run?.status === "running") {
        requests.updateRun(id, { status: "failed", result: "Could not confirm execution. Check the outcome before requesting again.", resume: null });
      }
    } catch { log.warning("could not save request failure", { id }); }
  };
  const elsewhere = new Map<string, ReturnType<typeof setTimeout>>();
  const waitElsewhere = (id: string) => {
    if (elsewhere.has(id)) return;
    const timer = setTimeout(() => {
      elsewhere.delete(id);
      if (requests.run(id)?.data.status !== "queued") return;
      queued.add(id);
      requestTimer ??= setTimeout(runRequests, 50);
    }, ledger.otherServerMs);
    timer.unref?.();
    elsewhere.set(id, timer);
  };
  const runRequests = () => {
    requestTimer = undefined;
    const ids = [...queued];
    queued.clear();
    for (const id of ids) {
      try {
        // Ein zweiter Server am selben Workspace kann gefragt haben: ihm Zeit lassen, statt die Anfrage zu verwerfen.
        if (requests.run(id)?.data.resume?.server === id && ledger.askedElsewhere(id)) { waitElsewhere(id); continue; }
        const actor = audit.approver(id);
        if (!runAccess.allowed(id) || approverGone(actor)) { failed(id); continue; }
        const tool = requests.run(id)?.data.resume?.name;
        if (tool && !mayUse(id, tool)) {
          requests.updateRun(id, { status: "failed", result: "Only the account that owns this connection can allow this. Nothing was sent or changed.", resume: null });
          continue;
        }
        shareRun = { creator: members.byDevice(ledger.device(id))?.id ?? actor?.account, actor };
        // What an allowed request creates keeps the accounts that had a say in it (run-access.ts).
        const behind = runAccess.actor(id, audit.actor(), SERVER_ACTOR);
        const ran = audit.during(() => behind, () => pages.tools({ assets }).runApprovedRequests(effectGate, [id]));
        if (ran) continue;
        const pending = requests.run(id)?.data;
        if (pending?.status !== "queued" || !pending.resume?.ok) continue;
        if (pending.resume.name.startsWith("mcp__")) {
          void connections.host(() => ({})).then(async host => {
            if (host?.specs.some(s => s.name === pending.resume!.name)) await runApprovedHostRequests(sync.store, host, effectGate, [id]);
            else failed(id);
          }).catch(() => failed(id));
          continue;
        }
        if (!requestTools.specs.some(s => s.name === pending.resume!.name)) { failed(id); continue; }
        // Was das Werkzeug ins Protokoll schreibt, geschah im Namen dessen, der es erlaubt hat.
        void audit.within(() => actor ?? SERVER_ACTOR, () => runApprovedHostRequests(sync.store, requestTools, effectGate, [id])).catch(() => failed(id));
      } catch { failed(id); } finally { shareRun = undefined; }
    }
  };
  for (const { id, data } of requests.runs()) {
    if (!isToolRequest(data)) continue;
    if (data.status === "queued" && data.resume?.ok) queued.add(id);
    if (data.status === "running" && data.resume?.server === id) {
      // Never replay an external operation whose response did not reach the journal before shutdown.
      ledger.finish(id, "uncertain");
      failed(id);
    }
  }
  const unwatchApprovals = audit.watchApprovals(sync.store);
  const unobserveRequests = sync.store.observe(change => {
    for (const key of change.keys) {
      if (!key.startsWith("block:")) continue;
      const id = key.slice(6);
      const run = getRecord<RunData>(sync.store, RUN_TYPE, id)?.data;
      // Abgelehnt: der Eintrag im Journal ist damit zu Ende, eine spätere Zustimmung findet ihn nicht mehr offen.
      if (run?.declinedApprovalID) ledger.cancel(run.declinedApprovalID);
      if (!run || !isToolRequest(run)) continue;
      if (run.status === "cancelled" || run.status === "failed") ledger.cancel(id);
      if (run.status !== "queued" || !run.resume?.ok) continue;
      queued.add(id);
      requestTimer ??= setTimeout(runRequests, 50);
    }
  });
  if (queued.size) requestTimer = setTimeout(runRequests, 50);
  // Das Verzeichnis folgt den Änderungen; vor einem Löschen zählt trotzdem, was die Records selbst sagen.
  // Zeilen, die dieser Server nicht lesen kann (neuere Version), nennen vielleicht auch Dateien: dann löscht er keine.
  const collectAssets = (nowMillis?: number) => assets.collect(share.assets.referenced(), TOMBSTONE_RETENTION_DAYS, nowMillis,
    () => sync.persistence.undecodable.length > 0 ? new Set(assets.list()) : referencedAssets(sync.store));

  // 400 statt 500 für kaputte Anfragen; Meldungen ohne Inhalte.
  const handle = <T>(f: () => T) => {
    try {
      return f();
    } catch (e) {
      if (e instanceof BadRequest) return error(e.message, 400);
      // BSD-30: Client und Server sprechen nicht dasselbe Format (426 = App aktualisieren, 409 = Server noch alt)
      if (e instanceof ProtocolMismatch) return error(e.message, e.status);
      // Nichts ist verloren: das Gerät behält seine Änderungen und schickt sie wieder.
      if (e instanceof StoreReadOnlyError) return error("The server can't save changes right now. Check its free disk space.", 507);
      throw e;
    }
  };
  const sameProtocol = (req: { headers: Record<string, string | string[] | undefined> }) => sync.checkProtocol(req.headers[PROTOCOL_HEADER]);

  // MARK: öffentlich
  const health = () => json({ ok: true, name: "based-server", impl: "ts", protocol: sync.protocol, time: new Date().toISOString(), ...(sync.store.isReadOnly ? { readOnly: true } : {}) });
  router.add("GET", "/health", health, { access: "public" });
  router.add("GET", "/", health, { access: "public" });

  // MARK: Sync v2 (docs/sync-protocol.md). Gäste (Geräte-Token, Access-Link) sehen nur ihren Bereich (docs/sharing.md).
  // BSD-243: `agents.runsOnServer` – Zeitpläne laufen auch bei geschlossener App (Modell auf dem Server eingerichtet).
  /** `first` gibt es nur für Geräte des Besitzers: Andere sollen nicht danach fragen. */
  const infoFor = (caller: Caller<unknown> | undefined) => {
    const info = sync.info(isOwner(caller));
    if (caller?.kind !== "owner") delete info.sync.first;
    return info;
  };
  router.add("GET", "/sync/v2/info", ({ url, caller }) => json({ ...infoFor(caller), scope: scopeOf(caller), ...(url.searchParams.has("boot") && sync.restoredSince(url.searchParams.get("boot")!, intParam(url, "at", 0)) ? { restored: true } : {}), assets: { maxBytes: assets.maxBytes, chunkBytes: ASSET_CHUNK_LIMIT }, agents: { runsOnServer: scheduler.executes || !!opts.agentPinnedOnly } }), { access: "shared" });
  /** Kennung des Serverstarts, nur auf Wunsch (`boot=1`): ältere Clients bekommen dieselbe Antwort wie immer. */
  const bootFor = (url: URL) => sync.boot && url.searchParams.get("boot") === "1" ? { boot: sync.boot } : {};
  /** Steigt `oldestSeq`, während ein Gerät noch holt, erfährt es das mit der nächsten Seite und nicht erst nach der Runde. */
  const oldestFor = (url: URL) => (url.searchParams.get("boot") === "1" ? { oldestSeq: sync.oldestSeq } : {});
  router.add("GET", "/sync/v2/pull", ({ url, caller, req }) =>
    handle(() => {
      sameProtocol(req);
      const page = share.pull(principalOf(caller), sync, intParam(url, "after", 0), intParam(url, "limit", DEFAULT_PAGE), url.searchParams.has("bytes") ? intParam(url, "bytes", 0) : undefined);
      return { status: 200, jsonText: pageJSON(page, { ...sync.lineageOf(page.records), ...bootFor(url), ...oldestFor(url) }) };
    }), { access: "shared" });
  // Nur für Geräte des Besitzers: Gäste und Mitglieder holen ihren Ausschnitt weiter über `pull` (Rechte je Record).
  if (sync.firstPull) router.add("GET", "/sync/v2/first", ({ url, req }) =>
    handle(() => {
      sameProtocol(req);
      const records = sync.first(url.searchParams.get("page") ?? undefined);
      return json({ records, seq: sync.seq, ...sync.lineageOf(records), ...bootFor(url) });
    }));
  router.add("POST", "/sync/v2/push", ({ url, body, caller, req }) =>
    handle(() => {
      sameProtocol(req);
      if (!sync.writes.check()) throw new StoreReadOnlyError("push");
      const p = principalOf(caller);
      const { rejected, ...merged } = share.push(p, sync, decodePush(parseJSON(body)), isOwner(caller));
      const reply = { ...merged, ...bootFor(url) };
      if (rejected.length > 0) log.info("share: rejected records from a shared principal", { count: rejected.length });
      // BSD-285: abgelehnte Records eigens nennen – das Gerät übernimmt die Server-Kopie dann trotz eigenem Stempel.
      return json(rejected.length > 0 ? { ...reply, rejected: rejected.map((k) => parseKey(k)) } : reply);
    }), { bodyLimit: LARGE_BODY_LIMIT, access: "shared" });
  router.add("GET", "/sync/v2/wait", async ({ url, signal, caller, req }) => {
    let after: number, timeout: number;
    try {
      sameProtocol(req);
      after = intParam(url, "after", 0);
      const t = url.searchParams.get("timeout");
      timeout = t === null || t === "" ? 25 : Number(t);
      if (!Number.isFinite(timeout)) throw new BadRequest("timeout must be a number");
    } catch (e) {
      if (e instanceof BadRequest) return error(e.message, 400);
      if (e instanceof ProtocolMismatch) return error(e.message, e.status);
      throw e;
    }
    // BSD-75: Grenze je Gerät (bzw. Haupt-Token, geteilter Principal), damit eines den anderen nichts wegnimmt; darüber 429 mit Retry-After statt offener Verbindung.
    const p = caller?.kind === "shared" ? principalOf(caller) : undefined;
    // Ein Link steht für alle, die ihn öffnen: dort zählt die Grenze je Adresse.
    const client = p ? `shared:${ShareService.who(p) ?? "guest"}${p.kind === "link" ? " " + clientAddress(req) : ""}` : caller?.kind !== "shared" && caller?.device ? "device:" + caller.device : "owner";
    try {
      return json({ seq: await sync.wait(after, timeout, signal, client, p !== undefined) });
    } catch (e) {
      if (e instanceof WaitLimit) {
        log.warning("long-poll limit", { scope: e.scope, waiting: sync.waiting });
        return { status: 429, json: { error: e.message }, headers: { "Retry-After": "5" } };
      }
      throw e;
    }
  }, { access: "shared" });

  // MARK: Assets (BSD-78, docs/sync-protocol.md „Assets“): inhaltsadressierte Blobs, Schlüssel = SHA-256
  const assetHash = (params: Record<string, string>) => {
    const h = params.hash ?? "";
    if (!ASSET_HASH.test(h)) throw new BadRequest("asset id must be a lowercase hex SHA-256");
    return h;
  };
  const assetReply = async (f: () => Promise<ReturnType<typeof json>> | ReturnType<typeof json>) => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof BadRequest) return error(e.message, 400);
      if (e instanceof AssetError) return json({ error: e.message, ...e.extra }, e.status);
      throw e;
    }
  };
  const guestStorage = opts.guestStorageBytes ?? DEFAULT_GUEST_STORAGE_BYTES;
  // Gäste: lesen nur Dateien aus ihrem Bereich, hochladen nur mit Bearbeiten-Rolle.
  const guestMayRead = (caller: Parameters<typeof principalOf>[0], hash: string) => share.canReadAsset(principalOf(caller), hash);
  const guestMayWrite = (caller: Parameters<typeof principalOf>[0]) => {
    const p = principalOf(caller);
    return p.kind === "owner" || share.roots(p).some((r) => r.role === "edit" || r.role === "full");
  };
  /** Gast, der die Datei (noch) nicht lesen darf und ihren Inhalt nicht nachgewiesen hat: Kennung seines eigenen Uploads. */
  const ownUpload = (caller: Parameters<typeof principalOf>[0], hash: string) => {
    const who = ShareService.who(principalOf(caller));
    return who === undefined || guestMayRead(caller, hash) || share.assets.proven(who, hash) ? undefined : who;
  };
  router.add("GET", "/sync/v2/asset/:hash/status", ({ params, caller }) =>
    assetReply(() => {
      const hash = assetHash(params);
      if (!guestMayWrite(caller) && !guestMayRead(caller, hash)) return error("forbidden", 403);
      // Ob es eine fremde Datei gibt, erfährt der Gast nicht: für ihn ist sie noch nicht da, er schickt sie ganz.
      const own = ownUpload(caller, hash);
      return json(own === undefined ? assets.status(hash) : assets.ownStatus(hash, own));
    }), { access: "shared" });
  router.add("HEAD", "/sync/v2/asset/:hash", ({ params, caller }) =>
    assetReply(() => {
      const hash = assetHash(params);
      if (!guestMayRead(caller, hash)) return { status: 404 };
      const found = assets.locate(hash);
      return found ? { status: 200, headers: { "Content-Length": String(found.size), "Content-Type": "application/octet-stream" } } : { status: 404 };
    }), { access: "shared" },
  );
  router.add(
    "PUT",
    "/sync/v2/asset/:hash",
    ({ params, url, body, caller }) =>
      assetReply(async () => {
        if (!guestMayWrite(caller)) return error("forbidden", 403);
        const hash = assetHash(params);
        const offset = intParam(url, "offset", 0);
        const total = intParam(url, "total", offset + body.length);
        const own = ownUpload(caller, hash), who = ShareService.who(principalOf(caller));
        // Zählt vor dem Schreiben, auch Angefangenes. 413: das Gerät zeigt die Datei als zu groß und fragt nicht endlos nach.
        const here = (h: string) => assets.status(h).received > 0 || (who !== undefined && assets.ownStatus(h, who).received > 0);
        const counted = who !== undefined && total <= assets.maxBytes && !(own === undefined && assets.locate(hash));
        if (counted && !share.assets.reserve(who, hash, Math.max(total, offset + body.length), guestStorage, here)) return json({ error: "This guest has used up the storage for files on this server", limit: guestStorage }, 413);
        const status = await assets.write(hash, offset, total, body, own).catch((e: unknown) => { if (counted && !here(hash)) share.assets.release(who, hash); throw e; });
        if (status.complete && own !== undefined) share.assets.prove(own, hash);
        if (status.complete) { log.info("asset stored", { bytes: status.received }); ideas.onAsset(hash); voiceTranscripts.onAsset(hash); }
        return json(status, status.complete ? 200 : 202);
      }),
    { bodyLimit: ASSET_CHUNK_LIMIT, access: "shared" },
  );
  router.add("GET", "/sync/v2/asset/:hash", ({ params, req, res, caller }) =>
    assetReply(() => {
      const hash = assetHash(params);
      if (!guestMayRead(caller, hash)) return error("not found", 404);
      const found = assets.locate(hash);
      if (!found) return error("not found", 404);
      const range = parseRange(req.headers.range, found.size);
      if (range === null) return { status: 416, json: { error: "range not satisfiable", size: found.size }, headers: { "Content-Range": `bytes */${found.size}` } };
      const start = range?.start ?? 0, end = range?.end ?? found.size - 1;
      // Inhalt ist unveränderlich (der Name ist sein Hash); nie als HTML ausliefern.
      res.writeHead(range ? 206 : 200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(found.size === 0 ? 0 : end - start + 1),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Accept-Ranges": "bytes",
        ...(range ? { "Content-Range": `bytes ${start}-${end}/${found.size}` } : {}),
      });
      if (found.size === 0) res.end();
      // `pipeline` schließt die Datei auch, wenn der Empfänger mittendrin auflegt.
      else if (caller?.kind === "shared") {
        const check = new Transform({
          transform(chunk, _encoding, done) {
            if (!guestMayRead(caller, hash)) return done(new Error("Access ended"));
            done(null, chunk);
          },
        });
        pipeline(createReadStream(found.path, { start, end }), check, res, () => {});
      } else pipeline(createReadStream(found.path, { start, end }), res, () => {});
      return undefined;
    }), { access: "shared" },
  );

  // MARK: Teilen (docs/sharing.md)
  registerShareRoutes(router, { share, sync, assets, log, webURL: opts.webURL, serverURL: opts.shareURL, account: (caller) => (caller?.kind === "owner" ? members.byDevice(caller.device)?.id : undefined), audit });
  // Aufträge an Agenten im Gespräch an einer Seite (#790). Nur mit dem Modell, das der Server selbst aufruft.
  const threadOrders = registerThreadOrders(router, {
    sync, share, agents: new AgentStore(sync.store, opts.nowMillis), members, audit, log, now: opts.nowMillis ?? Date.now,
    model: opts.projectModel && !opts.agentPinnedOnly ? redaction.around(opts.projectModel) : undefined,
    allowed: id => runAccess.allowed(id),
  });
  // Telefonregister fürs iPhone (13.12.2026): Personen als CardDAV-Adressbuch, nur im Tailnet (carddav.ts)
  const carddav = new CardDav({ store: () => sync.store, ownerToken: opts.token, guard: router.guard });
  registerContactRoutes(router, carddav);
  // Kontakte-Abgleich mit dem Handy in beide Richtungen (14.12.2026): Personen ↔ Adressbuch des iCloud-Kontos (contacts-sync.ts)
  const contactsSync = opts.caldav === false ? undefined : new ContactsSync({
    ...(opts.mail === false ? {} : { gmail: mail }),
    store: () => sync.store, caldav, log, file: contactsFile(typeof opts.db === "string" ? opts.db : undefined),
    ...(opts.caldav && opts.caldav.fetch ? { fetch: opts.caldav.fetch } : {}),
  });
  if (contactsSync) { registerContactsSyncRoutes(router, contactsSync); contactsSync.start(); }
  if (opts.sandbox) registerSandboxRoutes(router, opts.sandbox, log);
  const transcribe = opts.whisper ? registerTranscribeRoutes(router, opts.whisper, log) : undefined;
  // Bilder im Abruf: läuft nur, wenn ein Modell übergeben wird (noch keines im Katalog).
  const images: ImageIndex = new ImageIndex({ store: sync.store, pages, assets, log, referenced: () => share.assets.referenced(), onText: (id) => brain.reindexPage(id), ...(opts.images ?? {}) });
  const brain: BrainIndex = new BrainIndex({ store: sync.store, pages, log, imageText: images.imageText, ...(opts.brain ?? {}) });
  registerBrainRoutes(router, brain);
  registerCalendarRoutes(router, { ...opts.calendar, shared });
  booking.api = registerBookingRoutes(router, {
    db, store: sync.store, shareURL: opts.shareURL, now: opts.nowMillis, audit, fromVisitor: fromNobody,
    providers: opts.caldav === false ? undefined : {
      // Auch Google Calendar zählt für freie Zeiten; ein Konto, das gerade nicht zu lesen ist, hält die Buchung an.
      accounts: () => caldav.listed().map((account) => account.id),
      async busy(from, to, zone) {
        if (caldav.accounts().some((account) => !caldav.credentials(account.id))) throw new Error("Calendar unavailable");
        const result = await caldav.events(from, to, zone, { strict: true });
        if (!result.calendars.length) throw new Error("No calendars available");
        return result.events;
      },
    },
  });
  registerFormRoutes(router, { db, store: sync.store, shareURL: opts.shareURL, now: opts.nowMillis, audit });
  registerOAuthRoutes(router);
  // MARK: Kalender mit Schreibrecht (CalDAV)
  if (opts.caldav !== false) registerCalDavRoutes(router, caldav);
  // MARK: Websuche und Seiten lesen für Chat und Deep Research (nach Odysseus)
  if (web) registerWebRoutes(router, web);
  registerPrivateActions(router, process.env.BASED_PRIVATE_ACTIONS_FILE);
  registerStations(router, process.env.BASED_STATIONS_FILE);
  registerAgentBrowser(router, agentBrowser, isOwner);
  // MARK: Ein Konto je Anbieter (Etappe 2): Mail und Kalender mit einer Anmeldung
  registerBeeper(router, isOwner, process.env.BASED_BEEPER_TOKEN_FILE);
  registerAccountRoutes(router, { ...(opts.mail === false ? {} : { mail }), ...(opts.caldav === false ? {} : { caldav }) });

  // MARK: Mail (docs/mail.md)
  if (opts.mail !== false) {
    registerMailRoutes(router, mail, contactsSync, opts.caldav !== false, mailImageLoader(opts.mail?.imageGet));
    registerMailTasks(router, mail, sync.store);
    // Routinen mit Auslöser „neue Mail“ (packages/brain/src/agents/routines.ts): je passender Routine ein wartender Lauf.
    mail.bindRoutines(new MailRoutines(mail.store.db, scheduler, log));
    mail.bindAgentAddress(new AgentAddress(mail, () => new AgentStore(sync.store), log, opts.mail?.now, opts.mail?.sentChecksMs));
    mail.bindContacts((seen) => { noteMailContacts(sync.store, seen); });
    mail.start();
    mail.agentAddress?.start();
  }
  // Das Modell lädt an einem Stück; bis dahin sucht `recall` nach Wörtern und Nachbarn, wie ohne Modell.
  const modelStart = setTimeout(() => { void brain.start(); void images.start(); }, MODEL_DELAY_MS);
  modelStart.unref();
  const disposeCoding = opts.coding && registerCodingRoutes(router, opts.coding, log, opts.codingLongPollMs, opts.codingHost, sync.store, run => {
    if (!runAccess.allowed(run)) return { refused: "This run can't start: the account that asked for it has no access any more." };
    if (!runAccess.untouched && !getRecord(sync.store, RUN_TYPE, run)) return { refused: "This run has not reached the server yet. Try again in a moment.", unknown: true };
    return { personal: runAccess.personal(run), computes: runAccess.computes(run) };
  });
  // Sprachnotizen bekommen Text und Titel am Server, auch ohne geöffnete App (ffmpeg + whisper.cpp).
  const voiceTranscripts = registerVoiceTranscripts({
    assets, unproven: (meeting, asset) => share.assets.unproven(keyOf("block", meeting), asset), transcribe, store: sync.store, db, log, background: !opts.agentPinnedOnly && opts.scheduleEvery !== false,
    ...(opts.voiceGraceMs !== undefined ? { graceMs: opts.voiceGraceMs } : {}),
  });
  // Womit der Server Läufe ausführt (Abo-Anmeldungen, API-Keys): Zustand für die Verbindungen-Seite, nie ein Schlüssel.
  const ideas = registerCaptureIdeas(router, {
    assets, transcribe, voice: voiceTranscripts,
    defaultPlan: async () => {
      const providers = await providerStatus();
      const model = resolveServerModel(providers);
      if (model.ready && model.source === "plan") return { ref: model.ref };
      if (providers.some(p => p.isDefault && p.kind === "key")) {
        const plan = providers.find(p => p.kind === "plan" && p.ready && (p.id === "claude" || p.id === "chatgpt"));
        if (plan) return { ref: plan.id + "/auto" };
        const hint = resolveServerModel(providers.filter(p => p.kind === "plan"));
        if (!hint.ready) return { fix: hint.fix };
      }
      return model.ready ? {} : { fix: model.fix };
    },
    db, store: sync.store, ledger, now: opts.nowMillis ?? Date.now, engine, background: !opts.agentPinnedOnly && opts.scheduleEvery !== false,
    onError: () => log.warning("Could not write the idea receipt. Check server storage and retry.") });
  const captureTriage = registerCaptureTriage(router, {
    ...(opts.cloudRoots ? { filing: { assets, source: opts.cloudRoots } } : {}),
    db, store: sync.store, model: opts.projectModel, ledger, imageText: images.imageText,
    now: opts.nowMillis ?? Date.now, interval: opts.agentPinnedOnly ? false : opts.scheduleEvery ?? 30_000,
  });
  github.register(router, opts.coding);
  router.add("DELETE", "/agents/v1/:agentID/memories/:id", ({ params }) => {
    const id = params.id!;
    const found = new AgentBrain(sync.store).memories().some(m => m.id === id && m.by === params.agentID);
    if (!found) return error("No such memory for this agent.", 404);
    if (sync.store.isReadOnly || !trashPages(sync.store, [id]).length) return error("Could not move the memory to Trash.", 409);
    return json({ id, trashed: true });
  });
  router.add("GET", "/agents/v1/background", () => json({
    enabled: !!scheduler.projects && opts.scheduleEvery !== false && !sync.store.isReadOnly,
    ...(scheduler.projects ? { model: scheduler.projects.model.label } : {}), github: github.status(),
  }));
  router.add("GET", "/agents/v1/providers", async () => {
    const providers = await providerStatus();
    return json({ executes: scheduler.executes || !!opts.agentPinnedOnly, calendarTriggers: scheduler.executes, providers, model: resolveServerModel(providers) });
  });
  // Zwei offene Geräte, ein Lauf: Wer zuerst fragt, führt ihn aus (docs/architecture/automation-reliability.md).
  const claims = new RunClaims((id) => getRecord<RunData>(sync.store, RUN_TYPE, id)?.data, opts.nowMillis, () => scheduler.executes || !!opts.agentPinnedOnly, db);
  // The app puts project, earlier results and conversation around the request itself and asks here what to leave out
  // (`/runs/reads`). An older app cannot: then the server looks at its own records.
  const showsOthers = async (run: string, mine: string | undefined) => !runAccess.untouched && !!requests.run(run)
    && runAccess.namesOthers(await surroundingsOf(requests, run, (opts.nowMillis ?? Date.now)()), mine);
  router.add("POST", "/agents/v1/runs/claim", async ({ body, caller }) => {
    const input = handle(() => ({ claim: parseJSON(body) as { run?: unknown; attempt?: unknown; limits?: unknown } | null }));
    if (!input || !("claim" in input)) return input;
    const { run, limits } = input.claim ?? {};
    const unseen = typeof run === "string" && limits !== true && await showsOthers(run, memberOf(members, caller)?.id);
    return handle(() => claimRun(input.claim, caller, unseen));
  });
  /** What a run may use that the app of the account `mine` runs. */
  const rightsOf = (run: string, mine: string | undefined) => {
    const others = runAccess.accounts(run).filter(account => account !== mine);
    return { personal: !others.length, computes: others.every(account => account === NOBODY) };
  };
  // What an app is about to give the model of this run. `tool`: what one of its tools returned; is text of others in it?
  // The answer says for each piece whether to leave it out.
  router.add("POST", "/agents/v1/runs/reads", ({ body, caller }) => handle(() => {
    const input = parseJSON(body) as { run?: unknown; pieces?: unknown; request?: unknown; tool?: { input?: unknown; output?: unknown } | null } | null, brief = briefFrom(input?.pieces), run = input?.run;
    if (typeof run === "string" && typeof input?.tool?.output === "string") {
      if (!runAccess.allowed(run)) return error("Run access revoked", 403);
      return json({ foreign: runAccess.readsOthers({ input: input.tool.input, output: input.tool.output }) });
    }
    if (typeof run !== "string" || !brief) return error("run and pieces are required", 400);
    if (!runAccess.allowed(run)) return error("Run access revoked", 403);
    if (input?.request === true) runAccess.noteBrief(run, brief);
    const withheld = input?.request === true ? [] : runAccess.withhold(run, brief), mine = memberOf(members, caller)?.id;
    return json({ withheld, ...rightsOf(run, mine) });
  }));
  const claimRun = (input: { run?: unknown; attempt?: unknown; limits?: unknown } | null, caller: Caller<unknown> | undefined, unseen: boolean) => {
    if (typeof input?.run === "string" && !runAccess.allowed(input.run)) return json({ granted: false });
    // The app can ask before its run has arrived here. Once other accounts take part, "not seen yet" is not "unlimited":
    // the app asks again, an older one with its next round. Alone, nothing changes.
    if (typeof input?.run === "string" && input.attempt !== RUN_NEW && !runAccess.untouched && !getRecord(sync.store, RUN_TYPE, input.run)) return json({ granted: false, unknown: true });
    // An app runs work with its own sign-in. It never lends that to a run another account asked for. Where another
    // account only wrote in the task or plan, the app leaves its personal connections out; an older app cannot.
    const mine = memberOf(members, caller)?.id, run = typeof input?.run === "string" ? input.run : undefined;
    const rights = run === undefined ? undefined : rightsOf(run, mine), limited = rights?.personal === false;
    if (run !== undefined && runAccess.askers(run).some(account => account !== mine)) return json({ granted: false });
    if (run !== undefined && input?.limits !== true && (limited || unseen)) {
      if (!scheduler.executes && requests.run(run)?.data.status === "queued" && requests.run(run)?.data.result !== APP_TOO_OLD) requests.updateRun(run, { result: APP_TOO_OLD });
      return json({ granted: false, reason: APP_TOO_OLD });
    }
    const answer = claims.claim(input);
    return json({ granted: answer === true, ...(answer === "uncertain" ? { uncertain: true } : {}), ...(limited ? rights : {}), ...(runAccess.untouched && !everShared.check() ? {} : { reads: true }) });
  };
  pictures.register(router, () => scheduler.executes && !opts.agentPinnedOnly && !sync.store.isReadOnly, async () => {
    const choice = resolveServerModel(await providerStatus());
    return choice.ready ? choice.ref : undefined;
  });
  if (models) registerModelStream(router, models);
  router.add("GET", "/agents/v1/usage", async () => json({ usage: opts.planUsage ? await opts.planUsage() : [] }));

  // MARK: Backups (BSD-274)
  const backups = opts.backupDir ? new Backups(opts.backupDir, sync.store, assets, log, opts.backupCreate ?? true) : undefined;
  // BSD-334: Ordner-Sync – nach Backups, damit ein Stand vor dem ersten Einmischen gesichert werden kann
  const folderSync = opts.folderSync
    ? new FolderSyncService({ ...opts.folderSync, store: sync.store, persistence: sync.persistence, assets, log, referencedAssets: () => share.assets.referenced(), assetsOf: (r) => assetHashesIn(r.data) })
    : undefined;
  if (folderSync) {
    folderSync.start();
    router.add("GET", "/folder-sync", async () => json({ dir: opts.folderSync!.dir, device: opts.folderSync!.device, lastRound: folderSync.lastRound ?? null, error: folderSync.lastError ?? null, state: folderSync.sync.state() }));
    router.add("POST", "/folder-sync", async () => { await folderSync.round(); return json({ lastRound: folderSync.lastRound ?? null, error: folderSync.lastError ?? null }); });
  }
  const backupStatus = new BackupStatus(db, { folder: !!backups, serviceDir: opts.backupStatusDir, now: opts.nowMillis, log });
  if (backups) {
    backups.onResult = backupStatus.folderResult;
    backups.start(opts.backupEvery, opts.backupDelay ?? (folderSync ? 0 : undefined));
    const nameOK = (n: string) => /^[0-9T-]+Z\.based\.jsonl$/.test(n);
    // BSD-449: fehlt der gewählte Ordner, sagt die Antwort das (reachable: false), statt mit 500 zu scheitern
    router.add("GET", "/backups", async () => {
      const reachable = await backups.reachable();
      const snapshots = reachable ? await backups.list().catch(() => []) : [];
      return json({ dir: backups.dir, reachable, last: backups.last, error: reachable ? backups.lastError : unreachableMessage(backups.dir), snapshots });
    });
    router.add("POST", "/backups", async () => (await backups.reachable()) ? json({ snapshot: (await backups.snapshot(true)) ?? null }, 201) : error(unreachableMessage(backups.dir), 409));
    router.add("GET", "/backups/:name/preview", async ({ params }) => nameOK(params.name!) ? json(await backups.preview(params.name!)) : error("not a backup", 400));
    router.add("POST", "/backups/:name/restore", async ({ params, body }) => {
      if (!nameOK(params.name!)) return error("not a backup", 400);
      // Ohne Inhalt wie bisher (ältere Apps). Mit `{id}` nur genau die Sicherung aus der Vorschau.
      let input: unknown = {};
      try { if (body.length) input = JSON.parse(body.toString("utf8")); } catch { return error("invalid JSON", 400); }
      if (!input || typeof input !== "object" || Array.isArray(input)) return error("invalid input", 400);
      const { id } = input as { id?: unknown };
      if (id !== undefined && (typeof id !== "string" || !id)) return error("id must be the id from the preview", 400);
      try { return json(await backups.restore(params.name!, id)); } catch (e) { if (e instanceof BackupChanged) return error(e.message, 409); throw e; }
    });
  }

  const revision = process.env.BASED_BUILD ?? "";
  router.add("GET", "/server/info", () => json({
    build: /^[a-zA-Z0-9._-]{1,64}$/.test(revision) ? revision : "unknown",
    protocol: sync.protocol,
    capabilities: { account: 1, agentPolicy: 1, members: 1, audit: 1, auditRetention: 1, backupStatus: 1, twoFactor: 1, twoFactorPolicy: 1, accountGiven: 1, runRedaction: 1, companySignIn: 1, pairing: 1, mcpTokens: 1, mcpOAuth: 1, effectLedger: 1, googleWorkspace: opts.mail !== false ? 1 : 0, sharedConnections: 1, agentMemoryVectors: !!rankFacts, mail: opts.mail !== false, caldav: opts.caldav !== false, web: opts.web !== false },
  }));
  // Verwalten (Geräte, Kopplung, MCP-Zugänge): Haupt-Token oder ein über das Konto angemeldetes Gerät.
  // Weitere Konten (members.ts): ein Admin verwaltet wie ein angemeldetes Gerät des Besitzers.
  const mainOnly = canManage(account, (device) => members.isAdminDevice(device));
  registerSharedAccounts(router, shared, sync.store, mainOnly, canManage(account),
    opts.mail === false ? undefined : () => mail.knownGoogleClient(), opts.mail === false ? undefined : opts.mail?.googleFetch);
  registerSecrets(router, shared.secrets, shared.vaults, canManage(account));
  registerPairing(router, devices, opts.nowMillis, mainOnly, (device, by) => members.adopt(by, device), audit);
  const second = secondFactorCheck(router, twoFactor, opts.nowMillis, (id) => audit.failedSignIn(id === OWNER_ACCOUNT ? account.state().login : members.get(id)?.login, "second_factor", id));
  const work = new PasswordWork();
  const throughCompany = (id: string) => { const i = company.of(id); return i !== undefined && i.issuer === company.config()?.issuer; };
  const otherAccounts = registerMembers(router, { work, members, account, devices, share, audit, manage: mainOnly, ...clock, second,
    enroll: enrollmentCheck(twoFactorPolicy, twoFactor),
    extra: (id) => {
      const c = company.of(id), m = members.get(id), on = twoFactor.enabled(id);
      const due = on || !m || throughCompany(id) ? undefined : twoFactorPolicy.deadline(m);
      return { twoFactor: on, companySignIn: c !== undefined, companyOnly: c?.only === true, ...(due === undefined ? {} : { twoFactorDue: due }) };
    },
    // Wer selbst geht, darf über die Firma wiederkommen; wer entfernt wurde, nur mit einer neuen Einladung.
    onCutOff: id => {
      const revoked = runAccess.revoke(id);
      audit.afterCommit(() => { scheduler.revokeRuns(revoked); threadOrders.recheck(); });
    },
    onRemoved: (id, bySelf) => { twoFactor.remove(id); if (bySelf) company.disconnect(id); else company.block(id); },
    onPasswordSet: (id) => company.hasPassword(id) });
  const { attempt, withPassword, signIn } = registerAccount(router, account, devices, work, opts.nowMillis, grants, otherAccounts, audit, second,
    () => { twoFactor.remove(OWNER_ACCOUNT); company.disconnect(OWNER_ACCOUNT); },
    () => { const had = company.of(OWNER_ACCOUNT) !== undefined; company.disconnect(OWNER_ACCOUNT); return had; });
  registerRunRedaction(router, redaction, audit);
  registerAgentPolicy(router, sync.agentPolicy, account, withPassword, audit);
  // Offene Sitzungen von Claude Code und Codex liefen noch mit den alten Regeln: beenden, die nächste startet mit den neuen.
  sync.agentPolicy.onChange.add(() => opts.coding?.closeAll());
  registerMcpOAuth(router, { account, grants, attempt, publicURL: opts.publicURL, audit, second, ...clock, documents: new ClientDocuments(opts.clientDocument, opts.nowMillis) });
  const ownAccount = {
    account, members, audit, isOwner: canManage(account), memberOf: (caller: Caller<unknown> | undefined) => memberOf(members, caller),
    ownerPassword: withPassword, memberPassword: otherAccounts.withPassword,
  };
  registerTwoFactor(router, { ...ownAccount, twoFactor, required: (m) => (twoFactorPolicy.required() ? { deadline: m && !throughCompany(m.id) ? twoFactorPolicy.deadline(m) : undefined } : undefined) });
  const mustEnroll = registerTwoFactorPolicy(router, { ...ownAccount, policy: twoFactorPolicy, twoFactor, log, throughCompany, ownerLogin: () => account.state().login, signOutMember: otherAccounts.signOutAll });
  const origins = opts.allowedOrigin === undefined ? [] : typeof opts.allowedOrigin === "string" ? [opts.allowedOrigin] : opts.allowedOrigin;
  const companyLogin = registerCompanyLogin(router, { ...ownAccount, company, share, publicURL: opts.publicURL, webURL: opts.webURL, origins, ...clock, signInOwner: signIn, signInMember: otherAccounts.signIn, signOutMember: otherAccounts.signOutAll });
  // Wer nur den Firmen-Login hat, bleibt höchstens `sessionDays` angemeldet; auch gleich nach dem Start prüfen.
  const signOutExpired = () => { companyLogin.sweep(); mustEnroll.sweep(); };
  signOutExpired();
  const companySweep = setInterval(signOutExpired, 60_000);
  companySweep.unref();
  router.guard.onLock = () => { audit.add("access_locked", { actor: SERVER_ACTOR }); };
  registerAudit(router, audit, mainOnly, opts.nowMillis);
  router.add("GET", "/audit/v1/notices", ({ caller }) => {
    const result = securityNotices(audit, {
      scope: workspaceID,
      manage: () => mainOnly(caller),
      // Frühere Einträge enthalten nur eine Adresse. Nach einer Neuzuweisung wäre die Zuordnung unklar.
      failedAccount: entry => entry.target?.id,
      rootRun: () => undefined,
      canReadRun: () => false,
    }, (opts.nowMillis ?? Date.now)());
    return { status: result.status === "forbidden" ? 403 : result.status === "unavailable" ? 503 : 200,
      json: result, headers: { "Cache-Control": "no-store" } };
  });
  const retention = new AuditRetention(db, audit, opts.nowMillis, log);
  registerAuditRetention(router, retention, { manage: mainOnly, owner: canManage(account), hasAccount: () => account.state().configured, withPassword });
  const stopRetention = retention.start();
  registerBackupStatus(router, backupStatus, mainOnly);
  registerCloudFolders(router, assets, opts.cloudRoots);

  // MARK: Eigene Geräte (BSD-315). Verwalten nur mit dem Haupt-Token oder einem angemeldeten Gerät, nicht mit einem
  // nur gekoppelten Gerät.
  router.add("GET", "/devices", ({ caller }) => {
    const signedIn = new Set(account.sessions());
    // Ein Admin sieht und widerruft nur die Geräte seines eigenen Kontos, nicht die des Besitzers oder anderer Admins.
    const mine = caller?.kind === "owner" ? members.byDevice(caller.device) : undefined;
    const all = devices.list().map((d) => ({ d, m: members.byDevice(d.id) })).filter(({ m }) => !mine || m?.id === mine.id);
    return json({ devices: all.map(({ d, m }) => (m ? { ...d, signedIn: true, member: m.login } : signedIn.has(d.id) ? { ...d, signedIn: true } : d)), current: caller?.kind === "owner" ? caller.device : undefined });
  });
  const catalog = () => mcpInventory(pages, assets, mcpExtra);
  const availability = async () => new Set(mcpInventory(pages, assets, await mcpTools()).map(c => c.name));
  const commandList = (names: unknown): names is string[] => {
    if (!Array.isArray(names)) return false;
    const known = new Set(catalog().map(c => c.name));
    return names.every(n => typeof n === "string" && known.has(n));
  };
  const mcpClient = (id: string, caller: Caller<unknown> | undefined) => {
    const admin = memberOf(members, caller);
    return (!admin || members.byDevice(id)?.id === admin.id) && devices.list().some(d => d.id === id && d.scope === "mcp");
  };
  router.add("GET", "/devices/mcp/commands", async ({ caller }) => {
    if (!mainOnly(caller)) return error("only the owner can list commands", 403);
    const available = await availability();
    return json({ commands: catalog().map(c => ({ ...c, available: available.has(c.name) })) });
  });
  router.add("GET", "/devices/mcp/:id/commands", async ({ caller, params }) => {
    if (!mainOnly(caller)) return error("only the owner can list commands", 403);
    if (!mcpClient(params.id!, caller)) return error("app not found", 404);
    const available = await availability();
    const names = devices.commands(params.id!);
    return json({ restricted: !!names, commands: catalog().map(c => ({ ...c, available: available.has(c.name), enabled: !names || names.has(c.name) })) });
  });
  router.add("POST", "/devices/mcp/:id/commands", ({ caller, params, body }) => {
    if (!mainOnly(caller)) return error("only the owner can set commands", 403);
    const id = params.id!;
    if (!mcpClient(id, caller)) return error("app not found", 404);
    let commands: unknown;
    try { commands = JSON.parse(body.toString("utf8"))?.commands; } catch { return error("invalid request", 400); }
    if (!commandList(commands)) return error("expected a list of known commands", 400);
    // Cancel outstanding approvals before replacing the rights, so a later expansion can't resurrect one.
    for (const request of ledger.revokeCommands(id, new Set(commands))) {
      const run = requests.run(request)?.data;
      if (run && isToolRequest(run) && (run.status === "needsYou" || run.status === "queued"))
        requests.updateRun(request, { status: "cancelled", result: "App permission revoked.", approval: null, resume: null });
    }
    audit.atomic(() => {
      devices.setCommands(id, commands);
      audit.add("app_commands_changed", { target: { kind: "app", id, label: devices.name(id) }, detail: { allowed: commands.length } });
    });
    return json({ ok: true });
  });
  // A separate endpoint prevents older servers from silently issuing an owner token.
  router.add("POST", "/devices/mcp", ({ caller, body }) => {
    if (!mainOnly(caller)) return error("only the owner can add apps", 403);
    let name: unknown, commands: unknown;
    try { ({ name, commands } = JSON.parse(body.toString("utf8"))); } catch { return error("invalid request", 400); }
    if (typeof name !== "string" || !name.trim()) return error("app name required", 400);
    if (commands !== undefined && !commandList(commands)) return error("expected a list of known commands", 400);
    const allowed = commands, r = audit.atomic(() => {
      const made = devices.add(name, "mcp");
      members.adopt(caller?.kind === "owner" ? caller.device : undefined, made.device.id);
      if (allowed !== undefined) devices.setCommands(made.device.id, allowed);
      audit.add("app_added", { target: { kind: "app", id: made.device.id, label: made.device.name }, detail: { allowed: allowed?.length } });
      return made;
    });
    log.info("MCP access granted", { device: r.device.id });
    return json(r, 201);
  });
  router.add("POST", "/devices", ({ caller, body }) => {
    if (!mainOnly(caller)) return error("devices can only be added with the main token", 403);
    let name = "";
    try { const v = JSON.parse(body.toString("utf8")) as { name?: unknown }; name = typeof v.name === "string" ? v.name : ""; } catch { /* leer */ }
    const r = audit.atomic(() => {
      const made = devices.add(name);
      members.adopt(caller?.kind === "owner" ? caller.device : undefined, made.device.id);
      audit.add("device_added", { target: { kind: "device", id: made.device.id, label: made.device.name } });
      return made;
    });
    log.info("device added", { device: r.device.id });
    return json({ device: r.device, token: r.token }, 201);
  });
  router.add("DELETE", "/devices/:id", ({ caller, params }) => {
    if (!mainOnly(caller)) return error("devices can only be removed with the main token", 403);
    const admin = caller?.kind === "owner" ? members.byDevice(caller.device) : undefined;
    if (admin && members.byDevice(params.id!)?.id !== admin.id) return error("Admins can only remove their own devices", 403);
    const who = audit.actor(), name = devices.name(params.id!), owner = members.byDevice(params.id!)?.login;
    const app = params.id!.startsWith("mcp-");
    const removed = audit.atomic(() => {
      if (!devices.remove(params.id!)) return false;
      account.forgetSession(params.id!);
      grants.forget(params.id!);
      audit.add(app ? "app_revoked" : "device_revoked", { actor: who, target: { kind: app ? "app" : "device", id: params.id, label: name }, detail: { member: owner } });
      return true;
    });
    if (!removed) return error("device not found", 404);
    log.info("access revoked", { device: params.id });
    return json({ ok: true });
  });

  // MARK: Sync v1 (abgeschaltet)
  // Kannte weder Löschstempel noch die Prüfungen von v2. Die Pfade bleiben, damit eine sehr alte App erfährt, was zu tun ist.
  const tooOld = () => error("This version of Based is too old to sync with this server. Update Based to keep syncing.", 426);
  router.add("GET", "/sync/pull", tooOld);
  router.add("POST", "/sync/push", tooOld);

  // MARK: MCP (Streamable HTTP, zustandslos: pro Anfrage ein Server + Transport, JSON-Antworten)
  // What a run creates over MCP belongs to the accounts behind it, as with `RunRights.limit` in the engine.
  const ownRun = ({ url, caller }: Pick<RouteContext, "url" | "caller">) => caller?.kind === "owner" && !caller.device ? url.searchParams.get("run") : null;
  const sessionRunOf = ({ url, caller }: Pick<RouteContext, "url" | "caller">) => caller?.kind === "owner" && !caller.device ? opts.coding?.runOf(url.searchParams.get("session") ?? "") : undefined;
  const forRunAccount = (handler: Route["handler"]): Route["handler"] => (ctx) => {
    const run = ownRun(ctx) ?? sessionRunOf(ctx)?.id, actor = run ? runAccess.actor(run, audit.actor(), SERVER_ACTOR) : undefined;
    return actor ? audit.within(() => actor, () => handler(ctx)) : handler(ctx);
  };
  router.add(
    "POST",
    "/mcp",
    forRunAccount(async ({ req, res, body, url, caller }) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(body.toString("utf8"));
      } catch {
        return json({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null }, 400);
      }
      // Verbindungen nur für Sitzungen, die dieser Server selbst startet: ein Lauf oder ein Chat des Besitzers.
      const run = ownRun({ url, caller });
      // Die Sitzung, die eine App für einen Lauf geöffnet hat.
      const bound = run ? undefined : sessionRunOf({ url, caller });
      if (bound && !runAccess.allowed(bound.id)) return error("Run access revoked", 403);
      if (run && !runAccess.allowed(run)) return error("Run access revoked", 403);
      const chat = caller?.kind === "owner" && !caller.device && url.searchParams.get("connections") === "chat";
      // Die Sitzung eines geschwärzten Laufs (run-redaction.ts): Die Zuordnung liegt hier, der Server tauscht selbst zurück.
      const masked = caller?.kind === "owner" && !caller.device ? redaction.ofSession(url.searchParams.get("session") ?? "") : undefined;
      // Hat die App geschwärzt, kennt nur sie die Zuordnung: dann lehnt der Server Aufrufe mit Platzhaltern ab.
      const session = !run && caller?.kind === "owner" && !caller.device ? url.searchParams.get("session") : null;
      const scope = run ? () => runScope(sync.store, run) : chat ? () => ({}) : undefined;
      // Eine CLI beginnt mit `initialize`; auf Werkzeuge verbundener Dienste wartet erst, wer sie auflistet oder ruft.
      const methods = (Array.isArray(parsed) ? parsed : [parsed]).map((m: { method?: unknown } | null) => m?.method);
      const needsTools = methods.some((m) => m === "tools/list" || m === "tools/call");
      const needsLinked = methods.includes("tools/list") || (needsTools && body.includes("mcp__"));
      const linkedTools = scope && !(run && !runAccess.personal(run)) ? connections.host(scope) : undefined;
      if (!needsLinked) linkedTools?.catch(() => undefined);
      const personal = caller && caller.kind !== "shared" && !members.byDevice(caller.device);
      const [own, linked, plan] = needsTools
        ? await Promise.all([personal ? mcpTools(scope !== undefined) : undefined, needsLinked ? linkedTools : undefined, scope?.() ? planTools(run, scope) : undefined]) : [];
      const hosts = [own, plan, linked].filter((h) => h !== undefined);
      const offered = hosts.length ? combineToolHosts(...hosts) : undefined;
      const extra = run && offered ? rights.limit(run, offered) : bound && offered ? rights.limit(bound.id, offered, bound.personal) : offered;
      const scoped = (name: string) => name.startsWith("mcp__") || plan?.specs.some((s) => s.name === name) === true;
      const device = caller?.kind === "shared" ? undefined : caller?.device;
      const app = device && devices.list().find((d) => d.id === device);
      if (device && !app) return error("Access revoked", 401);
      const access: McpServerOptions = {
        assets, toolList: mcpToolList(url.searchParams.get("tools")), extra,
        refuse: (name, asks, args, writes) => run && !runAccess.allowed(run) ? "Run access revoked" : (run ? runRules.lookOnly(run, asks || writes === true || changesDuringCheckIn(name)) : undefined) ?? (scope && scoped(name) ? scopeRefusal(sync.store, scope(), name, asks, args) : run ? runRules.refusal(run, name, asks, args) : undefined),
        ...(run ? { runID: run, askRoutine: () => runRules.askRoutine(run), onResult: (name: string, output: string, input: unknown) => runRules.note(run, name, output, input), within: (name: string, output: string) => runRules.pass(run, name, output) } : {}),
        ...(masked ? { redactor: masked } : session && opts.coding ? { placeholders: () => opts.coding!.placeholders(session) } : {}),
        commands: caller?.kind === "mcp" ? devices.commands(caller.device) : undefined,
        appActor: app ? { kind: "agent", name: app.name + " · " + app.id } : undefined,
        appName: app ? app.name : undefined,
        registerEffect: (id, name, input) => ledger.record(id, device, name, effectInput(name, input)),
      };
      // Fassung 2026-07-28 (mcp-modern.ts); alles andere geht den Weg der älteren Fassungen.
      const modern = modernRequest(req.headers, parsed);
      if (modern) {
        const origin = req.headers.origin;
        if (origin !== undefined && !origins.includes(origin)) return error("This origin is not allowed", 403);
        await answerModern(res, modern, () => ({
          info: { name: SERVER_NAME, version: SERVER_VERSION }, instructions: INSTRUCTIONS, toolsOnly: access.commands !== undefined,
          tools: mcpToolHandlers(pages, access, () => clientActor(modern.kind === "request" ? modern.client : undefined)),
          legacy: (method, params) => askMcpServer(createMcpServer(pages, access, new Set([method])), method, params),
        }));
        return undefined;
      }
      // Gewöhnliche Werkzeugaufrufe ohne den Umweg über das SDK (mcp-direct.ts); Rechte und Aufrufer wie unten.
      const direct = directRequest(req.headers, parsed);
      if (direct) {
        await answerDirect(res, direct, mcpToolHandlers(pages, access));
        return undefined;
      }
      const messages: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
      const server = createMcpServer(pages, access, new Set(messages.map((m) => String((m as { method?: unknown } | null)?.method ?? ""))));
      const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true }) // ohne sessionIdGenerator: zustandslos;
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, parsed);
      return undefined;
    }),
    { bodyLimit: LARGE_BODY_LIMIT },
  );
  const noSSE = () => ({ status: 405, json: { error: "SSE streaming is not supported; use POST /mcp (Streamable HTTP, JSON responses)." }, headers: { Allow: "POST" } });
  router.add("GET", "/mcp", noSSE);
  router.add("DELETE", "/mcp", noSSE);

  const makeServer = () => createServer(httpDefaults, (req, res) => {
    privateResponse(res);
    // CardDAV spricht eigene Methoden (PROPFIND, REPORT) und Basic-Anmeldung; das öffentliche Tor kennt diese Pfade nicht
    if (CardDav.handles(requestURL(req)?.pathname ?? "")) { carddav.handle(req, res).catch(() => { if (!res.headersSent) { res.writeHead(500); res.end(); } }); return; }
    void router.handle(req, res);
  });
  const server = makeServer();
  const extraServers: ReturnType<typeof makeServer>[] = [];
  // Long-Polls dauern bis 55 s; alles andere bricht nach requestTimeout ab.
  server.timeout = 0;
  // BSD-314: Terminal je Coding-Sitzung (WebSocket /coding/terminal/<id>), nur mit Coding-Agenten. Nicht für Admins (ownerOnlyRoute).
  const terminals = opts.coding ? new TerminalSockets(opts.coding, (t) => ownerToken(t) && !members.byDevice(devices.check(t)?.id), log, opts.ptySpawn, undefined, router.guard) : undefined;
  // Widerruf gilt sofort: offene Echtzeit- und Terminal-Verbindungen des Geräts enden, nicht erst beim nächsten Verbinden.
  devices.removed.add((id) => { members.forgetDevice(id); collab.recheck(); terminals?.recheck(); });
  account.onTokenRemote = () => { collab.recheck(); terminals?.recheck(); };
  collab.attach(server, terminals?.handle, origins);

  let gc: NodeJS.Timeout | undefined, firstGC: NodeJS.Timeout | undefined;
  const compact = () => {
    try {
      const n = sync.compactGradually();
      if (n > 0) log.info("compacted tombstones", { count: n });
    } catch (e) {
      log.warning("tombstone compaction failed", { error: e instanceof Error ? e.name : "unknown" });
    }
    try {
      const n = collab.forgetDeleted(TOMBSTONE_RETENTION_DAYS);
      if (n > 0) log.info("removed text of deleted pages", { count: n });
    } catch (e) {
      log.warning("collab clean-up failed", { error: e instanceof Error ? e.name : "unknown" });
    }
    try {
      const r = collectAssets();
      if (r.removed > 0 || r.partials > 0) log.info("collected unreferenced assets", { removed: r.removed, partials: r.partials, marked: r.marked });
    } catch (e) {
      log.warning("asset collection failed", { error: e instanceof Error ? e.name : "unknown" });
    }
  };
  if (opts.compactEvery !== false) {
    // Sieht alle Records durch (Verweise auf Dateien): nach den ersten Anfragen, nicht vor dem Lauschen.
    firstGC = setTimeout(compact, COMPACT_DELAY_MS);
    firstGC.unref();
    gc = setInterval(compact, opts.compactEvery ?? 3_600_000);
    gc.unref();
  }

  return {
    folderSync,
    sync,
    assets,
    collectAssets,
    pages,
    brain,
    mail,
    caldav, bookingTools, connections,
    images,
    share,
    scheduler,
    collab,
    router,
    server,
    log,
    listen(port, host = "0.0.0.0") {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          const addr = server.address();
          const p = typeof addr === "object" && addr ? addr.port : port;
          resolve({ port: p, url: `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${p}` });
        });
      });
    },
    listenPublic(port, host = "127.0.0.1") {
      // Kein Collab-WebSocket und kein Terminal: das Tor spricht nur HTTP für Teilen
      const gate = createServer(httpDefaults, (req, res) => {
        privateResponse(res);
        void router.handlePublic(req, res);
      });
      gate.timeout = 0;
      extraServers.push(gate);
      return new Promise((resolve, reject) => {
        gate.once("error", reject);
        gate.listen(port, host, () => {
          const addr = gate.address();
          resolve({ port: typeof addr === "object" && addr ? addr.port : port });
        });
      });
    },
    listenAlso(port, host) {
      const extra = makeServer();
      extra.timeout = 0;
      collab.attach(extra, terminals?.handle, origins);
      extraServers.push(extra);
      return new Promise((resolve, reject) => {
        extra.once("error", reject);
        extra.listen(port, host, () => {
          const addr = extra.address();
          resolve({ port: typeof addr === "object" && addr ? addr.port : port });
        });
      });
    },
    async close() {
      disposeCoding?.();
      clearInterval(companySweep);
      stopRetention();
      if (gc) clearInterval(gc);
      if (firstGC) clearTimeout(firstGC);
      // Zuerst: laufende Läufe übergeben, solange Datenbank und Agenten-Sitzungen noch offen sind.
      pictures.clear();
      await scheduler.stop();
      await agentBrowser.close().catch(() => undefined);
      // BSD-274: beim Beenden noch einmal sichern (nur bei Änderungen)
      if (backups) { backups.stop(); await backups.snapshot().catch(() => undefined); }
      if (folderSync) await folderSync.stop().catch(() => undefined);
      for (const x of extraServers) { x.close(); x.closeAllConnections(); }
      if (opts.sandbox) await opts.sandbox.stopAll();
      opts.coding?.closeAll();
      terminals?.close();
      sync.close(); // offene Long-Polls antworten sofort
      share.close();
      await threadOrders.stop();
      ideas.stop();
      voiceTranscripts.stop();
      captureTriage.stop();
      await captureTriage.filing?.settle();
      github.stop();
      contactsSync?.stop();
      unobserveRequests();
      unwatchApprovals();
      unwatchRuns();
      if (requestTimer) clearTimeout(requestTimer);
      for (const timer of elsewhere.values()) clearTimeout(timer);
      clearTimeout(modelStart);
      brain.close();
      connections.close();
      shared.close();
      await mail.close(); // offene Long-Polls antworten sofort, IMAP-Verbindungen schließen
      images.close();
      pages.dispose();
      await collab.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      db.close();
      collabDb.close();
      if (temporaryAssets) assets.destroy();
    },
  };
}
