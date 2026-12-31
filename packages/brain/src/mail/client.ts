// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// `MailApi` über HTTP: die App spricht so mit dem Based-Server (lokaler Server der Mac-App oder gehosteter).
import type { ReplyReview } from "./review.js";
import { markUnanswered, noReply, unanswered, withOperation } from "../operation.js";
import { MAIL_UNSURE, MailError, type MailAccount, type MailAccountInput, type MailAccountPatch, type MailAddress, type MailApi, type MailChanges, type MailFolder, type MailListOptions, type MailMessage, type MailMoved, type MailSavedSearch, type MailSender, type MailSendInput, type MailInvite, type MailImage, type MailUnsubscribe, type MailThread, type MailThreadOptions, type MailThreadQuery, type MailThreadSummary } from "./types.js";

export interface MailHttpOptions {
  /** Adresse des Servers ohne Pfad („http://127.0.0.1:8787“). */
  url: string;
  token: string;
  fetch?: typeof fetch | undefined;
}

/** Adresse eines Anhangs (braucht denselben Bearer-Token; die App lädt ihn mit fetch und speichert den Blob). */
export const mailSourcePath = (messageId: string) => `/mail/v1/messages/${encodeURIComponent(messageId)}/source`;
export const mailAttachmentPath = (messageId: string, attachmentId: string) => `/mail/v1/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`;

