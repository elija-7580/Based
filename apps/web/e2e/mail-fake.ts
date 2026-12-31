// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Attrappe der `MailApi` für die Mail-Specs: läuft in der Seite (page.addInitScript) und hängt sich als
// `__based.mailApi` ein, sobald die App `__based` setzt. Rund 40 Unterhaltungen in zwei Konten (über gut eine Woche
// verteilt, mit `extra` bis in den Vormonat – für die Datumsgruppen), darunter eine
// ungelesene, eine markierte, eine mit sechs Nachrichten, ein Betreff mit 150 Zeichen, ein Wort mit 200 Zeichen,
// ein HTML-Newsletter mit Bildern aus dem Netz und Anhänge. Steuerung aus dem Test über `__mailFake`.
// Die Funktion muss ohne äußere Namen auskommen (sie wird als Text in die Seite gegeben).

import type { DeliveryEntry, MailDeliveryApi, MailSendInput } from "@based/brain/mail";

export interface MailFakeOptions {
  scheduled?: boolean;
  rejected?: string[];
  /** Home already checks account metadata before the user opens Mail. */
  accountsError?: { message: string; status: number };
  /** Mit wie vielen Konten die Attrappe startet (0: leerer Zustand, „Add account“ legt das erste an). */
  accounts: 0 | 1 | 2;
  /** Zusätzliche einfache Unterhaltungen (zum Blättern). */
  extra?: number;
  /** Der Posteingang ist leer („You're all caught up“): alles liegt schon im Archiv. */
  inboxZero?: boolean;
  /** Antwortzeit je Aufruf in ms (Platzhalter sichtbar machen). */
  delay?: number;
  /** Das Konto „Work“ hat schon eine Signatur: reiner Text oder HTML mit Logo, Tabelle und Link. */
  signature?: "plain" | "html";
  replyReview?: boolean;
  /** Der Server holt die Bilder einer Mail (`MailApi.images`); ohne die Angabe verhält sich die Attrappe wie ein älterer Server. */
  imageProxy?: boolean;
  /** Der Server schlägt frühere Empfänger vor (`/mail/v1/correspondents`). */
  correspondents?: boolean;
  /** Server mit Erinnerungen, VIP, Blockieren und Abbestellen; dazu eine Mail mit Bild, Tabelle und PDF zum Ansehen. */
  marks?: boolean;
  /** In „Drafts“ liegt ein Entwurf unter einer anderen eigenen Adresse, und einer mit unfertigem Empfänger. */
  otherAddress?: boolean;
  /** Termineinladungen: eine offene, die `cancelInvite` absagt, und die Antwort eines Gasts. */
  invites?: boolean;
  /** Das HTML dazu (die Funktion kommt ohne äußere Namen aus – der Test reicht `SIGNATURE_HTML` herein). */
  signatureHtml?: string;
}

/** Logo der HTML-Signatur in Tests und Fotos: ein blaues Quadrat als data:-Bild. */
export const SIGNATURE_LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMElEQVR42u3NQQkAAAgEsGtiNPun0BKCn8H+S/W8iFgsFovFYrFYLBaLxWKxWHxnAQLaTcgKwkRKAAAAAElFTkSuQmCC";
/** HTML-Signatur fürs Branding: Tabelle, Logo, Link. */
export const SIGNATURE_HTML = `<table cellpadding="0" cellspacing="0" style="font-family:Helvetica,Arial,sans-serif;font-size:13px;color:#1a1a1a"><tr><td style="padding-right:12px"><img src="${SIGNATURE_LOGO}" width="40" height="40" alt="Northwind" style="border-radius:8px;display:block"></td><td><b>Ann Lee</b><br>Head of Operations · Northwind<br><a href="https://northwind.example" style="color:#1f5fff">northwind.example</a></td></tr></table>`;

export interface MailFakeControl {
  calls: { method: string; args: unknown[] }[];
  /** Methode → Fehlermeldung: der nächste und alle weiteren Aufrufe scheitern, bis der Eintrag gelöscht ist. */
  fail: Record<string, { message: string; status?: number; field?: string } | undefined>;
  sent: unknown[];
  drafts: unknown[];
  /** Neue Mail im Posteingang (löst den Long-Poll aus). */
  /** `threadId`: in eine bestehende Unterhaltung, sonst in eine neue. */
  receive(subject?: string, threadId?: string): void;
  /** Eine gesetzte Erinnerung wird jetzt fällig. */
  due(threadId: string): void;
  /** Eine gesendete Mail an Eva Brandt, auf die niemand geantwortet hat: Based schlägt vor nachzufassen. */
  followUp(subject: string, text: string): string;
  /** Mit `invites`: der Einladende sagt den Termin ab. */
  cancelInvite?(): void;
  delay: number;
}

