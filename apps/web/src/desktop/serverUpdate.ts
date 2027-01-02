// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Den eigenen Server aus der Mac-App aktualisieren (docs/server-update.md). Prüfen, Übertragen und Starten macht
// apps/desktop/sidecar/server-update über ssh; hier stehen Angebot, Rückfrage, Fortschritt und Ergebnis (Texte in
// serverUpdateText.ts). Angeboten wird nur, wenn der Server hinter ssh nachweislich der verbundene ist (Kennung seines
// Starts).
import { MAX_SYNC_PROTOCOL } from "@based/sync";
import { DESKTOP_PREVIEW, isPageWindow, isTauri } from "../desktop.js";
import { askUser, showMessage } from "../shell/prompts.js";
import { syncConfig } from "../shell/storage.js";
import { SERVER_UPDATE_KEY, SERVER_UPDATE_MAX_MS, SERVER_UPDATE_SENDING } from "../shell/syncText.js";
import { localServer } from "./localServer.js";
import { setServerSending, syncAgain } from "./preUpdate.js";
import { askText, type Check, NO_RESULT, NOT_SENT, problemText, resultText, type ServerState } from "./serverUpdateText.js";

const KNOWN_KEY = "based.serverUpdateKnown";
/** Adresse des Servers, für den dieser Mac ein Update-Ziel kennt: Dann hält die Zeile ihren Platz, bis die Antwort da ist. */
const SET_UP_KEY = "based.serverUpdateSetUp";
const POLL_MS = 6000;
/** Nach „Later“ fragt die stille Suche so lange nicht wieder; main bekommt oft mehrere Stände am Tag. */
const ASK_AGAIN_MS = 24 * 3_600_000;
const INFO_MS = 10_000;
/** Nach dem Neustart höchstens so lange auf den Abgleich warten, je Versuch und mit dieser Pause dazwischen. */
const SYNC_LIMIT_MS = 30_000;
const SYNC_MS = 9000;
const SYNC_AGAIN_MS = 1000;

export interface ServerUpdateView {
  phase: "idle" | "checking" | "starting" | "running"; check?: Check; /** Ist der Server hinter ssh der verbundene? */ same?: boolean; step?: string;
  /** Zählt zu Ende gegangene Updates: Was den Server schon gefragt hatte, lädt danach neu. */ finished: number;
  /** Zählt Stellen, an denen der Knopf unter dem Fokus verschwindet: Die Zeile nimmt ihn dann. */ moved: number;
}
interface Known { url: string; target: string; commit: string; laterAt?: number }

let view: ServerUpdateView = { phase: "idle", finished: 0, moved: 0 };
const listeners = new Set<() => void>();
const set = (change: Partial<ServerUpdateView>) => { view = { ...view, ...change }; listeners.forEach((f) => f()); };
/** Nach einem `await` neu gelesen: inzwischen kann sich die Phase geändert haben. */
const phase = (): ServerUpdateView["phase"] => view.phase;

const known = (): Known | undefined => {
  try { return JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "") as Known; } catch { return undefined; }
};
const remember = (value: Known) => localStorage.setItem(KNOWN_KEY, JSON.stringify(value));
/** Hat dieser Mac für den verbundenen Server ein Update-Ziel (nach der letzten Antwort)? */
export const setUp = (): boolean => { const url = syncConfig.get()?.url; return !!url && localStorage.getItem(SET_UP_KEY) === url; };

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

interface Marker { at: number; from: string; to: string; date?: number; /** zuletzt gesehener Schritt */ step: string; /** Zeit des Ergebnisses, das vorher auf dem Server lag */ before: number }
const clear = () => localStorage.removeItem(SERVER_UPDATE_KEY);
const mark = (m: Marker) => localStorage.setItem(SERVER_UPDATE_KEY, [m.at, m.from, m.to, m.date ?? 0, m.step, m.before].join("|"));
const marker = (): Marker => {
  const [at, from = "", to = "", date, step = "", before] = (localStorage.getItem(SERVER_UPDATE_KEY) ?? "").split("|");
  return { at: Number(at), from, to, date: Number(date) || undefined, step, before: Number(before) || 0 };
};
/** Ein Schritt, den der Server gemeldet hat. Die Frist beginnt neu, sobald die Übertragung vorbei ist. */
function reached(step: string): void {
  const m = marker();
  if (m.to && m.step !== step) mark({ ...m, step, at: m.step === SERVER_UPDATE_SENDING ? Date.now() : m.at });
  set({ phase: "running", step });
}

