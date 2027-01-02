// BSD-223 Teil 4: Client für die /coding-Routen des based-servers (Web, Desktop, iPhone). Reines fetch, kein DOM.
// Long-Poll für Ereignisse und Inbox; das Token geht nur in den Authorization-Header.
import type { ChatImage } from "../messages.js";
import type { StoredChatEvent } from "../events.js";
import type { ChatConnections, CodingSessionState, CodingSessionView, CodingWork, SessionRun } from "./sessions.js";
import type { InboxItem } from "./inbox.js";
import type { CliSession } from "./history.js";
import type { AgentStatus, DoctorTool } from "./doctor.js";
import type { ChatGPTStatus, PlanStatus } from "./chatgpt.js";
import type { ClaudePlanStatus } from "./claude-plan.js";
import type { ComputeLevel } from "../routing.js";
import type { PlanModels } from "./plan-models.js";
import type { FileMatch } from "./files.js";

export class CodingAPIError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "CodingAPIError";
  }
}

/** Verständliche Meldung (404 auf /coding = Server ohne Coding-Agenten). */
export function codingErrorMessage(e: unknown): string {
  if (e instanceof CodingAPIError) {
    if (e.status === 401) return "The server didn't accept the token. Check Settings → Sync & server.";
    if (e.status === 404 && (e.message === "" || e.message === "not found")) return "This server has no coding agents. Start based-server with --coding-root <folder>.";
    return e.message || `The server answered ${e.status}.`;
  }
  if (e instanceof TypeError) return "Can't reach the server. Check your connection and Settings → Sync & server.";
  return e instanceof Error ? e.message : String(e);
}

export interface CodingAgentInfo { id: string; name: string; icon: string; note: string }

export class CodingClient {
  private readonly base: string;
  private readonly fetcher: typeof fetch;

  constructor(readonly opts: { url: string; token: string; fetch?: typeof fetch }) {
    this.base = opts.url.replace(/\/+$/, "");
    this.fetcher = opts.fetch ?? ((...a) => fetch(...a));
  }

