// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Beziehungen zwischen Objekten, nur lesend (Elija 12.12.2026, docs/architecture/object-relations.md). Grundlage für
// eine spätere „Connected“-Ansicht an jedem Objekt. Es wird nichts gespeichert und nichts verdoppelt: alle Kanten
// stehen schon in den Records (taskRowID, projectID, parentID, Personen- und Relationswerte …) und werden hier nur
// gesammelt. Drei Arten:
//
//   reference – A nennt B (Projekt, Zuständiger, Kontext-Seite, Relation, Erwähnung)
//   trigger   – A hat B ausgelöst (Zeile → Lauf, Routine → Lauf, Kommentar → Lauf, Lauf → Nachfrage)
//   result    – A hat B hervorgebracht (Lauf → Ergebnis in der Aufgabe, Lauf → Antwort-Kommentar)
//
// Kosten: Der Index liest die Workspace-Wurzel und die Zeilen der Aufgaben-Tracker einmal und wird erst nach einer
// Änderung an diesen Records neu gebaut (`RelationIndex.attach`), nicht bei jedem Render. Relationen beliebiger
// Datenbankzeilen werden nur am gefragten Objekt selbst gelesen (`relationsOf`), Seiten-Erwähnungen über den
// LinkIndex der App, wenn er übergeben wird.
import { CHAT_TYPE, CHUNK_TYPE } from "../transcript.js";
import { parseChatEvents } from "../events.js";
import { foldTranscript } from "../turn.js";
import { postLinks } from "./postLinks.js";
import { type ObjectLinkRef, isTrashed, databaseOfRow, isTaskTracker, plainText, titleOf, parseKey, personRef, rowsOf, valueCase, DRIVE_FILE_TYPE, DRIVE_FOLDER_TYPE, type Block, type LinkIndex, type StoreChange, type WorkspaceStore } from "@based/core";
import { AGENT_TYPE, listRecordsOf, MAIN_AGENT_ID, PROJECT_TYPE, RUN_TYPE, SCHEDULE_TYPE, SQUAD_TYPE, type ProjectData, type Rec, type RunData, type ScheduleData, type SquadData } from "../agents/records.js";
import { TASK_TYPE, type TaskData } from "../agents/task.js";
import { PLAN_TYPE, type AgentPlanData } from "../agents/graph.js";
import { runDependencies } from "../agents/planReview.js";
import { COMMENT_TYPE, replyCommentID, type CommentData } from "../agents/taskComments.js";
import { taskResultBlockID } from "../agents/taskRows.js";
import { PAGE_COMMENT_TYPE, type PageCommentData } from "../agents/pageComments.js";
import { COMPANIES_DB_ID, PEOPLE_DB_ID } from "../crm/customers.js";

export type ObjectType = "notion" | "mail" | "page" | "row" | "task" | "request" | "project" | "agent" | "squad" | "run" | "routine" | "plan" | "comment" | "person" | "company" | "file" | "folder" | "call" | "chat";

export interface ObjectRef { type: ObjectType; id: string }

export type RelationKind = "reference" | "trigger" | "result";

export interface Relation {
  kind: RelationKind;
  /** Was die Kante bedeutet: assignee, project, context, page, depends on, parent, relation:<Name>, mention … */
  label: string;
  from: ObjectRef;
  to: ObjectRef;
  /** ID within the source, e.g. a chat message ID, comment ID or assignment run ID. */
  postID?: string;
  ordinal?: number;
}

const RECORD_TYPES: Record<string, ObjectType> = {
  [CHAT_TYPE]: "chat", [RUN_TYPE]: "run", [TASK_TYPE]: "request", [PROJECT_TYPE]: "project", [AGENT_TYPE]: "agent", [SQUAD_TYPE]: "squad",
  [SCHEDULE_TYPE]: "routine", [PLAN_TYPE]: "plan", [COMMENT_TYPE]: "comment", [DRIVE_FILE_TYPE]: "file", [DRIVE_FOLDER_TYPE]: "folder",
};
// „objectLink“: Verbindungen von Hand (links.ts). Als Zeichenkette, weil links.ts diese Datei importiert.
const LINK_TYPE = "objectLink";
const INDEXED = [RUN_TYPE, TASK_TYPE, PROJECT_TYPE, SCHEDULE_TYPE, PLAN_TYPE, COMMENT_TYPE, SQUAD_TYPE, LINK_TYPE, PAGE_COMMENT_TYPE];

