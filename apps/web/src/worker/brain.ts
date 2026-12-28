// BSD-163 / BSD-198: Agent-Brain-Seite des Store-Hosts (Muster wie worker/chat.ts). Skills und Memories liegen als
// echte Datenbanken im Store (AgentBrain), der Skill-Router und der lokale Index laufen hier neben den Daten; der
// Hauptthread bekommt nur Ergebnisse. Schützt die Brain-Seiten vor dem Löschen und repariert nach Änderungen.
import { changedSinceImport, decodeEntities, importFingerprint, isPageLike, isTrashed, meetingInfo, meetingTranscript, parseKey, plainText, runAtOnce, titleOf, transcriptText, type RecordKeyString, type StoreChange, type Work, type WorkspaceStore } from "@based/core";
import {
  AgentBrain, BrainTools, CHAT_TYPE, chunkTexts, deletableIDs, LEARN_PAGE_CHARS, learnedPageIDs, LocalSemanticIndex, personalContext, protectedIDs, SkillCodecError, skillFoldersFromZip, skillFoldersToZip, SkillRouter,
  E5_CALIBRATION, STYLE_SAMPLE_CHARS,
  type localModels, type Citation, type LearnCandidate, type MemoryKind, type MemoryRecord, type MemorySuggestion, type SemanticHit, type SkillCorrection, type SkillFolder, type SkillRecord, type SkillRouting, type TextEmbedder, type ToolResult, type ToolSpec,
} from "@based/brain";
import type { JSONValue } from "@based/core";
import { nextMessage } from "./nextMessage.js";

/** Blöcke, deren Worte (auch) in den Eigenschaften stehen, nicht nur im Text. */
const SPOKEN_TYPES: ReadonlySet<string> = new Set(["meeting", "transcript"]);

export type BrainAction =
  | { op: "status" }
  | { op: "ensure" }
  | { op: "skills" }
  | { op: "saveSkill"; name: string; description: string; body: string }
  | { op: "setSkillEnabled"; id: string; enabled: boolean }
  /** SKILL.md-Dateien oder ZIPs (ein oder mehrere Skill-Ordner). */
  | { op: "importSkills"; files: { name: string; bytes: ArrayBuffer }[] }
  /** Alle (oder die genannten) Skills als ZIP. */
  | { op: "exportSkills"; ids?: string[] }
  | { op: "route"; query: string; corrections?: SkillCorrection[] }
  | { op: "skillsByID"; ids: string[] }
  | { op: "memories" }
  | { op: "saveMemory"; title: string; kind: MemoryKind; body: string; updates?: string }
  /** Aus einem anderen Assistenten übernommen und einzeln geprüft; `from` steht als Herkunft an jeder Memory. */
  | { op: "importMemories"; facts: { fact: string; kind: MemoryKind }[]; from?: string }
  | { op: "personNames" }
  /** Lernen aus Notizen (brain/learner.ts): geänderte Seiten; `seed` nimmt einmal die zuletzt bearbeiteten dazu. */
  | { op: "learnCandidates"; seed?: boolean }
  | { op: "learnSave"; pageID: string; suggestions: MemorySuggestion[] }
  | { op: "styleSamples" }
  | { op: "saveStyle"; body: string }
  /** Wie viel gelernt wurde und was auf Freigabe wartet (Einstellungen → Memories). */
  | { op: "learned" }
  | { op: "forgetLearned" }
  /** Was ein Schreib-Aufruf über den Nutzer wissen soll (About me, Schreibstil, passende Memories). */
  | { op: "personal"; query: string }
  | { op: "resolveCitations"; markers: { kind: "block" | "page"; id: string }[] }
  | { op: "related"; pageID: string; limit?: number }
  | { op: "toolSpecs" }
  | { op: "tool"; name: string; input: JSONValue };

export interface BrainStatus {
  exists: boolean;
  rootID?: string;
  /** Datenbank „Memories“ (für /memories im Chat). */
  memoriesID?: string;
  skills: number;
  memories: number;
}

