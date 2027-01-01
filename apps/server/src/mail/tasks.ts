// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { z } from "zod";
import { isTrashed, TASK_PRIORITIES, type WorkspaceStore } from "@based/core";
import { mailSourceID, mailTaskSet } from "@based/brain/mail";
import { AgentStore, createTask, delegateTask, domain, getRecord, putRecord } from "@based/brain";
import { error, json, type Router } from "../router.js";
import type { MailService } from "./service.js";

const id = z.string().min(1).max(200);
const thread = z.object({ accountID: id, threadID: id }).strict();
const assignment = thread.extend({
  to: z.union([z.object({ agentID: id }).strict(), z.object({ squadID: id }).strict()]),
  text: z.string().max(20_000), rowID: id.optional(), projectID: id.optional(),
});
const lookup = z.union([thread, z.object({ sourceID: id.startsWith("mail:") }).strict(),
  z.object({ rowID: id }).strict(), z.object({ runID: id }).strict()]);
const key = mailSourceID;

function linked(store: WorkspaceStore, source: string, type: "run" | "task", target: string) {
  const id = domain.objectLinkID(source, target);
  const edge = getRecord<domain.ObjectLinkData>(store, domain.OBJECT_LINK_TYPE, id)?.data;
  return edge?.a?.type === "mail" && edge.a.id === source && edge.b?.type === type && edge.b.id === target
    && !isTrashed(store, id);
}

/** The caller has verified the local thread. Create both ends inside the same workspace transaction as the task. */
export function linkMailTask(mail: MailService, store: WorkspaceStore, accountID: string, threadID: string,
  rowID: string, runID: string, rejected = new Error("Cannot link this task.")) {
  const sourceID = key(accountID, threadID);
  store.transact("Link mail thread", tx => {
    for (const b of [{ type: "task", id: rowID }, { type: "run", id: runID }] as const) {
      const linkID = domain.objectLinkID(sourceID, b.id);
      if (linked(store, sourceID, b.type, b.id)) continue;
      if (store.blocks.has(linkID)) throw rejected;
      putRecord(store, tx, domain.OBJECT_LINK_TYPE, linkID, "", { v: 1, a: { type: "mail", id: sourceID }, b });
    }
  });
  mail.store.db.run("INSERT OR IGNORE INTO server_mail_sources VALUES (?, ?, ?, ?, ?)",
    [sourceID, accountID, threadID, rowID, runID]);
  return sourceID;
}

/**
 * Abnahme D4 (22.12.2026): eine Unterhaltung von Hand mit Person, Seite, Aufgabe, Projekt oder Datei verbinden. Wie bei
 * `linkMailTask` steht im Workspace nur die undurchsichtige Kennung; welches Konto und welche Unterhaltung dahinter
 * stehen, weiß allein die Mail-Datenbank des Servers.
 */
export function linkMailObject(mail: MailService, store: WorkspaceStore, accountID: string, threadID: string, target: domain.ObjectRef): { sourceID: string; existed: boolean } {
  const sourceID = key(accountID, threadID);
  const linkID = domain.objectLinkID(sourceID, target.id);
  const edge = getRecord<domain.ObjectLinkData>(store, domain.OBJECT_LINK_TYPE, linkID)?.data;
  const existed = edge?.a?.type === "mail" && edge.a.id === sourceID && edge.b?.id === target.id && !isTrashed(store, linkID);
  if (!existed) {
    if (store.blocks.has(linkID)) throw new Error("Cannot link this conversation.");
    store.transact("Link mail thread", tx => putRecord(store, tx, domain.OBJECT_LINK_TYPE, linkID, "", { v: 1, a: { type: "mail", id: sourceID }, b: target }));
  }
  mail.store.db.run("INSERT OR IGNORE INTO server_mail_links VALUES (?, ?, ?, ?)", [sourceID, accountID, threadID, target.id]);
  // An ignored insert is only a successful retry if the exact reverse reference exists.
  if (!mail.store.db.all("SELECT 1 FROM server_mail_links WHERE id=? AND target=? AND account=? AND thread=?",
    [sourceID, target.id, accountID, threadID]).length) throw new Error("Cannot link this conversation.");
  return { sourceID, existed };
}

const TASK_UNSURE = "The task may already exist. Check Tasks before you try again.";

