// Der Workspace für MCP: hält den Suchindex, den Relationen-Graphen und das Agent Brain über dem Store des Servers
// und baut daraus die Werkzeug-Schicht (`WorkspaceTools`, @based/brain). Alle Werkzeuge leben dort – hier steht keines
// (docs/agent-parity.md, Regel 1). Jede Änderung ist eine lokale Änderung des Servers und kommt per Sync v2 bei den
// Geräten an.
import { attachSearchIndex, isPageLike, isTrashed, prepareSearchIndex, titleOf, type JSONValue, type SearchIndex, type SearchIndexPreparation, type WorkspaceStore } from "@based/core";
import { domainTools, AgentBrain, PAGE_URI, Recall, RelationGraph, ToolError, WorkspaceTools, type RecallDeps, type ToolCtx, type ToolDef } from "@based/brain";
import type { AssetStore } from "./assets.js";
import { assetFileInfo } from "./board-files.js";
import { fileTools, LinkPreviews, prepareForTool } from "./file-tools.js";
import { serverDriveTools } from "./drive-tools.js";
import { exportTools, type ExportNote } from "./export-tools.js";
import { importTools } from "./import-tools.js";

export { PAGE_URI, ToolError };

/** Ab so vielen Blöcken bereitet der Server den Suchindex vor; kleinere Workspaces sind beim ersten Gebrauch schnell genug. */
const WARM_FROM_BLOCKS = 5_000;
/** Höchstens so lange am Stück arbeiten, dann so lange anderen Anfragen Platz lassen (ms). */
const WARM_WORK = 8, WARM_PAUSE = 12;

export class Pages {
  private search: { index: SearchIndex; dispose: () => void } | undefined;
  private preparing: { search: SearchIndexPreparation; timer: ReturnType<typeof setTimeout> } | undefined;

  private relations: { graph: RelationGraph; dispose: () => void } | undefined;
  private brainRef: AgentBrain | undefined;
  /** Je Art des Zugangs eine Werkzeug-Instanz (über alle Anfragen: `undo_last` kennt den letzten Schritt je Client). */
  private readonly toolSets = new Map<string, WorkspaceTools>();
  /**
   * BSD-541: Vektor-Index und Modell für die Suche nach Bedeutung – setzt der Server, wenn das lokale Modell
   * eingeschaltet und geladen ist (`BrainIndex`). Ohne bleibt `recall` bei Wörtern und Nachbarn.
   */
  vectors: RecallDeps["vectors"];
  /** Bild-Vektoren und ihr Modell (`ImageIndex`), wenn ein Modell für Bildinhalt geladen ist. */
  images: RecallDeps["images"];
  /**
   * BSD-609 (ersetzt die Ablehnung aus BSD-608): wo der Mensch Rückfragen beantwortet, für den Satz an die KI-App.
   * Vor dem ersten `tools()` setzen; der Server setzt es bei BASED_CHANNEL=beta (`BETA_REQUEST_PLACE`).
   */
  requestPlace: string | undefined;
  /** Link-Vorschauen für Bookmarks, die Agenten anlegen (Tests setzen einen eigenen Holer). */
  previews = new LinkPreviews();

  constructor(readonly store: WorkspaceStore) {}

  dispose() {
    for (const t of this.toolSets.values()) t.dispose();
    this.toolSets.clear();
    if (this.preparing) { clearTimeout(this.preparing.timer); this.preparing.search.dispose(); }
    this.preparing = undefined;
    this.search?.dispose();
    this.search = undefined;
    this.relations?.dispose();
    this.relations = undefined;
  }

  /** Relationen, Erwähnungen und Hierarchie als Graph (folgt dem Store, wird beim ersten Gebrauch gebaut). */
  get graph(): RelationGraph {
    return (this.relations ??= RelationGraph.attach(this.store)).graph;
  }

  get brain(): AgentBrain {
    return (this.brainRef ??= new AgentBrain(this.store));
  }

  /** Abruf für Agenten: Wörter, Bedeutung (falls geladen) und Nachbarn in einer Antwort. */
  recall(): Recall {
    return new Recall(this.store, this.brain, { search: () => this.index, graph: () => this.graph, vectors: () => this.vectors?.(), images: () => this.images?.() });
  }

  private get index(): SearchIndex {
    const p = this.preparing;
    if (p) {
      // Jemand sucht, bevor der Index fertig ist: den Rest sofort.
      clearTimeout(p.timer);
      this.search = { index: p.search.finish(), dispose: p.search.dispose };
      this.preparing = undefined;
    }
    return (this.search ??= attachSearchIndex(this.store)).index;
  }