export interface LearnedStatus {
  count: number;
  /** Davon heikel: warten in Memories als „To review“. */
  review: number;
}

export interface SkillImportReport {
  imported: { id: string; name: string; created: boolean }[];
  errors: string[];
}

export type ResolvedCitation = Omit<Citation, "number">;

export class BrainHost {
  readonly brain: AgentBrain;
  private index: LocalSemanticIndex | undefined;
  /** Der erste Aufbau von `index`, solange er läuft (siehe `prepareIndex`). */
  private indexing: Work<void> | undefined;
  private indexDirty = new Set<string>();
  private router: { revision: number; router: SkillRouter } | undefined;
  private repairQueued = false;
  /** Seiten, deren Inhalt sich geändert hat, seit zuletzt daraus gelernt wurde (`remote` = Änderung kam über Sync). */
  private learnDirty = new Map<string, { remote: boolean }>();
  /** Gibt es (oder gab es) einen Brain? Ohne wird nach Änderungen nichts geprüft (große Workspaces, Importe). */
  private active = false;
  readonly tools: BrainTools;

  /** `embedder` (BSD-231 Teil 3b): lokales Embedding-Modell, falls per Opt-in geladen (Suche nach Bedeutung). */
  constructor(private readonly store: WorkspaceStore, private readonly embedder?: () => Promise<TextEmbedder | undefined>, private readonly allowMemoryEmbeddings?: () => boolean, openMemoryVectors?: () => Promise<localModels.LocalModelStore>) {
    this.brain = new AgentBrain(store);
    if (this.brain.exists) {
      this.brain.protect();
      this.active = true;
    }
    this.tools = new BrainTools(store, this.brain, () => this.semantic(), embedder, allowMemoryEmbeddings, openMemoryVectors, { pause: nextMessage });
  }

  async rankFacts(query: string, eligible: ReadonlySet<string>): Promise<string[]> {
    if (!eligible.size || !query.trim() || !this.allowMemoryEmbeddings?.()) return [];
    const model = await this.embedder?.();
    if (!model || !this.allowMemoryEmbeddings()) return [];
    const hits = await this.tools.memoryVectors.search(model, query.slice(0, 2000), new Set(), 12, eligible);
    if (!this.allowMemoryEmbeddings() || (await this.embedder?.())?.id !== model.id || !this.allowMemoryEmbeddings()) return [];
    return hits.filter(h => h.score > E5_CALIBRATION.floor).map(h => h.pageID);
  }

  private personal(query: string) {
    const b = this.brain;
    if (!b.exists) return "";
    const render = (ranked: readonly string[] = []) => b.exists
      ? personalContext({ about: b.about(), memories: b.activeMemories(), query, ranked }) : "";
    if (!this.allowMemoryEmbeddings?.() || !query.trim()) return render();
    const user = this.store.userID;
    const eligible = new Set(b.activeMemories().map(m => m.id));
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([this.rankFacts(query, eligible).catch(() => []),
      new Promise<string[]>(resolve => { timer = setTimeout(() => resolve([]), 1500); })])
      .then(ids => user !== this.store.userID ? "" : render(this.allowMemoryEmbeddings?.() ? ids : []))
      .finally(() => clearTimeout(timer));
  }

  /**
   * Was über viele Seiten geht, in Stücken: der Host lässt dazwischen Anfragen der Oberfläche vor. `undefined`: die
   * Aktion ist kurz, `handle` genügt. Das Ergebnis kann ein Promise sein (lokales Modell).
   */
  work(a: BrainAction): Work<unknown> | undefined {
    switch (a.op) {
      case "learnCandidates": return this.learnCandidates(a.seed === true);
      case "styleSamples": return this.styleSamples();
      case "related": return this.withIndex(a);
      case "tool": return a.name === "semantic_search" || a.name === "related_pages" ? this.withIndex(a) : undefined;
      default: return undefined;
    }
  }

