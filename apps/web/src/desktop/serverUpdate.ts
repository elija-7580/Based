// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Den eigenen Server aus der Mac-App aktualisieren (docs/server-update.md). Prüfen, Übertragen und Starten macht
// apps/desktop/sidecar/server-update über ssh; hier stehen Angebot, Rückfrage, Fortschritt und Ergebnis.
// Angeboten wird nur, wenn der Server hinter ssh nachweislich der verbundene ist (Kennung seines Starts).
import { MAX_SYNC_PROTOCOL } from "@based/sync";
import { DESKTOP_PREVIEW, isPageWindow, isTauri } from "../desktop.js";
import { askUser, showMessage } from "../shell/prompts.js";
import { syncConfig } from "../shell/storage.js";
import { SERVER_UPDATE_KEY, SERVER_UPDATE_MAX_MS } from "../shell/syncText.js";
import { localServer } from "./localServer.js";
import { syncAgain } from "./preUpdate.js";

const KNOWN_KEY = "based.serverUpdateKnown";
const POLL_MS = 6000;
/** Nach „Later“ fragt die stille Suche so lange nicht wieder; main bekommt oft mehrere Stände am Tag. */
const ASK_AGAIN_MS = 24 * 3_600_000;
const INFO_MS = 10_000;

interface Last { state: "running" | "done" | "failed"; outcome: string; from: string; to: string; at: number; reason: string }
export interface ServerState { layout: "source" | "package" | "missing"; commit: string; date?: number; active: boolean; interrupted: boolean; step: string; boots: string[]; last?: Last }
interface Offer { commit: string; date: number; protocol: number }
export interface Check {
  ok: boolean; configured?: boolean; target?: string; problem?: string; unchanged?: boolean; packages?: "ok" | "none" | "invalid" | "unreachable";
  relation?: "older" | "current" | "unknown"; app?: "same" | "newer" | "older" | "unknown"; offer?: Offer; server?: ServerState;
}
export interface ServerUpdateView { phase: "idle" | "checking" | "starting" | "running"; check?: Check; /** Ist der Server hinter ssh der verbundene? */ same?: boolean; step?: string }
interface Known { url: string; target: string; commit: string; laterAt?: number }

let view: ServerUpdateView = { phase: "idle" };
const listeners = new Set<() => void>();
const set = (next: ServerUpdateView) => { view = next; listeners.forEach((f) => f()); };

const known = (): Known | undefined => {
  try { return JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "") as Known; } catch { return undefined; }
};
const remember = (value: Known) => localStorage.setItem(KNOWN_KEY, JSON.stringify(value));

export const supported = () => isTauri() && !isPageWindow() && !DESKTOP_PREVIEW;
const run = (action: Parameters<ReturnType<typeof localServer>["serverUpdate"]>[0], env?: Record<string, string>) =>
  localServer().serverUpdate(action, env).catch(() => undefined) as Promise<Check & { started?: boolean } | undefined>;

/** Antwortet der verbundene Server gar nicht, gilt dasselbe Ziel wie beim letzten Nachweis: Sonst ließe er sich nach einem Abbruch nicht retten. */
async function sameServer(check: Check): Promise<boolean> {
  const config = syncConfig.get();
  if (!config || !check.server || !check.target) return false;
  const boot = await fetch(`${config.url}/sync/v2/info`, { headers: { Authorization: `Bearer ${config.token}` }, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(INFO_MS) })
    .then(async (r) => (r.ok ? ((await r.json()) as { boot?: string }).boot ?? "" : undefined)).catch(() => undefined);
  const before = known();
  if (boot === undefined) return before?.url === config.url && before.target === check.target && (check.server.interrupted || check.server.last?.outcome === "down");
  if (!boot || !check.server.boots.includes(boot)) return false;
  remember({ ...(before?.url === config.url ? before : {}), url: config.url, target: check.target, commit: check.server.commit });
  return true;
}

export function canUpdate({ check, same }: ServerUpdateView): boolean {
  return !!same && check?.relation === "older" && check.server?.layout === "source" && !check.server.active && (check.offer?.protocol ?? Infinity) <= MAX_SYNC_PROTOCOL;
}

const DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
export const versionText = (commit: string, date?: number): string => (date ? `${DATE.format(date * 1000)} (${commit.slice(0, 7)})` : commit.slice(0, 7) || "unknown version");

const named = (commit: string, date?: number): string => (date ? `the version from ${versionText(commit, date)}` : `version ${versionText(commit)}`);

