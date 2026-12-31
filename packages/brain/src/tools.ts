// Agent-Parität (docs/agent-parity.md): DIE Werkzeug-Schicht über dem Workspace. Jedes Werkzeug ist hier genau einmal
// gebaut (Dateien unter tools/), ausgeführt auf dem WorkspaceStore. Der MCP-Server (apps/server/src/mcp.ts) meldet
// sie nur an und reicht durch; Baseds eigene Agenten (worker/chat.ts, agent-engine.ts) benutzen dieselbe Instanz-Art.
//
// Regeln, die hier für alle gelten (nicht je Werkzeug):
// - Argumente werden vor dem Lauf gegen das Schema geprüft; die Meldung sagt, was richtig wäre.
// - Jedes synchrone Schreib-Werkzeug ist EINE Transaktion (`store.atomic`): ein Undo-Schritt, alles oder nichts –
//   auch wenn es intern mehrere Kern-Funktionen aufruft. Wirft der Rumpf, ist nichts geschrieben.
// - Geschrieben wird als Agent (BSD-522: Herkunft „ai“/„mixed“, Autor je Block).
// - `undo_last` nimmt den letzten eigenen Schreib-Aufruf zurück (genau diesen Schritt, auch wenn danach der Mensch
//   weitergeschrieben hat; was seither geändert wurde, bleibt).
import { applyCommitment, commitmentTool } from "./tools/commitment.js";
import type { BriefingSource } from "./home/sourceState.js";
import { formNote } from "./formText.js";
import {
  canonicalEqual,
  attachSearchIndex, heldBacklinks, isPageLike, parseObjectLink, isTrashed, MarkdownExporter, MarkdownImporter, markdownWithDateMentions, pageFormat, titleOf,
  type Author, type Block, type BoardFileInfo, type BookmarkMeta, type JSONValue, type SearchFilters, type SearchIndex, type WorkspaceStore,
} from "@based/core";
import { AgentStore } from "./agents/store.js";
import { mayAppend, routineTarget, writeScope } from "./agents/writeScope.js";
import { asksInConversation, inConversation, isConversationTurn, START_BACKGROUND_TASK } from "./agents/conversation.js";
import { answerOnly } from "./agents/inquiry.js";
import { startsForeign, startsRuns } from "./agents/foreignReads.js";
import { AGENT_TYPE, getRecord, listRecords, MAIN_AGENT_ID, RUN_TYPE, updateRecord, type AgentData, type RunData } from "./agents/records.js";
import type { ToolHost, ToolResult } from "./engine.js";
import type { ToolSpec } from "./messages.js";
import { AgentBrain } from "./agentbrain/store.js";
import { Recall, type RecallDeps } from "./recall/recall.js";
import { RelationGraph } from "./recall/graph.js";
import { checkArgs, obj, PAGE_URI, ToolError, type Args, type ToolDef, type ToolGroup } from "./tools/base.js";
import { describeChanges, dryRunText } from "./tools/preview.js";
import { createToolRequest, resolveToolRequest, runApprovedRequests } from "./tools/requests.js";
import { historyTools, type HistoryHost } from "./tools/history.js";
import { workspaceCalendarTools } from "./tools/calendar-tools.js";
import { meetingTools } from "./tools/meetings.js";
import { gatewayTools } from "./tools/gateway.js";
export { MORE_TOOLS, RUN_TOOL, unwrap } from "./tools/gateway.js";
import type { ToolCtx } from "./tools/context.js";
import { Databases } from "./tools/databases.js";
import { pageTools } from "./tools/pages.js";
import { blockTools } from "./tools/blocks.js";
import { boardTools } from "./tools/boards.js";
import { databaseTools } from "./tools/database-tools.js";
import { brainTools } from "./tools/brain-tools.js";
import { agentTools } from "./tools/agent-tools.js";
import { startBackgroundTask, teamTools } from "./tools/team-tools.js";
import { graphTools } from "./tools/graph-tools.js";
import { inboxTools } from "./tools/inbox-tools.js";
import { appTools } from "./tools/app-tools.js";
import { crmTools } from "./tools/crm-tools.js";
import { guideTools } from "./tools/guide.js";
import { workspaceTools } from "./tools/workspace.js";
import { driveTools } from "./tools/drive-tools.js";

export { domainTools, MCP_COMMANDS } from "./tools/domain-tools.js";
export { PAGE_URI, ToolError, putMarkdownBlocks, checkArgs, type Args, type ToolDef, type ToolGroup, type ToolRunContext } from "./tools/base.js";
export type { ToolCtx } from "./tools/context.js";
export type { HistoryHost } from "./tools/history.js";
export { agentsWorkFreely, answerToolRequest, createToolRequest, isToolRequest, openToolRequests, requestEffect, runApprovedHostRequests, type OpenToolRequest } from "./tools/requests.js";
export { Databases, type ViewArgs } from "./tools/databases.js";
export { GUIDE } from "./tools/guide.js";
export * from "./tools/runs.js";

