// BSD-138: lokaler based-server und die Kommandozeile `based` aus der Desktop-App. Die separate Vorschau startet ihren eigenen Server. Der App
// liegt ein JavaScript-Bundle bei (Resource `based-server.cjs`). BSD-414: es läuft mit der mitgelieferten Node
// (Resource `node/bin/node`, siehe apps/desktop/scripts/fetch-node.mjs); fehlt sie (Entwickler-Build ohne Netz; seit
// BSD-452 ist sie universell für arm64 + x86_64), mit der Node des Nutzers (≥ 22), gefunden über die Login-Shell wie im Terminal.
// Die Hülle hat keine eigene Rust-Logik: das offizielle Shell-Plugin darf genau vier feste Aufrufe
// (capabilities/local-server.json):
//   based-node-bundled-probe  /bin/sh -c 'printf … "$BASED_NODE" && exec "$BASED_NODE" --version'   (BSD-414)
//   based-node-bundled-run    /bin/sh -c 'exec "$BASED_NODE" "$BASED_BUNDLE" desktop'          (BSD-414)
//   based-node-probe          /bin/zsh -ilc 'command -v node && node --version'
//   based-node-run            /bin/zsh -ilc 'exec node "$BASED_BUNDLE" desktop'   (was zu tun ist: BASED_ACTION)
// - Lokaler Server: nur 127.0.0.1, fester Port; Token von der App erzeugt, in ihrer verschlüsselten Ablage, an den
//   Prozess über die Umgebung (nie Kommandozeile). Er schreibt ~/.config/based/local.json (+ Token-Datei 0600) für
//   die CLI und endet mit der App (stdin zu).
// - Kommandozeile: ein kleiner Starter (Standard ~/.local/bin/based), der das Bundle mit dieser Node startet;
//   „Uninstall“ entfernt nur den eigenen Starter.
// Im Browser tut nichts davon etwas.
import { desktopPlaces, type DesktopChannel } from "@based/core";
import { DESKTOP_PREVIEW, isTauri } from "../desktop.js";
import { CHANNEL } from "../shell/beta.js";
import { secretVault } from "../shell/storage.js";
import { attachLocalServerTest } from "./localServerTestHook.js";

/**
 * BSD-455: Based Beta läuft neben Based Next – Port, Discovery-Datei, Backup- und iCloud-Ordner sowie der Befehl
 * hängen am Kanal (packages/core desktop-channel.ts). App-Daten und Token-Ablage trennt die eigene Bundle-ID.
 */
export const DESKTOP_CHANNEL: DesktopChannel = CHANNEL !== "dev" ? CHANNEL : DESKTOP_PREVIEW ? "preview" : "next";
export const PLACES = desktopPlaces(DESKTOP_CHANNEL);
export const LOCAL_SERVER_PORT = PLACES.port;
export const MIN_NODE_MAJOR = 22;
export const PROBE = { name: "based-node-probe", args: ["-ilc", "command -v node && node --version"] } as const;
export const RUN = { name: "based-node-run", args: ["-ilc", 'exec node "$BASED_BUNDLE" desktop'] } as const;
/** BSD-414: die mitgelieferte Node (Resource `node/bin/node`, Pfad in BASED_NODE) – vor der Login-Shell. */
export const BUNDLED_PROBE = { name: "based-node-bundled-probe", args: ["-c", `printf '%s\\n' "$BASED_NODE" && exec "$BASED_NODE" --version`] } as const;
export const BUNDLED_RUN = { name: "based-node-bundled-run", args: ["-c", 'exec "$BASED_NODE" "$BASED_BUNDLE" desktop'] } as const;
export const BUNDLED_NODE_RESOURCE = "node/bin/node";
/** BSD-231: whisper.cpp für die Transkription der Meeting-Notizen (Resource `whisper/`). */
export const BUNDLED_WHISPER_RESOURCE = "whisper/whisper-cli";

/**
 * BSD-414: Welche Node? Die mitgelieferte, wenn sie läuft (≥ 22); sonst die aus der Login-Shell. BSD-452: Die
 * mitgelieferte ist universell (arm64 + x86_64), macOS wählt die Slice selbst. Der Rückfall auf die Node des Nutzers
 * sagt es in der Meldung (die Einstellungen zeigen sie dann an).
 */
export function chooseNode(bundled: NodeInfo | undefined, shell: () => Promise<NodeInfo>): Promise<NodeInfo> {
  if (bundled?.ok) return Promise.resolve({ ...bundled, bundled: true, message: `Node.js ${bundled.version} (built in)` });
  return shell().then((info) => (info.ok ? { ...info, message: `${info.message} — the Node.js built into Based didn't start, so Based uses the one installed on this Mac.` } : info));
}
const SETTINGS_KEY = "based.localServer";
const TOKEN_SECRET = "local-server-token";

export type LocalServerStatus = "off" | "starting" | "running" | "stopping" | "failed" | "unavailable";