/** Welche Art Objekt ist das? Zeilen: Aufgabe (Tracker), Person, Firma oder einfache Zeile. `undefined`: gibt es nicht. */
export function objectRefOf(store: WorkspaceStore, id: string): ObjectRef | undefined {
  const b = store.blocks.get(id);
  if (!b || b.trashedAt !== undefined) return undefined;
  const t = RECORD_TYPES[b.type];
  if (t) return { type: t, id };
  // Objekt-Vertrag (Etappe 4): ein Call ist ein Meeting-Block auf einer Seite
  if (b.type === "meeting") return { type: "call", id };
  if (b.parent.startsWith("d:")) {
    const dbID = b.parent.slice(2);
    if (dbID === PEOPLE_DB_ID) return { type: "person", id };
    if (dbID === COMPANIES_DB_ID) return { type: "company", id };
    const db = store.databases.get(dbID);
    return { type: db && isTaskTracker(store.blocks.get(db.blockID)) ? "task" : "row", id };
  }
  return { type: "page", id };
}

const key = (r: ObjectRef) => `${r.type}:${r.id}`;
const personTarget = (v: string): ObjectRef | undefined => {
  const p = personRef(v);
  return p ? { type: p.kind, id: p.id } : undefined;
};

/** Kanten aus den Records unter „w“ und aus den Zeilen der Aufgaben-Tracker. */
export class RelationIndex {
  private out = new Map<string, Relation[]>();
  private in = new Map<string, Relation[]>();
  private dirty = true;
  private watched = new Set<string>();
  private chatPosts = new Map<string, { ids: string[]; posts: Array<{ postID: string; ordinal: number; links: ObjectLinkRef[] }> }>();
  private chunkParent = new Map<string, string>();
  private runChats = new Set<string>();
  private detach: (() => void) | undefined;
  /** Wie oft gebaut wurde (für Tests und Messungen). */
  builds = 0;

  constructor(readonly store: WorkspaceStore) {}

  /**
   * Am Store anmelden: nur Änderungen an indizierten Records oder Tracker-Zeilen machen den Index ungültig. Tippen in
   * einer Seite baut ihn nicht neu. Gibt die Abmeldung zurück.
   */
  attach(): () => void {
    this.detach?.();
    const off = this.store.observe((c) => this.noteChange(c));
    this.detach = off;
    return () => { off(); this.detach = undefined; };
  }

  noteChange(change: StoreChange) {
    // Changes may arrive in several commits before the next query, including chunk-only sync.
    for (const k of change.keys) {
      if (!k.startsWith("block:")) continue;
      const id = k.slice(6), b = this.store.blocks.get(id);
      const prior = this.chunkParent.get(id);
      if (prior) this.chatPosts.delete(prior);
      if (b?.type === CHUNK_TYPE) this.chatPosts.delete(b.parent.slice(2));
      if (this.watched.has(id) || prior || b?.type === CHUNK_TYPE || b?.type === CHAT_TYPE) this.dirty = true;
    }
    if (this.dirty) return;
    for (const k of change.keys) {
      const { kind, id } = parseKey(k);
      if (kind === "database") { this.dirty = true; return; }
      if (kind !== "block") continue;
      const b = this.store.blocks.get(id);
      // gelöscht: nur relevant, wenn der Index den Record kannte
      if (!b) { if (this.known.has(id)) { this.dirty = true; return; } continue; }
      if (INDEXED.includes(b.type) || (b.parent.startsWith("d:") && this.isTrackerRow(b))) { this.dirty = true; return; }
    }
  }