export const TOOL_GROUPS: readonly ToolGroup[] = ["pages", "blocks", "boards", "files", "databases", "brain", "agents", "team"];

/** Was in der kurzen Werkzeugliste steht: suchen, lesen, Seiten schreiben, Zeilen, Gedächtnis, Undo. */
const CORE_TOOLS: ReadonlySet<string> = new Set([
  "based_guide", "search", "read_page", "list_pages", "create_page", "append_markdown", "update_page", "read_blocks", "edit_blocks",
  "list_databases", "database_schema", "query_database", "add_row", "update_row", "recall", "remember", "undo_last", "open_link",
]);

export interface WorkspaceToolsOptions {
  /** Only the app and server runner can dispatch a confirmed choice in the personal conversation. */
  commitmentApprovals?: boolean;
  /** Eigene Suche (z. B. der Index, den der Store-Host ohnehin pflegt). Ohne: `index` bzw. ein eigener Volltextindex. */
  search?: (query: string, limit: number, filters?: SearchFilters) => { pageID: string; snippet?: string | undefined }[];
  /** Der Suchindex des Hosts (auch für `recall`). Ohne: eigener Index, beim ersten Gebrauch gebaut. */
  index?: () => SearchIndex;
  /** Relationen-Graph und Agent Brain des Hosts (ohne: eigene, beim ersten Gebrauch). */
  graph?: () => RelationGraph;
  brain?: () => AgentBrain;
  /** Vektor-Index und Modell für die Suche nach Bedeutung, wenn eingeschaltet und geladen. */
  vectors?: RecallDeps["vectors"];
  /** Bild-Vektoren für `recall` (Fotos nach ihrem Inhalt finden), wenn der Host ein Modell dafür hat. */
  images?: RecallDeps["images"];
  /**
   * BSD-522: Als wer die Werkzeuge schreiben (Herkunft: Seite „ai“/„mixed“, Autor je Block). Ohne: wer gerade am Store
   * eingetragen ist (z. B. der MCP-Client), sonst „Based agent“ – diese Werkzeuge benutzen immer Agenten.
   */
  actor?: Author;
  /**
   * Was der Host aus den Bytes einer Datei weiß (Art, Größe, Bildmaße, PDF-Seiten) – ergänzt, was die Records kennen,
   * damit ein Agent Dateien aufs Board legen kann. Ohne: nur das Wissen der Records.
   */
  fileInfo?: (ref: string) => Partial<BoardFileInfo> | undefined;
  /**
   * Was der Host vor einem Aufruf erledigen muss und wofür er warten muss (z. B. PDFs im Dateispeicher vermessen,
   * bevor `draw_board` sie anordnet). Läuft nur über `call()`; die Werkzeuge selbst bleiben synchron und eine Transaktion.
   */
  before?: (name: string, input: JSONValue) => Promise<void> | void;
  /** Vorschau eines Links (Titel, Beschreibung, Bild), wenn der Host sie in `before` geholt hat. */
  linkPreview?: (url: string) => BookmarkMeta | undefined;
  /** Versionsverlauf des Hosts (in der App der Store-Worker). Ohne: keine Verlaufs-Werkzeuge. */
  history?: () => HistoryHost | undefined;
  /** Nur diese Bereiche anbieten (ohne: alle). */
  groups?: readonly ToolGroup[];
  /**
   * Werkzeuge, die nur dieser Host bauen kann (Netz, Dateisystem, Dateispeicher), z. B. `upload_file` am Server. Sie
   * stehen in derselben Liste und laufen durch dieselbe Prüfung.
   */
  extra?: (ctx: ToolCtx) => ToolDef[];
  /**
   * BSD-609 (statt der Ablehnung aus BSD-608): wo der Mensch eine Rückfrage in diesem Host beantwortet, für den Satz an
   * die KI-App („Asked the user in <place> …“). Based Notes Beta zeigt sie unter Settings → Connect AI apps.
   * Ohne: „Based's inbox“.
   */
  requestPlace?: string;
}

/** So viele Teile gibt die Leitung eines Squads in einem Lauf höchstens weiter (Schutz vor Schleifen und Kosten). */
export const SQUAD_HANDOFFS_MAX = 24;
const OUTSIDE_SCOPE_ROW = "Outside this agent's write scope. Return the answer for Based to attach to the assigned row.";
const OUTSIDE_SCOPE = "Outside this agent's write scope. Nothing was written. Put the full content in your answer and say that it is not saved as a page.";