/** So lange darf ein Prozess zum Beenden brauchen; danach steht in den Einstellungen, dass er vielleicht noch läuft. */
const STOP_MS = 10_000;
const STILL_RUNNING = "The local server hasn't confirmed that it stopped. Quit Based to make sure it ends.";
/** `true`, sobald `p` fertig ist (auch mit Fehler); `false` nach `ms`. */
function within(p: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p.then(() => true, () => true), new Promise<boolean>((r) => { timer = setTimeout(() => r(false), ms); })])
    .finally(() => clearTimeout(timer));
}

export interface NodeInfo { ok: boolean; path: string | undefined; version: string | undefined; message: string; /** BSD-414: die mit der App gelieferte Node */ bundled?: boolean }
export interface CliState { installed: boolean; target: string | undefined; message: string | undefined; busy: boolean }

export interface CloudFolder { provider: "icloud" | "google" | "kdrive" | "other"; path: string; approval?: string; backgroundAgents?: string[] }
export interface LocalServerState {
  /** Selbst gewählter Ort des Befehls `based`. */
  cliTarget: string | undefined;
  cloudFolders: CloudFolder[];
  status: LocalServerStatus;
  enabled: boolean;
  url: string | undefined;
  error: string | undefined;
  /** Letzte Zeilen von stderr (Diagnose, ohne Token). */
  log: string[];
  node: NodeInfo | undefined;
  cli: CliState;
  /** BSD-315: auch im eigenen Tailnet erreichbar (Tailscale), Einstellung. */
  tailnet: boolean;
  /** Adressen im Tailnet, wenn der Server dort lauscht (leer: kein Tailscale gefunden). */
  tailnetUrls: string[] | undefined;
  /** BSD-334: über iCloud Drive mit anderen Macs abgleichen (der lokale Server liest/schreibt den Ordner). */
  icloud: boolean;
  /** BSD-334: Kennung dieses Macs im Sync-Ordner (einmal erzeugt, bleibt). */
  icloudDevice: string | undefined;
  /** BSD-449: selbst gewählter Backup-Ordner (absolut); ohne: ~/Documents/<Kanal-Ordner>. */
  backupDir: string | undefined;
  /** Die letzte Änderung ließ sich nicht speichern: sie gilt nur, bis Based beendet wird. */
  unsaved?: boolean;
}

/** BSD-334: Standard-Ordner in iCloud Drive (macOS); BSD-455: Based Beta nimmt „Based Beta“. */
export const icloudFolder = (channel: DesktopChannel = DESKTOP_CHANNEL) => `Library/Mobile Documents/com~apple~CloudDocs/${desktopPlaces(channel).icloudFolder}`;
export const ICLOUD_FOLDER = icloudFolder();

/** BSD-334: Umgebung für den lokalen Server, wenn iCloud-Sync an ist (Ordner unter dem Home, Gerätekennung). */
export function folderSyncEnv(home: string, on: boolean, device: string | undefined, channel: DesktopChannel = DESKTOP_CHANNEL): Record<string, string> {
  if (!on || !device || !/^[A-Za-z0-9_-]{1,64}$/.test(device)) return {};
  return { BASED_FOLDER_SYNC: `${home.replace(/\/+$/, "")}/${icloudFolder(channel)}`, BASED_FOLDER_DEVICE: device };
}

/** BSD-231: Umgebung für das mitgelieferte whisper-cli (nur ein absoluter Pfad zählt). */
export function whisperEnv(path: string | undefined): Record<string, string> {
  return path && path.startsWith("/") ? { BASED_WHISPER_BUNDLED: path } : {};
}

/**
 * BSD-455: Umgebung des lokalen Servers, die am Kanal hängt (Port, Besitzer, Backup-Ordner, Kanal für
 * Discovery-Datei und Starter). Rein – getestet für beide Kanäle.
 */
export function channelServerEnv(documents: string, channel: DesktopChannel = DESKTOP_CHANNEL): Record<string, string> {
  const p = desktopPlaces(channel);
  return {
    BASED_PORT: String(p.port), BASED_LOCAL_OWNER: p.appName, BASED_CHANNEL: channel,
    BASED_BACKUP_DIR: `${documents.replace(/\/+$/, "")}/${p.backupFolder}`,
  };
}

export { pairingLink, parsePairingLink } from "../shell/pairing.js";

/** Ausgabe von `command -v node && node --version` deuten. */
export function parseNodeProbe(stdout: string, code: number | null): NodeInfo {
  const lines = stdout.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  const path = lines.find((l) => l.startsWith("/"));
  const version = lines.find((l) => /^v\d+\.\d+/.test(l));
  const fix = "Install Node.js 22 or newer (for example with “brew install node” or from nodejs.org), then try again.";
  if (code !== 0 || !path || !version) return { ok: false, path, version, message: `Node.js wasn't found in your login shell. ${fix}` };
  const major = Number(/^v(\d+)/.exec(version)![1]);
  if (major < MIN_NODE_MAJOR) return { ok: false, path, version, message: `Node.js ${version} is too old. ${fix}` };
  return { ok: true, path, version, message: `Node.js ${version} (${path})` };
}