  /** Kennungen, die im Index vorkommen (damit das Löschen eines Records ihn ungültig macht). */
  private known = new Set<string>();

  private isTrackerRow(b: Block): boolean {
    const db = this.store.databases.get(b.parent.slice(2));
    return !!db && isTaskTracker(this.store.blocks.get(db.blockID));
  }

  private add(kind: RelationKind, label: string, from: ObjectRef, to: ObjectRef, post?: { postID: string; ordinal?: number }) {
    const r: Relation = { kind, label, from, to, ...post };
    const a = this.out.get(key(from)); if (a) a.push(r); else this.out.set(key(from), [r]);
    const b = this.in.get(key(to)); if (b) b.push(r); else this.in.set(key(to), [r]);
    this.known.add(from.id).add(to.id);
  }

  private post(from: ObjectRef, postID: string, links: ObjectLinkRef[], ordinal?: number) {
    if (!links.length) return;
    this.watched.add(from.id);
    if (objectRefOf(this.store, from.id)?.type !== from.type) return;
    const seen = new Set<string>();
    for (const { id, type } of links) {
      // An opaque mail ID is not a local object, even if it collides with an existing block ID.
      if (type === "mail" || type === "notion" || seen.has(id) || id === from.id) continue;
      this.watched.add(id);
      const to = type === "agent" && id === MAIN_AGENT_ID ? { type, id } as const : objectRefOf(this.store, id);
      if (!to || (to.type !== type && !(type === "page" && ["row", "task", "person", "company"].includes(to.type)))) continue;
      if (to.type === "page" && this.store.blocks.get(id)?.type !== "page") continue;
      this.add("reference", "post", from, to, { postID, ...(ordinal ? { ordinal } : {}) });
      seen.add(id);
    }
  }

  private conversations() {
    const store = this.store;
    const chats = store.rootIDs(CHAT_TYPE);
    for (const id of this.chatPosts.keys()) if (!chats.has(id)) this.chatPosts.delete(id);
    for (const id of this.runChats) if (!chats.has(id)) this.runChats.delete(id);
    this.chunkParent.clear();
    for (const id of chats) {
      const chat = store.blocks.get(id);
      if (!chat || chat.trashedAt !== undefined || this.runChats.has(id) || (chat.props as { chat?: { importedFrom?: string } })?.chat?.importedFrom) {
        this.chatPosts.delete(id);
        continue;
      }
      let cached = this.chatPosts.get(id);
      if (!cached) {
        const ids = store.children("b:" + id).filter(child => store.blocks.get(child)?.type === CHUNK_TYPE);
        const events = ids.flatMap(child => {
          const b = store.blocks.get(child)!;
          return b.trashedAt === undefined ? parseChatEvents((b.props as { events?: unknown })?.events) : [];
        });
        let ordinal = 0;
        cached = { ids, posts: [] };
        for (const item of foldTranscript(events).items) {
          if (item.kind !== "user") continue;
          ordinal++;
          if (item.agentPrompt) continue;
          const { links } = postLinks(item.text);
          if (links.length) cached.posts.push({ links, ordinal, postID: item.id });
        }
        this.chatPosts.set(id, cached);
      }
      for (const child of cached.ids) this.chunkParent.set(child, id);
      for (const p of cached.posts) this.post({ type: "chat", id }, p.postID, p.links, p.ordinal);
    }
  }

