// BSD-257: „Mit ChatGPT anmelden“ – Chat und Agenten laufen über die offizielle Codex-CLI und deren Login
// („Sign in with ChatGPT“, `codex login`). Based registriert keinen eigenen OAuth-Client, liest keine Token und
// speichert keine Zugangsdaten: die Anmeldung erkennt es nur an `codex login status`, die Turns laufen als
// ACP-Sitzung (BSD-223) mit dem Codex-Adapter auf dem Rechner, auf dem Codex angemeldet ist (based-server bzw.
// Desktop-Sidecar). Modellwahl Low/Auto/High (BSD-242) bildet auf die Denkstufe von Codex ab.
// Plattformneutral: der Client spricht die /coding-Routen (`CodingClient`), der Prozessstart liegt in acp-node.
import { EventChannel, type ChatEngine, type ChatRequest, type PermissionMode, type ToolPolicy } from "../engine.js";
import type { ChatEvent, StoredChatEvent } from "../events.js";
import { isTerminal } from "../events.js";
import { AbortError, hasAttachedDocument, type ChatImage } from "../messages.js";
import { SERVER_RESTARTED, waitForServer, isUnreachable } from "../reconnect.js";
import type { ComputeLevel } from "../routing.js";
import type { AgentDefinition } from "./agents.js";
import { handoffTranscript } from "./engine.js";
import { READ_ONLY_KINDS, type InboxItem } from "./inbox.js";
import type { ChatConnections, CodingSessionState, CodingSessionView, SessionRun } from "./sessions.js";

/** Wie die Codex-CLI angemeldet ist. `apiKey` zählt nicht als ChatGPT-Login (Based will das Abo nutzen). */
export type CodexLogin = "chatgpt" | "apiKey" | "none" | "unknown";

/**
 * Ausgabe von `codex login status` deuten (stdout und stderr zusammen; Exit-Code 0 = angemeldet). Bekannte Texte:
 * „Logged in using ChatGPT“, „Logged in using an API key - sk-…“, „Not logged in“.
 */
export function parseCodexLoginStatus(output: string, exitCode: number | null): CodexLogin {
  const t = output.toLowerCase();
  if (t.includes("not logged in")) return "none";
  if (exitCode !== null && exitCode !== 0 && t.trim() === "") return "none";
  if (exitCode !== 0) return "unknown";
  // Warnungen vor der eigentlichen Statuszeile können einen anderen Anmeldeweg erwähnen.
  const lines = t.split("\n").map(line => line.trim()).filter(line => /^logged in\b/.test(line));
  if (lines.length !== 1) return "unknown";
  const status = lines[0]!;
  if (status.includes("api key")) return "apiKey";
  if (status === "logged in" || /^logged in (?:using|with) chatgpt\b/.test(status)) return "chatgpt";
  return "unknown";
}

/** Denkstufe von Codex je Modellwahl (BSD-242). */
export const CODEX_EFFORT: Readonly<Record<ComputeLevel, "low" | "medium" | "high">> = { low: "low", auto: "medium", high: "high" };

/** Modellnamen, die der Anbieter „ChatGPT“ im Chat anbietet (= die drei Stufen). */
export const CHATGPT_MODELS: readonly ComputeLevel[] = ["auto", "low", "high"];

export const isComputeLevel = (v: unknown): v is ComputeLevel => v === "low" || v === "auto" || v === "high";

/**
 * Agent mit Denkstufe: hängt `-c model_reasoning_effort="…"` an (Codex-Konfig-Override, den auch der ACP-Adapter
 * annimmt). Nur für Codex; andere Agenten bleiben unverändert. Ein vorhandener Override wird ersetzt.
 */
export function withCodexEffort(agent: AgentDefinition, level: ComputeLevel | undefined): AgentDefinition {
  if (agent.id !== "codex" || level === undefined) return agent;
  const args: string[] = [];
  for (let i = 0; i < agent.args.length; i++) {
    if (agent.args[i] === "-c" && agent.args[i + 1]?.startsWith("model_reasoning_effort=")) { i++; continue; }
    args.push(agent.args[i]!);
  }
  return { ...agent, args: [...args, "-c", `model_reasoning_effort="${CODEX_EFFORT[level]}"`] };
}