  /**
   * Suchindex und Graph nach dem Start in Portionen vorbereiten, damit nicht die erste Suche den ganzen Server anhält
   * (150 000 Records: über eine halbe Sekunde am Stück). Nur für große, ganz geladene Workspaces.
   */
  warm(delay = 1_000): void {
    if (this.search || this.preparing || this.store.isPartial || this.store.blocks.size < WARM_FROM_BLOCKS) return;
    const search = prepareSearchIndex(this.store, 250);
    const work = () => {
      const until = performance.now() + WARM_WORK;
      while (performance.now() < until) {
        if (!search.step()) continue;
        this.search = { index: search.finish(), dispose: search.dispose };
        this.preparing = undefined;
        void this.graph;
        return;
      }
      this.preparing = { search, timer: setTimeout(work, WARM_PAUSE).unref() };
    };
    this.preparing = { search, timer: setTimeout(work, delay).unref() };
  }

  /**
   * Die Werkzeuge für MCP. `assets`: Dateispeicher (Maße und PDF-Seiten aus den Bytes, `upload_file`); `localFiles`:
   * der Client läuft auf diesem Rechner (stdio) und darf Pfade nennen.
   */
  /** Werkzeuge zum Teilen (nur wo es einen ShareService gibt: HTTP-Server). Vor dem ersten `tools()` setzen. */
  shareTools: ((ctx: ToolCtx) => ToolDef[]) | undefined;

  /** Ein Agent hat eine Datei ausgegeben (Protokoll, nur im HTTP-Server). */
  onExport: ((note: ExportNote) => void) | undefined;

  canAssign: (args: unknown) => boolean = () => false;

  tools(opts: { assets?: AssetStore | undefined; localFiles?: boolean | undefined } = {}): WorkspaceTools {
    const key = opts.assets ? (opts.localFiles ? "local" : "remote") : "plain";
    let t = this.toolSets.get(key);
    if (!t) {
      const assets = opts.assets;
      t = new WorkspaceTools(this.store, {
        index: () => this.index, graph: () => this.graph, brain: () => this.brain, vectors: () => this.vectors?.(), images: () => this.images?.(),
        ...(this.requestPlace ? { requestPlace: this.requestPlace } : {}),
        ...(assets ? { fileInfo: (ref: string) => assetFileInfo(assets, ref), extra: (ctx: ToolCtx) => [...domainTools(ctx, input => this.canAssign(input)), ...fileTools(assets, opts.localFiles === true)(ctx), ...exportTools(assets, opts.localFiles === true, (note) => this.onExport?.(note))(ctx), ...importTools(assets, opts.localFiles === true)(ctx), ...serverDriveTools(assets)(ctx), ...(this.shareTools?.(ctx) ?? [])], before: (name: string, input: JSONValue) => prepareForTool(assets, this.store, this.previews)(name, input), linkPreview: (url: string) => this.previews.get(url) } : {}),
      });
      this.toolSets.set(key, t);
    }
    return t;
  }

  title(id: string): string {
    return titleOf(this.store, id);
  }

  /** Seite als Markdown (für die Ressource based://page/<id>). */
  read(id: string): string {
    const r = this.tools().callSync("read_page", { id });
    if (r.isError) throw new Error(r.text);
    return r.text;
  }

  // MARK: Kurzwege für den Server selbst und Tests – über dieselben Werkzeuge, keine eigene Logik.

  private run(name: string, input: Record<string, string>): string {
    const r = this.tools().callSync(name, input);
    if (r.isError) throw new ToolError(r.text);
    return r.text;
  }

  /** Neue Seite aus Markdown; gibt die ID zurück. */
  create(opts: { title?: string | undefined; markdown?: string | undefined; parent?: string | undefined }): string {
    const text = this.run("create_page", Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) as Record<string, string>);
    return /\(id: ([^)]+)\)/.exec(text)![1]!;
  }

  append(id: string, markdown: string): void {
    this.run("append_markdown", { id, markdown });
  }

  /** Treffer wie `search`, als Daten. */
  searchPages(query: string, limit = 20): { id: string; title: string }[] {
    const out: { id: string; title: string }[] = [];
    for (const h of this.tools().ctx.search(query, limit)) {
      if (out.length >= limit) break;
      if (out.some((x) => x.id === h.pageID) || !isPageLike(this.store.blocks.get(h.pageID)) || isTrashed(this.store, h.pageID)) continue;
      out.push({ id: h.pageID, title: this.title(h.pageID) });
    }
    return out;
  }

  /** Alle Seiten außerhalb des Papierkorbs (für die Ressourcenliste). */
  allPages(limit: number): string[] {
    const out: string[] = [];
    for (const b of this.store.blocks.values()) {
      if (out.length >= limit) break;
      if (isPageLike(b) && !isTrashed(this.store, b.id)) out.push(b.id);
    }
    return out;
  }
}

/**
 * BSD-609 (Entscheidung Elija 19.11.: „zeigen“): Based Notes Beta hat keine Inbox, zeigt offene Rückfragen von KI-Apps
 * aber unter Einstellungen → Connect AI apps. BSD-608 hatte sie auf beta abgelehnt; jetzt warten sie dort.
 */
export const BETA_REQUEST_PLACE = "Based (Settings → Based MCP)";