const PROBLEMS: Record<string, string> = {
  unreachable: "This Mac couldn’t reach the server over SSH. Check your network and that the server is on.",
  "host-key": "This Mac doesn’t recognize the server’s SSH key. Connect once with ssh in Terminal and check the key.",
  denied: "The server refused this Mac’s SSH key. Check that ssh works in Terminal without a password.",
  "needs-root": "The SSH user on the server needs to be root or use sudo without a password.",
  "config-invalid": "The server update settings on this Mac aren’t valid. Check ~/.config/based/update.env.",
  "package-invalid": "The update couldn’t be verified, so Based didn’t use it.",
  "package-unreachable": "The update couldn’t be downloaded. Check your internet connection.",
  busy: "Another update or restore is already running on the server.",
  changed: "The server or the available update changed in the meantime. Check again.",
  layout: "This server can’t be updated from here.",
  space: "There isn’t enough free space on the server.",
};
export const problemText = (code: string | undefined): string => PROBLEMS[code ?? ""] ?? "The server couldn’t be checked. Try again later.";

export const STEPS: Record<string, string> = {
  start: "Getting ready", backup: "Saving your data", prepare: "Preparing the new version", build: "Building the new version", restart: "Restarting and checking", clean: "Finishing up",
};

/** Der Stand in einem Satz für die Zeile in den Einstellungen; `undefined`: nichts zeigen. */
export function checkText({ check, same }: ServerUpdateView): { text: string; problem?: string } | undefined {
  if (!check?.configured) return undefined;
  if (check.problem || !check.server) return { text: problemText(check.problem), problem: "Can’t check" };
  const { server, offer } = check, now = versionText(server.commit, server.date);
  if (!same) return { text: "The server in this Mac’s update settings isn’t confirmed to be the one Based is connected to, so there is no update here." };
  if (server.layout === "package") return { text: "This server was installed from the release package. Update it on the server with ./upgrade.sh." };
  if (server.layout === "missing") return { text: "There is no Based server in the folder from this Mac’s update settings." };
  const broken = server.interrupted ? { problem: "Interrupted" } : server.last?.outcome === "down" ? { problem: "Needs attention" } : {};
  const older = check.app === "older" ? " Your server is newer than this app. Update Based too." : "";
  if (!offer) return { text: `${now}. ${check.packages === "invalid" ? "The available update couldn’t be verified, so Based won’t use it." : check.packages === "none" ? "There are no server updates to download yet." : "Couldn’t look for updates. Check your internet connection."}`, ...broken };
  if (check.relation === "current") return { text: `${now}. Up to date.${older}`, ...broken };
  if (check.relation !== "older") return { text: `${now}. This version isn’t in the list of published versions. It may be newer or your own build, so Based offers no update.`, ...broken };
  if (offer.protocol > MAX_SYNC_PROTOCOL) return { text: `${now}. The new server version needs a newer Based app. Update Based first.`, ...broken };
  return { text: `${now}. The version from ${versionText(offer.commit, offer.date)} is available.${older}`, ...broken };
}

const clear = () => localStorage.removeItem(SERVER_UPDATE_KEY);
const mark = (from: string, to: string, date?: number) => localStorage.setItem(SERVER_UPDATE_KEY, [Date.now(), from, to, date ?? 0].join("|"));
const marker = () => {
  const [at, , to = "", date] = (localStorage.getItem(SERVER_UPDATE_KEY) ?? "").split("|");
  return { at: Number(at), to, date: Number(date) || undefined };
};

/** Was aus dem Update wurde; gefragt wird nur, wenn auf dem Server keines mehr läuft. */
function resultText(server: ServerState, to: string, date?: number): { title: string; text: string } {
  const last = server.last?.to === to ? server.last : undefined;
  if (server.interrupted) return { title: "Server update interrupted", text: "The update was interrupted. Start it again in Settings, Sync & server: Based first puts the old version back and then updates." };
  if (server.commit === to) return { title: "Server updated", text: `Your server now runs ${named(to, date)}.` };
  if (last?.outcome === "down") return { title: "Server update failed", text: "Your server needs attention. Neither the new nor the old version started. Your data was saved on the server before the update; update.log in the server folder has the details." };
  if (last?.outcome === "returned") return { title: "Server not updated", text: "The new version didn’t start correctly, so your server went back to the version from before. Your data is unchanged." };
  if (last?.state !== "failed") return { title: "Server not updated", text: "The update didn’t start. Your server runs the version from before." };
  const why = last.reason === "space" ? `${PROBLEMS.space} ` : last.reason === "settings" ? "The new version needs a setting that is missing in the server’s .env file. update.log in the server folder names it. " : "";
  return { title: "Server not updated", text: `The update didn’t finish. ${why}Your server kept running the old version.` };
}