/** Antwort von `GET /coding/chatgpt`. */
export interface ChatGPTStatus {
  /** Codex ist installiert, mit ChatGPT angemeldet und es gibt einen Ordner für Chat-Sitzungen. */
  ready: boolean;
  installed: boolean;
  version: string | undefined;
  login: CodexLogin;
  /** Ein Satz für die Oberfläche. */
  summary: string;
  /** Befehl fürs Terminal, der das Problem behebt (`codex login`, Installation …). */
  fix: string | undefined;
  /** Agent-ID der Codex-Sitzung (Standard „codex“). */
  agent: string;
  /** Arbeitsordner für Chat-Sitzungen (erster `--coding-root`). */
  cwd: string | undefined;
  /** False: signed in with ChatGPT, but the session may use another service or account. Absent: nothing speaks against it. */
  subscription?: boolean | undefined;
}

/** Zustand aus den Funden (rein; der Server liefert Pfad, Version, Login). */
export function chatgptStatus(input: { agentEnabled: boolean; path: string | undefined; version: string | undefined; login: CodexLogin; cwd: string | undefined; install: string }): ChatGPTStatus {
  const base = { installed: input.path !== undefined, version: input.version, login: input.login, agent: "codex", cwd: input.cwd };
  if (!input.agentEnabled) return { ...base, ready: false, summary: "The Codex agent is turned off on this server.", fix: undefined };
  if (!input.path) return { ...base, ready: false, summary: "The Codex CLI is not installed on the server. Install it, then sign in with ChatGPT.", fix: input.install };
  if (input.login === "none") return { ...base, ready: false, summary: "Codex is installed but not signed in. Run `codex login` on the server and choose “Sign in with ChatGPT”.", fix: "codex login" };
  if (input.login === "apiKey") return { ...base, ready: false, summary: "Codex is signed in with an API key, not with ChatGPT. Run `codex logout`, then `codex login` and choose “Sign in with ChatGPT”.", fix: "codex logout && codex login" };
  if (input.login === "unknown") return { ...base, ready: false, summary: "Couldn't tell whether Codex is signed in (`codex login status` gave no clear answer). Run `codex login` on the server.", fix: "codex login" };
  if (!input.cwd) return { ...base, ready: false, summary: "Codex is signed in with ChatGPT, but the server has no folder for agents. Start based-server with --coding-root <folder>.", fix: undefined };
  return { ...base, ready: true, summary: `Signed in with ChatGPT through Codex${input.version ? ` (${input.version})` : ""}.`, fix: undefined };
}

// MARK: Chat-Engine über den Server

const SERVER_TOO_OLD = "This run contains text from someone else, and the server that should run it is too old to limit what it may use. Update Based there, or choose a model with an API key.";

/** Was die Engine vom Server braucht (erfüllt `CodingClient`). */
export interface CodexChatBackend {
  accountStatus?(id:string):Promise<PlanStatus>;
  chatgpt(): Promise<ChatGPTStatus>;
  create(input: { account?: string; agent: string; cwd: string; mode?: string; effort?: ComputeLevel; model?: string; thinking?: string; purpose?: "chat" | "coding"; connections?: ChatConnections | undefined; run?: SessionRun | undefined }): Promise<CodingSessionView>;
  session(id: string): Promise<CodingSessionView>;
  prompt(id: string, prompt: string): Promise<void>;
  promptImages?(id: string, prompt: string, images: readonly ChatImage[]): Promise<void>;
  /** `eventsOnly`: die Sitzung selbst wird nicht gebraucht. */
  events(id: string, since: number, waitMs?: number, signal?: AbortSignal, eventsOnly?: boolean): Promise<{ events: StoredChatEvent[]; next: number; state: CodingSessionState }>;
  inbox(since?: number, waitMs?: number, signal?: AbortSignal): Promise<{ version: number; items: InboxItem[] }>;
  answer(itemId: string, optionId: string | undefined): Promise<void>;
  cancel(id: string): Promise<void>;
  close(id: string): Promise<void>;
}

