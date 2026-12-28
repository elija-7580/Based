// BSD-223 Teil 4: Zustand der Coding-Ansicht (#coding). Spricht über `CodingClient` mit dem based-server:
// Sitzungsliste, gewählte Sitzung (Ereignisse per Long-Poll), Freigabe-Inbox (Long-Poll auf die Version).
// Läuft im Hauptthread; ein Modell je Server-Konfiguration.
import { CodingAPIError, CodingClient, codingErrorMessage, foldTranscript, type CodingAgentInfo, type CodingSessionView, type CodingWork, type FileMatch, type InboxItem, type StoredChatEvent, type TranscriptItem } from "@based/brain";

export interface CodingUIState {
  agents: CodingAgentInfo[];
  sessions: CodingSessionView[];
  selected: string | undefined;
  /** Ereignisse der gewählten Sitzung. */
  events: StoredChatEvent[];
  items: TranscriptItem[];
  inbox: InboxItem[];
  error: string | undefined;
  loading: boolean;
  /** Eine Sitzung wird gerade geöffnet; ein zweiter Klick legte dieselbe noch einmal an. */
  creating: boolean;
}

const EMPTY: CodingUIState = { agents: [], sessions: [], selected: undefined, events: [], items: [], inbox: [], error: undefined, loading: true, creating: false };
const LONG_POLL_MS = 20_000;
const LIST_MS = 5_000;

// The transcript already renders the target from ACP input. Keep the original event for handoff.
function displayEvent(event: StoredChatEvent): StoredChatEvent {
  if (event.type !== "toolUse" || typeof event.name !== "string") return event;
  const input = event.input;
  if (!input || typeof input !== "object" || !("path" in input) || typeof input.path !== "string") return event;
  const verb = event.name.split(" ", 1)[0];
  return input.path && (verb === "Read" || verb === "Edit" || verb === "Write") && event.name === verb + " " + input.path
    ? { ...event, name: verb } : event;
}

/**
 * Ereignisse kommen nur hinten dazu: Nachrichten und beendete Antworten bleiben dieselben Objekte. Sonst zeichnet jedes
 * Textstück des Agenten den ganzen Verlauf neu.
 */
export function keepFinished(before: readonly TranscriptItem[], now: readonly TranscriptItem[]): TranscriptItem[] {
  return now.map((item, i) => {
    const old = before[i];
    return old && old.id === item.id && (old.kind === "user" || old.turn.done) ? old : item;
  });
}

export class CodingModel {
  readonly client: CodingClient;
  private state: CodingUIState = EMPTY;
  private readonly listeners = new Set<() => void>();
  private eventsLoop: AbortController | undefined;
  private inboxLoop: AbortController | undefined;
  private started = false;
  private watchers = 0;
  private watching: (() => void) | undefined;
  /** Meldung der Schleifen, wenn die Verbindung weg war: sie geht mit der nächsten Antwort, die Meldung eines Knopfs nicht. */
  private lost: string | undefined;
  /**
   * BSD-408: Jede Änderung von hier zählt hoch, getrennt für die Rechte (`mode`) und den Modus des Agenten (⇧Tab).
   * Eine Antwort, die vor der letzten lokalen Änderung angefragt wurde, kennt den neuen Wert noch nicht und darf ihn
   * nicht überschreiben. `chain`: je Feld geht eine Anfrage nach der anderen hinaus. Sonst könnten zwei Änderungen den
   * Server vertauscht erreichen, und die ältere, vielleicht weitere Erlaubnis bliebe stehen.
   */
  private readonly changes = new Map<string, { epoch: number; pending: number; chain: Promise<unknown>; confirmed: string | undefined }>();

