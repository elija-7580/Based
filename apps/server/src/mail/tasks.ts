// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { z } from "zod";
import { derivedID, isTrashed, type WorkspaceStore } from "@based/core";
import { AgentStore, delegateTask, domain, getRecord, putRecord } from "@based/brain";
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
const key = (account: string, thread: string) => "mail:" + derivedID("mail-thread", account, thread);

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

/** Only a paired owner can create or resolve the opaque workspace reference. Never read a message body here. */
export function registerMailTasks(router: Router, mail: MailService, store: WorkspaceStore) {
  const db = mail.store.db;
  const agents = new AgentStore(store);
  db.exec(`CREATE TABLE IF NOT EXISTS server_mail_sources (
      id TEXT NOT NULL, account TEXT NOT NULL, thread TEXT NOT NULL, task TEXT NOT NULL, run TEXT NOT NULL,
      PRIMARY KEY (id, task, run));
    CREATE INDEX IF NOT EXISTS server_mail_task ON server_mail_sources(task);
    CREATE INDEX IF NOT EXISTS server_mail_run ON server_mail_sources(run);
    CREATE INDEX IF NOT EXISTS mail_messages_source ON mail_messages(thread_id, account_id);`);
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
    return json({ links });
  });
}