/** `BASED_RESULT {…}` aus der Ausgabe einer Aktion. */
export function parseResult(stdout: string): { ok: boolean; message?: string; target?: string; installed?: boolean; inPath?: boolean } | undefined {
  const m = /BASED_RESULT (\{.*\})/.exec(stdout);
  if (!m) return undefined;
  try {
    return JSON.parse(m[1]!) as ReturnType<typeof parseResult>;
  } catch {
    return undefined;
  }
}

/** `BASED_LOCAL_READY {"url":…,"pid":…,"tailnet":[…]}` → Adresse (nur Loopback) und Tailnet-Adressen (BSD-315). */
export function parseReady(line: string): { url: string; pid: number; tailnet?: string[] } | undefined {
  const m = /^BASED_LOCAL_READY (\{.*\})\s*$/.exec(line.trim());
  if (!m) return undefined;
  try {
    const v = JSON.parse(m[1]!) as { url?: unknown; pid?: unknown; tailnet?: unknown };
    if (typeof v.url !== "string" || !/^http:\/\/127\.0\.0\.1:\d+$/.test(v.url)) return undefined;
    // nur Tailscale-Adressen (100.64.0.0/10, fd7a:115c:a1e0::/48) übernehmen
    const tailnet = Array.isArray(v.tailnet) ? v.tailnet.filter((u): u is string => typeof u === "string" && /^http:\/\/(100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|\[fd7a:115c:a1e0:[0-9a-f:]*\]):\d+$/i.test(u)) : undefined;
    return { url: v.url, pid: typeof v.pid === "number" ? v.pid : 0, ...(tailnet ? { tailnet } : {}) };
  } catch {
    return undefined;
  }
}

/** BSD-424: `BASED_LOCAL_FAILED {"message":…}` – der Server konnte nicht starten (Ursache in einer Zeile). */
export function parseFailed(line: string): string | undefined {
  const m = /^BASED_LOCAL_FAILED (\{.*\})\s*$/.exec(line.trim());
  if (!m) return undefined;
  try {
    const v = JSON.parse(m[1]!) as { message?: unknown };
    return typeof v.message === "string" && v.message !== "" ? v.message : undefined;
  } catch {
    return undefined;
  }
}

/**
 * BSD-424: die aussagekräftigste Zeile aus stderr. Bei einem Absturz druckt Node den Stacktrace und zuletzt
 * „Node.js v26.13.0“ – das stand als Fehler in den Einstellungen und sah aus wie ein Problem mit der Node-Version.
 * Gesucht wird von hinten die letzte Zeile, die kein Stack-Rahmen, keine Versionszeile und kein Objektrest ist.
 */