export function installMailFake(opts: MailFakeOptions) {
  type Addr = { name?: string; address: string };
  type Msg = {
    id: string; accountId: string; folder: string; threadId: string; from: Addr; to: Addr[]; cc: Addr[]; bcc: Addr[]; replyTo: Addr[];
    subject: string; snippet: string; date: number; unread: boolean; flagged: boolean; flagColor?: string | undefined; answered: boolean; hasAttachments: boolean;
    text: string; html?: string; remoteImages: boolean; unsubscribe?: { how: string; to: string; url?: string; at?: number }; invite?: Record<string, unknown>; attachments: { id: string; filename: string; contentType: string; size: number; inline: boolean }[];
  };
  const HOUR = 3_600_000;
  const now = Date.now();
  const me: Record<string, Addr> = { work: { name: "Ann Lee", address: "ann@work.example" }, home: { name: "Ann Lee", address: "ann.lee@icloud.example" } };
  const server = (host: string, port: number) => ({ host, port, secure: true });
  const allAccounts = [
    { id: "work", name: "Work", email: me.work!.address, user: me.work!.address, senderName: "Ann Lee", imap: server("imap.work.example", 993), smtp: server("smtp.work.example", 465), state: "connected", unread: 0, syncedAt: now },
    { id: "home", name: "Private", email: me.home!.address, user: me.home!.address, senderName: "Ann Lee", imap: server("imap.mail.me.com", 993), smtp: server("smtp.mail.me.com", 587), state: "connected", unread: 0, syncedAt: now },
  ];
  if (opts.signature) {
    (allAccounts[0] as { signature?: unknown }).signature = opts.signature === "plain"
      ? { text: "Ann Lee\nHead of Operations · Northwind\nnorthwind.example" }
      : { text: "Ann Lee\nHead of Operations · Northwind\nnorthwind.example", html: opts.signatureHtml };
  }
  let accounts = allAccounts.slice(0, opts.accounts);
  const ROLE_PATH: Record<string, string> = { inbox: "INBOX", sent: "Sent", drafts: "Drafts", archive: "Archive", trash: "Trash", junk: "Junk" };
  const FOLDERS = [["INBOX", "Inbox", "inbox"], ["Sent", "Sent", "sent"], ["Drafts", "Drafts", "drafts"], ["Archive", "Archive", "archive"], ["Trash", "Trash", "trash"], ["Junk", "Junk", "junk"], ["Newsletters", "Newsletters", "other"], ["Receipts/2026", "2026", "other"]] as const;

  const messages: Msg[] = [];
  let n = 0;
  const snippet = (text: string) => text.split("\n").filter((l) => l.trim() && !l.startsWith(">") && !/wrote:$/.test(l.trim())).join(" ").replace(/\s+/g, " ").slice(0, 200);
  const add = (m: Partial<Msg> & { threadId: string; from: Addr; subject: string; text: string; date: number }): Msg => {
    const accountId = m.accountId ?? "work";
    const full: Msg = {
      id: `m${++n}`, accountId, folder: "INBOX", to: [me[accountId]!], cc: [], bcc: [], replyTo: [], snippet: snippet(m.text), unread: false, flagged: false, answered: false,
      remoteImages: false, attachments: [], ...m, hasAttachments: (m.attachments ?? []).some((a) => !a.inline),
    };
    messages.push(full);
    return full;
  };
  const p = (name: string, address: string): Addr => ({ name, address });
  const lena = p("Lena Hoffmann", "lena@northwind.example"), jonas = p("Jonas Weber", "jonas.weber@atelier.example"), mara = p("Mara Lindqvist", "mara@northwind.example"), tomas = p("Tomás Ortega", "tomas@northwind.example");

  // 1 · ungelesen, mit Anhängen
  add({ threadId: "t-numbers", from: lena, subject: "Quarterly numbers are in", date: now - 0.4 * HOUR, unread: true,
    text: "Hi Ann,\n\nthe Q4 numbers are attached. Revenue is up 12 % on last quarter, mostly from the two new accounts. Could you look at page 3 before Thursday? See https://northwind.example/reports/q4 for the live version.\n\nThanks,\nLena",
    attachments: [{ id: "a1", filename: "Q4-report.pdf", contentType: "application/pdf", size: 482_113, inline: false }, { id: "a2", filename: "Forecast 2027 – working copy with all regional breakdowns (final).xlsx", contentType: "application/vnd.ms-excel", size: 1_932_004, inline: false }] });
  // 2 · markiert
  add({ threadId: "t-contract", from: jonas, subject: "Contract draft v3", date: now - 3 * HOUR, flagged: true,
    text: "Dear Ann,\n\nplease find my comments on the third draft below. Clause 7 still needs a second look from your side.\n\nBest regards\nJonas" });
  // 3 · sechs Nachrichten
  const offsite: [Addr, string, number][] = [
    [mara, "Hi all,\n\nI booked the house by the lake for the offsite, 14–16 January. Please tell me by Friday whether you can make it.\n\nMara", 50],
    [tomas, "I'm in. I can drive and take three people.\n\nOn Tue, 8 Dec 2026 at 09:12, Mara Lindqvist <mara@northwind.example> wrote:\n> Hi all,\n>\n> I booked the house by the lake for the offsite, 14–16 January.", 47],
    [me.work!, "Count me in as well. I will bring the projector.\n\nOn Tue, 8 Dec 2026 at 12:40, Tomás Ortega <tomas@northwind.example> wrote:\n> I'm in. I can drive and take three people.", 44],
    [lena, "Same here. Is there a kitchen? Then I would plan the dinner for the first evening.", 30],
    [mara, "Yes, a big one. I will send the room plan tomorrow.", 28],
    [tomas, "Great. One more thing: who brings the whiteboard markers this time?\n\nOn Wed, 9 Dec 2026 at 08:03, Mara Lindqvist <mara@northwind.example> wrote:\n> Yes, a big one. I will send the room plan tomorrow.", 5],
  ];
  for (const [from, text, hours] of offsite) add({ threadId: "t-offsite", from, to: [mara, tomas, lena, me.work!].filter((a) => a !== from), subject: from === mara && hours === 50 ? "Offsite planning" : "Re: Offsite planning", text, date: now - hours * HOUR, folder: from === me.work ? "Sent" : "INBOX" });
  // 4 · Betreff mit 150 Zeichen
  add({ threadId: "t-long", from: p("Facilities and Workplace Experience Team", "facilities@northwind.example"), date: now - 6 * HOUR,
    subject: "Reminder about the upcoming maintenance window for the building access system, the elevators in the east wing and the visitor parking deck".padEnd(150, "!"),
    text: "The maintenance window is on Saturday from 08:00 to 14:00. Badges keep working, the elevators do not." });
  // 5 · ein Wort mit 200 Zeichen
  const word = "Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen".repeat(4).slice(0, 200);
  add({ threadId: "t-word", from: p(word.slice(0, 60), "wort@lang.example"), subject: word, text: `${word}\n\nThat was one word.`, date: now - 7 * HOUR, accountId: "home" });
  // 6 · HTML-Newsletter mit Bildern aus dem Netz
  add({ threadId: "t-news", from: p("The Weekly Brief", "hello@weeklybrief.example"), subject: "This week: five ideas for calmer mornings", date: now - 9 * HOUR, accountId: "home", remoteImages: true,
    text: "View in browser https://weeklybrief.example/v/8841?utm=mail\nFive ideas https://weeklybrief.example/c/1?utm=mail\nRead more https://weeklybrief.example/c/2?utm=mail\nUnsubscribe https://weeklybrief.example/u/8841",
    html: "<table width=\"100%\" bgcolor=\"#f4f1ea\"><tr><td align=\"center\"><table width=\"560\" style=\"background:#ffffff;color:#222222\"><tr><td><img src=\"https://weeklybrief.example/head.png\" width=\"560\" height=\"120\" alt=\"The Weekly Brief\"></td></tr><tr><td style=\"padding:24px;font-family:Georgia,serif\"><h1 style=\"margin:0 0 12px\">Five ideas for calmer mornings</h1><p>Start with the window open. Leave the phone in the hall. Write three lines before reading anything.</p><p><a href=\"https://weeklybrief.example/c/1\">Read the whole piece</a></p><img src=\"https://weeklybrief.example/photo.jpg\" width=\"512\" height=\"240\" alt=\"A desk by a window\"><img src=\"https://weeklybrief.example/open.gif?u=8841\" width=\"1\" height=\"1\" alt=\"\"></td></tr></table></td></tr></table>" });
  if (opts.otherAddress) {
    const own = { name: "Ann", address: "ann@own.example" };
    add({ threadId: "t-own", from: own, to: [], subject: "Workshop in spring", date: now - 5 * HOUR, folder: "Drafts", text: "Hello,\n\nI would like to join the workshop in spring. Is there still a place?\n\nAnn" });
    add({ threadId: "t-unfinished", from: own, to: [{ address: "dana" }], subject: "Unfinished address", date: now - 6 * HOUR, folder: "Drafts", text: "Hi Dana" });
  }
  if (opts.marks) {
    messages[messages.length - 1]!.unsubscribe = { how: "request", to: "weeklybrief.example" };
    add({ threadId: "t-plans", from: mara, subject: "Floor plan and room list", date: now - 1 * HOUR, text: "Hi Ann,\n\nhere is the floor plan, the list of rooms and the contract. Tell me which room you would like.\n\nMara",
      attachments: [
        { id: "p1", filename: "Floor plan.png", contentType: "image/png", size: 48_210, inline: false },
        { id: "p2", filename: "Rooms.csv", contentType: "text/csv", size: 64, inline: false },
        { id: "p3", filename: "House contract.pdf", contentType: "application/pdf", size: 1_204, inline: false },
      ] });
  }
  // 7 … · gewöhnliche Mails
  const people = [lena, jonas, mara, tomas, p("Priya Raman", "priya@studio.example"), p("Dr. Felix Brandt", "brandt@praxis.example"), p("Ines Kowalski", "ines@verein.example"), p("Northwind Billing", "billing@northwind.example")];
  const subjects = ["Lunch on Friday?", "Invoice 2026-118", "Notes from the client call", "Your appointment on Monday", "Photos from the weekend", "Budget review moved", "Welcome to the team calendar", "Question about the proposal", "Train tickets for January", "Minutes of the board meeting"];
  const plain = 34 + (opts.extra ?? 0);
  for (let i = 0; i < plain; i++) {
    const from = people[i % people.length]!;
    add({ threadId: `t-${i}`, from, subject: subjects[i % subjects.length]! + (i >= subjects.length ? ` (${Math.floor(i / subjects.length) + 1})` : ""), accountId: i % 3 === 2 ? "home" : "work",
      date: now - (12 + i * 5) * HOUR, text: `Hello Ann,\n\njust a short note about “${subjects[i % subjects.length]}”. Let me know what you think.\n\n${from.name?.split(" ")[0]}` });
  }
  add({ threadId: "t-archived", from: jonas, subject: "Old invoice", folder: "Archive", text: "For your records.", date: now - 400 * HOUR });
  add({ threadId: "t-letter", from: p("Paper & Ink", "news@paperink.example"), subject: "New notebooks are here", folder: "Newsletters", text: "Three new colours.", date: now - 30 * HOUR, unread: true, accountId: "home" });

  if (opts.inboxZero) for (const m of messages) if (m.folder === "INBOX") m.folder = "Archive";

  const control: MailFakeControl = { calls: [], fail: opts.accountsError ? { accounts: opts.accountsError } : {}, sent: [], drafts: [], delay: opts.delay ?? 0, receive, due, followUp };
  let seq = 1;
  let events: unknown[] = [];
  let reminderEvents: unknown[] = [];
  let waiters: (() => void)[] = [];
  const bump = () => { seq++; const w = waiters; waiters = []; for (const f of w) f(); };

  function receive(subject = "Just arrived", threadId = `t-new-${n}`) {
    const m = add({ threadId, from: lena, subject, text: "This one came in while you were looking.", date: Date.now(), unread: true });
    events.push({ type: "mail.received", accountId: m.accountId, account: me.work!.address, messageId: m.id, threadId: m.threadId, folder: m.folder, from: m.from, to: [me.work!.address], subject, snippet: m.snippet, receivedAt: m.date, unread: true, hasAttachments: false });
    bump();
  }

  const error = (e: { message: string; status?: number; field?: string }) => Object.assign(new Error(e.message), { name: "MailError", status: e.status ?? 500, field: e.field });
  const visible = () => messages.filter((m) => accounts.some((a) => a.id === m.accountId));
  const path = (folder: string) => ROLE_PATH[folder] ?? folder;
  const summaries = (list: Msg[]) => {
    const by = new Map<string, Msg[]>();
    for (const m of list) by.set(m.threadId, [...(by.get(m.threadId) ?? []), m]);
    return [...by.values()].map((ms) => {
      ms.sort((a, b) => a.date - b.date);
      const last = ms[ms.length - 1]!;
      const all = visible().filter((m) => m.threadId === last.threadId).sort((a, b) => a.date - b.date);
      const seen = new Set<string>();
      return {
        id: last.threadId, accountId: last.accountId, subject: all[0]!.subject, participants: all.map((m) => m.from).filter((a) => !seen.has(a.address) && seen.add(a.address)),
        snippet: last.snippet, date: last.date, count: all.length, unread: ms.some((m) => m.unread), flagged: ms.some((m) => m.flagged), flagColor: ms.filter((m) => m.flagged).at(-1)?.flagColor, hasAttachments: ms.some((m) => m.hasAttachments), messageIds: ms.map((m) => m.id),
      };
    }).sort((a, b) => b.date - a.date);
  };
  const withUnread = () => accounts.map((a) => ({ ...a, unread: summaries(visible().filter((m) => m.accountId === a.id && m.folder === "INBOX")).filter((t) => t.unread).length }));

  // Erinnerungen, stumme Unterhaltungen und Absender wie im Server (marks.ts), nur im Speicher.
  const reminders = new Map<string, { kind: string; at: number; due: boolean }>();
  const muted = new Set<string>();
  const senders = new Map<string, { address: string; name?: string; vip: boolean; blocked: boolean; images: boolean }>();
  const saved: { id: string; name: string; q: string; accountId?: string; apply?: Record<string, unknown> }[] = [];
  /** Nur `from:` und Wörter, das genügt den Tests. */
  const fits = (q: string, t: { subject: string; snippet: string; participants: Addr[] }) => {
    const who = t.participants.map((a) => `${a.name} ${a.address}`).join(" ").toLowerCase(), all = `${t.subject} ${t.snippet} ${who}`.toLowerCase();
    return q.toLowerCase().split(/\s+/).every((w) => (w.startsWith("from:") ? who.includes(w.slice(5)) : all.includes(w)));
  };
  const marked = <T extends { id: string; date: number; participants: Addr[] }>(t: T) => {
    const r = reminders.get(t.id);
    return { ...t, ...(r ? { reminder: r, ...(r.due ? { sortAt: r.at } : {}) } : {}), ...(muted.has(t.id) ? { muted: true } : {}), ...(t.participants.some((a) => senders.get(a.address)?.vip) ? { vip: true } : {}) };
  };
  function due(threadId: string) {
    const r = reminders.get(threadId), m = messages.find((x) => x.threadId === threadId);
    if (!r || !m) return;
    r.due = true; r.at = Date.now();
    reminderEvents.push({ type: "mail.reminder", accountId: m.accountId, threadId, kind: r.kind, subject: m.subject, from: m.from, at: r.at });
    bump();
  }

  function followUp(subject: string, text: string) {
    const threadId = `t-asked-${++n}`;
    add({ threadId, accountId: "work", from: me.work!, to: [{ name: "Eva Brandt", address: "eva@brandt.example" }], subject, text, date: Date.now() - 3 * 86_400_000, folder: "Sent" });
    reminders.set(threadId, { kind: "follow-up", at: Date.now(), due: true });
    bump();
    return threadId;
  }
  const noFollowUps = new Set<string>();

  const jobs = new Map<string, { entry: DeliveryEntry; input: MailSendInput }>();
  const delivery: MailDeliveryApi = {
    list: async () => Array.from(jobs.values(), job => job.entry),
    copy: async id => jobs.get(id)!.input,
    cancel: async id => {
      const job = jobs.get(id)!;
      job.entry = { ...job.entry, state: "cancelled" };
      bump();
    },
    enqueue: async ({ id, timing, input }) => {
      const entry: DeliveryEntry = { id, accountId: input.accountId, subject: input.subject, state: "queued", zone: timing.zone,
        at: "at" in timing ? timing.at : Date.now() + timing.delay * 1000,
        recipients: input.to.length, first: input.to[0]?.address ?? "", files: input.attachments?.length ?? 0 };
      jobs.set(id, { entry, input });
      bump();
      return entry;
    },
  };
  const aliases = new Map<string, string>();
  const current = (id: string): string => { const next = aliases.get(id); return next ? current(next) : id; };
  let reviewWaiting = opts.replyReview;
  const impl: Record<string, (...args: never[]) => unknown> = {
    ...(opts.correspondents ? { correspondents: (q: string, limit = 8) => {
      const known = new Map(messages.flatMap((m) => [m.from, ...m.to]).map((a) => [a.address, a]));
      return [...known.values()].filter((a) => `${a.name ?? ""} ${a.address}`.toLowerCase().split(/[\s.@]+/).some((part) => part.startsWith(q.trim().toLowerCase()))).slice(0, limit);
    } } : {}),
    ...(opts.imageProxy ? { images: (urls: string[]) => urls.map((url) => (/missing/.test(url) ? { url } : { url, type: "image/gif", data: "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" })) } : {}),
    reviewBatch: (accountId: string) => ({ more: false, rows: reviewWaiting ? [{
      accountId, messageId: "review-1", date: Date.now(), from: { address: "leon@example.org" }, to: { address: "leon@example.org" },
      subject: "Re: Next meeting", source: "When are you free?", text: "Which dates work for you?", uncertain: false,
    }] : [] }),
    dismissReply: () => { reviewWaiting = false; bump(); },
    sendReviewed: () => { reviewWaiting = false; bump(); },
    accounts: () => withUnread().map((a, index) => ({
      ...a, ...(opts.otherAddress ? { sendAs: true } : {}), ...(opts.marks ? { followUps: !noFollowUps.has(a.id), reminders: messages.filter((m, i) => m.accountId === a.id && reminders.get(m.threadId)?.due === false && messages.findIndex((x) => x.threadId === m.threadId) === i).length } : {}), ...(index === 0 && reviewWaiting ? { replyReviewCount: 1 } : {}),
      ...(opts.scheduled ? { delivery: {
        pending: Array.from(jobs.values()).filter(j => j.entry.accountId === a.id && j.entry.state === "queued").length, attention: 0,
      } } : {}),
    })),
    addAccount: (input: { email: string; password: string; imap: { host: string }; smtp: { host: string }; senderName?: string; user?: string }) => {
      if (input.password === "wrong") throw error({ message: "The password was rejected. Gmail needs an app password.", status: 422, field: "password" });
      if (input.imap.host.includes("nowhere")) throw error({ message: "The IMAP server could not be reached.", status: 422, field: "imap" });
      const next = allAccounts.find((a) => !accounts.includes(a)) ?? allAccounts[0]!;
      const account = { ...next, email: input.email, user: input.user ?? input.email, name: input.email, imap: { ...next.imap, ...input.imap }, smtp: { ...next.smtp, ...input.smtp } };
      allAccounts[allAccounts.indexOf(next)] = account;
      accounts = [...accounts, account];
      bump();
      return withUnread().find((a) => a.id === account.id);
    },
    testAccount: () => undefined,
    updateAccount: (id: string, patch: { paused?: boolean; senderName?: string; followUps?: boolean } & Partial<Record<"signature" | "replySignature" | "forwardSignature", { text: string; html?: string } | null>>) => {
      // Signatur wie der Server: Skripte und Ereignis-Attribute fallen weg, die Textfassung entsteht aus dem HTML.
      const clean = (h: string) => h.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "").trim();
      const signature = (sig: { text: string; html?: string } | null | undefined) => {
        const html = sig?.html ? clean(sig.html) : "";
        const text = sig?.text.trim() || html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        return text || html ? { text, ...(html ? { html } : {}) } : undefined;
      };
      accounts = accounts.map((a) => {
        if (a.id !== id) return a;
        const next = { ...a, ...(patch.senderName ? { senderName: patch.senderName } : {}), ...(patch.paused !== undefined ? { state: patch.paused ? "paused" : "connected" } : {}) } as typeof a & Record<string, unknown>;
        if (patch.followUps === false) { noFollowUps.add(id); for (const [t, r] of reminders) if (r.kind === "follow-up") reminders.delete(t); }
        else if (patch.followUps) noFollowUps.delete(id);
        for (const key of ["signature", "replySignature", "forwardSignature"] as const) {
          if (patch[key] === undefined) continue;
          const sig = signature(patch[key]);
          if (sig) next[key] = sig; else delete next[key];
        }
        return next;
      });
      return withUnread().find((a) => a.id === id);
    },
    removeAccount: (id: string) => { accounts = accounts.filter((a) => a.id !== id); bump(); },
    syncAccount: () => undefined,
    folders: (accountId?: string) => accounts.filter((a) => !accountId || a.id === accountId).flatMap((a) => FOLDERS.map(([p2, name, role]) => {
      const ts = summaries(visible().filter((m) => m.accountId === a.id && m.folder === p2));
      return { accountId: a.id, path: p2, name, role, unread: ts.filter((t) => t.unread).length, total: ts.length };
    })),
    threads: (q: { accountId?: string; folder?: string; q?: string; unread?: boolean; flagged?: boolean; before?: number; limit?: number } = {}) => {
      const folder = path(q.folder ?? "inbox");
      const needle = q.q?.toLowerCase();
      const search = saved.find((x) => `saved:${x.id}` === q.folder);
      if (q.folder?.startsWith("saved:") && !search) throw error({ message: "This saved search no longer exists.", status: 404 });
      const special = q.folder === "reminders" || q.folder === "vip" ? q.folder : undefined;
      let list = summaries(visible().filter((m) => (!q.accountId || m.accountId === q.accountId) && (search ? !/Trash|Junk|Drafts/.test(m.folder) : m.folder === (special ? "INBOX" : folder)))).map(marked);
      // Nur eine Erinnerung stellt sie in den Posteingang: dort liegt keine Nachricht davon (`messageIds` leer).
      if (folder === "INBOX" && !special && !q.q && !q.unread) list.push(...summaries(messages.filter((m) => m.folder === "Sent" && reminders.get(m.threadId)?.due && (!q.accountId || m.accountId === q.accountId) && !list.some((t) => t.id === m.threadId))).map((t) => marked({ ...t, messageIds: [], recipients: messages.filter((m) => m.threadId === t.id).flatMap((m) => m.to) })));
      if (search) list = list.filter((t) => fits(search.q, t)).map((t) => ({ ...t, origin: messages.some((m) => m.threadId === t.id && m.folder === "INBOX") ? "inbox" : "archive" }));
      const waits = (t: { id: string }) => reminders.get(t.id)?.due === false;
      if (special === "reminders") list = list.filter(waits).sort((a, b) => reminders.get(a.id)!.at - reminders.get(b.id)!.at);
      else if (folder === "INBOX") list = list.filter((t) => !(waits(t) && reminders.get(t.id)!.kind === "later")).sort((a, b) => ((b as { sortAt?: number }).sortAt ?? b.date) - ((a as { sortAt?: number }).sortAt ?? a.date));
      if (special === "vip") list = list.filter((t) => (t as { vip?: boolean }).vip);
      if (needle?.includes("from:")) list = list.filter((t) => fits(needle, t));
      else if (needle) list = list.filter((t) => `${t.subject} ${t.snippet} ${t.participants.map((a) => `${a.name} ${a.address}`).join(" ")}`.toLowerCase().includes(needle));
      if (q.unread) list = list.filter((t) => t.unread);
      if (q.flagged) list = list.filter((t) => t.flagged);
      if (q.before !== undefined) list = list.filter((t) => t.date < q.before!);
      const limit = Math.min(100, q.limit ?? 50);
      return { threads: list.slice(0, limit), more: list.length > limit };
    },
    // Wie beim echten Server: gesicherte Antworten gehören zur Unterhaltung, kommen aber nur auf Wunsch mit.
    thread: (id: string, opts?: { drafts?: boolean }) => {
      const all = visible().filter((m) => m.threadId === id), rest = all.filter((m) => m.folder !== "Drafts");
      const ms = (opts?.drafts || !rest.length ? all : rest).sort((a, b) => a.date - b.date);
      if (!ms.length) throw error({ message: "This conversation no longer exists.", status: 404 });
      return { ...marked(summaries(ms)[0]!), messages: ms.map((m) => ({ ...m })) };
    },
    message: (id: string) => {
      const found = messages.find((m) => m.id === current(id));
      if (!found) throw error({ message: "This message does not exist (it may have been moved or deleted).", status: 404 });
      return { ...found };
    },
    setFlags: (ids: string[], flags: { unread?: boolean; flagged?: boolean; flagColor?: string }) => {
      for (const m of messages) if (ids.includes(m.id)) { if (flags.unread !== undefined) m.unread = flags.unread; if (flags.flagged !== undefined || flags.flagColor) { m.flagged = flags.flagged ?? true; m.flagColor = m.flagged ? flags.flagColor ?? "red" : undefined; } }
      bump();
    },
    // Wie beim echten Server: nach dem Verschieben trägt die Nachricht eine neue Kennung, die alte führt weiter zu ihr.
    move: (ids: string[], to: string) => {
      const chosen = ids.map(current);
      for (const m of messages) if (chosen.includes(m.id)) { const old = m.id; m.folder = path(to); m.id = `m${++n}`; aliases.set(old, m.id); }
      bump();
    },
    send: (input: { accountId: string; from?: Addr; to: Addr[]; cc?: Addr[]; subject: string; text: string; html?: string; replyTo?: string }) => {
      control.sent.push(input);
      const re = messages.find((m) => m.id === input.replyTo);
      if (re) re.answered = true;
      add({ threadId: re?.threadId ?? `t-sent-${n}`, accountId: input.accountId, from: me[input.accountId] ?? me.work!, to: input.to, cc: input.cc ?? [], subject: input.subject, text: input.text, date: Date.now(), folder: "Sent" });
      bump();
      if (opts.rejected) return { rejected: opts.rejected };
    },
    saveDraft: (input: { accountId: string; from?: Addr; to: Addr[]; subject: string; text: string; html?: string; replyTo?: string }) => {
      control.drafts.push(input);
      add({ threadId: messages.find((m) => m.id === input.replyTo)?.threadId ?? `t-draft-${n}`, accountId: input.accountId, from: input.from ?? me[input.accountId] ?? me.work!, to: input.to, subject: input.subject, text: input.text, ...(input.html ? { html: input.html } : {}), date: Date.now(), folder: "Drafts" });
      bump();
    },
  };

  if (opts.invites) {
    // Übermorgen von 9 bis 10 Uhr, damit der Termin immer in der Zukunft liegt
    const day = new Date(); day.setDate(day.getDate() + 2); day.setHours(9, 0, 0, 0);
    const base = { uid: "kick@atelier.example", title: "Kick-off house project", startMs: day.getTime(), endMs: day.getTime() + HOUR, allDay: false, location: "Atelier Weber, Vienna", organizer: jonas, people: [me.work!, jonas, { name: "Mara Lindqvist", address: "mara@northwind.example" }] };
    add({ threadId: "t-invite", from: jonas, subject: "Invitation: Kick-off house project", date: now - 20 * 60_000, text: "Hi Ann,\n\nlet us start the project together.\n\nJonas", invite: { ...base, method: "request", canAnswer: true } });
    add({ threadId: "t-guest", from: { name: "Tom Becker", address: "tom@becker.example" }, subject: "Accepted: Budget review", date: now - 25 * 60_000, text: "Tom Becker accepted this invitation.", invite: { ...base, uid: "budget", title: "Budget review", method: "reply", canAnswer: false, people: [{ name: "Tom Becker", address: "tom@becker.example", answer: "accepted" }] } });
    const both = (uid: string, patch: Record<string, unknown>) => { for (const m of messages) if ((m.invite as { uid?: string } | undefined)?.uid === uid) m.invite = { ...m.invite, ...patch }; };
    const one = (id: string) => messages.find((m) => m.id === id)!.invite as { uid: string };
    Object.assign(impl, {
      answerInvite: (id: string, answer: string) => { both(one(id).uid, { answer }); bump(); return one(id); },
      linkInvite: (id: string, eventId: string | null) => { both(one(id).uid, { eventId: eventId ?? undefined }); bump(); return one(id); },
    });
    control.cancelInvite = () => {
      const was = messages.find((m) => m.threadId === "t-invite")!.invite as Record<string, unknown>;
      both("kick@atelier.example", { later: "cancelled", canAnswer: false });
      add({ threadId: "t-cancel", from: jonas, subject: "Cancelled: Kick-off house project", date: Date.now(), text: "Sorry, we have to move this.", invite: { ...was, method: "cancel", canAnswer: false } });
      bump();
    };
  }
  if (opts.marks) Object.assign(impl, {
    mark: (ids: string[], change: { remind?: { at: number; kind: string } | null; muted?: boolean }) => {
      for (const id of ids) {
        if (change.remind === null) reminders.delete(id);
        else if (change.remind) reminders.set(id, { ...change.remind, due: false });
        if (change.muted !== undefined) { if (change.muted) muted.add(id); else muted.delete(id); }
      }
      bump();
    },
    searches: () => saved.map((x) => ({ ...x, unread: summaries(messages.filter((m) => !/Trash|Junk|Drafts/.test(m.folder))).filter((t) => t.unread && fits(x.q, t)).length })),
    saveSearch: (input: { id?: string; name: string; q: string }) => {
      const next = { ...input, id: input.id ?? `s${++n}` }, at = saved.findIndex((x) => x.id === next.id);
      if (at < 0) saved.push(next); else saved[at] = next;
      bump();
      return next;
    },
    deleteSearch: (id: string) => { saved.splice(saved.findIndex((x) => x.id === id), 1); bump(); },
    senders: () => [...senders.values()],
    setSender: (address: string, patch: { name?: string; vip?: boolean; blocked?: boolean; images?: boolean }) => {
      const next = { address, vip: false, blocked: false, images: false, ...senders.get(address), ...patch };
      senders.set(address, next);
      bump();
      return next;
    },
    redirect: () => undefined,
    unsubscribe: (messageId: string) => {
      const m = messages.find((x) => x.id === messageId)!;
      m.unsubscribe = { ...m.unsubscribe!, at: Date.now() };
      return m.unsubscribe;
    },
  });

  const api: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  for (const [method, run] of Object.entries(impl)) {
    api[method] = async (...args: unknown[]) => {
      control.calls.push({ method, args });
      if (control.delay) await new Promise((r) => setTimeout(r, control.delay));
      const f = control.fail[method];
      if (f) throw error(f);
      return JSON.parse(JSON.stringify((run as (...a: unknown[]) => unknown)(...args) ?? null)) ?? undefined;
    };
  }
  api.wait = (after: unknown, o: unknown) => new Promise((resolve, reject) => {
    const { signal, timeoutSeconds } = (o ?? {}) as { signal?: AbortSignal; timeoutSeconds?: number };
    const f = control.fail.wait;
    if (f) { setTimeout(() => reject(error(f)), 50); return; }
    const answer = () => { clearTimeout(timer); const out = { seq, events, reminders: reminderEvents }; events = []; reminderEvents = []; resolve(out); };
    const timer = setTimeout(() => { waiters = waiters.filter((w) => w !== answer); answer(); }, (timeoutSeconds ?? 25) * 1000);
    if (seq !== after) { answer(); return; }
    waiters.push(answer);
    signal?.addEventListener("abort", () => { clearTimeout(timer); waiters = waiters.filter((w) => w !== answer); reject(Object.assign(new Error("aborted"), { name: "AbortError" })); });
  });

  const pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 52>>stream\nBT /F1 28 Tf 72 740 Td (House contract) Tj ET       \nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";
  const plan = async () => {
    const c = Object.assign(document.createElement("canvas"), { width: 720, height: 420 }), g2 = c.getContext("2d")!;
    g2.fillStyle = "#ffffff"; g2.fillRect(0, 0, 720, 420);
    g2.strokeStyle = "#333333"; g2.lineWidth = 4;
    for (const [x, y, w, h] of [[30, 30, 260, 180], [290, 30, 400, 180], [30, 210, 400, 180], [430, 210, 260, 180]] as const) g2.strokeRect(x, y, w, h);
    return new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
  };
  const file = async (id: string) => (id === "p1" ? plan() : id === "p2" ? new Blob(["Room,Beds,Floor\nLake,2,1\nGarden,3,0\nAttic,1,2\n"]) : id === "p3" ? new Blob([pdf]) : new Blob([`attachment ${id}`], { type: "application/octet-stream" }));
  const source = (id: string) => {
    const m = messages.find((x) => x.id === id)!;
    return new Blob([`Return-Path: <${m.from.address}>\r\nReceived: from mail.example.org by mx.example.com with ESMTPS\r\nFrom: ${m.from.name} <${m.from.address}>\r\nTo: ${m.to.map((a) => a.address).join(", ")}\r\nSubject: ${m.subject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${m.text}`], { type: "message/rfc822" });
  };
  const g = globalThis as unknown as { __based?: Record<string, unknown>; __mailFake?: MailFakeControl };
  g.__mailFake = control;
  const hooks = { mailApi: opts.scheduled ? { ...api, delivery } : api, mailDownload: async (m: string, a: string) => (a === "source" ? source(m) : file(a)) };
  let real: Record<string, unknown> | undefined = g.__based ? Object.assign(g.__based, hooks) : undefined;
  Object.defineProperty(globalThis, "__based", { configurable: true, get: () => real, set: (v: Record<string, unknown>) => { real = Object.assign(v, hooks); } });
}