  private *withIndex(a: BrainAction): Work<unknown> {
    yield* this.prepareIndex();
    return this.handle(a);
  }

  handle(a: BrainAction): unknown {
    const b = this.brain;
    if (a.op === "ensure" || a.op === "saveSkill" || a.op === "importSkills" || a.op === "saveMemory" || a.op === "importMemories" || a.op === "learnSave" || a.op === "saveStyle") this.active = true;
    switch (a.op) {
      case "status": {
        const ids = b.find();
        return (ids ? { exists: true, rootID: ids.root, memoriesID: ids.memoriesDB, skills: b.skills().length, memories: b.memories().length } : { exists: false, skills: 0, memories: 0 }) satisfies BrainStatus;
      }
      case "ensure": return b.ensure();
      case "skills": return b.skills() satisfies SkillRecord[];
      case "saveSkill": return b.saveSkill({ name: a.name, description: a.description, body: a.body });
      case "setSkillEnabled": return b.setSkillEnabled(a.id, a.enabled);
      case "importSkills": return this.importSkills(a.files);
      case "exportSkills": {
        const ids = a.ids ?? b.skills().map((s) => s.id);
        const folders = ids.map((id) => b.exportSkill(id)).filter((f): f is SkillFolder => !!f);
        return skillFoldersToZip(folders).buffer;
      }
      case "route": return this.route(a.query, a.corrections ?? []) satisfies SkillRouting;
      case "skillsByID": return b.skills().filter((s) => a.ids.includes(s.id));
      case "memories": return (b.memories() satisfies MemoryRecord[]).map(m => ({
        ...m, createdAt: this.store.blocks.get(m.id)?.createdAt, pinned: this.store.workspace.favorites.includes(m.id),
      }));
      case "saveMemory": return b.saveMemory({ title: a.title, kind: a.kind, body: a.body, updates: a.updates });
      case "importMemories": return a.facts.filter((f) => b.remember({ fact: f.fact, kind: f.kind, app: a.from }).outcome === "saved").length;
      case "personNames": return b.personNames();
      case "learnCandidates": return runAtOnce(this.learnCandidates(a.seed === true)) satisfies LearnCandidate[];
      case "learnSave": {
        this.learnDirty.delete(a.pageID);
        return a.suggestions.map((s) => b.saveLearned(s, a.pageID));
      }
      case "styleSamples": return runAtOnce(this.styleSamples());
      case "saveStyle": return b.setStyle(a.body);
      case "learned": {
        const all = b.exists ? b.learnedMemories() : [];
        return { count: all.length, review: all.filter((m) => m.status === "To review").length } satisfies LearnedStatus;
      }
      case "forgetLearned": return b.exists ? b.forgetLearned() : 0;
      case "personal": return this.personal(a.query);
      case "resolveCitations": return this.resolveCitations(a.markers);
      case "related": return this.related(a.pageID, a.limit ?? 5);
      case "toolSpecs": return this.tools.specs satisfies ToolSpec[];
      // BSD-231 Teil 3b: asynchron (semantic_search mit lokalem Modell); der Worker nimmt solange andere Anfragen an.
      case "tool": return this.tools.callAsync(a.name, a.input) satisfies Promise<ToolResult>;
    }
  }

  private importSkills(files: { name: string; bytes: ArrayBuffer }[]): SkillImportReport {
    const out: SkillImportReport = { imported: [], errors: [] };
    for (const f of files) {
      try {
        const bytes = new Uint8Array(f.bytes);
        const folders: SkillFolder[] = /\.zip$/i.test(f.name) ? skillFoldersFromZip(bytes, f.name) : [{ name: f.name.replace(/\.md$/i, "").replace(/^SKILL$/i, ""), files: { "SKILL.md": bytes } }];
        for (const folder of folders) {
          const r = this.brain.importSkill(folder);
          out.imported.push({ id: r.id, name: r.name, created: r.created });
        }
      } catch (e) {
        out.errors.push(`${f.name}: ${e instanceof SkillCodecError || e instanceof Error ? e.message : String(e)}`);
      }
    }
    return out;
  }

