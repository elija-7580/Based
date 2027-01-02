// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { isTrashed, objectLink, type WorkspaceStore } from "@based/core";
import { objectLinks } from "../domain/links.js";
import { briefingFrom, type BriefingCursor, type BriefingItem, type BriefingSource } from "../home/sourceState.js";
import { commitmentEvidence, followUpSince } from "../memory/commitments.js";
import { withIDs } from "../memory/commitmentScope.js";
import { senderIdentity, senderKey } from "./identity.js";
import { mailSourceID } from "./source.js";
import type { MailApi, MailFolder, MailThreadSummary } from "./types.js";

export const standardFolders = ["inbox", "archive", "sent"] as const;
export type FolderThread = MailThreadSummary & { origin: string };
export const mailOrder = (t: MailThreadSummary) => t.sortAt ?? t.date;
export const mailDenied = (e: unknown) => [401, 403].includes((e as { status?: number } | null)?.status ?? 0);

/** The same ascending tie-breaker as the server's beforeId predicate. */
export function mergeFolderThreads(threads: readonly FolderThread[]) {
  const found = new Map<string, FolderThread>();
  for (const t of threads) {
    const key = mailSourceID(t.accountId, t.id);
    const old = found.get(key);
    if (!old || t.date > old.date || (t.date === old.date && t.origin === "sent")) found.set(key, t);
  }
  return [...found.values()].sort((a, b) => mailOrder(b) - mailOrder(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const LINKED_TYPES = [["person", "contactID"], ["task", "taskRowID"], ["project", "projectID"]] as const;

function related(store: WorkspaceStore | undefined) {
  const links = new Map<string, { type: string; id: string }[]>();
  if (store) for (const { data: { a, b } } of objectLinks(store)) {
    const [mail, ref] = a.type === "mail" ? [a, b] : [b, a];
    if (mail.type !== "mail" || !store.blocks.has(ref.id) || isTrashed(store, ref.id)) continue;
    const entries = links.get(mail.id) ?? [];
    entries.push(ref);
    links.set(mail.id, entries);
  }
  return (item: BriefingItem): BriefingItem => {
    const refs = links.get(item.id) ?? [];
    let linked = item;
    for (const [type, key] of LINKED_TYPES) {
      const ids = [...new Set(refs.flatMap(ref => ref.type === type ? [ref.id] : []))].sort();
      // Keep an ID from the message itself when no link of this type exists.
      if (ids.length) linked = withIDs(linked, key, ids);
    }
    return linked;
  };
}

type Reader = Pick<MailApi, "accounts" | "folders" | "threads"> & {
  /** The server can distinguish folders which were never synced. A briefing must not subscribe to one. */
  store?: { folders(accountId: string): (MailFolder & { wanted: boolean; syncedAt?: number | undefined })[] };
};

/** Rejoin by the opaque account + thread ID inside the owner workspace, even when the host read mail outside the worker. */
export function linkMailSources(store: WorkspaceStore, sources: readonly BriefingSource[]): BriefingSource[] {
  const links = related(store), identify = senderIdentity(store);
  return sources.map(s => s.source !== "mail" ? s : { ...s, items: s.items.map(item => {
    const linked = identify(links(item));
    return linked.direction ? commitmentEvidence(linked) : linked;
  }) });
}

/** Read the permitted mailbox cache only. Never open a message, alter flags or request a new connection. */
export async function mailBriefingSources(api: Reader, nowMs: number, previous: readonly BriefingCursor[] = [],
  store?: WorkspaceStore): Promise<BriefingSource[]> {
  const since = store && followUpSince(store, nowMs);
  const start = (account: string) => Math.min(since ?? Infinity, briefingFrom(previous, "mail", account, nowMs));
  const accounts = await api.accounts().catch(() => undefined);
  if (!accounts?.length) return [{ source: "mail", account: "unavailable", fromMs: start("unavailable"), toMs: nowMs, items: [],
    gap: accounts ? "No mail account connected." : "Mail accounts unavailable." }];
  const out: BriefingSource[] = [];
  // A mail between two of the user's own accounts is never a reply from somebody else.
  const own = new Set(accounts.map(a => a.email.trim().toLowerCase()));
  for (const account of accounts) {
    const accountId = account.id;
    const fromMs = start(accountId);
    const source: BriefingSource = { source: "mail", account: accountId, label: account.name || account.email, fromMs, toMs: nowMs, items: [] };
    out.push(source);
    if (account.state !== "connected") {
      source.gap = "Mailbox " + account.state + ". Check Connections.";
      if (account.syncedAt !== undefined) source.fetchedMs = account.syncedAt;
      continue;
    }
    const missing = new Set<string>();
    const threads: FolderThread[] = [];
    let denied = false;
    const folders = new Set<string>(standardFolders);
    try {
      const listed = api.store ? api.store.folders(accountId) : await api.folders(accountId);
      for (const f of listed) {
        if (f.accountId !== accountId || ["junk", "trash", "drafts"].includes(f.role)) continue;
        const name = f.role === "other" ? f.path : f.role;
        // Opening an unknown custom path can subscribe to it. Only use already synced folders.
        if ((f.role === "other" && !("wanted" in f)) ||
            ("wanted" in f && (!f.wanted || !("syncedAt" in f) || f.syncedAt === undefined))) {
          missing.add(name);
          folders.delete(name);
        } else folders.add(name);
      }
    } catch (e) {
      denied = mailDenied(e);
      missing.add("custom folders");
    }
    for (const folder of folders) {
      if (denied) break;
      try {
        let before = nowMs + 1, beforeId: string | undefined;
        for (let page = 0; ; page++) {
          // A dated cache query with a before bound skips both a remote search and automatic older-page loading.
          const result = await api.threads({ accountId, folder, before, ...(beforeId ? { beforeId } : {}), limit: 100,
            q: "after:" + new Date(fromMs).toISOString().slice(0, 10) });
          if (result.searching) missing.add(folder);
          for (const t of result.threads) {
            if (t.accountId !== accountId || t.date < fromMs || t.date > nowMs || t.muted || t.reminder?.kind === "later" && !t.reminder.due) continue;
            threads.push({ ...t, origin: folder });
          }
          if (!result.more) break;
          const tail = result.threads.at(-1);
          if (tail && mailOrder(tail) < fromMs) break;
          if (!tail || page >= 19 || mailOrder(tail) > before ||
              (mailOrder(tail) === before && tail.id <= (beforeId ?? ""))) { missing.add(folder); break; }
          before = mailOrder(tail);
          beforeId = tail.id;
        }
      } catch (e) {
        denied = mailDenied(e);
        missing.add(folder);
      }
    }
    if (denied) { source.gap = "Mail access denied."; continue; }
    if (account.syncedAt === undefined || account.syncedAt < fromMs) missing.add("mailbox sync");
    if (missing.size) source.gap = "Incomplete mail coverage: " + [...missing].join(", ");
    if (account.syncedAt !== undefined && !missing.size) source.fetchedMs = Math.min(nowMs, account.syncedAt);
    const sent = new Map(threads.filter(t => t.origin === "sent").map(t => [t.id, t]));
    for (const t of mergeFolderThreads(threads)) {
      const id = mailSourceID(accountId, t.id);
      // Direct thread IDs already include the account. A move changes the IMAP UID, but is not a new message.
      const item: BriefingItem = { id, title: t.subject || "(no subject)", atMs: t.date, href: objectLink({ type: "mail", id: t.id }),
        detail: t.snippet, folder: t.origin };
      const sender = t.participants.length === 1 ? t.participants[0]!.address.toLowerCase() : undefined;
      if (t.origin === "sent" || (sender && own.has(sender))) item.direction = "out";
      else if (sender) {
        item.direction = "in";
        item.senderID = senderKey(sender);
        const prior = sent.get(t.id);
        const recipients = prior?.recipients?.map(r => r.address.toLowerCase());
        if (!prior || prior.date >= t.date || recipients?.length !== 1 || recipients[0] !== sender) item.reply = "ambiguous";
      }
      source.items.push(item);
    }
  }
  return store ? linkMailSources(store, out) : out;
}
