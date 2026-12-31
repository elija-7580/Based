// BSD-159 / BSD-77: Chat-Seite des Store-Hosts. Transkripte liegen als Records im Store (ChatStore), Werkzeuge der
// Agenten laufen hier auf dem echten WorkspaceStore (WorkspaceTools) – jede Änderung ist eine Transaktion, wird
// gespeichert, gesynct und erscheint in offenen Seiten. Die Engine selbst (Netz, API-Schlüssel) läuft im
// Hauptthread; der Schlüssel kommt nie hierher.
import { jobs, type Job } from "../shell/workspaceJobs.js";
import { searchChats } from "../chat/search.js";
import { parseKey, type SearchIndex, type StoreChange, type WorkspaceStore } from "@based/core";
import { CHAT_TYPE, ChatStore, importLegacyChats, pagePathCandidates, type HistoryHost, type ChatInfo, type ChatMeta, type StoredChatEvent, type ToolResult, type ToolSpec } from "@based/brain";
import type { JSONValue } from "@based/core";
import type { WorkspaceTools } from "@based/brain/tools";

export type ChatAction =
  | { op: "searchChats"; q: string; titlesOnly: boolean; limit?: number }
  | { op: "list" }
  | { op: "create"; title?: string }
  | { op: "load"; id: string }
  /** Ereignisse ab `base` ersetzen (der laufende Turn schreibt nur seinen eigenen Teil neu). */
  | { op: "save"; id: string; base: number; events: StoredChatEvent[]; meta?: ChatMeta; expectedEvents?: number; /** Fassung, die das Fenster kennt (`ChatLoaded.revision`) */ revision?: string }
  | { op: "rename"; id: string; title: string }
  /** Oben anheften oder lösen. */
  | { op: "pin"; id: string; pinned: boolean }
  /** Neuer Chat mit den ersten `upTo` Ereignissen („Fork from here“). */
  | { op: "fork"; id: string; upTo: number; title?: string }
  | { op: "delete"; id: string }
  | { op: "toolSpecs" }
  /** „Undo“ an einer Agenten-Aktion im Chat (Kennung aus dem Ergebnis des Werkzeugs). */
  | { op: "undoTool"; token: string }
  | { op: "human"; job: Job; input: JSONValue; preview?: boolean; undo?: string }
  | { op: "preview"; name: string; input: JSONValue }
  | { op: "tool"; name: string; input: JSONValue }
  /** BSD-245: Seitenpfade für Pfad-Regeln (`Titel/Titel`, mit Bereich davor). */
  | { op: "pagePaths"; id: string }
  /** Alte Swift-Transkripte (Datenbank „Sessions“) als Chats übernehmen. */
  | { op: "importLegacy" };

export interface ChatLoaded {
  info: ChatInfo;
  events: StoredChatEvent[];
  revision?: string;
}

/** Gelöschter Chat: Kennung des Schritts, mit der `undoStep` ihn zurückholt. */
export interface ChatDeleted {
  step: string;
}

export interface ToolCatalog {
  specs: ToolSpec[];
  /** Namen der Werkzeuge, die schreiben. */
  write: string[];
  /** Was das Modell als Liste sieht (kurze Liste); ohne: alle. */
  listed?: string[];
  /** Undo-Kennungen (`ToolResult.undo`) mit diesem Anfang lassen sich noch zurücknehmen. */
  undoSession?: string;
}

export class ChatHost {
  readonly chats: ChatStore;
  private manual: Promise<WorkspaceTools> | undefined;
  private toolsLoad: Promise<WorkspaceTools> | undefined;
  private ids = new Set<string>();
  private dirty = false;

  /** `stepScope`: Kennung des Workers vor der Schrittnummer (host.ts, Befehl `undoStep`). */
  constructor(private readonly store: WorkspaceStore, searchIndex: () => SearchIndex, history?: () => HistoryHost | undefined, private readonly stepScope = "") {
    this.chats = new ChatStore(store);
    // Dieselbe Werkzeug-Schicht wie der MCP-Server (docs/agent-parity.md, Regel 1). Ohne „brain“ und „agents“: Erinnerungen,
    // Skills, Läufe und Freigaben führt der Chat der App über eigene Hosts (agentbrain/tools.ts, worker/agents.ts).
    this.makeTools = (WorkspaceTools) => new WorkspaceTools(store, {
      commitmentApprovals: true,
      groups: ["pages", "blocks", "boards", "files", "databases", "team"],
      search: (query, limit, filters) => searchIndex().search(query, filters ?? {}, "bestMatch", limit * 2),
      ...(history ? { history } : {}),
    });
    for (const c of this.chats.list()) this.ids.add(c.id);
  }

  private readonly makeTools: (ctor: typeof WorkspaceTools) => WorkspaceTools;