export function httpMailApi(opts: MailHttpOptions): MailApi {
  const base = opts.url.replace(/\/+$/, "");
  const call = async <T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> => {
    let res: Response;
    // Ohne Netz ging sicher nichts hinaus; sonst ist nach einem Abbruch offen, ob der Server die Anfrage noch bekam.
    const offline = (globalThis.navigator as { onLine?: boolean } | undefined)?.onLine === false;
    try {
      res = await (opts.fetch ?? fetch)(base + path, {
        method, redirect: "error",
        headers: { Authorization: `Bearer ${opts.token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        ...(signal ? { signal } : {}),
      });
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") throw e;
      throw Object.assign(markUnanswered(new MailError("The Based server could not be reached.", 0)), { offline });
    }
    const text = await res.text().catch(() => "");
    let data = {} as { error?: string; field?: MailError["field"] } & T;
    try {
      if (text) data = JSON.parse(text) as typeof data;
    } catch {
      // Die Anmeldeseite eines WLANs etwa antwortet auf alles mit HTTP 200
      if (res.ok) throw new MailError("Something else answered instead of the Based server.", 0);
    }
    if (!res.ok) {
      if (res.status === 404 && !data.error) throw new MailError("Your Based server is too old for mail. Update it and try again.", 404);
      const failure = new MailError(data.error ?? `Mail request failed (HTTP ${res.status}).`, res.status, data.field);
      throw noReply(res.status, data) ? markUnanswered(failure) : failure;
    }
    return data;
  };
  /** Wirkt draußen oder legt etwas an: mit Kennung (operation.ts). Ohne Antwort sagt der Fehler, was zu prüfen ist. */
  const once = async <T>(path: string, body: unknown, op?: string, unsure?: string): Promise<T> => {
    try { return await call<T>("POST", withOperation(path, op), body); }
    catch (e) {
      if (unsure && e instanceof MailError && unanswered(e) && !(e as { offline?: boolean }).offline) throw markUnanswered(new MailError(`${e.message} ${unsure}`, e.status));
      throw e;
    }
  };
  /** Der Name kommt aus den Angaben der Nachricht: die Antwort nennt ihn nur in einer Kopfzeile, die der Browser nicht zeigt. */
  const attachment = async (messageId: string, attachmentId: string) => {
    const { message } = await call<{ message: MailMessage }>("GET", `/mail/v1/messages/${encodeURIComponent(messageId)}`);
    const meta = message.attachments.find((x) => x.id === attachmentId);
    if (!meta) throw new MailError("This attachment does not exist.", 404);
    let res: Response;
    try {
      res = await (opts.fetch ?? fetch)(base + mailAttachmentPath(messageId, attachmentId), { redirect: "error", headers: { Authorization: `Bearer ${opts.token}` } });
    } catch {
      throw new MailError("The Based server could not be reached.", 0);
    }
    if (!res.ok) throw new MailError(`The attachment could not be loaded (HTTP ${res.status}).`, res.status);
    return { filename: meta.filename, contentType: meta.contentType, bytes: new Uint8Array(await res.arrayBuffer()) };
  };
  const query = (q: Record<string, string | number | boolean | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "" && v !== false) p.set(k, v === true ? "1" : String(v));
    const s = p.toString();
    return s ? `?${s}` : "";
  };
  const id = encodeURIComponent;
  /** Texte der zuletzt geholten Unterhaltung; beim Auffrischen schickt der Server sie nicht noch einmal. */
  let last: { id: string; texts: string; messages: Map<string, { text: string; html?: string | undefined }> } | undefined;
  const thread = async (t: string, opts: MailThreadOptions = {}): Promise<MailThread> => {
    const known = last?.id === t ? last : undefined;
    const got = await call<{ thread: MailThread; texts?: string; same?: boolean }>("GET", `/mail/v1/threads/${id(t)}${query({ have: known?.texts, drafts: opts.drafts, folder: opts.folder })}`);
    if (!got.same) {
      last = got.texts ? { id: t, texts: got.texts, messages: new Map(got.thread.messages.map((m) => [m.id, { text: m.text, ...(m.html !== undefined ? { html: m.html } : {}) }])) } : undefined;
      return got.thread;
    }
    return { ...got.thread, messages: got.thread.messages.map((m) => ({ ...m, ...known!.messages.get(m.id)! })) };
  };
  return {
    accounts: async () => (await call<{ accounts: MailAccount[] }>("GET", "/mail/v1/accounts")).accounts,
    addAccount: async (input: MailAccountInput) => (await once<{ account: MailAccount }>("/mail/v1/accounts", input)).account,
    testAccount: async (input: MailAccountInput) => { await call("POST", "/mail/v1/accounts/test", input); },
    updateAccount: async (a: string, patch: MailAccountPatch) => (await call<{ account: MailAccount }>("PATCH", `/mail/v1/accounts/${id(a)}`, patch)).account,
    removeAccount: async (a: string) => { await call("DELETE", `/mail/v1/accounts/${id(a)}`); },
    syncAccount: async (a: string) => { await call("POST", `/mail/v1/accounts/${id(a)}/sync`, {}); },
    createFolder: async (accountId: string, name: string) => (await once<{ folder: MailFolder }>("/mail/v1/folders", { accountId, name })).folder,
    renameFolder: async (accountId: string, path: string, name: string) => (await once<{ folder: MailFolder }>("/mail/v1/folders", { accountId, path, name })).folder,
    deleteFolder: async (accountId: string, path: string) => { await call("POST", "/mail/v1/folders/delete", { accountId, path }); },
    correspondents: async (q: string, limit?: number) => (await call<{ people: MailAddress[] }>("GET", `/mail/v1/correspondents${query({ q, limit })}`)).people,
    folders: async (accountId?: string) => (await call<{ folders: MailFolder[] }>("GET", `/mail/v1/folders${query({ account: accountId })}`)).folders,
    threads: (q: MailThreadQuery = {}, o: MailListOptions = {}) => call<{ threads: MailThreadSummary[]; more: boolean; searching?: boolean }>("GET", `/mail/v1/threads${query({ account: q.accountId, folder: q.folder, q: q.q, unread: q.unread, flagged: q.flagged, before: q.before, beforeId: q.beforeId, limit: q.limit, atOnce: o.atOnce })}`, undefined, o.signal),
    thread,
    messageIds: (ids) => call<{ ids: string[]; threads: number }>("POST", "/mail/v1/threads/messages", { ids }),
    message: async (m: string) => (await call<{ message: MailMessage }>("GET", `/mail/v1/messages/${id(m)}`)).message,
    attachment,
    setFlags: async (ids, flags) => { await call("POST", "/mail/v1/messages/flags", { ids, ...flags }); },
    move: async (ids, to) => {
      const { moved } = await call<MailMoved>("POST", "/mail/v1/messages/move", { ids, to });
      return moved ? { moved } : {};
    },
    mark: async (ids, change) => { await call("POST", "/mail/v1/threads/marks", { ids, ...change }); },
    senders: async () => (await call<{ senders: MailSender[] }>("GET", "/mail/v1/senders")).senders,
    setSender: async (address, patch) => (await call<{ sender: MailSender }>("POST", "/mail/v1/senders", { address, ...patch })).sender,
    searches: async () => (await call<{ searches: MailSavedSearch[] }>("GET", "/mail/v1/searches")).searches,
    saveSearch: async (input) => (await once<{ search: MailSavedSearch }>("/mail/v1/searches", input)).search,
    deleteSearch: async (s) => { await call("POST", "/mail/v1/searches/delete", { id: s }); },
    answerInvite: async (m, answer, op) => (await once<{ invite: MailInvite }>(`/mail/v1/messages/${id(m)}/invite`, { answer }, op, MAIL_UNSURE.invite)).invite,
    linkInvite: async (m, eventId) => (await call<{ invite: MailInvite }>("POST", `/mail/v1/messages/${id(m)}/invite`, { eventId })).invite,
    redirect: async (m, to, op) => { await once(`/mail/v1/messages/${id(m)}/redirect`, { to }, op, MAIL_UNSURE.redirect); },
    images: async (urls) => (await call<{ images: MailImage[] }>("POST", "/mail/v1/images", { urls })).images,
    unsubscribe: async (m) => (await once<{ unsubscribe: MailUnsubscribe }>(`/mail/v1/messages/${id(m)}/unsubscribe`, {})).unsubscribe,
    delivery: {
      enqueue: payload => call("POST", "/mail/v1/delivery", payload),
      list: async () => (await call<{ entries: import("./delivery.js").DeliveryEntry[] }>("GET", "/mail/v1/delivery")).entries,
      cancel: async key => { await call("DELETE", "/mail/v1/delivery/" + id(key)); },
      copy: key => call("GET", "/mail/v1/delivery/" + id(key) + "/copy"),
      retry: key => once("/mail/v1/delivery/" + id(key) + "/retry", {}),
      dismiss: async key => { await call("POST", "/mail/v1/delivery/" + id(key) + "/dismiss", {}); },
    },
    send: async (input: MailSendInput, op) => {
      const result = await once<{ rejected?: string[] }>(input.attachments?.length ? "/mail/v1/outbox/send" : "/mail/v1/send", input, op, MAIL_UNSURE.send);
      if (result.rejected?.length) return { rejected: result.rejected };
    },
    saveDraft: async (input: MailSendInput, op) => { await once(input.attachments?.length ? "/mail/v1/outbox/drafts" : "/mail/v1/drafts", input, op, MAIL_UNSURE.draft); },
    reviewCandidates: async account => (await call<{ rows: ReplyReview[] }>("GET", "/mail/v1/review/candidates" + query({ account }))).rows,
    prepareReply: async (accountId, messageId, text) => { await call("POST", "/mail/v1/review", { accountId, messageId, text }); },
    reviewBatch: account => call("GET", "/mail/v1/review" + query({ account })),
    dismissReply: async message => { await call("DELETE", "/mail/v1/review/" + id(message)); },
    sendReviewed: async input => { await once("/mail/v1/review/send", input, undefined, MAIL_UNSURE.send); },
    wait: (after, o = {}) => call<MailChanges>("GET", `/mail/v1/wait${query({ after, timeout: o.timeoutSeconds })}`, undefined, o.signal),
  };
}