  constructor(opts: { url: string; token: string; fetch?: typeof fetch }, private readonly retryMs = 3000, private readonly listMs = LIST_MS) {
    this.client = new CodingClient(opts);
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = (): CodingUIState => this.state;

  private set(patch: Partial<CodingUIState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  private drop(e: unknown) { this.lost = codingErrorMessage(e); this.set({ error: this.lost }); }
  private back() {
    if (this.lost !== undefined && this.state.error === this.lost) this.set({ error: undefined });
    this.lost = undefined;
  }

  /** Solange eine Ansicht offen ist: verbinden (auch nach einem Fehler von selbst) und die Liste frisch halten. */
  watch(): () => void {
    if (this.watchers++ === 0) {
      let busy = false;
      const tick = async () => {
        if (busy || globalThis.document?.hidden) return;
        busy = true;
        try { if (this.started) await this.syncSessions(); else await this.start(); } finally { busy = false; }
      };
      const now = () => void tick();
      const timer = setInterval(now, this.listMs);
      globalThis.document?.addEventListener("visibilitychange", now);
      globalThis.addEventListener?.("online", now);
      this.watching = () => { clearInterval(timer); globalThis.document?.removeEventListener("visibilitychange", now); globalThis.removeEventListener?.("online", now); };
      now();
    }
    let open = true;
    return () => { if (!open) return; open = false; if (--this.watchers === 0) { this.watching?.(); this.watching = undefined; } };
  }

  /** Die Liste vom Server, ohne zu überschreiben, was hier noch unterwegs ist. */
  private async syncSessions(): Promise<void> {
    const before = new Map(this.state.sessions.map((s) => [s.id, [this.changesOf(s.id, "mode").epoch, this.changesOf(s.id, "agentMode").epoch] as const]));
    let list: CodingSessionView[];
    // Still: die Schleifen melden eine verlorene Verbindung schon.
    try { list = await this.client.sessions(); } catch { return; }
    this.back();
    const sessions = list.map((s) => {
      const cur = this.state.sessions.find((x) => x.id === s.id), at = before.get(s.id);
      if (!cur || !at) return s;
      const mode = this.changesOf(s.id, "mode"), agent = this.changesOf(s.id, "agentMode");
      return {
        ...s,
        ...(mode.pending || mode.epoch !== at[0] ? { mode: cur.mode } : {}),
        ...(agent.pending || agent.epoch !== at[1] ? { agentMode: cur.agentMode } : {}),
        // Den Stand der offenen Sitzung führen ihre Ereignisse.
        ...(s.id === this.state.selected && s.state !== "closed" && s.state !== "failed" ? { state: cur.state } : {}),
      } as CodingSessionView;
    });
    // Eben erst angelegt: die Liste war da schon unterwegs.
    sessions.push(...this.state.sessions.filter((s) => !before.has(s.id) && !list.some((x) => x.id === s.id)));
    if (JSON.stringify(sessions) !== JSON.stringify(this.state.sessions)) this.set({ sessions });
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    try {
      const [agents, sessions] = await Promise.all([this.client.agents(), this.client.sessions()]);
      this.lost = undefined;
      this.set({ agents, sessions, loading: false, error: undefined });
      void this.runInbox();
    } catch (e) {
      this.started = false;
      this.set({ loading: false });
      this.drop(e);
    }
  }

  stop(): void {
    this.watching?.();
    this.watching = undefined;
    this.watchers = 0;
    this.started = false;
    this.eventsLoop?.abort();
    this.inboxLoop?.abort();
  }

  /** Fehler anzeigen statt werfen (Knöpfe). */
  private async guard<T>(f: () => Promise<T>): Promise<T | undefined> {
    try {
      const r = await f();
      if (this.state.error) this.set({ error: undefined });
      return r;
    } catch (e) {
      this.set({ error: codingErrorMessage(e) });
      return undefined;
    }
  }

  async refreshAgents(){
    const agents=await this.guard(()=>this.client.agents());
    if(agents)this.set({agents});
  }

  async refreshSessions(): Promise<void> {
    const sessions = await this.guard(() => this.client.sessions());
    if (sessions) this.set({ sessions });
  }

  select(id: string | undefined): void {
    if (id === this.state.selected) return;
    this.eventsLoop?.abort();
    this.set({ selected: id, events: [], items: [] });
    if (id) void this.runEvents(id);
  }

  async create(input: { worktree?:boolean; account?:string; agent: string; cwd: string; mode?: string; resume?: string; handoffFrom?: string; work?: CodingWork }): Promise<CodingSessionView | undefined> {
    if (this.state.creating) return undefined;
    this.set({ creating: true });
    const s = await this.guard(() => this.client.create(input)).finally(() => this.set({ creating: false }));
    if (!s) return undefined;
    await this.refreshSessions();
    if (s.state === "failed") this.set({ error: s.error ?? "The agent could not be started." });
    this.select(s.id);
    return s;
  }

  /** `files` (BSD-313): @Dateien relativ zum Arbeitsordner. */
  async send(text: string, files: readonly string[] = []): Promise<boolean> {
    const id = this.state.selected;
    if (!id || !text.trim()) return false;
    const ok = await this.guard(async () => { await this.client.prompt(id, text, files); return true; });
    if (ok) this.patchSession(id, { state: "running" });
    return ok === true;
  }

  async cancel(): Promise<void> {
    const id = this.state.selected;
    if (id) await this.guard(() => this.client.cancel(id));
  }

  async setMode(mode: string): Promise<void> {
    const id = this.state.selected;
    // Die Rechte zeigen erst den neuen Wert, wenn der Server ihn bestätigt hat.
    if (id) await this.change(id, "mode", () => this.client.setMode(id, mode));
  }

  /** BSD-313: Modus des Agenten (⇧Tab). */
  async setAgentMode(mode: string): Promise<void> {
    const id = this.state.selected;
    if (!id) return;
    const done = this.change(id, "agentMode", () => this.client.setAgentMode(id, mode));
    this.patchSession(id, { agentMode: mode });
    await done;
  }

  private changesOf(id: string, field: "mode" | "agentMode") {
    const key = `${id}:${field}`;
    let c = this.changes.get(key);
    if (!c) this.changes.set(key, c = { epoch: 0, pending: 0, chain: Promise.resolve(), confirmed: undefined });
    return c;
  }

  /** Ein Feld am Server ändern. Nur dieses Feld kommt aus der Antwort; das andere kann inzwischen neuer sein. */
  private async change(id: string, field: "mode" | "agentMode", request: () => Promise<CodingSessionView>): Promise<void> {
    const c = this.changesOf(id, field);
    const epoch = ++c.epoch;
    if (c.pending++ === 0) c.confirmed = this.state.sessions.find((s) => s.id === id)?.[field];
    const run = c.chain.then(async () => {
      // Schon wieder umgeschaltet, bevor diese Anfrage dran war: nur die neueste zählt.
      if (epoch !== c.epoch) return;
      const s = await this.guard(request);
      if (s) c.confirmed = s[field];
    }).finally(() => { c.pending--; });
    c.chain = run;
    await run;
    if (epoch === c.epoch) this.patchSession(id, { [field]: c.confirmed } as Partial<CodingSessionView>);
  }

  /** BSD-313: Dateien für „@“ (Fehler = keine Treffer, kein Banner). */
  async searchFiles(query: string, signal?: AbortSignal): Promise<FileMatch[]> {
    const id = this.state.selected;
    if (!id) return [];
    return this.client.files(id, query, 30, signal).catch(() => []);
  }

  async close(id: string): Promise<void> {
    await this.guard(() => this.client.close(id));
    await this.refreshSessions();
  }

  async answer(itemId: string, optionId: string | undefined): Promise<void> {
    const gone = await this.guard(async () => {
      // 404: die Frage ist schon beantwortet oder abgebrochen. Bei jedem anderen Fehler wartet der Agent noch, sie bleibt stehen.
      try { await this.client.answer(itemId, optionId); } catch (e) { if (!(e instanceof CodingAPIError && e.status === 404)) throw e; }
      return true;
    });
    if (gone) this.set({ inbox: this.state.inbox.filter((i) => i.id !== itemId) });
  }

  private patchSession(id: string, patch: Partial<CodingSessionView>) {
    this.set({ sessions: this.state.sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  }

  private async runEvents(id: string): Promise<void> {
    const ctl = new AbortController();
    this.eventsLoop = ctl;
    let since = 0;
    while (!ctl.signal.aborted) {
      try {
        const mode = this.changesOf(id, "mode"), agent = this.changesOf(id, "agentMode");
        const modeEpoch = mode.epoch, agentEpoch = agent.epoch;
        const r = await this.client.events(id, since, since === 0 ? 0 : LONG_POLL_MS, ctl.signal);
        if (ctl.signal.aborted) return;
        this.back();
        since = r.next;
        // BSD-313: Befehle und Modus des Agenten kommen mit jeder Antwort (auch ohne neue Ereignisse).
        if (r.session) {
          const cur = this.state.sessions.find((s) => s.id === id);
          // Während eine Änderung unterwegs ist oder seit der Anfrage eine kam, gilt der lokale Wert; sonst der des
          // Servers, auch für die Rechte (ein anderes Gerät kann sie geändert haben).
          const agentMode = agentEpoch === agent.epoch && agent.pending === 0 ? r.session.agentMode : cur?.agentMode;
          const permission = modeEpoch === mode.epoch && mode.pending === 0 ? r.session.mode : cur?.mode;
          if(cur && cur.limit?.message!==r.session.limit?.message)this.patchSession(id,{limit:r.session.limit});
          if (cur && permission !== undefined && cur.mode !== permission) this.patchSession(id, { mode: permission });
          if (cur && (cur.agentMode !== agentMode || JSON.stringify(cur.commands) !== JSON.stringify(r.session.commands) || JSON.stringify(cur.modes) !== JSON.stringify(r.session.modes))) {
            this.patchSession(id, { agentMode, commands: r.session.commands, modes: r.session.modes });
          }
        }
        if (r.events.length > 0) {
          const events = [...this.state.events, ...r.events];
          this.set({ events, items: keepFinished(this.state.items, foldTranscript(events.map(displayEvent)).items) });
        }
        else if (r.state !== "running" && r.state !== "starting") await new Promise((res) => setTimeout(res, this.retryMs));
        const cur = this.state.sessions.find((s) => s.id === id);
        if (cur && cur.state !== r.state) this.patchSession(id, { state: r.state });
        if (r.state === "closed" || r.state === "failed") return;
      } catch (e) {
        if (ctl.signal.aborted) return;
        if (e instanceof CodingAPIError && e.status === 404) {
          // Der Server hält Sitzungen nur im Speicher; nach einem Neustart gibt es diese nicht mehr.
          this.set({ sessions: this.state.sessions.filter((s) => s.id !== id), selected: undefined, events: [], items: [], error: "This session ended with the server. Start a new one, or continue it from the CLI history." });
          return;
        }
        this.drop(e);
        await new Promise((res) => setTimeout(res, this.retryMs));
      }
    }
  }

  private async runInbox(): Promise<void> {
    const ctl = new AbortController();
    this.inboxLoop = ctl;
    let version: number | undefined;
    while (!ctl.signal.aborted) {
      try {
        const r = await this.client.inbox(version, version === undefined ? 0 : LONG_POLL_MS, ctl.signal);
        if (ctl.signal.aborted) return;
        this.back();
        const same = r.version === version;
        version = r.version;
        if (!same) this.set({ inbox: r.items });
        // Antwortet ein Server ohne zu warten, nicht im Kreis fragen.
        else await new Promise((res) => setTimeout(res, this.retryMs));
      } catch (e) {
        if (ctl.signal.aborted) return;
        this.drop(e);
        await new Promise((res) => setTimeout(res, this.retryMs));
      }
    }
  }
}