const DEFAULT_ACTOR: Author = { kind: "agent", name: "Based agent" };

/**
 * Probelauf (`dry_run: true`, nach AnyTypes Agenten-API v2, Regel C9): nur für synchrone Schreib-Werkzeuge dieser
 * Bereiche, deren Wirkung ganz im Workspace liegt (Kern-Logik, eine Transaktion) – nicht für Werkzeuge des Hosts
 * (`extra`: Teilen, Dateien am Server …), nicht für wartende und nicht für `undo_last`. Das Argument steht nicht im
 * Schema (die kurze Werkzeugliste bliebe sonst nicht kurz); die Anleitung nennt es einmal.
 */
const DRY_RUN_GROUPS: ReadonlySet<ToolGroup> = new Set(["pages", "blocks", "boards", "databases"]);

export class WorkspaceTools implements ToolHost {
  private readonly defs = new Map<string, ToolDef>();
  /** Werkzeuge, die `dry_run` nehmen (siehe DRY_RUN_GROUPS). */
  private readonly dryable = new Set<string>();
  private ownIndex: ReturnType<typeof attachSearchIndex> | undefined;
  private ownGraph: ReturnType<typeof RelationGraph.attach> | undefined;
  private ownBrain: AgentBrain | undefined;
  /**
   * Undo-Schritt des letzten Schreib-Aufrufs je Agent (für `undo_last`) mit dem Namen des Werkzeugs. Je Agent, weil
   * sich am Server mehrere MCP-Clients diese Instanz teilen: keiner nimmt den Schritt eines anderen zurück.
   */
  private readonly lastWrite = new Map<string, { step: number; tool: string }>();
  readonly ctx: ToolCtx;
  /** Undo-Kennungen gelten nur für diesen Lauf der App (die Schrittnummern des Stores beginnen danach neu). */
  private readonly undoSession = Math.random().toString(36).slice(2, 10);
  get undoSessionID(): string { return this.undoSession; }
  private readonly gateway = new Map(gatewayTools(() => this.all).map((d) => [d.spec.name, d] as const));

  constructor(readonly store: WorkspaceStore, private readonly opts: WorkspaceToolsOptions = {}) {
    this.ctx = this.context();
    const groups = opts.groups ? new Set(opts.groups) : undefined;
    const extra = opts.extra?.(this.ctx) ?? [];
    const hostOwn = new Set(extra.map((d) => d.spec.name));
    const all = [...guideTools(), ...pageTools(this.ctx), ...(opts.history ? historyTools(this.ctx, opts.history) : []), ...workspaceTools(this.ctx), ...meetingTools(this.ctx), ...workspaceCalendarTools(this.ctx), ...blockTools(this.ctx), ...boardTools(this.ctx), ...driveTools(this.ctx), ...databaseTools(this.ctx, !groups || groups.has("pages")), ...brainTools(this.ctx), ...agentTools(this.ctx), ...teamTools(this.ctx), ...(opts.commitmentApprovals ? [commitmentTool] : []), ...graphTools(this.ctx), ...inboxTools(this.ctx), ...crmTools(this.ctx), ...appTools(this.ctx), ...extra, this.undoTool(), this.openLinkTool()];
    for (const d of all) {
      if (groups && !groups.has(d.group)) continue;
      if (this.defs.has(d.spec.name)) throw new Error(`Tool ${d.spec.name} is defined twice`);
      this.defs.set(d.spec.name, CORE_TOOLS.has(d.spec.name) ? { ...d, core: true } : d);
      if (d.write && !d.wait && DRY_RUN_GROUPS.has(d.group) && !hostOwn.has(d.spec.name) && d.spec.name !== "undo_last") this.dryable.add(d.spec.name);
    }
  }

  dispose() {
    this.ownIndex?.dispose();
    this.ownIndex = undefined;
    this.ownGraph?.dispose();
    this.ownGraph = undefined;
  }

  get specs(): ToolSpec[] {
    return [...this.defs.values()].map((d) => d.spec);
  }

  /** Die Definition eines Werkzeugs (Bereich, schreibend, zerstörend) – für Hosts, die es anmelden. */
  def(name: string): ToolDef | undefined {
    return this.defs.get(name) ?? this.gateway.get(name);
  }

  /**
   * Die kurze Werkzeugliste: Kernwerkzeuge plus `more_tools` und `run_tool` (tools/gateway.ts). Aufrufbar bleibt
   * jedes Werkzeug; `run_tool` packt der Host mit `unwrap` aus, bevor er Rechte prüft.
   */
  get compact(): ToolDef[] {
    return [...this.all.filter((d) => d.core), ...this.gateway.values()];
  }

  get all(): ToolDef[] {
    return [...this.defs.values()];
  }