export interface CodexChatEngineOptions {
  account?: string;
  backend: CodexChatBackend;
  level: ComputeLevel;
  /** Bestimmtes Modell des Abos, wie die CLI es nennt; ohne: ihr Standard. */
  model?: string | undefined;
  /** Bestimmte Denkstufe, wie die CLI sie nennt; ohne: `level` bzw. die des Modells. */
  thinking?: string | undefined;
  /** Zuordnung Chat → Server-Sitzung (je Stufe), damit Folge-Turns dieselbe Codex-Sitzung nutzen. */
  sessions: Map<string, string>;
  /** Schlüssel des Chats (z. B. Chat-ID); ohne: jede Engine eine neue Sitzung. */
  key?: string | undefined;
  policy?: ToolPolicy | undefined;
  /** Feste Anweisungen (z. B. Meeting-Zusammenfassung), gehen wie Agent-Anweisungen mit. */
  system?: string | undefined;
  /** Long-Poll-Wartezeit je Anfrage (Standard 20 s). */
  waitMs?: number;
  /** Höchstens so viele Chat-Sitzungen offen halten; ältere werden beendet (Standard 2; der Server erlaubt 8). */
  keepSessions?: number;
  /** Welche Verbindungen des Servers die Sitzung bekommt; ohne: keine. */
  connections?: ChatConnections | undefined;
  /** Lauf, für den eine App die Sitzung öffnet: der Server bestimmt danach ihre Werkzeuge. */
  run?: SessionRun | undefined;
  /** Der Server ist gerade weg (`true`) oder wieder da (`false`); die Antwort wartet solange. */
  onReconnect?: ((waiting: boolean) => void) | undefined;
  /** Wartezeiten zwischen den Versuchen, bis der Server wieder da ist (Tests). */
  reconnect?: { delays?: readonly number[]; giveUpMs?: number } | undefined;
  /** Anderer Abo-Agent statt Codex (Claude-Abo über Claude Code): woher der Status kommt und wie er heißt. */
  plan?: PlanAgent | undefined;
}

/** Ein Agent, der mit der Anmeldung seiner CLI läuft. Ob dahinter ein Abo steht, sagt erst `status()`. */
export interface PlanAgent {
  /** Name in Meldungen („Codex“, „Claude Code“). */
  name: string;
  /** Anzeige der Engine. */
  label: string;
  status(): Promise<PlanStatus>;
}

/** Was die Engine vom Status braucht (erfüllen `ChatGPTStatus` und `ClaudePlanStatus`). */
export interface PlanStatus {
  ready: boolean;
  summary: string;
  fix: string | undefined;
  agent: string;
  cwd: string | undefined;
  /** The program's own account report names a subscription. False: the session may be billed elsewhere. Absent: no proof, so the cost basis stays open. */
  subscription?: boolean | undefined;
  /** Codex only: a ChatGPT login is a subscription, an API key is not. Counts unless `subscription` denies it. */
  login?: CodexLogin | undefined;
}

/** True only with a reported subscription. Being ready or signed in also fits an account billed by usage. */
export const provenSubscription = (status: Pick<PlanStatus, "subscription" | "login">): boolean =>
  status.subscription ?? status.login === "chatgpt";

/** Sessions that started with a proven subscription, per shared session map. A later message asks for no new report. */
const provenSessions = new WeakMap<Map<string, string>, Set<string>>();

/** So lange wartet eine neue Nachricht auf einen Server, der gerade neu startet; danach steht der Fehler da. */
const START_WAIT_MS = 45_000;

const sessionMode = (m: PermissionMode | undefined): string => m ?? "askEdits";

/** Erfüllt sich mit `false`, sobald `signal` abbricht. */
const aborted = (signal: AbortSignal) => new Promise<false>((done) => {
  if (signal.aborted) done(false);
  else signal.addEventListener("abort", () => done(false), { once: true });
});

/** Erste Option einer Art (`allow_once`, sonst irgendein allow; Ablehnen analog). */
function optionFor(item: InboxItem, allow: boolean): string | undefined {
  const want = allow ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
  for (const k of want) {
    const o = item.options.find((x) => x.kind === k);
    if (o) return o.optionId;
  }
  return undefined;
}