  /**
   * BSD-595: die Werkzeug-Schicht ist ein eigener Chunk des Store-Workers und wird erst beim ersten Werkzeug-Aufruf
   * geladen – auf der Beta (Chat und Agenten ausgeblendet) nie.
   */
  tools(): Promise<WorkspaceTools> {
    return (this.toolsLoad ??= import("@based/brain/tools").then((m) => this.makeTools(m.WorkspaceTools)).catch((e: unknown) => {
      this.toolsLoad = undefined; // beim nächsten Aufruf neu versuchen
      throw e;
    }));
  }

  handle(a: ChatAction): unknown {
    switch (a.op) {
      case "searchChats": return searchChats(this.chats.list(), id => this.chats.load(id), a.q, a.titlesOnly, a.limit);
      case "list": return this.chats.list();
      case "create": return this.checked(() => this.chats.create(a.title ? { title: a.title } : {}));
      case "load": {
        const info = this.chats.get(a.id);
        if (!info) throw new Error("This chat no longer exists.");
        return { info, events: this.chats.load(a.id), revision: this.chats.revision(a.id) } satisfies ChatLoaded;
      }
      case "save": return this.checked(() => {
        // save replaces the entire tail. Check in the same worker action so a synced turn cannot be truncated.
        if (a.expectedEvents !== undefined && (this.chats.get(a.id)?.events !== a.expectedEvents || (a.revision !== undefined && this.chats.revision(a.id) !== a.revision))) {
          throw new Error("Chat changed elsewhere. Reopen it before saving another answer.");
        }
        const saved = this.chats.save(a.id, a.base, a.events, a.meta);
        return { ...saved, revision: this.chats.revision(a.id) };
      });
      case "rename": return this.checked(() => this.chats.rename(a.id, a.title));
      case "pin": return this.checked(() => this.chats.setPinned(a.id, a.pinned));
      case "fork": return this.checked(() => this.chats.fork(a.id, a.upTo, a.title));
      case "delete": return this.checked(() => {
        this.chats.delete(a.id);
        return { step: `${this.stepScope}:${this.store.lastUndoStep}` } satisfies ChatDeleted;
      });
      case "toolSpecs": return this.tools().then((t) => {
        // Alle Werkzeuge sind aufrufbar; das Modell bekommt nur die kurze Liste (Kern + more_tools/run_tool).
        const h = t.host();
        return { specs: h.specs, write: h.specs.map((s) => s.name).filter((n) => t.isWrite(n)), listed: h.listed, undoSession: t.undoSessionID } satisfies ToolCatalog;
      });
      case "undoTool": return this.tools().then((t) => t.undoByToken(a.token) satisfies ToolResult);
      case "human": {
        if (!Object.hasOwn(jobs, a.job)) throw new Error("Unknown action");
        if (this.store.isReadOnly) throw new Error("Workspace is read-only.");
        // Separate catalog and undo session. Never grant the model additional tools.
        this.manual ??= import("@based/brain/tools").then(m => new m.WorkspaceTools(this.store, {
          groups: ["brain", "team", "databases"], actor: { kind: "user", name: "You" },
        })).catch((e: unknown) => {
          this.manual = undefined;
          throw e;
        });
        return this.manual.then(t => {
          if (a.undo) return t.undoByToken(a.undo);
          if (a.preview) return { text: t.preview(a.job, a.input) ?? "", isError: false };
          return t.call(a.job, a.input);
        });
      }
      case "preview": return this.tools().then(t => t.preview(a.name, a.input));
      case "tool": return this.tools().then((t) => t.callSync(a.name, a.input) satisfies ToolResult);
      case "pagePaths": return pagePathCandidates(this.store, a.id);
      case "importLegacy": return this.checked(() => importLegacyChats(this.chats));
    }
  }

  /** Der Store weist Schreiben still ab, wenn er schreibgeschützt ist: als Fehler melden, nicht als Erfolg. */
  private checked<T>(body: () => T): T {
    const out = body();
    if (this.store.isReadOnly) throw new Error("read-only: " + (this.store.writeFailure?.message ?? ""));
    return out;
  }

  /** Hat sich die Chat-Liste geändert (lokal oder über Sync)? */
  noteChange(change: StoreChange) {
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block") continue;
      const b = this.store.blocks.get(id);
      if (b?.type === CHAT_TYPE) {
        this.ids.add(id);
        this.dirty = true;
      } else if (!b && this.ids.delete(id)) this.dirty = true;
    }
  }

  /** Die Liste, falls sie sich seit dem letzten Aufruf geändert hat. */
  takeList(): ChatInfo[] | undefined {
    if (!this.dirty) return undefined;
    this.dirty = false;
    return this.chats.list();
  }
}