export function failureLine(log: readonly string[]): string {
  const lines = log.flatMap((l) => l.split("\n")).map((l) => l.trim()).filter(Boolean);
  const noise = (l: string) => /^Node\.js v\d/.test(l) || /^at\s/.test(l) || /^[{}[\]]$/.test(l) || /^\w+:\s.*,$/.test(l) || /^\^+$/.test(l) || /^node:/.test(l) || /^\(Use `node --trace/.test(l);
  const error = [...lines].reverse().find((l) => /^(\w*Error|based-server:)/.test(l));
  return error ?? [...lines].reverse().find((l) => !noise(l)) ?? "";
}

/** Eigenen Server aktualisieren: apps/desktop/sidecar/server-update, hier aufgerufen von desktop/serverUpdate.ts. */
export type ServerUpdateAction = "server-update-check" | "server-update-start" | "server-update-status";

/** Umgebung für einen Aufruf des Bundles (BASED_* und der Cache von Node; PATH usw. liefert die Login-Shell). */
export function actionEnv(bundle: string, action: "local" | "install-cli" | "uninstall-cli" | "cli-status" | ServerUpdateAction, extra: Record<string, string> = {}, channel: DesktopChannel = DESKTOP_CHANNEL): Record<string, string> {
  return { BASED_BUNDLE: bundle, BASED_ACTION: action, BASED_CHANNEL: channel, ...extra };
}

/** Zufälliger Token (32 Byte, base64url). */
export function newToken(random: (a: Uint8Array) => Uint8Array = (a) => crypto.getRandomValues(a)): string {
  const bytes = random(new Uint8Array(32));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

interface Child {
  kill(): Promise<void>;
  /** Erfüllt, wenn die Hülle das Ende des Prozesses gemeldet hat. `kill` allein ist nur der Auftrag dazu. */
  closed: Promise<void>;
  stopping: boolean;
}

function readSettings(): { cloudFolders: CloudFolder[]; enabled: boolean; tailnet: boolean; icloud: boolean; icloudDevice: string | undefined; backupDir: string | undefined; cliTarget: string | undefined } {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(SETTINGS_KEY) ?? "{}") as { cloudFolders?: unknown; enabled?: unknown; tailnet?: unknown; icloud?: unknown; icloudDevice?: unknown; backupDir?: unknown; cliTarget?: unknown };
    const cloudFolders = Array.isArray(v.cloudFolders) ? v.cloudFolders.filter((item) =>
      item && ["icloud", "google", "kdrive", "other"].includes(item.provider) && typeof item.path === "string" && item.path.startsWith("/")
    ).slice(0, 24) as CloudFolder[] : [];
    return { cloudFolders, enabled: v.enabled === true || (v.enabled === undefined && DESKTOP_PREVIEW && isTauri()), tailnet: v.tailnet === true, icloud: v.icloud === true, icloudDevice: typeof v.icloudDevice === "string" ? v.icloudDevice : undefined,
      backupDir: typeof v.backupDir === "string" && /^\/+[^/]/.test(v.backupDir) ? v.backupDir : undefined,
      cliTarget: typeof v.cliTarget === "string" && v.cliTarget ? v.cliTarget : undefined };
  } catch {
    return { cloudFolders: [], enabled: false, tailnet: false, icloud: false, icloudDevice: undefined, backupDir: undefined, cliTarget: undefined };
  }
}

/**
 * BSD-449: Backup-Umgebung – gewählter Ordner (nie vom Server angelegt: fehlt er, meldet die App das, statt still
 * auf die interne Platte auszuweichen) oder der Standardordner des Kanals unter ~/Documents.
 */
export function backupEnv(documents: string, chosen: string | undefined, channel: DesktopChannel = DESKTOP_CHANNEL): Record<string, string> {
  // Leerzeichen gehören zum Namen: „Archiv“ und „Archiv “ sind zwei Ordner.
  const dir = chosen?.replace(/\/+$/, "");
  if (dir && dir.startsWith("/")) return { BASED_BACKUP_DIR: dir, BASED_BACKUP_CREATE: "0" };
  return { BASED_BACKUP_DIR: channelServerEnv(documents, channel).BASED_BACKUP_DIR! };
}

/** Der lokale Server hat geantwortet, aber nicht vollständig: ob er den Auftrag ausgeführt hat, ist offen. */
export class UnclearAnswer extends Error {
  constructor() { super("The local server's answer was incomplete. Try again."); }
}
const counted = (p: { added: number; changed: number; removed: number } | undefined): boolean =>
  [p?.added, p?.changed, p?.removed].every((n) => typeof n === "number");

class LocalServer {
  private state: LocalServerState = {
    status: isTauri() ? "off" : "unavailable", ...readSettings(), tailnetUrls: undefined, url: undefined, error: undefined, log: [], node: undefined,
    cli: { installed: false, target: undefined, message: undefined, busy: false },
  };
  private listeners = new Set<() => void>();
  /** Gestartete Prozesse, deren Ende noch nicht gemeldet ist (im Normalfall höchstens einer). */
  private children = new Set<Child>();
  /** Der Start, der gerade gilt. */
  private starting: Promise<void> | undefined;
  /** Der letzte begonnene Start, auch ein überholter: Starts und Stopps laufen nacheinander. */
  private lastStart: Promise<void> = Promise.resolve();
  /** Zählt bei jedem Start und Stopp hoch. Nur der jüngste Auftrag gilt; ein überholter startet nichts mehr. */
  private generation = 0;

  getState = (): LocalServerState => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  private set(patch: Partial<LocalServerState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }
  private setCli(patch: Partial<CliState>) { this.set({ cli: { ...this.state.cli, ...patch } }); }

  private tokenOverride: string | undefined;
  /** Siehe `__basedLocalServerTest` (nur E2E). */
  testPatch(patch: Partial<LocalServerState> & { token?: string }) {
    const { token, ...rest } = patch;
    // Das Token aus der Ablage gehört zum eigenen Server, nie zu einer vorgegebenen Adresse.
    this.tokenOverride = token ?? this.tokenOverride ?? newToken();
    this.set(rest);
  }

  /** Token aus der verschlüsselten Ablage (beim ersten Mal erzeugt). */
  async token(): Promise<string> {
    if (this.tokenOverride) return this.tokenOverride;
    const store = secretVault();
    const t = await store.getSecret(TOKEN_SECRET);
    if (t) return t;
    const fresh = newToken();
    await store.setSecret(TOKEN_SECRET, fresh);
    return fresh;
  }

  private async bundle(): Promise<string> {
    const { resolveResource } = await import("@tauri-apps/api/path");
    return resolveResource("based-server.cjs");
  }

  /** BSD-231: Pfad des mitgelieferten whisper-cli (build-whisper.mjs); ob es dort liegt, prüft der Server. */
  private async bundledWhisper(): Promise<string | undefined> {
    const { resolveResource } = await import("@tauri-apps/api/path");
    return resolveResource(BUNDLED_WHISPER_RESOURCE).catch(() => undefined);
  }

  /** BSD-414: Pfad der mitgelieferten Node (fehlt sie im Bundle, scheitert die Probe und die Login-Shell gilt). */
  private async bundledNode(): Promise<string> {
    const { resolveResource } = await import("@tauri-apps/api/path");
    return resolveResource(BUNDLED_NODE_RESOURCE);
  }

  /** Mitgelieferte Node (BSD-414), sonst Node über die Login-Shell suchen (nichts wird installiert oder geladen). */
  async probeNode(): Promise<NodeInfo | undefined> {
    if (!isTauri()) return undefined;
    try {
      const { Command } = await import("@tauri-apps/plugin-shell");
      const bundled = await this.bundledNode()
        .then((node) => Command.create(BUNDLED_PROBE.name, [...BUNDLED_PROBE.args], { env: { BASED_NODE: node } }).execute())
        .then((r) => parseNodeProbe(r.stdout, r.code), () => undefined);
      const info = await chooseNode(bundled, async () => {
        const r = await Command.create(PROBE.name, [...PROBE.args]).execute();
        return parseNodeProbe(r.stdout, r.code);
      });
      this.set({ node: info });
      return info;
    } catch (e) {
      const info: NodeInfo = { ok: false, path: undefined, version: undefined, message: `Couldn't look for Node.js: ${e instanceof Error ? e.message : String(e)}` };
      this.set({ node: info });
      return info;
    }
  }

  private async action(action: "install-cli" | "uninstall-cli" | "cli-status" | ServerUpdateAction, extra: Record<string, string> = {}) {
    const { Command } = await import("@tauri-apps/plugin-shell");
    const run = await this.runner();
    const r = await Command.create(run.name, [...run.args], { env: { ...actionEnv(await this.bundle(), action, extra), ...run.env } }).execute();
    return parseResult(r.stdout) ?? { ok: false, message: (r.stderr.trim().split("\n").at(-1) ?? "") || `exit ${r.code ?? "?"}` };
  }

  /** BSD-414: Aufruf mit der mitgelieferten Node, falls die Probe sie gefunden hat; sonst über die Login-Shell. */
  private async runner(): Promise<{ name: string; args: readonly string[]; env: Record<string, string> }> {
    const node = this.state.node;
    if (node?.bundled && node.path) return { ...BUNDLED_RUN, env: { BASED_NODE: node.path } };
    return { ...RUN, env: {} };
  }

  /** `undefined`: keine Mac-App oder keine Node. */
  async serverUpdate(action: ServerUpdateAction, extra: Record<string, string> = {}): Promise<unknown> {
    if (!isTauri()) return undefined;
    const node = this.state.node ?? (await this.probeNode());
    return node?.ok ? this.action(action, extra) : undefined;
  }

  /** Ist `based` installiert (am Standardort bzw. `target`)? */
  async cliStatus(target: string | undefined = this.state.cliTarget): Promise<void> {
    if (!isTauri()) return;
    const node = this.state.node ?? (await this.probeNode());
    if (!node?.ok) return;
    const r = await this.action("cli-status", target ? { BASED_TARGET: target } : {}).catch(() => undefined);
    if (r) this.setCli({ installed: r.installed === true, target: r.target });
  }

  async installCli(target?: string): Promise<void> {
    this.setCli({ busy: true, message: undefined });
    try {
      const node = await this.probeNode();
      if (!node?.ok) { this.setCli({ message: node?.message }); return; }
      const r = await this.action("install-cli", target ? { BASED_TARGET: target } : {});
      this.setCli({ installed: r.ok || this.state.cli.installed, target: r.target ?? target, message: r.message });
      // Nur ein selbst gewählter Ort muss gemerkt werden: am Standardort sieht die Hülle von allein nach.
      if (r.ok) this.save({ cliTarget: target ? r.target ?? target : undefined });
    } catch (e) {
      this.setCli({ message: e instanceof Error ? e.message : String(e) });
    } finally {
      this.setCli({ busy: false });
    }
  }

  async uninstallCli(target?: string): Promise<void> {
    this.setCli({ busy: true, message: undefined });
    try {
      const r = await this.action("uninstall-cli", target ? { BASED_TARGET: target } : {});
      this.setCli({ installed: r.ok ? false : this.state.cli.installed, message: r.message });
      if (r.ok) this.save({ cliTarget: undefined });
    } catch (e) {
      this.setCli({ message: e instanceof Error ? e.message : String(e) });
    } finally {
      this.setCli({ busy: false });
    }
  }

  private save(patch: { cloudFolders?: CloudFolder[]; enabled?: boolean; tailnet?: boolean; icloud?: boolean; icloudDevice?: string; backupDir?: string | undefined; cliTarget?: string | undefined }) {
    try {
      globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify({
        cloudFolders: patch.cloudFolders ?? this.state.cloudFolders,
        enabled: patch.enabled ?? this.state.enabled, tailnet: patch.tailnet ?? this.state.tailnet,
        icloud: patch.icloud ?? this.state.icloud, icloudDevice: patch.icloudDevice ?? this.state.icloudDevice,
        backupDir: "backupDir" in patch ? patch.backupDir : this.state.backupDir,
        cliTarget: "cliTarget" in patch ? patch.cliTarget : this.state.cliTarget,
      }));
      this.set({ ...patch, unsaved: false });
    } catch {
      // Gilt für diese Sitzung; die Einstellungen sagen, dass es nach dem Neustart wieder anders ist.
      this.set({ ...patch, unsaved: true });
    }
  }

  /** Läuft er oder startet er gerade? Einer, der beendet wird, zählt nicht mehr. */
  private live(): boolean {
    return !!this.starting || [...this.children].some((c) => !c.stopping);
  }

  /** Neue Einstellungen gelten erst nach einem Neustart. Ein aus- oder abgeschalteter Server bleibt aus. */
  private async restart(): Promise<void> {
    if (this.live()) await this.launch();
  }

  /** BSD-315: im Tailnet erreichbar (Neustart des laufenden Servers). */
  async setTailnet(on: boolean): Promise<void> {
    this.save({ tailnet: on });
    if (on && isTauri() && !this.live()) await this.setEnabled(true);
    else await this.restart();
  }

  /** BSD-334: iCloud-Sync an/aus (Neustart des laufenden Servers); die Gerätekennung entsteht beim ersten Einschalten. */
  async setICloud(on: boolean): Promise<void> {
    const device = this.state.icloudDevice ?? "mac-" + [...globalThis.crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("");
    this.save({ icloud: on, icloudDevice: device });
    await this.restart();
  }

  /** BSD-449: Backup-Ordner wählen (`undefined` = Standardordner); der laufende Server startet damit neu. */
  async setBackupDir(dir: string | undefined): Promise<void> {
    // Vorher ablehnen: der Server fiele sonst still auf den Standardordner zurück.
    if (dir !== undefined && !/^\/+[^/]/.test(dir)) throw new Error("Choose a folder inside a drive, not the whole drive. Nothing was changed.");
    this.save({ backupDir: dir?.replace(/\/+$/, "") });
    await this.restart();
  }

  /** BSD-449: Ordnerdialog (Tauri); `undefined` = abgebrochen oder nicht in der Hülle. */
  async pickBackupDir(): Promise<string | undefined> {
    if (!isTauri()) return undefined;
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false, title: "Choose a folder for backups", ...(this.state.backupDir ? { defaultPath: this.state.backupDir } : {}) });
    return typeof picked === "string" ? picked : undefined;
  }

  /** BSD-334: Stand des Ordner-Syncs im lokalen Server. */
  folderSync() { return this.call<{ dir: string; device: string; lastRound: number | null; error: string | null }>("GET", "/folder-sync", (v) => "lastRound" in v); }

  /** Wirft, wenn die Liste nicht zu lesen ist: eine leere hieße „kein Gerät hat Zugang“. */
  async devices(): Promise<{ id: string; name: string; createdAt: number; lastSeenAt?: number }[]> {
    return (await this.call<{ devices: { id: string; name: string; createdAt: number; lastSeenAt?: number }[] }>("GET", "/devices", (v) => Array.isArray(v.devices))).devices;
  }

  /** BSD-274: Backups des lokalen Servers. */
  private async call<T>(method: "GET" | "POST", route: string, whole: (v: Partial<T>) => boolean, body?: object): Promise<T> {
    if (!this.state.url) throw new Error("The local server isn't running.");
    const r = await fetch(`${this.state.url}${route}`, { method, headers: { Authorization: `Bearer ${await this.token()}`, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
      .catch((e: unknown) => { throw method === "POST" ? new UnclearAnswer() : e; });
    const v = (await r.json().catch(() => undefined)) as (T & { error?: string }) | undefined;
    if (!r.ok) throw new Error(v?.error ?? `The local server answered ${r.status}.`);
    // Eine abgebrochene Antwort ist kein Ergebnis: weder „erledigt“ noch „nichts zu tun“.
    if (!v || typeof v !== "object" || !whole(v)) throw new UnclearAnswer();
    return v;
  }
  backups() { return this.call<{ dir: string; reachable?: boolean; last?: { at: number; name: string }; error?: string; snapshots: { name: string; at: number }[] }>("GET", "/backups", (v) => typeof v.dir === "string" && Array.isArray(v.snapshots)); }
  backupNow() { return this.call<{ snapshot: { name: string; at: number } | null }>("POST", "/backups", (v) => v.snapshot === null || typeof v.snapshot?.name === "string"); }
  /** `id` nennt der Server seit 26.12.2026: `backupRestore` spielt damit nur genau diese Sicherung ein. */
  backupPreview(name: string) { return this.call<{ id?: string; pages: { added: number; changed: number; removed: number }; damaged?: { readable: number; expected: number; skipped: number } }>("GET", `/backups/${encodeURIComponent(name)}/preview`, (v) => counted(v.pages)); }
  backupRestore(name: string, id?: string) { return this.call<{ before?: string; pages: { added: number; changed: number; removed: number }; missing?: string[] }>("POST", `/backups/${encodeURIComponent(name)}/restore`, (v) => counted(v.pages), id ? { id } : undefined); }

  /** Wirft, wenn der Server das Gerät nicht entfernt hat. Ein unbekanntes Gerät (404) ist schon weg. */
  async removeDevice(id: string): Promise<void> {
    if (!this.state.url) throw new Error("The local server isn't running.");
    const r = await fetch(`${this.state.url}/devices/${encodeURIComponent(id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${await this.token()}` } });
    if (!r.ok && r.status !== 404) throw new Error(`The local server answered ${r.status}.`);
  }

  availableCloudFolders() {
    return this.call<{ roots: { id: string; name: string; provider: CloudFolder["provider"] }[] }>("GET", "/cloud/v1/roots", (v) => Array.isArray(v.roots));
  }

  async setCloudFolders(cloudFolders: CloudFolder[]): Promise<void> {
    if (!isTauri()) return;
    const enabled = this.state.enabled || cloudFolders.length > this.state.cloudFolders.length;
    this.save({ cloudFolders, enabled });
    if (enabled) await this.launch();
    else await this.stop();
  }

  async setEnabled(on: boolean): Promise<void> {
    this.save({ enabled: on });
    if (on) await this.start();
    else await this.stop();
  }

  /** Beim Start der App: läuft nur, wenn eingeschaltet. */
  async autostart(): Promise<void> {
    if (this.state.enabled) await this.start().catch(() => undefined);
  }

  start(): Promise<void> {
    if (!isTauri()) return Promise.resolve();
    if (this.live()) return this.starting ?? Promise.resolve();
    return this.launch();
  }

  /** Startet den Server; ein laufender wird vorher beendet. */
  private launch(): Promise<void> {
    const generation = ++this.generation;
    const before = this.lastStart;
    const run = Promise.resolve().then(async () => {
      await within(before, STOP_MS);
      // Meldet der alte sein Ende nicht, startet der neue trotzdem: Er löst einen eigenen Vorgänger am Port selbst ab.
      await this.endChildren();
      if (generation === this.generation) await this.spawn(generation);
    }).finally(() => {
      if (generation === this.generation) this.starting = undefined;
    });
    this.starting = run;
    this.lastStart = run;
    this.set({ status: "starting", error: undefined, url: undefined, tailnetUrls: undefined, log: [] });
    return run;
  }

  /** Prozesse beenden; `true`, wenn die Hülle jedes Ende gemeldet hat. */
  private async endChildren(children: Iterable<Child> = this.children): Promise<boolean> {
    const ended = await Promise.all([...children].map((c) => {
      c.stopping = true;
      void c.kill().catch(() => undefined);
      return within(c.closed, STOP_MS);
    }));
    return ended.every(Boolean);
  }

  private async spawn(generation: number): Promise<void> {
    const active = () => this.generation === generation;
    try {
      const [{ Command }, path] = await Promise.all([import("@tauri-apps/plugin-shell"), import("@tauri-apps/api/path")]);
      // Node prüfen (ein eigener Prozess) und nebenher Orte und Token holen – nichts davon hängt voneinander ab.
      const [node, db, home, bundle, documents, whisper, token, codeCache] = await Promise.all([
        this.probeNode(),
        path.appDataDir().then((data) => path.join(data, "local-server.sqlite")),
        path.homeDir(), this.bundle(), path.documentDir(), this.bundledWhisper(), this.token(),
        // Node hebt dort den übersetzten Code des Bundles auf: ab dem zweiten Start ist der Server schneller da.
        path.appCacheDir().then((dir) => path.join(dir, "server-code")).catch(() => undefined),
      ]);
      if (!active()) return;
      if (!node?.ok) { this.set({ status: "failed", error: node?.message }); return; }
      const env = actionEnv(bundle, "local", {
        BASED_DB: db, BASED_CODING_ROOT: home,
        BASED_CLOUD_ROOTS: JSON.stringify(this.state.cloudFolders), BASED_CLOUD_ROOTS_FILE: "",
        BASED_TOKEN: token, BASED_LOG_LEVEL: "warning",
        ...(codeCache ? { NODE_COMPILE_CACHE: codeCache } : {}),
        // BSD-455: Port, Besitzer, Kanal und Backup-Ordner (~/Documents/Based Backups bzw. Based Beta Backups)
        // BSD-274: automatische Backups (stündlich bei Änderungen, beim Beenden) außerhalb des App-Speichers
        ...channelServerEnv(documents),
        // BSD-449: oder der selbst gewählte Ordner
        ...backupEnv(documents, this.state.backupDir),
        // BSD-251: das Fenster der App darf den Server ansprechen (CORS) – sonst scheitern Coding, CLI-Verlauf und Sync
        BASED_APP_ORIGIN: globalThis.location?.protocol === "tauri:" ? "tauri://localhost" : globalThis.location?.origin ?? "",
        // BSD-315: zusätzlich nur auf den Tailscale-Adressen lauschen
        BASED_TAILNET: this.state.tailnet ? "1" : "0", BASED_SHARE_PORT: "", BASED_PUBLIC_URL: "",
        // BSD-334: über iCloud Drive mit anderen Macs abgleichen (der Server liest/schreibt den Ordner)
        ...folderSyncEnv(home, this.state.icloud, this.state.icloudDevice),
        // BSD-231: Transkription mit dem mitgelieferten whisper.cpp
        ...whisperEnv(whisper),
      });
      const run = await this.runner();
      if (!active()) return;
      const cmd = Command.create(run.name, [...run.args], { env: { ...env, ...run.env } });
      let failure: string | undefined;
      const fail = (error: string) => {
        if (!active()) return;
        this.starting = undefined;
        ++this.generation;
        this.set({ status: "failed", error, url: undefined, tailnetUrls: undefined });
        void this.endChildren();
      };
      cmd.stdout.on("data", (line: string) => {
        if (!active()) return;
        const r = parseReady(line);
        if (r && r.url === "http://127.0.0.1:" + LOCAL_SERVER_PORT) {
          // A ready process may still be inaccessible from the WebView (e.g. CORS or stale credentials).
          void fetch(r.url + "/server/info", {
            headers: { Authorization: "Bearer " + env.BASED_TOKEN }, redirect: "error", signal: AbortSignal.timeout(8000),
          }).then((response) => {
            if (!response.ok) throw new Error("HTTP " + response.status);
            if (active()) this.set({ status: "running", url: r.url, tailnetUrls: r.tailnet });
          }).catch(() => fail("Based could not verify its local connection. Try restarting the local server."));
        }
        const failed = parseFailed(line);
        if (failed) failure = failed;
      });
      cmd.stderr.on("data", (line: string) => {
        if (active()) this.set({ log: [...this.state.log, line].slice(-20) });
      });
      let closed!: () => void;
      const child: Child = { kill: async () => undefined, closed: new Promise((r) => { closed = r; }), stopping: false };
      cmd.on("close", (e: { code: number | null }) => {
        this.children.delete(child);
        closed();
        // Kam das Ende erst nach der Wartezeit, stimmt „Off“ jetzt.
        if (this.state.status === "stopping" && this.state.error === STILL_RUNNING && this.children.size === 0) this.set({ status: "off", error: undefined });
        if (active()) fail(`The local server stopped (exit ${e.code ?? "?"}). ${failure ?? failureLine(this.state.log)}`.trim());
      });
      cmd.on("error", (e: string) => fail(e));
      this.children.add(child);
      try {
        const spawned = await cmd.spawn();
        child.kill = () => spawned.kill();
      } catch (e) {
        this.children.delete(child);
        throw e;
      }
      // Inzwischen überholt: nur diesen Prozess beenden, ein neuerer läuft vielleicht schon.
      if (!active()) { await this.endChildren([child]); return; }
      // Spawning a process is not readiness. Mail and Calendar need an address and a usable token.
      if (this.state.status === "starting") await new Promise<void>((resolve) => {
        const timer = setTimeout(() => fail("The local server did not become ready in 30 seconds. Try starting it again."), 30000);
        const off = this.subscribe(() => {
          if (active() && this.state.status === "starting") return;
          clearTimeout(timer);
          off();
          resolve();
        });
      });
    } catch (e) {
      if (!active()) return;
      this.set({ status: "failed", error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Beenden. „Off“ steht erst da, wenn der Prozess wirklich weg ist. */
  async stop(): Promise<void> {
    const generation = ++this.generation;
    const starting = this.starting;
    this.starting = undefined;
    if (!isTauri()) { this.set({ status: "unavailable", url: undefined, tailnetUrls: undefined }); return; }
    const busy = !!starting || this.state.status === "stopping" || this.children.size > 0;
    this.set({ status: busy ? "stopping" : "off", url: undefined, tailnetUrls: undefined, error: undefined });
    if (!busy) return;
    // Ein Start, der gerade einen Prozess anlegt, muss ihn erst haben, bevor man ihn beenden kann.
    await within(this.lastStart, STOP_MS);
    const ended = await this.endChildren();
    if (generation !== this.generation) return;
    this.set(ended ? { status: "off" } : { error: STILL_RUNNING });
  }

  /** Sync-Verbindung zu diesem Server (Adresse + Token), z. B. wenn sonst keiner eingestellt ist. */
  async syncConfig(): Promise<{ url: string; token: string } | undefined> {
    if (this.state.status === "starting") await this.starting;
    if (this.state.status !== "running" || !this.state.url) return undefined;
    return { url: this.state.url, token: await this.token() };
  }
}

let shared: LocalServer | undefined;
export const localServer = (): LocalServer => (shared ??= new LocalServer());

/**
 * Nur für E2E im Browser (dort gibt es keine Hülle): Zustand und Token des lokalen Servers vorgeben, damit die
 * Einstellungen gegen einen echten Testserver laufen. Ohne Aufruf ändert sich nichts.
 */
attachLocalServerTest((patch) => localServer().testPatch(patch));
