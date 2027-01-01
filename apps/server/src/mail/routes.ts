// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: die Routen /mail/v1/… (Liste in `MailApi`, packages/brain/src/mail/types.ts). Alle nur für den Besitzer – das
// ist der Standard des Routers; ein Gast-Token bekommt 403. Eingaben werden mit zod geprüft, Fehler des Dienstes
// (`MailError`) gehen als `{error, field?}` mit ihrem Status zurück.
import { MAIL_IMAGE_COUNT, mailImageLoader, type MailImageLoader } from "./images.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { agentAddresses, MAIL_FILE_COUNT, MAIL_FLAG_COLORS, MAIL_UNSURE, MailError, REVIEW_MAX, type MailAccountPatch } from "@based/brain/mail";
import { json, type RouteResult, type Router } from "../router.js";
import type { OnceRule } from "../once.js";
import type { ContactsSync } from "../contacts-sync.js";
import { shareMailAccount } from "./share.js";
import type { MailService } from "./service.js";
import { MAIL_ARCHIVE_COUNT } from "@based/brain/mail";
import { workspaceRequest, workspaceSelection } from "./workspace.js";
import { exportMailbox } from "./archive.js";

/** Senden und Entwürfe: Text bis einige MiB. */
export const MAIL_SEND_BODY_LIMIT = 8 << 20;

const text = (max: number) => z.string().max(max);
const address = z.object({
  name: text(200).optional(),
  address: z.string().trim().min(3).max(254).regex(/^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+$/, "is not an email address"),
});
const server = z.object({
  host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$|^\[[0-9A-Fa-f:.]+\]$/, "is not a server name"),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
});
const signature = z.object({ text: text(1 << 20), html: text(1 << 20).optional() }).nullable().optional();
const accountInput = z.object({
  name: text(200).optional(),
  senderName: text(200).optional(),
  email: address.shape.address,
  user: text(320).optional(),
  password: z.string().min(1).max(1024),
  imap: server,
  smtp: server,
  // Die genaue Grenze (200 KB, mit klarer Meldung) prüft der Dienst; hier nur eine grobe Obergrenze.
  signature, replySignature: signature, forwardSignature: signature,
});
const accountPatch = accountInput.omit({ email: true }).partial().extend({ paused: z.boolean().optional(), followUps: z.boolean().optional() });
const id = z.string().min(1).max(200);
const ids = z.array(id).min(1).max(500);
const flagsInput = z.object({ ids, unread: z.boolean().optional(), flagged: z.boolean().optional(), flagColor: z.enum(MAIL_FLAG_COLORS).optional() });
const moveInput = z.object({ ids, to: z.string().trim().min(1).max(1000) });
const sendInput = z.object({
  accountId: id,
  from: address.optional(),
  to: z.array(address).max(200),
  cc: z.array(address).max(200).optional(),
  bcc: z.array(address).max(200).optional(),
  // Eine Kopfzeile ohne Umbruch (RFC 5322: höchstens 998 Zeichen).
  subject: z.string().max(998).regex(/^[^\r\n]*$/, "must be a single line"),
  text: text(4 << 20),
  html: text(4 << 20).optional(),
  replyTo: id.optional(),
  attachments: z.never().optional(),
});
const withFiles = sendInput.extend({ attachments: z.array(z.object({
  filename: z.string().min(1).max(255), contentType: text(150), base64: text(20 << 20),
}).strict()).min(1).max(MAIL_FILE_COUNT) });

const imagesInput = z.object({ urls: z.array(z.string().min(1).max(4096)).min(1).max(MAIL_IMAGE_COUNT) }).strict();

/** Erste Beanstandung als Satz („imap.port: …“) und – bei einem Kontofeld – das Feld dazu. */
function invalid(e: z.ZodError): RouteResult {
  const issue = e.issues[0];
  const path = issue?.path.map(String).join(".") ?? "";
  const top = String(issue?.path[0] ?? "");
  const field = (["email", "user", "password", "imap", "smtp"] as const).find((f) => f === top);
  return { status: 400, json: { error: path ? `${path}: ${issue!.message}` : (issue?.message ?? "invalid request"), ...(field ? { field } : {}) } };
}

function read<T>(schema: z.ZodType<T>, body: Buffer): { ok: true; value: T } | { ok: false; reply: RouteResult } {
  let raw: unknown;
  try { raw = JSON.parse(body.toString("utf8")); } catch { return { ok: false, reply: { status: 400, json: { error: "body is not JSON" } } }; }
  const r = schema.safeParse(raw);
  return r.success ? { ok: true, value: r.data } : { ok: false, reply: invalid(r.error) };
}