  private build() {
    this.watched.clear();
    this.out.clear(); this.in.clear(); this.known.clear();
    this.builds += 1;
    const store = this.store;
    const r = listRecordsOf(store, INDEXED);
    // Verbindungen von Hand gelten in beide Richtungen: je eine Kante hin und zurück, Bezeichnung „linked“
    for (const x of r[LINK_TYPE] as Rec<{ a?: ObjectRef; b?: ObjectRef }>[]) {
      const { a: ga, b: gb } = x.data;
      if (!ga || !gb || typeof ga.id !== "string" || typeof gb.id !== "string") continue;
      // Art neu bestimmen (eine Zeile kann inzwischen in einem Tracker stehen); gespeicherte Art nur als Rückfall
      const a = ga.type === "mail" || ga.type === "notion" ? ga : objectRefOf(store, ga.id) ?? ga;
      const b = gb.type === "mail" || gb.type === "notion" ? gb : objectRefOf(store, gb.id) ?? gb;
      this.known.add(x.id);
      this.add("reference", "linked", a, b);
      this.add("reference", "linked", b, a);
    }
    const run = (id: string): ObjectRef => ({ type: "run", id });
    const runs = new Map((r[RUN_TYPE] as Rec<RunData>[]).map((x) => [x.id, x]));
    for (const x of runs.values()) {
      const d = x.data, me = run(x.id);
      if (d.kind !== "chat" && d.chatID) this.runChats.add(d.chatID);
      if (typeof d.taskRowID === "string") {
        if (d.orderSource) {
          const text: string[] = [];
          const { blocks, start } = d.orderSource;
          if (Array.isArray(blocks)) for (const id of blocks) {
            if (typeof id !== "string") continue;
            this.watched.add(id);
            const b = store.blocks.get(id);
            if (b && b.trashedAt === undefined && (id === d.taskRowID || (b.type === "text" && b.parent === "b:" + d.taskRowID))) text.push(plainText(b.text));
          }
          if (start && Number.isSafeInteger(start) && start > 0 && typeof d.instructions === "string" &&
            d.instructions.slice(0, start).endsWith("\n\nAlso:\n")) text.push(d.instructions.slice(start));
          this.post({ type: "task", id: d.taskRowID }, x.id, postLinks(text.join("\n")).links);
        }
        this.add("trigger", "task", { type: "task", id: d.taskRowID }, me);
        if (store.blocks.has(taskResultBlockID(x.id))) this.add("result", "result in task", me, { type: "task", id: d.taskRowID });
      }
      if (typeof d.taskID === "string") this.add("trigger", "request", { type: "request", id: d.taskID }, me);
      if (typeof d.parentID === "string") this.add("trigger", "follow-up", run(d.parentID), me);
      if (typeof d.scheduleID === "string") this.add("trigger", "routine", { type: "routine", id: d.scheduleID }, me);
      if (typeof d.planID === "string") this.add("trigger", "plan", { type: "plan", id: d.planID }, me);
      // Ein Sperreintrag der unabhängigen Prüfung (planReview.ts) ist kein Lauf und damit keine Beziehung.
      for (const dep of runDependencies(d, runs)) this.add("reference", "depends on", me, run(dep));
      if (typeof d.projectID === "string") this.add("reference", "project", me, { type: "project", id: d.projectID });
      if (typeof d.agentID === "string") this.add("reference", "agent", me, { type: "agent", id: d.agentID });
      if (typeof d.squadID === "string") this.add("reference", "squad", me, { type: "squad", id: d.squadID });
      const cause = d.trigger as { kind?: unknown; subjectID?: unknown } | undefined;
      if (cause?.kind === "event" && typeof cause.subjectID === "string") {
        const subj = objectRefOf(store, cause.subjectID);
        if (subj) this.add("trigger", "event", subj, me);
      }
    }
    this.conversations();
    for (const x of r[TASK_TYPE] as Rec<TaskData>[]) {
      const me: ObjectRef = { type: "request", id: x.id };
      if (!x.data.githubIssue && x.data.source !== "mcp" && typeof x.data.input === "string") this.post(me, x.id, postLinks(x.data.input).links);
      if (x.data.projectID) this.add("reference", "project", me, { type: "project", id: x.data.projectID });
      if (x.data.noteID) this.add("result", "note", me, { type: "page", id: x.data.noteID });
      for (const id of Object.values(x.data.targets ?? {})) {
        const t = typeof id === "string" ? objectRefOf(store, id) : undefined;
        if (t) this.add("result", "created", me, t);
      }
    }
    for (const x of r[PROJECT_TYPE] as Rec<ProjectData>[]) {
      const me: ObjectRef = { type: "project", id: x.id };
      if (typeof x.data.pageID === "string") this.add("reference", "project page", me, { type: "page", id: x.data.pageID });
      for (const p of x.data.contextPages ?? []) if (typeof p === "string") this.add("reference", "context", me, { type: "page", id: p });
    }
    for (const x of r[SCHEDULE_TYPE] as Rec<ScheduleData>[]) {
      const me: ObjectRef = { type: "routine", id: x.id };
      if (x.data.agentID) this.add("reference", "agent", me, { type: "agent", id: x.data.agentID });
      if (x.data.projectID) this.add("reference", "project", me, { type: "project", id: x.data.projectID });
    }
    for (const x of r[PLAN_TYPE] as Rec<AgentPlanData>[]) {
      const me: ObjectRef = { type: "plan", id: x.id };
      if (x.data.projectID) this.add("reference", "project", me, { type: "project", id: x.data.projectID });
      if (x.data.taskID) this.add("trigger", "plan", { type: "request", id: x.data.taskID }, me);
      if (x.data.runID) this.add("trigger", "plan", run(x.data.runID), me);
    }
    for (const x of r[COMMENT_TYPE] as Rec<CommentData>[]) {
      const me: ObjectRef = { type: "comment", id: x.id };
      if (x.data.author === "me" && typeof x.data.body === "string") this.post({ type: "task", id: x.data.rowID }, x.id, postLinks(x.data.body).links);
      this.add("reference", "comment on", me, { type: "task", id: x.data.rowID });
      for (const id of x.data.runIDs ?? []) this.add("trigger", "mention", me, run(id));
      if (x.data.runID && replyCommentID(x.data.runID) === x.id) this.add("result", "reply", run(x.data.runID), me);
    }
    // Abnahme G-3: Ein Kommentar an einer Seite nennt Dinge wie einer an einer Aufgabe; die Kante geht von der Seite aus.
    for (const x of r[PAGE_COMMENT_TYPE] as Rec<PageCommentData>[]) {
      if (typeof x.data.pageID !== "string" || typeof x.data.body !== "string") continue;
      this.known.add(x.id);
      const page = objectRefOf(store, x.data.pageID);
      if (page) this.post(page, x.id, postLinks(x.data.body).links);
    }
    for (const x of r[SQUAD_TYPE] as Rec<SquadData>[]) {
      const me: ObjectRef = { type: "squad", id: x.id };
      if (x.data.leaderID) this.add("reference", "leader", me, { type: "agent", id: x.data.leaderID });
      for (const m of x.data.memberIDs ?? []) this.add("reference", "member", me, { type: "agent", id: m });
    }
    // Zuständige in Aufgaben-Trackern (Personen-Werte agent:/squad:)
    for (const db of store.databases.values()) {
      if (!isTaskTracker(store.blocks.get(db.blockID))) continue;
      const people = db.properties.filter((p) => p.type === "person");
      if (!people.length) continue;
      for (const row of rowsOf(store, db.id)) {
        if (row.trashedAt !== undefined) continue;
        this.known.add(row.id);
        for (const p of people) {
          const c = valueCase(row.values?.[p.id]);
          if (c?.[0] !== "person" || !Array.isArray(c[1])) continue;
          for (const v of c[1] as unknown[]) { const t = typeof v === "string" ? personTarget(v) : undefined; if (t) this.add("reference", "assignee", { type: "task", id: row.id }, t); }
        }
      }
    }
    this.dirty = false;
  }