  private route(query: string, corrections: SkillCorrection[]): SkillRouting {
    if (!this.brain.exists) return { candidates: [], selected: [], preselected: false };
    if (!this.router || this.router.revision !== this.store.revision) {
      this.router = { revision: this.store.revision, router: new SkillRouter(this.brain.skills(true)) };
    }
    return this.router.router.route(query, { corrections });
  }

  private resolveCitations(markers: { kind: "block" | "page"; id: string }[]): Record<string, ResolvedCitation | null> {
    const out: Record<string, ResolvedCitation | null> = {};
    const s = this.store;
    for (const m of markers) {
      const key = `${m.kind}:${m.id}`;
      const b = s.blocks.get(m.id);
      if (!b || isTrashed(s, m.id)) { out[key] = null; continue; }
      if (m.kind === "page" || isPageLike(b)) { out[key] = { pageID: m.id, title: titleOf(s, m.id), snippet: "" }; continue; }
      const page = containingPage(s, m.id);
      if (!page) { out[key] = null; continue; }
      const raw = plainText(b.text).trim();
      out[key] = { pageID: page, blockID: m.id, title: titleOf(s, page), snippet: raw.length > 120 ? raw.slice(0, 117) + "…" : raw };
    }
    return out;
  }

  // MARK: Lokaler Index (BSD-62)

  semantic(): LocalSemanticIndex {
    runAtOnce(this.prepareIndex());
    return this.index!;
  }

  /** Den Index auf den Stand bringen, je Seite ein Stück. Mehrere Aufrufer teilen sich den ersten Aufbau. */
  private *prepareIndex(): Work<void> {
    if (!this.index) {
      this.index = new LocalSemanticIndex();
      this.indexing = this.buildIndex();
    }
    while (this.indexing) {
      try {
        if (this.indexing.next().done) this.indexing = undefined;
      } catch (e) {
        this.index = this.indexing = undefined; // Datei gerade nicht lesbar: beim nächsten Mal von vorn
        throw e;
      }
      if (this.indexing) yield;
    }
    for (const id of [...this.indexDirty]) {
      this.indexDirty.delete(id);
      try { this.indexPage(id); } catch (e) {
        this.indexDirty.add(id); // Datei gerade nicht lesbar: beim nächsten Mal
        throw e;
      }
      yield;
    }
  }

  private *buildIndex(): Work<void> {
    const pages = [...this.store.skeletonBlocks()].filter(isPageLike).map((b) => b.id);
    for (const id of pages) { this.indexPage(id); yield; }
  }

  private indexPage(id: string) {
    const s = this.store;
    const b = s.blocks.get(id);
    if (!b || !isPageLike(b) || isTrashed(s, id) || (this.active && this.brain.isMemory(id))) {
      this.index?.removePage(id);
      return;
    }
    const texts: string[] = [];
    const visit = (parent: string) => {
      for (const k of s.children(parent)) {
        const c = s.blocks.get(k);
        if (!c || isPageLike(c) || c.type === CHAT_TYPE) continue;
        const t = plainText(c.text);
        if (t) texts.push(t);
        visit("b:" + k);
      }
    };
    visit("b:" + id);
    this.index!.setPage(id, titleOf(s, id), chunkTexts(texts));
  }

  /** BSD-231 Teil 3b: mit lokalem Embedding-Modell nach Bedeutung, sonst TF-IDF. */
  private async related(pageID: string, limit: number): Promise<(SemanticHit & { title: string })[]> {
    return (await this.tools.relatedPages(pageID, limit)).filter((h) => !isTrashed(this.store, h.pageID)).map((h) => ({ ...h, title: titleOf(this.store, h.pageID) }));
  }

  // MARK: Lernen aus Notizen