  /**
   * Als Werkzeug-Host für eine Engine mit kurzer Liste: alle Werkzeuge sind aufrufbar, das Modell sieht `listed`
   * (Kern + more_tools/run_tool).
   */
  host(runID?: string): { asks: (name: string) => boolean; recordsWrites: (name: string) => boolean; specs: ToolSpec[]; listed: string[]; isWrite: (name: string) => boolean; call: WorkspaceTools["call"] } {
    const compact = this.compact.map((d) => d.spec);
    return {
      specs: [...this.specs, ...compact.filter((c) => !this.defs.has(c.name))],
      listed: compact.map((s) => s.name),
      isWrite: (name) => this.isWrite(name),
      asks: (name) => {
        const run = runID ? getRecord<RunData>(this.store, RUN_TYPE, runID)?.data : undefined;
        return !!run && asksInConversation(run) && name !== "remember" && this.def(name)?.write === true;
      },
      recordsWrites: (name) => !!runID && name !== "remember",
      call: (name, input, signal, actor) => runID ? this.callForRun(runID, name, input, signal) : this.call(name, input, signal, actor),
    };
  }

  /** Re-read both lease and profile at dispatch, after any approval. Never trust a model-supplied actor. */
  async callForRun(runID: string, name: string, input: JSONValue, signal?: AbortSignal, connected?: readonly BriefingSource[]): Promise<ToolResult> {
    const def = this.def(name);
    if (def?.write || startsRuns(name) || name === "use_decision") {
      const source = getRecord<RunData>(this.store, RUN_TYPE, runID);
      if (source && answerOnly(source.data)) return { text: "Answer this question without starting work.", isError: true };
    }
    // Squads auf dem Server (22. 12. 2026): Die Leitung verteilt mit `delegate_task`. Nur sie darf das, die Weitergabe
    // hängt immer an ihrem eigenen Lauf (Modelle lassen `parent_run` weg oder nennen einen fremden), und es gibt eine
    // Obergrenze. Sonst könnte jeder Lauf, auch einer, der fremde Mail liest, Läufe anderer Agenten starten.
    if (name === "delegate_task") {
      const lead = getRecord<RunData>(this.store, RUN_TYPE, runID)?.data;
      if (signal?.aborted || lead?.status !== "running" || typeof lead.squadID !== "string" || (lead.parentID && !inConversation(lead)))
        return { text: "Only the lead of a squad can hand out parts of its task. Do this part yourself.", isError: true };
      const handed = listRecords<RunData>(this.store, RUN_TYPE).filter(r => r.data.parentID === runID).length;
      if (handed >= SQUAD_HANDOFFS_MAX) return { text: `This run already handed out ${handed} parts. Finish with what is there.`, isError: true };
      const args = input !== null && typeof input === "object" && !Array.isArray(input) ? input : {};
      return this.handOut(runID, name, { ...args, parent_run: runID }, signal);
    }
    // Aufträge neben dem Gespräch: gebunden an die Nachricht, die gerade beantwortet wird, nie an eine, die das Modell nennt.
    if (name === START_BACKGROUND_TASK && def) {
      if (signal?.aborted) return { text: "Stopped.", isError: true };
      try { return { text: startBackgroundTask(this.store, runID, checkArgs(def, input)), isError: false }; } catch (e) { return this.failed(name, e); }
    }
    if (name === "use_decision") return this.useDecision(runID, input);
    if (!def?.write) return this.call(name, input, signal);
    const run = getRecord<RunData>(this.store, RUN_TYPE, runID)?.data;
    if (signal?.aborted || run?.status !== "running" || !run.lease || run.lease.until <= this.store.now())
      return { text: "This write requires an active run.", isError: true };
    const agent = getRecord<AgentData>(this.store, AGENT_TYPE, run.agentID);
    if (!agent && run.agentID !== MAIN_AGENT_ID) return { text: "Agent no longer available.", isError: true };
    const model = run.modelRef ?? run.model;
    const actor: Author = { kind: "agent", name: agent?.name ?? "Main agent", ...(model ? { model } : {}) };
    if (name === commitmentTool.spec.name) {
      try { return await applyCommitment(this.store, runID, input, actor, signal, connected); }
      catch (e) { return this.failed(name, e); }
    }
    // Memory has its own attribution and permission rules. All other writes default to denied.
    if (name === "remember") return this.call(name, input, signal, actor);
    // Elijá 22. 12.: Was der Mensch einzeln erlaubt hat, darf auch außerhalb der Schreibziele geschrieben werden: genau
    // dieser Aufruf, genau einmal. Der Beleg steht am Lauf und ist verbraucht, bevor etwas geschieht.
    if (run.grantedCall?.name === name && canonicalEqual(run.grantedCall.arguments, input)) {
      this.store.transact("Record approved agent write", tx =>
        updateRecord<RunData>(tx, RUN_TYPE, runID, d => { delete d.grantedCall; d.writeAttempt = name; }), { undoable: false });
      return this.handOut(runID, name, input, signal, actor);
    }
    // Im Gespräch schreibt der Hauptagent im Auftrag des Nutzers. Ob er vorher fragt, haben Modus und Regeln schon
    // entschieden (`executeTool`); nach fremdem Text fragt er immer (`asks`). Eigene Schreibziele gehen vor.
    if (isConversationTurn(run) && run.agentID === MAIN_AGENT_ID && !startsForeign(run) && writeScope(this.store, MAIN_AGENT_ID) === undefined) {
      this.store.transact("Record agent write intent", tx =>
        updateRecord<RunData>(tx, RUN_TYPE, runID, d => { d.writeAttempt = name; }), { undoable: false });
      return this.handOut(runID, name, input, signal, actor);
    }
    if (name === "append_markdown") {
      try {
        const request = this.takeDryRun(name, input);
        const args = checkArgs(def, request.input);
        // Routine mit eigener Zielseite: genau dort darf ihr Lauf anhängen, auch ohne Schreibziel.
        if (typeof args.id === "string" && (mayAppend(this.store, run.agentID, args.id) || routineTarget(this.store, run.scheduleID) === args.id)) {
          if (!request.dry) this.store.transact("Record agent write intent", tx =>
            updateRecord<RunData>(tx, RUN_TYPE, runID, d => { d.writeAttempt = name; }), { undoable: false });
          return this.callSync(name, input, actor);
        }
      } catch (e) { return this.failed(name, e); }
    }
    return { text: run.taskRowID ? OUTSIDE_SCOPE_ROW : OUTSIDE_SCOPE, isError: true };
  }