  private ensure() {
    if (this.dirty) this.build();
  }

  outgoing(ref: ObjectRef): Relation[] { this.ensure(); return this.out.get(key(ref)) ?? []; }
  incoming(ref: ObjectRef): Relation[] { this.ensure(); return this.in.get(key(ref)) ?? []; }
}

/** Relationswerte einer Zeile selbst (jede Datenbank), ohne andere Zeilen zu lesen. */
function rowRelations(store: WorkspaceStore, ref: ObjectRef): Relation[] {
  const b = store.blocks.get(ref.id);
  if (!b?.parent.startsWith("d:")) return [];
  const db = databaseOfRow(store, b.id);
  if (!db) return [];
  const out: Relation[] = [];
  for (const p of db.properties) {
    if (p.type !== "relation") continue;
    const c = valueCase(b.values?.[p.id]);
    if (c?.[0] !== "relation" || !Array.isArray(c[1])) continue;
    for (const id of c[1] as unknown[]) {
      const t = typeof id === "string" ? objectRefOf(store, id) : undefined;
      if (t) out.push({ kind: "reference", label: `relation:${p.name}`, from: ref, to: t });
    }
  }
  return out;
}

export interface Connected {
  object: ObjectRef;
  /** Was dieses Objekt nennt bzw. ausgelöst/hervorgebracht hat. */
  outgoing: Relation[];
  /** Was auf dieses Objekt zeigt. */
  incoming: Relation[];
}