/** Only a paired owner can create or resolve the opaque workspace reference. Never read a message body here. */
export function registerMailTasks(router: Router, mail: MailService, store: WorkspaceStore) {
  const db = mail.store.db;
  const agents = new AgentStore(store);
  db.exec(`CREATE TABLE IF NOT EXISTS server_mail_sources (
      id TEXT NOT NULL, account TEXT NOT NULL, thread TEXT NOT NULL, task TEXT NOT NULL, run TEXT NOT NULL,
      PRIMARY KEY (id, task, run));
    CREATE INDEX IF NOT EXISTS server_mail_task ON server_mail_sources(task);
    CREATE INDEX IF NOT EXISTS server_mail_run ON server_mail_sources(run);
    CREATE INDEX IF NOT EXISTS mail_messages_source ON mail_messages(thread_id, account_id);
    CREATE TABLE IF NOT EXISTS server_mail_links (
      id TEXT NOT NULL, account TEXT NOT NULL, thread TEXT NOT NULL, target TEXT NOT NULL,
      PRIMARY KEY (id, target));`);
  const exists = (account: string, thread: string) => !!db.all(
    "SELECT 1 FROM mail_messages m JOIN mail_accounts a ON a.id = m.account_id WHERE m.thread_id=? AND a.id=? LIMIT 1",
    [thread, account]).length;
  router.add("POST", "/mail/v1/delegate", ({ body }) => {
    let raw: unknown;
    try { raw = JSON.parse(body.toString()); } catch { return error("Invalid JSON.", 400); }
    const parsed = assignment.safeParse(raw);
    if (!parsed.success) return error("Choose an account, thread, assignee and task.", 400);
    const { accountID, threadID, text, to, rowID, projectID } = parsed.data;
    if (!exists(accountID, threadID)) return error("Thread not found.", 404);
    const rejected = new Error("Cannot link this task.");
    let reason = "Cannot link this task.";
    try {
      return store.atomic("Delegate from mail", () => {
        const result = delegateTask(store, agents, { text, to, ...(rowID ? { rowID } : {}), ...(projectID ? { projectID } : {}) });
        if (result.status === "rejected") {
          reason = result.message;
          throw rejected;
        }
        const sourceID = linkMailTask(mail, store, accountID, threadID, result.rowID, result.run.id, rejected);
        return json({ sourceID, rowID: result.rowID, runID: result.run.id });
      });
    } catch (e) {
      if (e === rejected) return error(reason, 409);
      throw e;
    }
  }, { once: { unsure: TASK_UNSURE } });

  const parse = <T>(schema: z.ZodType<T>, body: Buffer): T | undefined => {
    try { const r = schema.safeParse(JSON.parse(body.toString())); return r.success ? r.data : undefined; } catch { return undefined; }
  };
  // Verbinden mit einem Ding des Workspace. Die Art bestimmt der Server aus dem Store, nicht der Aufrufer.
  router.add("POST", "/mail/v1/link", ({ body }) => {
    const input = parse(thread.extend({ targetID: id }), body);
    if (!input) return error("Choose a conversation and something to link.", 400);
    if (!exists(input.accountID, input.threadID)) return error("Thread not found.", 404);
    const target = input.targetID.startsWith("mail:") ? undefined : domain.objectRefOf(store, input.targetID);
    if (!target) return error("That item is gone.", 404);
    if (target.type === "mail" || !domain.LINKABLE.includes(target.type)) return error("This can't be linked.", 409);
    if (store.isReadOnly) return error("This workspace is read-only.", 409);
    try { return store.atomic("Link mail thread", () => json({ ...linkMailObject(mail, store, input.accountID, input.threadID, target), type: target.type })); }
    catch { return error("Cannot link this conversation.", 409); }
  });
  // Aufgabe aus einer Mail: derselbe Weg wie überall (`createTask`), ohne Agentenlauf. Den Titel tippt oder bestätigt
  // der Mensch; vom Inhalt der Mail gelangt sonst nichts in den Workspace.
  router.add("POST", "/mail/v1/task", ({ body, url }) => {
    const input = parse(thread.extend({ title: z.string().trim().min(1).max(500),
      due: z.iso.date().optional(), priority: z.enum(TASK_PRIORITIES.map(p => p.name)).optional() }), body);
    if (!input) return error("Give the task a title.", 400);
    if (!exists(input.accountID, input.threadID)) return error("Thread not found.", 404);
    let reason = "Cannot create this task.";
    const rejected = new Error(reason);
    try {
      return store.atomic("Task from mail", () => {
        // Two tabs may have reviewed the same empty list. Compare against the live object links,
        // including tasks attached by hand or by an agent. Older clients omit the precondition.
        const reviewed = url.searchParams.get("taskSet");
        if (reviewed !== null) {
          const source = key(input.accountID, input.threadID);
          const tasks = domain.objectLinks(store).flatMap(({ data: { a, b } }) => {
            const target = a.id === source ? b : b.id === source ? a : undefined;
            return target && domain.objectRefOf(store, target.id)?.type === "task" ? [target.id] : [];
          });
          if (mailTaskSet(source, tasks) !== reviewed) {
            reason = "The linked tasks changed. Sync and check this conversation before creating another task.";
            throw rejected;
          }
        }
        const made = createTask(store, { title: input.title, ...(input.due ? { due: input.due } : {}), ...(input.priority ? { priority: input.priority } : {}) });
        if (!made.ok) { reason = made.message; throw rejected; }
        try {
          const { sourceID } = linkMailObject(mail, store, input.accountID, input.threadID, { type: "task", id: made.rowID });
          return json({ sourceID, rowID: made.rowID });
        } catch {
          reason = "Could not link the conversation. No task was created. Try again.";
          throw rejected;
        }
      });
    } catch (e) {
      if (e === rejected) return error(reason, 409);
      throw e;
    }
  }, { once: { unsure: TASK_UNSURE } });
  /** Wohin eine undurchsichtige Kennung zeigt (von Hand Verbundenes); nur, solange die Verbindung im Workspace noch steht. */
  const manual = (sourceID: string) => db.all("SELECT * FROM server_mail_links WHERE id=?", [sourceID]).flatMap(r => {
    const accountID = String(r.account), threadID = String(r.thread), targetID = String(r.target);
    const linkID = domain.objectLinkID(sourceID, targetID);
    if (key(accountID, threadID) !== sourceID || !exists(accountID, threadID) || !store.blocks.has(linkID) || isTrashed(store, linkID)) return [];
    return [{ accountID, threadID, sourceID, targetID }];
  });

  router.add("GET", "/mail/v1/task-links", ({ url }) => {
    const parsed = lookup.safeParse(Object.fromEntries(url.searchParams));
    if (!parsed.success) return error("Use accountID and threadID, or one sourceID, rowID or runID.", 400);
    const q = parsed.data;
    if ("threadID" in q && !exists(q.accountID, q.threadID)) return error("Thread not found.", 404);
    const selected = "threadID" in q ? key(q.accountID, q.threadID) : "sourceID" in q ? q.sourceID : undefined;
    const links = [];
    const [column, value] = "rowID" in q ? ["task", q.rowID] : "runID" in q ? ["run", q.runID] : ["id", selected!];
    for (const r of db.all(`SELECT * FROM server_mail_sources WHERE ${column}=?`, [value])) {
      const accountID = String(r.account), threadID = String(r.thread), sourceID = String(r.id);
      const rowID = String(r.task), runID = String(r.run);
      const run = agents.run(runID)?.data;
      if (key(accountID, threadID) !== sourceID || !exists(accountID, threadID)
        || !store.blocks.has(rowID) || isTrashed(store, rowID) || (run?.taskRowID !== rowID && run?.mailTaskID !== rowID)
        || !linked(store, sourceID, "run", runID) || !linked(store, sourceID, "task", rowID)) continue;
      links.push({ accountID, threadID, sourceID, rowID, runID });
    }
    // Von Hand Verbundenes (ohne Lauf): dieselbe Antwort, damit „Connected“ die Unterhaltung öffnen kann.
    // Eine Unterhaltung kann zugleich auf eine Seite und mehrere Aufgaben zeigen. Nur dasselbe Ziel
    // eines bereits aufgelösten Laufs überspringen, unabhängig von der Reihenfolge der SQLite-Zeilen.
    if (selected) {
      const covered = new Set(links.flatMap(link => [link.rowID, link.runID]));
      return json({ links: [...links, ...manual(selected).filter(link => !covered.has(link.targetID))] });
    }
    return json({ links });
  });
}