/**
 * ChatEngine, deren Turns eine Codex-Sitzung auf dem Server ausführt. Ereignisse kommen per Long-Poll; Freigaben
 * dieser Sitzung beantwortet die Chat-Karte (`policy.approve`), nicht die Coding-Inbox.
 */
export class CodexChatEngine implements ChatEngine {
  constructor(private readonly o: CodexChatEngineOptions) {}

  get imageInput() { return !!this.o.backend.promptImages; }

  private get choice(): string { return [this.o.model, this.o.thinking ?? (this.o.model ? undefined : this.o.level)].filter(Boolean).join(", "); }

  get label(): string { return this.o.plan ? this.o.plan.label + (this.o.model ? ` · ${this.choice}` : "") : `ChatGPT (Codex, ${this.choice})`; }

  private get agentName(): string { return this.o.plan?.name ?? "Codex"; }

  run(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    const ch = new EventChannel<ChatEvent>();
    // runTurn stops reading at the terminal event. Finish closing single-use sessions first.
    let terminal: ChatEvent | undefined;
    void this.turn(request, signal, (e) => {
      if (this.cacheKey() === undefined && isTerminal(e)) terminal = e;
      else ch.push(e);
    }).then(() => {
      if (terminal) ch.push(terminal);
      ch.close();
    }, (e) => ch.close(e));
    return ch;
  }

  private cacheKey(): string | undefined {
    // Je Chat und Wahl eine Sitzung: ein anderes Modell beginnt eine neue (mit Transkript).
    return this.o.key !== undefined ? `${this.o.key}\n${this.o.account ? this.o.account+"\n" : ""}${this.o.model || this.o.thinking ? `${this.o.model ?? ""}@${this.o.thinking ?? ""}` : this.o.level}` : undefined;
  }

  /** Bestehende Sitzung des Chats (noch nutzbar) oder neue; `fresh` = der Agent kennt den Verlauf noch nicht. */
  private async session(signal: AbortSignal): Promise<{ view: CodingSessionView; fresh: boolean; subscription: boolean }> {
    const b = this.o.backend;
    const key = this.cacheKey();
    const proven = provenSessions.get(this.o.sessions) ?? new Set<string>();
    const known = key !== undefined ? this.o.sessions.get(key) : undefined;
    if (known) {
      const view = await this.reach(() => b.session(known), signal, START_WAIT_MS).catch((e: unknown) => { if (signal.aborted || isUnreachable(e)) throw e; return undefined; });
      if (view && (view.state === "idle" || view.state === "running")) return { view, fresh: false, subscription: proven.has(known) };
      this.o.sessions.delete(key!);
      proven.delete(known);
    }
    const account = this.o.account;
    if (account && !b.accountStatus) throw new Error("This server cannot use named accounts.");
    const status: PlanStatus = await this.reach<PlanStatus>(() => account ? b.accountStatus!(account) : this.o.plan ? this.o.plan.status() : b.chatgpt(), signal, START_WAIT_MS);
    if (!status.ready || !status.cwd) throw new Error(status.summary + (status.fix ? ` (${status.fix})` : ""));
    if (signal.aborted) throw new AbortError();
    if (account && status.agent !== (this.o.plan ? "claude" : "codex")) throw new Error("Select an account for this program.");
    const starting = b.create({ ...(account && {account}), agent: status.agent, cwd: status.cwd, mode: sessionMode(this.o.policy?.beforeWrite && this.o.policy.mode === "free" ? "askEdits" : this.o.policy?.mode), effort: this.o.level, ...(this.o.model ? { model: this.o.model } : {}), ...(this.o.thinking ? { thinking: this.o.thinking } : {}), purpose: "chat", ...(this.o.connections ? { connections: this.o.connections } : {}), ...(this.o.run ? { run: this.o.run } : {}) });
    // Stopp, während die CLI noch startet: nicht darauf warten, und die Sitzung danach gleich beenden.
    const view = await Promise.race([starting, aborted(signal)]);
    if (!view) {
      void starting.then((v) => b.close(v.id)).catch(() => undefined);
      throw new AbortError();
    }
    if (view.state === "failed") throw new Error(`${this.agentName} could not start: ${view.error ?? "unknown error"}`);
    // Ein älterer Server übergeht, was er nicht kennt, und gäbe dem Lauf alle Werkzeuge, Dateien und Befehle.
    const { run } = this.o;
    if ((run?.personal === false && view.run !== run.id) || (run?.computes === false && view.contained !== true)) {
      await b.close(view.id).catch(() => undefined);
      throw new Error(SERVER_TOO_OLD);
    }
    const subscription = provenSubscription(status);
    if (key !== undefined) {
      this.o.sessions.set(key, view.id);
      if (subscription) provenSessions.set(this.o.sessions, proven.add(view.id));
      void this.prune(view.id);
    }
    return { view, fresh: true, subscription };
  }