/**
 * Alle bekannten Beziehungen eines Objekts. `links`: der LinkIndex der App für Seiten-Erwähnungen (ohne ihn fehlen
 * sie, statt dass hier alle Blöcke gelesen werden). Objekte, die es nicht mehr gibt, fallen weg.
 */
export function relationsOf(ix: RelationIndex, ref: ObjectRef, opts: { links?: LinkIndex } = {}): Connected {
  const store = ix.store;
  // Eine Mail ist kein Record hier: ihre Kennung ist undurchsichtig, gelöscht wird sie im Postfach (Astra, 27.12.2026, M210).
  const alive = (r: ObjectRef) => (r.type === "mail" && r.id.startsWith("mail:")) || (r.type === "notion" && /^notion:[a-f0-9-]{36}$/.test(r.id)) || (r.type === "agent" && r.id === MAIN_AGENT_ID) || (store.blocks.has(r.id) && store.blocks.get(r.id)!.trashedAt === undefined);
  // Aufgaben und einfache Zeilen teilen sich die Kennung; Aufrufer dürfen „row“ für eine Aufgabe sagen.
  const asTask = ref.type === "row" ? [ref, { type: "task" as const, id: ref.id }] : [ref];
  const outgoing = [...asTask.flatMap((r) => ix.outgoing(r)), ...rowRelations(store, ref)];
  const incoming = asTask.flatMap((r) => ix.incoming(r));
  // Seit Etappe 3 zählt der LinkIndex jede Adresse based://<art>/<id>: Erwähnungen gibt es für jede Art
  if (opts.links) {
    for (const from of opts.links.backlinks(store, ref.id)) {
      const f = objectRefOf(store, from);
      if (f) incoming.push({ kind: "reference", label: "mention", from: f, to: ref });
    }
  }
  const visible = (r: Relation) => !r.postID || (!isTrashed(store, r.from.id) && (r.to.id === MAIN_AGENT_ID || !isTrashed(store, r.to.id)));
  return { object: ref, outgoing: outgoing.filter((r) => alive(r.to) && visible(r)), incoming: incoming.filter((r) => alive(r.from) && visible(r)) };
}

/** Titel eines Objekts, wie Listen ihn zeigen (Seiten und Zeilen: Titel; Records, Calls, Dateien: ihr Text). */
export function objectTitle(store: WorkspaceStore, ref: ObjectRef): string {
  if (ref.type === "notion") return "Notion";
  if (ref.type === "mail") return "Mail thread";
  if (ref.type === "agent" && ref.id === MAIN_AGENT_ID) return "Based";
  const b = store.blocks.get(ref.id);
  if (!b) return "";
  if (ref.type === "page" || ref.type === "row" || ref.type === "task" || ref.type === "person" || ref.type === "company") return titleOf(store, ref.id);
  return plainText(b.text ?? "").trim();
}
