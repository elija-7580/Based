// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: die Routen /mail/v1/… (Liste in `MailApi`, packages/brain/src/mail/types.ts). Alle nur für den Besitzer – das
// ist der Standard des Routers; ein Gast-Token bekommt 403. Eingaben werden mit zod geprüft, Fehler des Dienstes
// (`MailError`) gehen als `{error, field?}` mit ihrem Status zurück.
import { z } from "zod";
import { MailError, type MailAccountPatch } from "@based/brain/mail";
import { json, type RouteResult, type Router } from "../router.js";
import type { MailService } from "./service.js";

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
const accountInput = z.object({
  name: text(200).optional(),
  senderName: text(200).optional(),
  email: address.shape.address,
  user: text(320).optional(),
  password: z.string().min(1).max(1024),
  imap: server,
  smtp: server,
  // Die genaue Grenze (200 KB, mit klarer Meldung) prüft der Dienst; hier nur eine grobe Obergrenze.
  signature: z.object({ text: text(1 << 20), html: text(1 << 20).optional() }).nullable().optional(),
});
const accountPatch = accountInput.omit({ email: true }).partial().extend({ paused: z.boolean().optional() });
const id = z.string().min(1).max(200);
const ids = z.array(id).min(1).max(500);
const flagsInput = z.object({ ids, unread: z.boolean().optional(), flagged: z.boolean().optional() });
const moveInput = z.object({ ids, to: z.string().trim().min(1).max(1000) });
const sendInput = z.object({
  accountId: id,
  to: z.array(address).max(200),
  cc: z.array(address).max(200).optional(),
  bcc: z.array(address).max(200).optional(),
  // Eine Kopfzeile ohne Umbruch (RFC 5322: höchstens 998 Zeichen).
  subject: z.string().max(998).regex(/^[^\r\n]*$/, "must be a single line"),
  text: text(4 << 20),
  html: text(4 << 20).optional(),
  replyTo: id.optional(),
});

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
  if (e instanceof MailError) return { status: e.status >= 400 && e.status <= 599 ? e.status : 500, json: { error: e.message, ...(e.field ? { field: e.field } : {}) } };
  throw e;
};

/** Dateiname für `Content-Disposition`: eine ASCII-Fassung und die echte (RFC 6266 / RFC 5987). */
export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`;
}

export function registerMailRoutes(router: Router, mail: MailService) {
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

  router.add("GET", "/mail/v1/accounts", async () => json({ accounts: await mail.accounts() }));
  router.add("POST", "/mail/v1/accounts", async ({ body }) => {
    const input = read(accountInput, body);
    if (!input.ok) return input.reply;
    try { return json({ account: await mail.addAccount(input.value) }, 201); } catch (e) { return failed(e); }
  });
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
  router.add("POST", "/mail/v1/accounts/:id/sync", async ({ params }) => {
    try { await mail.syncAccount(params.id!); return json({ ok: true }); } catch (e) { return failed(e); }
  });

  router.add("GET", "/mail/v1/folders", async ({ url }) => {
    try { return json({ folders: await mail.folders(url.searchParams.get("account") || undefined) }); } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/threads", async ({ url }) => {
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
      }));
    } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/threads/:id", async ({ params }) => {
    try { return json({ thread: await mail.thread(params.id!) }); } catch (e) { return failed(e); }
  });
  router.add("GET", "/mail/v1/messages/:id", async ({ params }) => {
    try { return json({ message: await mail.message(params.id!) }); } catch (e) { return failed(e); }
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
    if (input.value.unread === undefined && input.value.flagged === undefined) return bad("give unread or flagged");
    try { await mail.setFlags(input.value.ids, { unread: input.value.unread, flagged: input.value.flagged }); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/messages/move", async ({ body }) => {
    const input = read(moveInput, body);
    if (!input.ok) return input.reply;
    try { await mail.move(input.value.ids, input.value.to); return json({ ok: true }); } catch (e) { return failed(e); }
  });
  router.add("POST", "/mail/v1/send", async ({ body }) => {
    const input = read(sendInput, body);
    if (!input.ok) return input.reply;
    try { await mail.send(input.value); return json({ ok: true }); } catch (e) { return failed(e); }
  }, { bodyLimit: MAIL_SEND_BODY_LIMIT });
  router.add("POST", "/mail/v1/drafts", async ({ body }) => {
    const input = read(sendInput, body);
    if (!input.ok) return input.reply;
    try { await mail.saveDraft(input.value); return json({ ok: true }); } catch (e) { return failed(e); }
  }, { bodyLimit: MAIL_SEND_BODY_LIMIT });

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