  /** `use_decision` im Lauf eines Agenten; am Server auch für Abo-Sitzungen über `/mcp?run=`. */
  useDecision(runID: string, input: JSONValue): ToolResult {
    try {
      const a = checkArgs(this.def("use_decision")!, input);
      const title = new AgentStore(this.store).useDecision(runID, String(a.decision), String(a.tool));
      return { text: `Noted: “${title}” covers ${String(a.tool)}. Make the change now.`, isError: false };
    } catch (e) { return this.failed("use_decision", e); }
  }

  /** Ein Aufruf, der für diesen Lauf andere Läufe anlegen kann: sein Vermerk über fremden Text geht mit. */
  private async handOut(runID: string, name: string, input: JSONValue, signal?: AbortSignal, actor?: Author): Promise<ToolResult> {
    return this.call(name, input, signal, actor, (text) => new AgentStore(this.store).passForeign(runID, name, text));
  }

  isWrite(name: string): boolean {
    return this.def(name)?.write ?? true;
  }

  isDestructive(name: string): boolean {
    return this.defs.get(name)?.destructive === true;
  }

  /**
   * Jedes Werkzeug; `actor`: als wer geschrieben wird (sonst wie in den Optionen). `within` schreibt etwas zur Antwort
   * dazu, in derselben Transaktion wie das Werkzeug: gelingt das nicht, ist auch sonst nichts geschrieben.
   */
  async call(name: string, input: JSONValue, _signal?: AbortSignal, actor?: Author, within?: (text: string) => void): Promise<ToolResult> {
    if (this.opts.before && this.defs.has(name)) {
      try {
        await this.opts.before(name, input);
      } catch (e) {
        return this.failed(name, e);
      }
    }
    const started = this.start(name, input, actor, false, within);
    if ("text" in started) return started;
    try {
      const text = await started.pending;
      return { text, isError: false };
    } catch (e) {
      return this.failed(name, e);
    }
  }

  /** Synchron (der Store ist es auch); Fehler eines Werkzeugs werden zur Antwort, nie zu einem halben Schreiben. */
  callSync(name: string, input: JSONValue, actor?: Author): ToolResult {
    const started = this.start(name, input, actor);
    if ("text" in started) return started;
    // Nur wenige Werkzeuge warten (Suche nach Bedeutung, Dateien); die gehen über `call`.
    void started.pending.catch(() => undefined);
    return { text: `Tool ${name} needs to wait for its result; this host can only run it with call().`, isError: true };
  }

  /**
   * Einen Aufruf ausführen, dem ein Mensch in Based zugestimmt hat (Rückfrage aus der Inbox). Nicht für Agenten
   * erreichbar: kein Werkzeug ruft das auf.
   */
  callApproved(name: string, input: JSONValue, actor?: Author): ToolResult {
    const started = this.start(name, input, actor, true);
    if ("text" in started) return started;
    void started.pending.catch(() => undefined);
    return { text: `Tool ${name} can't run from a request.`, isError: true };
  }