  private async request<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const init: RequestInit = { method, headers: { Authorization: `Bearer ${this.opts.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) } };
    if (body !== undefined) init.body = JSON.stringify(body);
    if (signal) init.signal = signal;
    const res = await this.fetcher(this.base + path, init);
    const data = (await res.json().catch(() => undefined)) as { error?: string } | undefined;
    if (!res.ok && !(res.status === 502 && (path === "/coding/sessions" || path === "/coding/worktrees"))) throw new CodingAPIError(res.status, data?.error ?? "");
    return data as T;
  }

  async agents(): Promise<CodingAgentInfo[]> {
    return (await this.request<{ agents: CodingAgentInfo[] }>("GET", "/coding/agents")).agents;
  }

  async chatFolder(agent: string): Promise<string | undefined> {
    const data = await this.request<{ agents: CodingAgentInfo[]; cwd?: string }>("GET", "/coding/agents");
    if (!data.agents.some(a => a.id === agent)) return undefined;
    // Older servers only expose the common first coding root in subscription status.
    return data.cwd ?? (await this.chatgpt()).cwd;
  }

  /** Bleibende Kennung des Servers (`CodingWorkspace.place`), sobald die Liste einmal da war; ältere Server nennen keine. */
  place: string | undefined;

  async sessions(): Promise<CodingSessionView[]> {
    const r = await this.request<{ sessions: CodingSessionView[]; place?: string }>("GET", "/coding/sessions");
    this.place = r.place;
    return r.sessions;
  }

  /** Neue Sitzung; schlägt der Start fehl, kommt die Sitzung mit `state: "failed"` und `error` zurück. */
  changes(id:string):Promise<{branch?:string;base:string;diff:string}> {
    return this.request("GET","/coding/sessions/"+encodeURIComponent(id)+"/changes");
  }
  async removeWorktree(id:string) {
    await this.request("DELETE","/coding/sessions/"+encodeURIComponent(id)+"/changes");
  }
  create(input: { worktree?:boolean; account?: string; agent: string; cwd: string; mode?: string; resume?: string; handoffFrom?: string; effort?: ComputeLevel; model?: string; thinking?: string; purpose?: "chat" | "coding"; connections?: ChatConnections | undefined; work?: CodingWork | undefined; run?: SessionRun | undefined }): Promise<CodingSessionView> {
    return this.request("POST", input.worktree?"/coding/worktrees":"/coding/sessions", input.handoffFrom ? { ...input, carryTranscript: true } : input);
  }

  /** Modelle und Denkstufen, die ein Abo-Agent („codex“, „claude“) mit der Anmeldung dort anbietet. */
  models(agent: string, refresh = false, signal?: AbortSignal): Promise<PlanModels> {
    return this.request("GET", `/coding/models?agent=${encodeURIComponent(agent)}${refresh ? "&refresh=1" : ""}`, undefined, signal);
  }

  session(id: string): Promise<CodingSessionView> {
    return this.request("GET", `/coding/sessions/${encodeURIComponent(id)}`);
  }

  /** Ereignisse ab `since`; mit `waitMs` wartet der Server, bis es neue gibt (Long-Poll). `eventsOnly`: ohne `session`. */
  events(id: string, since: number, waitMs = 0, signal?: AbortSignal, eventsOnly = false): Promise<{ events: StoredChatEvent[]; next: number; state: CodingSessionState; session?: CodingSessionView }> {
    return this.request("GET", `/coding/sessions/${encodeURIComponent(id)}/events?since=${since}&wait=${waitMs}${eventsOnly ? "&session=0" : ""}`, undefined, signal);
  }

  /** `files` (BSD-313): @Dateien relativ zum Arbeitsordner der Sitzung, gehen als `resource_link` an den Agenten. */
  async prompt(id: string, prompt: string, files: readonly string[] = []): Promise<void> {
    await this.request("POST", `/coding/sessions/${encodeURIComponent(id)}/prompt`, files.length > 0 ? { prompt, files } : { prompt });
  }

  /** Separate route so older servers cannot silently discard the attachments. */
  async promptImages(id: string, prompt: string, images: readonly ChatImage[]): Promise<void> {
    await this.request("POST", `/coding/sessions/${encodeURIComponent(id)}/prompt-images`, { prompt, images });
  }

  /** BSD-313: Modus des Agenten (ACP, z. B. per ⇧Tab). */
  setAgentMode(id: string, mode: string): Promise<CodingSessionView> {
    return this.request("POST", `/coding/sessions/${encodeURIComponent(id)}/agent-mode`, { mode });
  }

  /** BSD-313: Dateien im Arbeitsordner der Sitzung für „@“ (nur unterhalb davon, .gitignore beachtet). */
  async files(id: string, query: string, limit = 30, signal?: AbortSignal): Promise<FileMatch[]> {
    return (await this.request<{ files: FileMatch[] }>("GET", `/coding/sessions/${encodeURIComponent(id)}/files?q=${encodeURIComponent(query)}&limit=${limit}`, undefined, signal)).files;
  }

  setMode(id: string, mode: string): Promise<CodingSessionView> {
    return this.request("POST", `/coding/sessions/${encodeURIComponent(id)}/mode`, { mode });
  }

  async cancel(id: string): Promise<void> {
    await this.request("POST", `/coding/sessions/${encodeURIComponent(id)}/cancel`, {});
  }

  async close(id: string): Promise<void> {
    await this.request("DELETE", `/coding/sessions/${encodeURIComponent(id)}`);
  }

  /** Offene Freigaben; mit `since` = letzte Version und `waitMs` als Long-Poll. */
  inbox(since?: number, waitMs = 0, signal?: AbortSignal): Promise<{ version: number; items: InboxItem[] }> {
    return this.request("GET", `/coding/inbox?${since !== undefined ? `since=${since}&` : ""}wait=${waitMs}`, undefined, signal);
  }

  /** Antwort auf eine Freigabe (`undefined` = abbrechen). */
  async answer(itemId: string, optionId: string | undefined): Promise<void> {
    await this.request("POST", `/coding/inbox/${encodeURIComponent(itemId)}`, { optionId: optionId ?? null });
  }

  async history(limit = 400): Promise<CliSession[]> {
    return (await this.request<{ sessions: CliSession[] }>("GET", `/coding/history?limit=${limit}`)).sessions;
  }

  historyTranscript(tool: string, id: string): Promise<{ session: CliSession; events: StoredChatEvent[]; size?: number }> {
    return this.request("GET", `/coding/history/${encodeURIComponent(tool)}/${encodeURIComponent(id)}`);
  }

  /**
   * Live: wartet bis zu `waitMs`, ob das CLI weiterschreibt. `unchanged` = nichts Neues, sonst das ganze Transkript.
   * `size` ist der nächste `since`.
   */
  watchTranscript(tool: string, id: string, since: number, waitMs = 25_000, signal?: AbortSignal): Promise<{ size: number; unchanged: true } | { session: CliSession; events: StoredChatEvent[]; size: number; unchanged?: undefined }> {
    return this.request("GET", `/coding/history/${encodeURIComponent(tool)}/${encodeURIComponent(id)}?since=${since}&wait=${waitMs}`, undefined, signal);
  }

  doctor(): Promise<{ tools: DoctorTool[]; agents: AgentStatus[] }> {
    return this.request("GET", "/coding/doctor");
  }

  /** BSD-257: Ist Codex auf dem Server installiert und mit ChatGPT angemeldet? */
  accountStatus(id:string):Promise<PlanStatus> {
    return this.request("GET","/coding/accounts/"+encodeURIComponent(id)+"/status");
  }
  chatgpt(): Promise<ChatGPTStatus> {
    return this.request("GET", "/coding/chatgpt");
  }

  /** Ist Claude Code auf dem Server installiert und angemeldet (Claude-Abo)? */
  claude(): Promise<ClaudePlanStatus> {
    return this.request("GET", "/coding/claude");
  }

  testAgent(agentId: string): Promise<{ ok: boolean; message: string }> {
    return this.request("POST", `/coding/doctor/${encodeURIComponent(agentId)}/test`, {});
  }
}