  /** Eine Abfrage, die einen kurzen Ausfall des Servers (Neustart, Funkloch) übersteht. Nur für Aufrufe ohne Wirkung. */
  private reach<T>(ask: () => Promise<T>, signal: AbortSignal, giveUpMs?: number): Promise<T> {
    return waitForServer(ask, { signal, onWaiting: this.o.onReconnect, ...(giveUpMs === undefined ? {} : { giveUpMs }), ...this.o.reconnect });
  }

  /** Ältere Sitzungen beenden, aber nie eine, in der gerade eine Antwort läuft (mehrere Chats arbeiten zugleich). */
  private async prune(current: string): Promise<void> {
    const b = this.o.backend;
    const keep = this.o.keepSessions ?? 2;
    for (const [k, id] of [...this.o.sessions]) {
      if (this.o.sessions.size <= keep) return;
      if (id === current) continue;
      // Ohne Auskunft bleibt sie offen: sie könnte gerade antworten. Nur eine unbekannte (404) ist sicher weg.
      const state = await b.session(id).then((v) => v.state, (e: unknown) => ((e as { status?: unknown } | undefined)?.status === 404 ? "closed" : "unknown"));
      if (state === "running" || state === "starting" || state === "unknown") continue;
      // Während der Abfrage kann der Chat eine neue Sitzung bekommen haben.
      if (this.o.sessions.get(k) !== id) continue;
      this.o.sessions.delete(k);
      provenSessions.get(this.o.sessions)?.delete(id);
      void b.close(id).catch(() => undefined);
    }
  }