/** Erst wenn der Abgleich wieder steht, ist das Update für die App vorbei: sonst stünde kurz „Offline“ da. */
async function connectedAgain(): Promise<void> {
  const pause = (ms: number) => new Promise<false>((r) => setTimeout(() => r(false), ms));
  const until = Date.now() + SYNC_LIMIT_MS;
  while (Date.now() < until) {
    if (await Promise.race([syncAgain().catch(() => false), pause(SYNC_MS)])) return;
    await pause(SYNC_AGAIN_MS);
  }
}

/** Die Übertragung riss ab, und auf dem Server hat nichts begonnen. */
function notSent(server: ServerState): boolean {
  const { to, step, before } = marker();
  return step === SERVER_UPDATE_SENDING && server.commit !== to && !(server.last?.to === to && server.last.at !== before);
}

async function finish(server: ServerState): Promise<void> {
  const { to, date, before } = marker();
  const result = notSent(server) ? NOT_SENT : resultText(server, to, date, before);
  const runs = server.commit === to || (!server.interrupted && server.last?.outcome !== "down");
  if (result !== NOT_SENT && runs) {
    set({ phase: "running", step: "clean" });
    await connectedAgain();
  }
  clear();
  set({ phase: "idle", finished: view.finished + 1 });
  void serverUpdates.refresh();
  await tell(result);
}
/** Ergebnis zeigen; danach gehört der Fokus der Zeile, der Knopf von vorher ist weg. */
async function tell({ title, text }: { title: string; text: string }): Promise<void> {
  await showMessage(text, { title });
  set({ moved: view.moved + 1 });
}