  /**
   * Antwort auf eine Rückfrage (Allow/Deny in Based). Kennt dieser Host das Werkzeug nicht (z. B. Teilen: das kann
   * nur der Server), wird die Zustimmung am Lauf vermerkt; der Host, der es kennt, führt es aus (`runApprovedRequests`).
   */
  resolveRequest(runID: string, ok: boolean): ToolResult {
    try {
      return { text: resolveToolRequest(this.store, runID, ok, (n, i, a) => this.callApproved(n, i, a), (n) => this.defs.has(n)), isError: false };
    } catch (e) {
      return this.failed("resolve_request", e);
    }
  }

  /**
   * „Undo“ des Menschen an einer Agenten-Aktion: genau diesen Schritt zurücknehmen, auch wenn danach weitergearbeitet
   * wurde. Was seither jemand an denselben Stellen geändert hat, bleibt. Geht es nicht mehr, sagt die Antwort warum.
   */
  undoByToken(token: string): ToolResult {
    const [session, seq] = token.split(":");
    const gone = "This can't be undone here any more (Based was restarted since). The page's version history still has the earlier state.";
    if (session !== this.undoSession || !/^\d+$/.test(seq ?? "")) return { text: gone, isError: true };
    if (this.store.isReadOnly) return { text: "The workspace is read-only right now. Nothing was changed.", isError: true };
    const r = this.store.undoStep(Number(seq));
    if (r.name === null) return { text: "This was already undone, or it is too far back. The page's version history still has the earlier state.", isError: true };
    if (r.applied === 0) return { text: "Nothing was undone: everything this step touched has been edited since. The page's version history still has the earlier state.", isError: true };
    return { text: r.skipped ? `Undone, except ${r.skipped} place${r.skipped === 1 ? "" : "s"} edited since.` : "Undone.", isError: false };
  }

  /** Zugestimmte Rückfragen ausführen, deren Werkzeug dieser Host hat. Gibt zurück, wie viele liefen. */
  runApprovedRequests(gate?: Parameters<typeof runApprovedRequests>[3], ids?: readonly string[]): number {
    return runApprovedRequests(this.store, (n, i, a) => this.callApproved(n, i, a), (n) => this.defs.has(n), gate, ids);
  }

  private failed(name: string, e: unknown): ToolResult {
    if (e instanceof ToolError) return { text: e.message, isError: true };
    return { text: `Tool ${name} failed: ${e instanceof Error ? e.message : String(e)}`, isError: true };
  }

  /** Prüfen und laufen lassen: fertige Antwort, oder das Promise eines wartenden Werkzeugs. */
  private start(name: string, input: JSONValue, given: Author | undefined, approved = false, within?: (text: string) => void): ToolResult | { pending: Promise<string> } {
    const def = this.def(name);
    if (!def) return { text: `Unknown tool ${name}`, isError: true };
    try {
      const { input: rest, dry } = this.takeDryRun(name, input);
      const args = checkArgs(def, rest);
      const actor = given ?? this.opts.actor ?? this.store.actor ?? DEFAULT_ACTOR;
      if (!def.write) {
        const out = def.run(args, { actor });
        return typeof out === "string" ? { text: out, isError: false } : { pending: out };
      }
      if (this.store.isReadOnly) throw new ToolError("The workspace is read-only right now (saving failed). Nothing was changed.");
      // Rückfrage statt Ausführung: nur `callApproved` (Knopf in Based) führt so ein Werkzeug wirklich aus.
      const question = def.ask && !approved && !dry ? def.ask(args) : undefined;
      if (question !== undefined) {
        // Vorschau für den Menschen an der Rückfrage: derselbe Aufruf als Probelauf (geht nur bei synchronen Werkzeugen)
        const preview = this.dryable.has(name) ? this.previewOf(name, def, args, actor) : undefined;
        return { text: createToolRequest(this.store, { name, input: args as JSONValue, actor, title: question, preview, ...(this.opts.requestPlace ? { place: this.opts.requestPlace } : {}) }), isError: false };
      }
      // Wartende Schreib-Werkzeuge (Netz, Dateien) schreiben über `ctx.callSync` – jeder dieser Schritte ist eine Transaktion.
      if (def.wait) return { pending: Promise.resolve().then(() => def.run(args, { actor })) };
      // Probelauf: läuft wie sonst, wird zurückgedreht, antwortet mit dem, was sich ändern würde (keine Rückfrage nötig)
      if (dry) {
        return { text: this.store.withActor(actor, () => dryRunText(this.store, name, () => {
          const out = def.run(args, { actor });
          if (typeof out !== "string") throw new Error(`Tool ${name} writes and waits: mark it with wait`);
          return out;
        })), isError: false };
      }
      const revision = this.store.revision;
      const before = this.store.lastUndoStep;
      const text = this.store.withActor(actor, () => this.store.atomic(`Agent: ${name.replace(/_/g, " ")}`, () => {
        const out = def.run(args, { actor });
        if (typeof out !== "string") throw new Error(`Tool ${name} writes and waits: mark it with wait`);
        within?.(out);
        return out;
      }));
      // Ein Schreiben, das der Store abgewiesen hat (schreibgeschützt), darf nicht als Erfolg gemeldet werden.
      if (this.store.isReadOnly && this.store.revision === revision) throw new ToolError("Saving failed; nothing was changed.");
      const step = this.store.lastUndoStep;
      const fresh = name !== "undo_last" && step !== undefined && step !== before;
      if (fresh) this.lastWrite.set(actor.name, { step, tool: name });
      return fresh ? { text, isError: false, undo: `${this.undoSession}:${step}` } : { text, isError: false };
    } catch (e) {
      return this.failed(name, e);
    }
  }