  /** Darf aus dieser Seite gelernt werden? Nicht aus dem Brain selbst, Vorlagen, Papierkorb und reinen KI-Seiten. */
  private learnable(id: string): boolean {
    const s = this.store;
    const b = s.blocks.get(id);
    if (!b || !isPageLike(b) || isTrashed(s, id) || b.props?.isTemplate === true || b.origin === "ai") return false;
    const ids = this.brain.find();
    if (!ids) return true;
    return !protectedIDs(s).has(id) && b.parent !== "d:" + ids.memoriesDB && b.parent !== "d:" + ids.skillsDB;
  }

  /**
   * Steht nach der Änderung etwas anderes da? Verschieben, Formatieren, Abhaken und aufgelöste HTML-Zeichen
   * („&uuml;“ → „ü“) sind keine neuen Notizen. Neu Angekommenes zählt nicht, wenn ein Import auf einem anderen Gerät es
   * geschrieben hat und seitdem niemand etwas daran geändert hat: über Sync sieht es sonst aus wie selbst geschrieben.
   */
  private newWords(key: RecordKeyString, change: StoreChange): boolean {
    const { id } = parseKey(key);
    const now = this.store.blocks.get(id);
    const prev = change.before?.get(key);
    const was = prev?.kind === "block" ? prev.data : undefined;
    if (!now) return false;
    if (!was) return !(change.origin === "remote" && importFingerprint(now) !== undefined && !changedSinceImport(now));
    if ((was.trashedAt === undefined) !== (now.trashedAt === undefined)) return true;
    if (SPOKEN_TYPES.has(now.type)) return JSON.stringify([was.text, was.props]) !== JSON.stringify([now.text, now.props]);
    return decodeEntities(plainText(was.text)) !== decodeEntities(plainText(now.text));
  }

  /** Text einer Seite: ihre Blöcke und, bei Sprachnotizen und Meetings, das Transkript. Unterseiten zählen selbst. */
  private pageText(id: string, limit: number, transcripts = true): { text: string; editedAt: number } {
    const s = this.store;
    const texts: string[] = [];
    let editedAt = s.blocks.get(id)?.updatedAt ?? 0, size = 0;
    const visit = (parent: string) => {
      for (const k of s.children(parent)) {
        const c = s.blocks.get(k);
        if (!c || isPageLike(c) || c.type === CHAT_TYPE || c.trashedAt !== undefined) continue;
        editedAt = Math.max(editedAt, c.updatedAt);
        if (size < limit) {
          const t = c.type === "meeting"
            ? (transcripts ? transcriptText(meetingTranscript(s, c.id, false), meetingInfo(s, c.id), false) : "")
            : plainText(c.text);
          if (t.trim()) {
            texts.push(t.trim());
            size += t.length + 1;
          }
        }
        if (c.type !== "meeting" || transcripts) visit("b:" + k);
      }
    };
    visit("b:" + id);
    return { text: texts.join("\n").slice(0, limit), editedAt };
  }