let watching = false;
/** Fragt den Server, bis das Update zu Ende ist. Keine Antwort ist kein Ergebnis: Es läuft dort weiter. */
async function watch(): Promise<void> {
  if (watching) return;
  watching = true;
  let askedAgain = false;
  try {
    for (;;) {
      const now = await run("server-update-status");
      setServerSending(!!now?.sending);
      if (now?.server?.active) reached(now.server.step);
      else if (now?.sending) set({ phase: "starting" });
      // Ist das Paket angekommen, prüft der Server es erst und meldet so lange nichts: einmal später nachfragen.
      else if (now?.server && notSent(now.server) && !askedAgain) askedAgain = true;
      else if (now?.server) return await finish(now.server);
      else set({ phase: "running", step: "wait" });
      if (!(Date.now() - marker().at < SERVER_UPDATE_MAX_MS)) {
        clear();
        set({ phase: "idle" });
        return await tell(NO_RESULT);
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  } finally {
    watching = false;
  }
}

/** Nach dem Öffnen der App: ein begonnenes Update weiter verfolgen. */
export function resumeServerUpdate(): void {
  const { to, step } = marker();
  if (!supported() || !to) return;
  // Bis zur ersten Antwort ist offen, ob der Sidecar noch überträgt (nur die Seite wurde neu geladen).
  setServerSending(step === SERVER_UPDATE_SENDING);
  set(step === SERVER_UPDATE_SENDING ? { phase: "starting" } : { phase: "running", step: step || "wait" });
  void watch();
}

async function start(check: Check): Promise<void> {
  const offer = check.offer!, server = check.server!;
  // Schon vor der Übertragung merken: Wird die App jetzt neu geladen oder beendet, weiß sie danach davon.
  mark({ at: Date.now(), from: server.commit, to: offer.commit, date: offer.date, step: SERVER_UPDATE_SENDING, before: server.last?.at ?? 0 });
  set({ phase: "starting", check });
  setServerSending(true);
  const r = await run("server-update-start", { BASED_UPDATE_COMMIT: offer.commit, BASED_UPDATE_FROM: server.commit });
  setServerSending(false);
  // Riss die Verbindung ab, weiß nur der Server, ob es läuft.
  if (r?.ok) reached("start");
  if (r?.ok || r?.problem === "unreachable") return void watch();
  clear();
  set({ phase: "idle" });
  if (r?.problem === "busy") {
    // Läuft dort schon ein Update, zeigt die Zeile dessen Fortschritt; gescheitert ist dann nichts.
    await refreshing;
    await serverUpdates.refresh();
    if (phase() === "running") return;
  }
  await tell({ title: "Server not updated", text: problemText(r?.problem) });
}

let asking = false;
/** Der einzige Weg zum Start: höchstens eine Rückfrage mit alter und neuer Version, dann genau dieser Wechsel. */
export async function askAndUpdate(): Promise<void> {
  const { check } = view;
  if (asking || view.phase !== "idle" || !canUpdate(view) || !check?.offer || !check.server) return;
  asking = true;
  const yes = await askUser(askText(check.server, check.offer), { title: "Update your server?", okLabel: "Update Server", cancelLabel: "Later" })
    .finally(() => { asking = false; });
  if (!yes) {
    const before = known();
    if (before) remember({ ...before, laterAt: Date.now() });
    return;
  }
  set({ moved: view.moved + 1 });
  // Bei offener Rückfrage kann anderswo ein Update begonnen haben oder eine Suche zu Ende gegangen sein.
  if (phase() === "starting" || phase() === "running") return;
  const same = view.check?.offer?.commit === check.offer.commit && view.check.server?.commit === check.server.commit;
  if (phase() === "idle" && !(canUpdate(view) && same)) return tell({ title: "Server not updated", text: problemText("changed") });
  void start(check);
}

let refreshing: Promise<void> | undefined;
async function load(env: Record<string, string>): Promise<void> {
  const url = syncConfig.get()?.url ?? "";
  set({ phase: "checking" });
  const check = await run("server-update-check", { BASED_UPDATE_APP: __BASED_COMMIT__, ...env });
  if (check?.configured) localStorage.setItem(SET_UP_KEY, url);
  else if (check?.configured === false) localStorage.removeItem(SET_UP_KEY);
  const same = check && !check.unchanged ? await sameServer(check) : false;
  // Wurde inzwischen ein Update bestätigt, gehört die Anzeige ihm.
  if (phase() !== "checking") return;
  if (!check) return set({ phase: "idle", ...(!view.check && setUp() ? { check: { ok: false, configured: true } } : {}) });
  if (check.unchanged) return set({ phase: "idle" });
  const last = check.server?.last;
  if (!same || !check.server?.active || !last) return set({ phase: "idle", check, same });
  // Von einem anderen Mac oder aus dem Terminal gestartet: hier genauso verfolgen.
  mark({ at: Date.now(), from: last.from, to: last.to, date: check.offer?.commit === last.to ? check.offer.date : undefined, step: check.server.step, before: 0 });
  set({ phase: "running", check, same, step: check.server.step });
  void watch();
}

export const serverUpdates = {
  subscribe(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; },
  get: (): ServerUpdateView => view,
  /** Nachsehen, was läuft und was es gibt; ein laufendes Update stört das nicht. */
  async refresh(env: Record<string, string> = {}): Promise<void> {
    if (refreshing) {
      await refreshing;
      // Die stille Suche bringt ohne Neues keinen Stand mit; die Einstellungen brauchen einen.
      if (view.check || env.BASED_UPDATE_KNOWN !== undefined) return;
    }
    if (!supported() || !syncConfig.get() || view.phase !== "idle") return;
    refreshing = load(env).finally(() => { refreshing = undefined; });
    return refreshing;
  },
};

/**
 * Nach der Suche nach einem App-Update. `true`: Der Server hat sich selbst gemeldet, mehr braucht es nicht. Ein Satz:
 * was bei der Suche von Hand zum Server dazugehört.
 */
export async function offerServerUpdate(interactive: boolean): Promise<boolean | string> {
  if (!supported()) return false;
  if (asking) return true;
  if (view.phase === "starting" || view.phase === "running") return interactive ? "Your server is being updated right now." : false;
  const before = known();
  if (!interactive && Date.now() - (before?.laterAt ?? 0) < ASK_AGAIN_MS) return false;
  await serverUpdates.refresh(interactive ? {} : { BASED_UPDATE_KNOWN: before && before.url === syncConfig.get()?.url ? before.commit : "" });
  if (asking) return true;
  if (canUpdate(view)) {
    await askAndUpdate();
    return true;
  }
  return interactive && view.check?.configured && (view.check.problem || !view.check.server) ? `Your server couldn’t be checked. ${problemText(view.check.problem)}` : false;
}