let watching = false;
/** Fragt den Server, bis das Update zu Ende ist. Keine Antwort ist kein Ergebnis: Es läuft dort weiter. */
async function watch(): Promise<void> {
  if (watching) return;
  watching = true;
  const { at, to, date } = marker();
  try {
    for (;;) {
      const now = await run("server-update-status");
      if (now?.server && !now.server.active) {
        clear();
        syncAgain();
        set({ phase: "idle" });
        const { title, text } = resultText(now.server, to, date);
        void serverUpdates.refresh();
        await showMessage(text, { title });
        return;
      }
      if (now?.server) set({ ...view, phase: "running", step: now.server.step });
      if (!(Date.now() - at < SERVER_UPDATE_MAX_MS)) {
        clear();
        set({ phase: "idle" });
        await showMessage("Based couldn’t find out how the update ended. Open Settings, Sync & server to check the server again.", { title: "Server update" });
        return;
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  } finally {
    watching = false;
  }
}

/** Nach dem Öffnen der App: ein begonnenes Update weiter verfolgen. */
export function resumeServerUpdate(): void {
  if (!supported() || !marker().to) return;
  set({ phase: "running" });
  void watch();
}

async function start(check: Check): Promise<void> {
  const offer = check.offer!, server = check.server!;
  set({ ...view, phase: "starting" });
  const r = await run("server-update-start", { BASED_UPDATE_COMMIT: offer.commit, BASED_UPDATE_FROM: server.commit });
  // Riss die Verbindung nach der Übergabe ab, weiß nur der Server, ob es läuft.
  if (!r?.ok && r?.problem !== "unreachable") {
    set({ ...view, phase: "idle" });
    await showMessage(problemText(r?.problem), { title: "Server not updated" });
    return;
  }
  mark(server.commit, offer.commit, offer.date);
  set({ ...view, phase: "running", step: "start" });
  void watch();
}

/** Der einzige Weg zum Start: Rückfrage mit alter und neuer Version, dann genau dieser Wechsel. */
export async function askAndUpdate(): Promise<void> {
  const { check } = view;
  if (view.phase !== "idle" || !canUpdate(view) || !check?.offer || !check.server) return;
  const yes = await askUser([
    `Your server runs ${named(check.server.commit, check.server.date)}. Based updates it to ${named(check.offer.commit, check.offer.date)}.`,
    "Your data is saved on the server first. This takes a few minutes, and the server is briefly away while it restarts. If the new version doesn’t start, the old one comes back.",
    "You can keep working or close Based meanwhile.",
  ].join("\n\n"), { title: "Update your server?", okLabel: "Update Server", cancelLabel: "Later" });
  if (yes) return start(check);
  const before = known();
  if (before) remember({ ...before, laterAt: Date.now() });
}

let refreshing: Promise<void> | undefined;
async function load(env: Record<string, string>): Promise<void> {
  const before = view;
  set({ ...view, phase: "checking" });
  const check = await run("server-update-check", { BASED_UPDATE_APP: __BASED_COMMIT__, ...env });
  if (!check || check.unchanged) return set({ ...before, phase: "idle" });
  const same = await sameServer(check);
  const last = check.server?.last;
  if (!same || !check.server?.active || !last) return set({ phase: "idle", check, same });
  // Von einem anderen Mac oder aus dem Terminal gestartet: hier genauso verfolgen.
  mark(last.from, last.to, check.offer?.commit === last.to ? check.offer.date : undefined);
  set({ phase: "running", check, same, step: check.server.step });
  void watch();
}

export const serverUpdates = {
  subscribe(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; },
  get: (): ServerUpdateView => view,
  /** Nachsehen, was läuft und was es gibt; ein laufendes Update stört das nicht. */
  refresh(env: Record<string, string> = {}): Promise<void> {
    if (!supported() || !syncConfig.get() || (view.phase !== "idle" && !refreshing)) return Promise.resolve();
    return (refreshing ??= load(env).finally(() => { refreshing = undefined; }));
  },
};

/** Nach der Suche nach einem App-Update. `true`: Der Server hatte etwas zu melden, mehr Meldungen braucht es nicht. */
export async function offerServerUpdate(interactive: boolean): Promise<boolean> {
  if (!supported() || view.phase !== "idle") return false;
  const before = known();
  if (!interactive && Date.now() - (before?.laterAt ?? 0) < ASK_AGAIN_MS) return false;
  await serverUpdates.refresh(interactive ? {} : { BASED_UPDATE_KNOWN: before && before.url === syncConfig.get()?.url ? before.commit : "" });
  if (!canUpdate(view)) return false;
  await askAndUpdate();
  return true;
}