  /** `dry_run` aus den Argumenten nehmen; bei Werkzeugen ohne Probelauf sagt der Fehler, warum. */
  private takeDryRun(name: string, input: JSONValue): { input: JSONValue; dry: boolean } {
    if (input === null || typeof input !== "object" || Array.isArray(input) || !("dry_run" in input)) return { input, dry: false };
    const { dry_run: flag, ...rest } = input as Record<string, JSONValue>;
    const dry = flag === true || flag === "true";
    if (dry && !this.dryable.has(name)) {
      const def = this.def(name);
      throw new ToolError(def && !def.write ? `${name} only reads; dry_run is for writing tools.` : `dry_run is not available for ${name}: it waits for the network or files, or acts outside the workspace.`);
    }
    return { input: rest, dry };
  }

  /** Was ein Aufruf ändern würde (Probelauf, nichts wird geschrieben); scheitert der Probelauf, keine Vorschau. */
  /** UI preview. Never fall through to execution, including for remote or host tools. */
  preview(name: string, input: JSONValue): string | undefined {
    if (!this.dryable.has(name)) return undefined;
    const def = this.def(name);
    if (!def) return undefined;
    try {
      const args = checkArgs(def, this.takeDryRun(name, input).input);
      return this.previewOf(name, def, args, this.opts.actor ?? this.store.actor ?? DEFAULT_ACTOR);
    } catch { return undefined; }
  }

  private previewOf(name: string, def: ToolDef, args: Args, actor: Author): string | undefined {
    try {
      const { changes } = this.store.withActor(actor, () => this.store.dryRun(`Preview: ${name}`, () => def.run(args, { actor })));
      return changes.length ? describeChanges(this.store, changes) : undefined;
    } catch {
      return undefined;
    }
  }

  private undoTool(): ToolDef {
    return {
      group: "pages", write: true,
      spec: {
        name: "undo_last",
        description: "Take back your last change in this workspace (the last writing tool call you made here) – exactly that step, even if the user edited something else since. What someone changed afterwards in the same places stays as it is.",
        inputSchema: obj({}),
      },
      run: (_a, { actor }) => {
        const last = this.lastWrite.get(actor.name);
        if (!last) throw new ToolError("There is nothing of yours to undo here.");
        const r = this.store.undoStep(last.step);
        this.lastWrite.delete(actor.name);
        if (r.name === null) throw new ToolError(`Your last change (${last.tool}) can't be undone any more.`);
        if (r.applied === 0) throw new ToolError(`Your last change (${last.tool}) was not undone: everything it touched has been edited since.`);
        return `Undid ${last.tool} (${r.applied} record${r.applied === 1 ? "" : "s"} restored${r.skipped ? `, ${r.skipped} left as edited since` : ""}).`;
      },
    };
  }