  private async turn(request: ChatRequest, signal: AbortSignal, emit: (e: ChatEvent) => void): Promise<void> {
    if (signal.aborted) throw new AbortError();
    const b = this.o.backend;
    const { view, fresh, subscription } = await this.session(signal);
    const parts: string[] = [];
    const system = [this.o.system, request.system].filter((x): x is string => !!x?.trim()).join("\n\n");
    if (system) parts.push(`# Instructions\n\n${system}`);
    if (fresh && (request.history?.length ?? 0) > 0) {
      emit({type:"notice", text:"Started a new "+this.agentName+" session with the Based transcript."});
      parts.push(handoffTranscript(request.history!, "Based"));
    }
    parts.push(request.prompt);
    const prompt = parts.join("\n\n");
    // Eine neue Sitzung kann schon einen Hinweis tragen (Modell nicht angenommen): von vorn lesen.
    let since = fresh ? 0 : view.eventCount;
    try {
      if (signal.aborted) throw new AbortError();
      if (request.images?.length) {
        if (!b.promptImages) throw new Error("Update the server to send pictures.");
        await b.promptImages(view.id, prompt, request.images);
      } else await b.prompt(view.id, prompt);
    } catch (error) {
      // The session records a user message before acknowledging a prompt. Read only the
      // new events, never repeat a POST or accept a previous turn with the same caption.
      let accepted = false;
      if (!signal.aborted && view.state === "idle" && isUnreachable(error) && (request.images?.length || hasAttachedDocument(request.prompt))) {
        const receipt = await this.reach(() => b.events(view.id, view.eventCount, 0, signal, true), signal, START_WAIT_MS).catch(() => undefined);
        const messages = receipt?.events.filter(e => e.type === "userMessage");
        accepted = messages?.length === 1 && messages[0]!.type === "userMessage" && messages[0]!.text === prompt;
      }
      if (!accepted) {
        if (this.cacheKey() === undefined) await b.close(view.id).catch(() => undefined);
        throw error;
      }
    }

    const stop = new AbortController();
    const onAbort = () => { stop.abort(); void b.cancel(view.id).catch(() => undefined); };
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort(); // Stopp, während der Prompt unterwegs war
    const approvals = this.answerPermissions(view, stop.signal);
    try {
      for (;;) {
        if (signal.aborted) throw new AbortError();
        let r: Awaited<ReturnType<CodexChatBackend["events"]>>;
        try {
          r = await this.reach(() => b.events(view.id, since, this.o.waitMs ?? 20_000, stop.signal, true), stop.signal);
        } catch (e) {
          // Der Server ist wieder da, kennt die Sitzung aber nicht mehr: er wurde neu gestartet.
          if ((e as { status?: unknown }).status === 404) { this.forget(view.id); throw new Error(SERVER_RESTARTED); }
          throw e;
        }
        since = r.next;
        let ended = false;
        for (const e of r.events) {
          if (e.type === "userMessage") continue;
          // Without proof the reported amount stays as it is and its basis open.
          emit((e.type === "usage" && subscription ? { ...e, costBasis: "subscription" } : e) as ChatEvent);
          if (isTerminal(e)) ended = true;
        }
        if (ended) return;
        if (r.state !== "running" && r.events.length === 0) {
          if (r.state === "failed" || r.state === "closed") this.forget(view.id);
          if (r.state === "closed" && !signal.aborted) throw new Error(SERVER_RESTARTED);
          if (r.state === "failed") throw new Error(`The ${this.agentName} session ended.`);
          return;
        }
      }
    } catch (e) {
      if (signal.aborted) throw new AbortError();
      throw e;
    } finally {
      signal.removeEventListener("abort", onAbort);
      stop.abort();
      await approvals.catch(() => undefined);
      // Ohne Chat-Schlüssel (Einzelaufruf): Sitzung gleich wieder beenden.
      if (this.cacheKey() === undefined) await b.close(view.id).catch(() => undefined);
    }
  }

  private forget(id: string) {
    for (const [k, v] of this.o.sessions) if (v === id) this.o.sessions.delete(k);
  }

  /** Offene Freigaben genau dieser Sitzung an die Chat-Karte geben, bis der Turn endet. */
  private async answerPermissions(view: CodingSessionView, signal: AbortSignal): Promise<void> {
    const b = this.o.backend;
    const handled = new Set<string>();
    let version: number | undefined;
    while (!signal.aborted) {
      let r: { version: number; items: InboxItem[] };
      try {
        r = await b.inbox(version, this.o.waitMs ?? 20_000, signal);
      } catch {
        if (signal.aborted) return;
        await new Promise((res) => setTimeout(res, 500));
        continue;
      }
      version = r.version;
      const acp = view.acpSessionId ?? (await b.session(view.id).catch(() => view)).acpSessionId;
      for (const item of r.items) {
        if (handled.has(item.id) || item.sessionId !== acp) continue;
        handled.add(item.id);
        const approve = this.o.policy?.approve;
        const call = { id: item.toolCallId, name: item.title, arguments: { kind: item.kind, ...(item.argument ? { argument: item.argument } : {}), detail: item.detail } };
        // Endet der Turn vorher (Server neu gestartet, Sitzung weg), wartet niemand mehr auf die Antwort.
        const ok = approve ? await Promise.race([approve(call, signal), aborted(signal)]) : false;
        if (signal.aborted) return;
        if (ok && !READ_ONLY_KINDS.has(item.kind)) await this.o.policy?.beforeWrite?.({ ...call, name: "CLI " + item.kind });
        if (signal.aborted) return;
        // Eine Antwort, die im Funkloch verloren ginge, ließe den Agenten für immer warten.
        await this.reach(() => b.answer(item.id, optionFor(item, ok)), signal).catch(() => undefined);
      }
    }
  }
}