  /** Die zuletzt bearbeiteten Seiten, aus denen gelernt werden darf. */
  private recentPages(limit: number): string[] {
    const pages = [...this.store.skeletonBlocks()].filter((b) => isPageLike(b) && this.learnable(b.id));
    return pages.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit).map((b) => b.id);
  }

  private *learnCandidates(seed: boolean): Work<LearnCandidate[]> {
    if (seed) for (const id of this.recentPages(15)) if (!this.learnDirty.has(id)) this.learnDirty.set(id, { remote: false });
    // Memories, die schon auf eine Seite verweisen: ein anderes Gerät hat daraus gelernt (kein zweiter Aufruf).
    const linked = new Map<string, number>();
    if (this.learnDirty.size > 0) {
      for (const m of this.brain.memories()) {
        const sources = learnedPageIDs(m.body);
        if (sources.length === 0) continue;
        let at = this.store.blocks.get(m.id)?.updatedAt ?? 0;
        for (const k of this.store.children("b:" + m.id)) at = Math.max(at, this.store.blocks.get(k)?.updatedAt ?? 0);
        for (const pid of sources) linked.set(pid, Math.max(linked.get(pid) ?? 0, at));
        yield;
      }
    }
    const out: LearnCandidate[] = [];
    for (const [id, d] of [...this.learnDirty]) {
      if (!this.learnable(id)) { this.learnDirty.delete(id); continue; }
      const { text, editedAt } = this.pageText(id, LEARN_PAGE_CHARS);
      if (d.remote && (linked.get(id) ?? 0) >= editedAt) { this.learnDirty.delete(id); continue; }
      out.push({ id, title: titleOf(this.store, id), text, editedAt, ...(d.remote ? { remote: true } : {}) });
      yield;
    }
    return out;
  }

  /** Schreibproben: eigener Text der zuletzt bearbeiteten Seiten (ohne Transkripte – Gesprochenes ist kein Schreibstil). */
  private *styleSamples(): Work<string> {
    const parts: string[] = [];
    let size = 0;
    for (const id of this.recentPages(12)) {
      const { text } = this.pageText(id, 1200, false);
      yield;
      if (text.length < 200) continue;
      parts.push(text);
      size += text.length;
      if (size >= STYLE_SAMPLE_CHARS) break;
    }
    return parts.join("\n\n---\n\n").slice(0, STYLE_SAMPLE_CHARS);
  }

  // MARK: Änderungen, Schutz

  /** Löschen nur, was nicht zum Brain gehört; `refused` meldet die UI. */
  guardDelete(ids: string[]): { allowed: string[]; refused: string[] } {
    return deletableIDs(this.store, ids);
  }

  /** BSD-163: Hinweis für die UI, wenn Seiten wegen des Brain stehen bleiben (`undefined` = nichts verweigert). */
  refusedNotice(refused: readonly string[], forever = false): string | undefined {
    return refusedDeleteNotice(refused.map((id) => titleOf(this.store, id)), forever);
  }

  noteChange(change: StoreChange) {
    this.tools.memoryVectors.noteChange(change);
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block") continue;
      if (this.index) this.indexDirty.add(containingPage(this.store, id) ?? id);
      // Lernen aus Notizen: nur, was jemand geschrieben hat (hier oder auf einem anderen Gerät) – kein Import, kein Laden.
      if ((change.origin === "local" || change.origin === "undo" || change.origin === "redo" || change.origin === "remote") && this.newWords(key, change)) {
        const page = containingPage(this.store, id);
        if (page && this.learnDirty.size < 300) {
          const was = this.learnDirty.get(page);
          this.learnDirty.set(page, { remote: change.origin === "remote" && was?.remote !== false });
        }
      }
      // Ein Brain kommt über Sync oder Import dazu.
      if (!this.active && (this.store.blocks.get(id)?.props as { brain?: string } | undefined)?.brain) this.active = true;
    }
    if (this.active && !this.repairQueued) {
      this.repairQueued = true;
      queueMicrotask(() => {
        this.repairQueued = false;
        if (!this.store.isReadOnly) this.brain.repair();
      });
    }
  }
}

/** Text des Hinweises (rein, für Tests): welche Seiten bleiben und warum. */
export function refusedDeleteNotice(titles: readonly string[], forever = false): string | undefined {
  if (titles.length === 0) return undefined;
  const what = titles.length === 1 ? `“${titles[0] || "Untitled"}” stays` : `${titles.length} pages stay`;
  return `${what}: the Agent Brain (About me, Memories, Skills) can't be ${forever ? "deleted" : "moved to the Trash"}. Its pages keep what your agents know.`;
}

/** Die Seite, auf der ein Block steht (die Seite selbst, wenn es eine ist). */
function containingPage(store: WorkspaceStore, id: string): string | undefined {
  let cur = store.blocks.get(id);
  for (let i = 0; cur && i < 200; i++) {
    if (isPageLike(cur)) return cur.id;
    if (!cur.parent.startsWith("b:")) return undefined;
    cur = store.blocks.get(cur.parent.slice(2));
  }
  return undefined;
}