const failed = (e: unknown): RouteResult => {
  if (e instanceof MailError) return { status: e.status >= 400 && e.status <= 599 ? e.status : 500, json: { error: e.message, ...(e.field ? { field: e.field } : {}) },
    // Vor dem Übertragen gescheitert oder ausdrücklich abgelehnt: sicher nicht gesendet (service.ts `submit`).
    ...((e as { notSent?: unknown }).notSent === true ? { undone: true } : {}) };
  throw e;
};

/** Anfragen mit Kennung (once.ts): was jemand prüfen soll, wenn offen ist, ob es geschah. */
const done = () => json({ ok: true });
const once = (unsure: string, more: Omit<OnceRule, "unsure"> = {}): { once: OnceRule } => ({ once: { unsure, ...more } });
const SENT = once(MAIL_UNSURE.send, { done }), DRAFT = once(MAIL_UNSURE.draft, { done });

/** Dateiname für `Content-Disposition`: eine ASCII-Fassung und die echte (RFC 6266 / RFC 5987). */
export function contentDisposition(name: string): string {
  const filename = name.replace(/\p{Cs}/gu, "_");
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`;
}

export function registerMailRoutes(router: Router, mail: MailService, contacts?: ContactsSync, calendar = false, images: MailImageLoader = mailImageLoader()) {
  const flag = (url: URL, name: string) => { const v = url.searchParams.get(name); return v === "1" || v === "true" ? true : undefined; };
  /** Ganzzahl aus der Query; `null` = ungültig. */
  const int = (url: URL, name: string, min: number, max: number): number | undefined | null => {
    const v = url.searchParams.get(name);
    if (v === null || v === "") return undefined;
    if (!/^\d{1,16}$/.test(v)) return null;
    const n = Number(v);
    return n >= min && n <= max ? n : null;
  };
  const bad = (message: string): RouteResult => ({ status: 400, json: { error: message } });

  // Die eigene Adresse des Hauptagenten (agent-address.ts). Kein Werkzeug für Agenten.
  const agentAddress = () => json({ address: mail.agentAddress?.address ?? null, choices: agentAddresses(mail.store.accounts()) });
  router.add("GET", "/mail/v1/agent-address", () => agentAddress());
  router.add("POST", "/mail/v1/agent-address", ({ body }) => {
    const input = read(z.object({ address: address.shape.address.nullable() }).strict(), body);
    if (!input.ok) return input.reply;
    if (!mail.agentAddress?.set(input.value.address ?? undefined)) return bad("Choose an address of one of your connected mail accounts.");
    return agentAddress();
  });
  router.add("POST", "/mail/v1/gmail/config", async ({ body }) => {
    const input = read(z.object({ accountID: id.optional() }).strict(), body);
    if (!input.ok) return input.reply;
    try {
      const { accountID } = input.value;
      return json({ configured: mail.gmailConfigured(accountID), workspaceServices: mail.workspaceServices(accountID), ...(contacts ? {
        contactsAvailable: true, includeContacts: !!accountID && mail.gmailContacts().some(a => a.mailbox === accountID),
      } : {}), ...(calendar ? {
        // Google Calendar mit derselben Anmeldung (CalDAV am Server, caldav.ts): nur wo der Server Kalender führt.
        calendarAvailable: true, includeCalendar: !!accountID && mail.gmailCalendars().some(a => a.mailbox === accountID),
      } : {}) });
    } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/gmail/start", async ({ body, caller }) => {
    const input = read(z.object({
      clientID: text(300).min(1).optional(), clientSecret: text(1024).min(1).optional(),
      workspace: workspaceSelection.optional(), includeContacts: z.boolean().optional(), includeCalendar: z.boolean().optional(), keep: z.boolean().optional(),
      redirect: text(1024), email: address.shape.address.optional(), accountID: id.optional(),
    }).strict(), body);
    if (!input.ok) return input.reply;
    if (input.value.includeContacts && !contacts) return bad("Contact sync is unavailable on this server.");
    if (input.value.includeCalendar && !calendar) return bad("Calendars are turned off on this server.");
    try { return json(mail.startGmail(input.value, caller?.kind === "owner" ? caller.device : undefined)); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/gmail/finish", async ({ body, caller, req }) => {
    const input = read(z.object({ state: id, code: text(4096).min(1) }).strict(), body);
    if (!input.ok) return input.reply;
    try {
      if (caller?.kind !== "owner") return { status: 403, json: { error: "Sign in again." } };
      return json({ account: await mail.finishGmail(input.value.state, input.value.code,
        email => contacts?.hasGoogleSource(email) === true, caller.device, () => {
          const active = router.callerOf(req);
          return active?.kind === "owner" && active.device === caller.device;
        }) });
    } catch (e) { return failed(e); }
  }, once("The account may already be connected. Check Connections before you sign in again."));
  router.add("POST", "/mail/v1/gmail/workspace", async ({ body, signal }) => {
    const input = read(workspaceRequest, body);
    if (!input.ok) return input.reply;
    try { return json(await mail.workspaceTool(input.value, signal)); } catch (e) { return failed(e); }
  }, once("It may already have happened. Check there before you try again."));
  router.add("POST", "/mail/v1/gmail/labels", async ({ body }) => {
    const input = read(z.object({
      ids: z.array(id).min(1).max(200), change: z.object({ label: text(1024).min(1), add: z.boolean() }).strict().optional(),
    }).strict(), body);
    if (!input.ok) return input.reply;
    try { return json({ labels: await mail.gmailLabels(input.value.ids, input.value.change) }); } catch (e) { return failed(e); }
  });

  router.add("GET", "/mail/v1/accounts", async () => json({ accounts: await mail.accounts() }));
  router.add("POST", "/mail/v1/accounts", async ({ body }) => {
    const input = read(accountInput, body);
    if (!input.ok) return input.reply;
    try { return json({ account: await mail.addAccount(input.value) }, 201); } catch (e) { return failed(e); }
  }, once("The account may already be connected. Check Connections before you try again.", { again: true }));
  router.add("POST", "/mail/v1/accounts/test", async ({ body }) => {
    const input = read(accountInput, body);
    if (!input.ok) return input.reply;
    try { await mail.testAccount(input.value); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("PATCH", "/mail/v1/accounts/:id", async ({ body, params }) => {
    const input = read(accountPatch, body);
    if (!input.ok) return input.reply;
    // Nicht genannte Felder bleiben, wie sie sind.
    const patch = Object.fromEntries(Object.entries(input.value).filter(([, v]) => v !== undefined)) as MailAccountPatch;
    try { return json({ account: await mail.updateAccount(params.id!, patch) }); } catch (e) { return failed(e); }
  });
  router.add("DELETE", "/mail/v1/accounts/:id", async ({ params }) => {
    try { await mail.removeAccount(params.id!); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/accounts/:id/share", async ({ body, params }) => {
    const input = read(z.object({ url: z.string().max(2000).regex(/^https?:\/\//i, "is not a server address"), token: text(4096).min(1) }).strict(), body);
    if (!input.ok) return input.reply;
    try { return json(await shareMailAccount(mail, params.id!, input.value)); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/accounts/:id/sync", async ({ params }) => {
    try { await mail.syncAccount(params.id!); return json({ ok: true }); } catch (e) { return failed(e); }
  });

  router.add("GET", "/mail/v1/folders", async ({ url }) => {
    try { return json({ folders: await mail.folders(url.searchParams.get("account") || undefined) }); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/folders", async ({ body }) => {
    const input = read(z.object({ accountId: id, name: text(200).min(1), path: text(1000).min(1).optional() }).strict(), body);
    if (!input.ok) return input.reply;
    const { accountId, name, path } = input.value;
    try { return json({ folder: path !== undefined ? await mail.renameFolder(accountId, path, name) : await mail.createFolder(accountId, name) }); } catch (e) { return failed(e); }
  }, once("The folder may already have changed. Check your folders before you try again."));
  router.add("POST", "/mail/v1/folders/delete", async ({ body }) => {
    const input = read(z.object({ accountId: id, path: text(1000).min(1) }).strict(), body);
    if (!input.ok) return input.reply;
    try { await mail.deleteFolder(input.value.accountId, input.value.path); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/correspondents", async ({ url }) => {
    const limit = int(url, "limit", 1, 20);
    if (limit === null) return bad("limit must be a number from 1 to 20");
    try { return { status: 200, headers: noStore, json: { people: await mail.correspondents((url.searchParams.get("q") ?? "").slice(0, 200), limit ?? 8) } }; } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/threads", async ({ url, signal }) => {
    const limit = int(url, "limit", 1, 100), before = int(url, "before", 0, Number.MAX_SAFE_INTEGER);
    if (limit === null) return bad("limit must be a number from 1 to 100");
    const beforeId = url.searchParams.get("beforeId") ?? undefined;
    if (beforeId !== undefined && (!beforeId || beforeId.length > 512 || before === undefined)) return bad("beforeId requires a timestamp and a valid thread ID");
    if (before === null) return bad("before must be a time in milliseconds");
    const q = url.searchParams.get("q") ?? "";
    if (q.length > 500) return bad("q is too long");
    try {
      return json(await mail.threads({
        accountId: url.searchParams.get("account") || undefined, folder: url.searchParams.get("folder") || undefined, q: q || undefined,
        unread: flag(url, "unread"), flagged: flag(url, "flagged"), before, beforeId, limit,
      }, { atOnce: flag(url, "atOnce"), signal }));
    } catch (e) {
      // Die App hat inzwischen etwas anderes gefragt; niemand liest diese Antwort.
      if (signal.aborted) return { status: 499, json: { error: "cancelled" } };
      return failed(e);
    }
  });
  // `texts` kennzeichnet die Texte der Unterhaltung. Hat die App sie schon (`have`), kommt nur der Rest: nach jeder
  // Änderung am Postfach fragt sie nach der offenen Unterhaltung, und die Texte sind fast alles daran.
  router.add("GET", "/mail/v1/threads/:id", async ({ params, url }) => {
    try {
      const thread = await mail.thread(params.id!, { drafts: url.searchParams.get("drafts") === "1", folder: url.searchParams.get("folder") || undefined });
      const hash = createHash("sha256");
      for (const m of thread.messages) hash.update(JSON.stringify([m.id, m.text, m.html ?? null]));
      const texts = hash.digest("base64url").slice(0, 22);
      if (url.searchParams.get("have") !== texts) return json({ thread, texts });
      return json({ thread: { ...thread, messages: thread.messages.map(({ text: _text, html: _html, ...m }) => m) }, texts, same: true });
    } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/threads/messages", async ({ body }) => {
    const input = read(z.object({ ids }).strict(), body);
    if (!input.ok) return input.reply;
    try { return json(await mail.messageIds(input.value.ids)); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/threads/marks", async ({ body }) => {
    const input = read(z.object({
      ids, remind: z.object({ at: z.number().int().positive(), kind: z.enum(["later", "no-reply", "follow-up"]) }).strict().nullable().optional(), muted: z.boolean().optional(),
    }).strict(), body);
    if (!input.ok) return input.reply;
    const { ids: threads, remind, muted } = input.value;
    if (remind === undefined && muted === undefined) return bad("give remind or muted");
    try { await mail.mark(threads, { remind, muted }); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/senders", async () => json({ senders: await mail.senders() }));
  router.add("POST", "/mail/v1/senders", async ({ body }) => {
    const input = read(z.object({ address: address.shape.address, name: text(200).optional(), vip: z.boolean().optional(), blocked: z.boolean().optional(), images: z.boolean().optional() }).strict(), body);
    if (!input.ok) return input.reply;
    const { address: who, ...patch } = input.value;
    try { return json({ sender: await mail.setSender(who, patch) }); } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/searches", async () => json({ searches: await mail.searches() }));
  router.add("POST", "/mail/v1/searches", async ({ body }) => {
    const input = read(z.object({
      id: z.string().regex(/^[\w-]{1,64}$/).optional(), name: text(200), q: text(500), accountId: text(200).optional(),
      apply: z.object({ to: text(1000).optional(), read: z.boolean().optional(), flag: z.boolean().optional() }).strict().optional(),
    }).strict(), body);
    if (!input.ok) return input.reply;
    try { return json({ search: await mail.saveSearch(input.value) }); } catch (e) { return failed(e); }
  }, once("The search may already be saved. Check your saved searches before you try again."));
  router.add("POST", "/mail/v1/searches/delete", async ({ body }) => {
    const input = read(z.object({ id: text(200) }).strict(), body);
    if (!input.ok) return input.reply;
    try { await mail.deleteSearch(input.value.id); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  // Bilder einer Mail holt der Server, nie das Gerät: der Absender sieht weder Adresse noch Browser des Lesenden.
  router.add("POST", "/mail/v1/images", async ({ body, signal }) => {
    const input = read(imagesInput, body);
    if (!input.ok) return input.reply;
    return json({ images: await images(input.value.urls, signal) });
  });
  router.add("POST", "/mail/v1/messages/:id/unsubscribe", async ({ params }) => {
    try { return json({ unsubscribe: await mail.unsubscribe(params.id!) }); } catch (e) { return failed(e); }
  }, once("The list may already have received your request. Reopen the message before you try again."));
  router.add("POST", "/mail/v1/messages/:id/invite", async ({ params, body }) => {
    const input = read(z.union([z.object({ answer: z.enum(["accepted", "tentative", "declined"]) }).strict(), z.object({ eventId: z.string().min(1).max(200).nullable() }).strict()]), body);
    if (!input.ok) return input.reply;
    const v = input.value;
    try { return json({ invite: "answer" in v ? await mail.answerInvite(params.id!, v.answer) : await mail.linkInvite(params.id!, v.eventId) }); } catch (e) { return failed(e); }
  }, { once: ({ id: message }) => ({ unsure: MAIL_UNSURE.invite, done: async () => { try { return json({ invite: await mail.invite(message!) }); } catch (e) { return failed(e); } } }) });
  router.add("POST", "/mail/v1/messages/:id/redirect", async ({ params, body }) => {
    const input = read(z.object({ to: z.array(address).min(1).max(50) }).strict(), body);
    if (!input.ok) return input.reply;
    try { await mail.redirect(params.id!, input.value.to); return json({ ok: true }); } catch (e) { return failed(e); }
  }, once(MAIL_UNSURE.redirect, { done }));
  router.add("GET", "/mail/v1/messages/:id", async ({ params }) => {
    try { return json({ message: await mail.message(params.id!) }); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/archive/import", async ({ body }) => {
    const input = read(z.object({
      accountId: id, email: address.shape.address, path: z.string().min(1).max(1000), create: z.boolean(),
      messages: z.array(z.string().min(1)).min(1).max(MAIL_ARCHIVE_COUNT), confirmed: z.literal(true),
    }).strict(), body);
    if (!input.ok) return input.reply;
    try { return json(await mail.importMailbox(input.value, input.value.messages)); } catch (e) { return failed(e); }
  }, { bodyLimit: 28 << 20, ...once("Some messages may already be imported. Check the folder before you import again.", { again: true }) });
  router.add("POST", "/mail/v1/archive/export", async ({ body }) => {
    const input = read(z.object({ ids: z.array(id).min(1).max(MAIL_ARCHIVE_COUNT) }).strict(), body);
    if (!input.ok) return input.reply;
    try {
      return { status: 200, body: await exportMailbox(input.value.ids, id => mail.source(id)), headers: {
        "Content-Type": "application/mbox", "Content-Disposition": contentDisposition("based-mail.mbox"),
        "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
      } };
    } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/messages/:id/source", async ({ params }) => {
    try {
      return { status: 200, body: await mail.source(params.id!), headers: {
        "Content-Type": "message/rfc822", "Content-Disposition": contentDisposition("message.eml"),
        "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
      } };
    } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/messages/:id/attachments/:att", async ({ params }) => {
    try {
      const a = await mail.attachment(params.id!, params.att!);
      // Nie als HTML oder Bild ausliefern: der Browser soll speichern, nicht anzeigen (die Art steht in den Angaben der Nachricht).
      return {
        status: 200,
        body: Buffer.from(a.bytes.buffer, a.bytes.byteOffset, a.bytes.byteLength),
        headers: { "Content-Type": "application/octet-stream", "Content-Disposition": contentDisposition(a.filename), "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
      };
    } catch (e) { return failed(e); }
  });

  router.add("POST", "/mail/v1/messages/flags", async ({ body }) => {
    const input = read(flagsInput, body);
    if (!input.ok) return input.reply;
    if (input.value.unread === undefined && input.value.flagged === undefined && input.value.flagColor === undefined) return bad("give unread or flagged");
    try { await mail.setFlags(input.value.ids, { unread: input.value.unread, flagged: input.value.flagged, flagColor: input.value.flagColor }); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/messages/move", async ({ body }) => {
    const input = read(moveInput, body);
    if (!input.ok) return input.reply;
    try { return json({ ok: true, ...await mail.move(input.value.ids, input.value.to) }); } catch (e) { return failed(e); }
  });
  // Separate paths make an old server fail closed instead of silently dropping unknown attachments.
  for (const mode of ["send", "drafts"] as const) {
    router.add("POST", "/mail/v1/outbox/" + mode, async ({ body }) => {
      const input = read(withFiles, body);
      if (!input.ok) return input.reply;
      try {
        if (mode === "send") return json({ ok: true, ...await mail.send(input.value) });
        await mail.saveDraft(input.value);
        return json({ ok: true });
      } catch (e) { return failed(e); }
    }, { bodyLimit: 28 << 20, ...(mode === "send" ? SENT : DRAFT) });
  }
  router.add("POST", "/mail/v1/send", async ({ body }) => {
    const input = read(sendInput, body);
    if (!input.ok) return input.reply;
    try { return json({ ok: true, ...await mail.send(input.value) }); } catch (e) { return failed(e); }
  }, { bodyLimit: MAIL_SEND_BODY_LIMIT, ...SENT });
  router.add("POST", "/mail/v1/drafts", async ({ body }) => {
    const input = read(sendInput, body);
    if (!input.ok) return input.reply;
    try { await mail.saveDraft(input.value); return json({ ok: true }); } catch (e) { return failed(e); }
  }, { bodyLimit: MAIL_SEND_BODY_LIMIT, ...DRAFT });

  const zone = z.string().min(1).max(100);
  const schedule = z.object({
    id: z.string().uuid(),
    timing: z.union([
      z.object({ at: z.number().int().positive(), zone }).strict(),
      z.object({ delay: z.union([z.literal(10), z.literal(30)]), zone }).strict(),
    ]),
    input: sendInput.extend({ attachments: withFiles.shape.attachments.optional() }).strict(),
  }).strict();
  const noStore = { "Cache-Control": "private, no-store" };
  router.add("POST", "/mail/v1/delivery", async ({ body }) => {
    const input = read(schedule, body);
    if (!input.ok) return input.reply;
    try { return json(await mail.delivery.enqueue(input.value)); } catch (e) { return failed(e); }
  }, { bodyLimit: 28 << 20 });
  router.add("GET", "/mail/v1/delivery", async () => {
    try { return { status: 200, headers: noStore, json: { entries: await mail.delivery.list() } }; } catch (e) { return failed(e); }
  });
  router.add("DELETE", "/mail/v1/delivery/:id", async ({ params }) => {
    try { await mail.delivery.cancel(params.id!); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/delivery/:id/retry", async ({ params }) => {
    try { return json(await mail.delivery.retry(params.id!)); } catch (e) { return failed(e); }
  }, once("It may already be on its way. Check Scheduled before you try again."));
  router.add("POST", "/mail/v1/delivery/:id/dismiss", async ({ params }) => {
    try { await mail.delivery.dismiss(params.id!); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/delivery/:id/copy", async ({ params }) => {
    try { return { status: 200, headers: noStore, json: await mail.delivery.copy(params.id!) }; } catch (e) { return failed(e); }
  });

  router.add("GET", "/mail/v1/review/candidates", async ({ url }) => {
    try { return json({ rows: await mail.reviewCandidates(url.searchParams.get("account") ?? "") }); } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/review", async ({ url }) => {
    try { return json(await mail.reviewBatch(url.searchParams.get("account") ?? "")); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/review", async ({ body }) => {
    const input = read(z.object({ accountId: id, messageId: id, text: text(REVIEW_MAX) }).strict(), body);
    if (!input.ok) return input.reply;
    const { accountId, messageId, text: reply } = input.value;
    try { await mail.prepareReply(accountId, messageId, reply); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("DELETE", "/mail/v1/review/:id", async ({ params }) => {
    try { await mail.dismissReply(params.id!); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/review/send", async ({ body }) => {
    const input = read(z.object({ messageId: id, text: text(REVIEW_MAX), signature: z.enum(["none", "signature", "replySignature", "forwardSignature"]) }).strict(), body);
    if (!input.ok) return input.reply;
    try { await mail.sendReviewed(input.value); return json({ ok: true }); } catch (e) { return failed(e); }
  }, SENT);

  // Long-Poll wie /sync/v2/wait: antwortet, sobald sich etwas geändert hat, sonst nach `timeout` Sekunden (1…55).
  router.add("GET", "/mail/v1/wait", async ({ url, signal }) => {
    const after = int(url, "after", 0, Number.MAX_SAFE_INTEGER);
    if (after === null) return bad("after must be a non-negative integer");
    const t = url.searchParams.get("timeout");
    const timeout = t === null || t === "" ? 25 : Number(t);
    if (!Number.isFinite(timeout)) return bad("timeout must be a number");
    return json(await mail.wait(after ?? 0, { timeoutSeconds: timeout, signal }));
  });
}