  /**
   * Objekt-Vertrag, Etappe 3 (12.12.2026): ein Werkzeug für jede Adresse `based://<art>/<id>`, die ein Mensch kopiert
   * oder in einer Seite erwähnt hat. Es liest das Ding mit dem Werkzeug seiner Art und hängt an, wo es erwähnt ist –
   * die KI muss nicht wissen, welches Werkzeug zu welcher Art gehört.
   */
  private openLinkTool(): ToolDef {
    const READERS: Record<string, [tool: string, arg: string]> = {
      page: ["read_page", "id"], task: ["read_page", "id"], person: ["person_context", "person"], company: ["crm_get", "id"],
      call: ["read_meeting", "id"], run: ["get_run", "run_id"], project: ["get_project", "project_id"], plan: ["read_plan", "id"],
      file: ["drive_read", "id"], mail: ["mail_read", "id"],
    };
    return {
      group: "pages", write: false,
      spec: {
        name: "open_link",
        description: "Read whatever a Based link points to: based://page/…, based://person/…, based://call/…, based://mail/…, based://file/…, based://run/… and so on (links the user copied or mentioned). Returns the thing and the pages that mention it.",
        inputSchema: obj({ link: { type: "string", description: "A based://<kind>/<id> link" } }, ["link"]),
      },
      run: async (a, ctx) => {
        const link = String(a.link ?? "");
        const ref = parseObjectLink(link);
        if (!ref) throw new ToolError(`Not a Based link: ${link}. Links look like based://<kind>/<id>.`);
        const reader = READERS[ref.type];
        if (!reader) throw new ToolError(`Based links of kind “${ref.type}” have nothing to read; open the ${ref.type} in the app.`);
        const [tool, arg] = reader;
        const def = this.defs.get(tool);
        // Mail und Dateiinhalte leben in eigenen Werkzeug-Hosts (Server, Drive): die KI ruft sie selbst
        if (!def) return `This is a ${ref.type}. Read it with ${tool} {"${arg}": ${JSON.stringify(ref.id)}}.`;
        const body = await def.run(checkArgs(def, { [arg]: ref.id }), ctx);
        const from = heldBacklinks(this.store, ref.id);
        return from.length ? `${body}\n\nMentioned in:\n${from.slice(0, 20).map(this.ctx.line).join("\n")}` : body;
      },
    };
  }

  // MARK: Gemeinsame Helfer für die Werkzeug-Dateien

  private index(): SearchIndex {
    return this.opts.index?.() ?? (this.ownIndex ??= attachSearchIndex(this.store)).index;
  }

  private context(): ToolCtx {
    const store = this.store;
    const page = (id: string, allowTrashed = false): Block => {
      const b = store.blocks.get(id);
      if (!b || !isPageLike(b)) throw new ToolError(`No page with id ${id}`);
      if (!allowTrashed && isTrashed(store, id)) throw new ToolError(`Page ${id} is in the Trash (restore_page brings it back)`);
      return b;
    };
    const writable = (id: string): Block => {
      const b = page(id);
      if (pageFormat(store, id).locked) throw new ToolError(`“${titleOf(store, id) || "Untitled"}” is locked, so its content can't be changed. The user locked it on purpose; unlock it (update_page with locked: false) only if they ask.`);
      return b;
    };
    const graph = () => this.opts.graph?.() ?? (this.ownGraph ??= RelationGraph.attach(store)).graph;
    const brain = () => this.opts.brain?.() ?? (this.ownBrain ??= new AgentBrain(store));
    return {
      store,
      databases: new Databases(store),
      page,
      writable,
      title: (id) => titleOf(store, id) || "Untitled",
      line: (id) => `- ${titleOf(store, id) || "Untitled"} (id: ${id})${formNote(store.blocks.get(id))}`,
      importer: () => new MarkdownImporter({
        // Links auf based://page/<id> oder eine bekannte Seiten-ID werden Erwähnungen.
        resolveLink: (target) => {
          const id = target.startsWith(PAGE_URI) ? target.slice(PAGE_URI.length) : target;
          return isPageLike(store.blocks.get(id)) ? id : undefined;
        },
      }),
      markdown: (md) => markdownWithDateMentions(this.ctx.importer().parse(md)),
      linkPreview: (url) => this.opts.linkPreview?.(url),
      exporter: () => new MarkdownExporter(store, { pageLink: (id) => ({ title: titleOf(store, id), url: PAGE_URI + id }) }),
      search: (query, limit, filters) => {
        if (this.opts.search) return this.opts.search(query, limit, filters);
        // wie Quick Find: verteilte Begriffe, Tippfehler, Zeilen über Relationen
        return this.index().run(query, { ...(filters && Object.keys(filters).length ? { filters } : {}), limit: limit * 2, extended: true }) ?? [];
      },
      fileInfo: (ref, known) => {
        const host = this.opts.fileInfo?.(ref);
        if (!known && !host) return undefined;
        const out: BoardFileInfo = { ref, name: known?.name || host?.name || `file-${ref.slice(-64, -56)}`, mime: host?.mime || known?.mime || "", size: host?.size || known?.size || 0 };
        const w = host?.width ?? known?.width, h = host?.height ?? known?.height;
        if (w && h) { out.width = w; out.height = h; }
        const pages = host?.pages ?? known?.pages;
        if (pages?.length) out.pages = pages;
        return out;
      },
      graph,
      brain,
      recall: () => new Recall(store, brain(), { search: () => this.index(), graph, vectors: () => this.opts.vectors?.(), images: () => this.opts.images?.() }),
      callSync: (name: string, input: Args, actor?: Author) => this.callSync(name, input, actor),
    };
  }
}
