// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail in der iPhone-App: die Liste, eine Unterhaltung und die Blätter dazu (Elijá, 25.12.2026: „Die gesamte iPhone App
// gehört in Swift ui gebaut“). Was in einem Postfach steht, was gesendet wird und wer es bekommt, entscheidet weiter
// mail/store.ts; hier wird daraus, was die Hülle zeichnet (ThreadScreen.swift, ListScreen.swift, ComposeSheet.swift).
import { previewKind } from "@based/core";
import { displayName, formatAddress, invalidAddresses, mailSourceID, MAIL_FLAG_COLORS, parseAddressList, savedView, type MailFlagColor, type MailMessage, type MailThread, type MailThreadSummary } from "@based/brain/mail";
import { BasedButton, BasedConfirm, type BasedMenuItem } from "@based/ui/astryx";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { fileSize, fullTime, groupByDate, hasOwnColors, listTime, mailDocument, prefersHtml, recipientLine, senderLine, splitQuoted, type MailDocumentOptions } from "../mail/body.js";
import { emlFilename } from "../mail/attachments.js";
import { deliveryTime } from "../mail/delivery.js";
import { flagLabel } from "../mail/flagColors.js";
import { useInvite } from "../mail/Invite.js";
import { folderAccount, MAIL_VIEWS, markViews, savedHere, viewCount, viewLabel } from "../mail/MailSidebar.js";
import { begunAddress, changeRecipients, recipientChoices, suggestRecipients } from "../mail/RecipientField.js";
import { remindTimes, replyTimes, whenText, type ReminderChoice } from "../mail/remind.js";
import type { ComposeMode, MailState, MailStore, MailboxDialog } from "../mail/store.js";
import { AreaActions } from "../shell/AreaActions.js";
import { Icon } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { useNativeForm, useNativePicks } from "./nativeForm.js";
import { nativeRows, useNativePart, type NativeButton, type NativeChoice, type NativeMailFile, type NativeMessage, type NativeNote } from "./nativeScreens.js";
import { systemSymbol } from "./systemSymbols.js";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const upper = (text: string) => text.replace(/^./, (c) => c.toUpperCase());

const stamps = new WeakMap<object, string>();
/** Kurzes Zeichen für einen Inhalt: Ändert er sich, holt die Hülle die Nachricht neu (Astra, 27.12.2026, R5-011). */
function stamp(of: object, content: string): string {
  let is = stamps.get(of);
  if (is === undefined) {
    let n = 0;
    for (let i = 0; i < content.length; i++) n = (Math.imul(n, 31) + content.charCodeAt(i)) | 0;
    stamps.set(of, is = content.length + "." + (n >>> 0).toString(36));
  }
  return is;
}

/** Einträge eines Menüs als Werkzeuge: Der Name ist die Kennung. */
const menuTools = (items: readonly BasedMenuItem[]): NativeChoice[] => items.flatMap((i) => { if (!i.label) return []; const symbol = systemSymbol(undefined, i.label); return [{ id: i.label, label: i.label, ...(symbol ? { symbol } : {}) }]; });

export function fileSymbol(name: string, type: string) {
  const kind = previewKind(name, type);
  return kind === "image" ? "photo" : /pdf/i.test(type) || /\.pdf$/i.test(name) ? "doc.richtext" : /sheet|excel|csv/i.test(type) ? "tablecells" : /zip|compressed/i.test(type) ? "doc.zipper" : /^video/i.test(type) ? "film" : /^audio/i.test(type) ? "waveform" : "doc";
}

/** Bytes für die Hülle, die sie als Datei öffnet. */
export async function base64(blob: Blob): Promise<string> {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => fail(reader.error ?? new Error("The file could not be read."));
    reader.readAsDataURL(blob);
  });
}

// MARK: Liste

/** Ohne Kennung wirken sie auf die Auswahl, wie im Browser. */
export interface NativeMailActs { archive(id?: string): void; trash(id?: string): void; unread(id?: string): void; flag(id?: string): void; junk(id?: string): void; remind(id: string, choice: ReminderChoice | null): void; compose(mode: ComposeMode): void }

/** Zeiten für „Remind me“, in der Reihenfolge des Menüs am Mac. */
const reminders = (t: Pick<MailThreadSummary, "reminder"> | undefined) => {
  const on = (kind: ReminderChoice["kind"], at: number) => t?.reminder?.kind === kind && t.reminder.at === at;
  return [
    { title: "Bring it back", choices: remindTimes().map((x) => ({ ...x, kind: "later" as const, on: on("later", x.at) })) },
    { title: "Only if no one replies", choices: replyTimes().map((x) => ({ ...x, kind: "no-reply" as const, on: on("no-reply", x.at) })) },
  ];
};

/** Ordner, in die eine Unterhaltung wandern kann. */
export function moveTargets(s: Pick<MailState, "folders">, accountId: string, from: string): { id: string; label: string }[] {
  return s.folders.flatMap((f) => {
    if (f.accountId !== accountId || f.role === "drafts" || f.role === "sent") return [];
    const id = f.role === "other" ? f.path : f.role;
    return id === from || f.path === from ? [] : [{ id, label: f.role === "other" ? f.path : f.name }];
  });
}

/**
 * Ordner für alle Gewählten eines Kontos. Kommen sie aus verschiedenen, fehlt keiner davon: Für die übrigen ist er ein Ziel.
 * Sonst hinge die Auswahl davon ab, welche Zeile oben steht.
 */
export function sharedTargets(s: Pick<MailState, "folders">, chosen: readonly Pick<MailThreadSummary, "accountId" | "origin">[], origin: string): { id: string; label: string }[] {
  const first = chosen[0], from = new Set(chosen.map((t) => t.origin ?? origin));
  return !first || chosen.some((t) => t.accountId !== first.accountId) ? [] : moveTargets(s, first.accountId, from.size === 1 ? [...from][0]! : "");
}

/** Der erste Buchstabe, ganz: Ein Emoji oder ein Zeichen mit Akzent besteht aus mehreren Teilen. */
export const firstLetter = (name: string) => { for (const { segment } of new Intl.Segmenter("en").segment(name.trim())) return segment.toUpperCase(); return ""; };

/** Was ein Mail-Link vorgibt (RFC 6068). Alles Weitere darin, auch Anhänge, zählt nicht. */
export function mailLink(href: string): { to: string[]; cc: string; bcc: string; subject: string; text: string } {
  const plain = (part: string) => { try { return decodeURIComponent(part); } catch { return part; } };
  const [path = "", query = ""] = href.replace(/^mailto:/i, "").replace(/#.*$/s, "").split(/\?(.*)/s), said: Record<string, string[]> = {};
  for (const pair of query.split(/&(?:amp;)?/)) { const at = pair.indexOf("="); if (at > 0) (said[plain(pair.slice(0, at)).toLowerCase()] ??= []).push(plain(pair.slice(at + 1))); }
  // In den Zeilen einer Mail gibt es keinen Umbruch.
  const line = (name: string, sep: string) => (said[name] ?? []).join(sep).replace(/[\r\n]+/g, " ").trim();
  // Erst trennen, dann lesen: Ein Komma im Namen ist im Link verschlüsselt.
  const to = [...path.split(",").map((x) => plain(x).replace(/[\r\n]+/g, " ").trim()), line("to", ", ")].filter(Boolean);
  return { to, cc: line("cc", ", "), bcc: line("bcc", ", "), subject: line("subject", " "), text: (said["body"] ?? []).join("\n").replace(/\r\n?/g, "\n") };
}

export function NativeMailList({ s, store, acts, items, notes, scheduled, onNote, onScheduled, onReviews, origin }: {
  s: MailState; store: MailStore; acts: NativeMailActs; items: readonly BasedMenuItem[]; /** Konto ohne Verbindung, nicht gesendete Mail, gespeicherte Suche. */ notes: NativeNote[]; /** Wie viele Mails auf ihre Zeit warten; fehlt, wenn der Server das nicht kann. */ scheduled: number | undefined;
  onNote: (id: string, button: string) => void; onScheduled: () => void; onReviews: () => void; origin: string;
}) {
  const [reminding, setReminding] = useState<string>();
  // Ausgewählt wird in dem Postfach, in dem es begann.
  const [picking, setPicking] = useState<string>(), here = [s.selection.accountId, s.selection.view].join("\n"), chosen = picking === here ? s.threads.filter((t) => s.picked?.includes(t.id)) : undefined;
  const picksDone = () => { setPicking(undefined); store.clearPicks(); };
  const reviews = s.accounts.filter((a) => !s.selection.accountId || a.id === s.selection.accountId).reduce((n, a) => n + (a.replyReviewCount ?? 0), 0);
  const rows = nativeRows(), now = new Date(), sel = s.selection, view = sel.view;
  const self = new Set(s.accounts.map((a) => a.email.toLowerCase()));
  const several = s.accounts.length > 1, marks = store.knowsMarks();
  const outgoing = s.folders.some((f) => (f.role === "sent" || f.role === "drafts") && (f.role === view || (f.path === view && f.accountId === sel.accountId)));
  const away = view === "archive" || view === "junk", trash = view === "trash";
  const row = (t: MailThreadSummary) => {
    const noReply = !!t.reminder?.due && t.reminder.kind !== "later";
    const from = (outgoing || (noReply && !t.messageIds.length)) && t.recipients ? (t.recipients.length ? "To: " + senderLine(t.recipients, self) : "(no recipient)") : senderLine(t.participants, self);
    const time = view === "reminders" && t.reminder ? upper(whenText(t.reminder.at, now)) : listTime(t.sortAt ?? t.date, now);
    const preview = [noReply ? "No reply yet" : "", t.snippet].filter(Boolean).join(" · ");
    const signs = [t.hasAttachments ? "paperclip" : "", t.reminder ? "clock" : "", t.muted ? "bell.slash" : "", t.flagged ? "flag.fill" : ""].filter(Boolean);
    const to = moveTargets(s, t.accountId, t.origin ?? origin);
    return rows.row({ id: t.id, title: from + (t.count > 1 ? `  ${t.count}` : ""), detail: t.subject.trim() || "(no subject)", ...(preview ? { preview } : {}), end: time, ...(signs.length ? { marks: signs } : {}), ...(t.unread ? { unread: true as const } : {}) },
      () => void store.open(t.id), [
        { id: "read", label: t.unread ? "Mark as read" : "Mark as unread", symbol: t.unread ? "envelope.open" : "envelope.badge", edge: "leading", run: () => acts.unread(t.id) },
        ...(trash || away ? [] : [{ id: "archive", label: "Archive", symbol: "archivebox", edge: "trailing" as const, leaves: true as const, run: () => acts.archive(t.id) }]),
        { id: "flag", label: t.flagged ? "Remove flag" : "Flag", symbol: t.flagged ? "flag.slash" : "flag", run: () => void store.toggleFlag(t.id) },
        ...(marks ? [{ id: "remind", label: "Remind me…", symbol: "clock", run: () => setReminding(t.id) }, { id: "mute", label: t.muted ? "Turn notifications on" : "Mute", symbol: t.muted ? "bell" : "bell.slash", run: () => void store.setMuted(t.id, !t.muted) }] : []),
        ...(to.length ? [{ id: "move", label: "Move to", symbol: "folder", choices: to, run: (id?: string) => { const f = to.find((x) => x.id === id); if (f) void store.moveMany([t.id], f.id, () => "Moved to " + f.label); } }] : []),
        ...(trash ? [] : [{ id: "trash", label: "Move to Trash", symbol: "trash", danger: true as const, leaves: true as const, ...(away ? { edge: "trailing" as const } : {}), run: () => acts.trash(t.id) }]),
      ]);
  };
  const groups = new Map<string, ReturnType<typeof row>[]>();
  if (view === "reminders") groups.set("", s.threads.map(row));
  else { let label = ""; for (const it of groupByDate(s.threads, now)) if (it.kind === "group") groups.set(label = it.label, []); else groups.get(label)!.push(row(it.thread)); }

  const account = folderAccount(s);
  const others = account ? s.folders.filter((f) => f.accountId === account && (f.role === "other" || f.role === "junk")) : [];
  const count = (n: number) => (n ? `  ${n}` : "");
  const views: NativeChoice[] = [
    ...MAIL_VIEWS.map((v) => ({ id: v.id, label: v.label + count(viewCount(s.folders, v.id, sel.accountId)), symbol: v.id === "sent" ? "paperplane" : v.id === "drafts" ? "doc.text" : systemSymbol(v.icon) ?? "envelope" })),
    ...markViews(s).map((v) => ({ id: v.id, label: v.label + count(v.count), symbol: v.id === "vip" ? "star" : "clock" })),
    ...savedHere(s).map((x) => ({ id: savedView(x.id), label: x.name + count(x.unread ?? 0), symbol: "magnifyingglass" })),
    ...others.map((f) => ({ id: f.role === "junk" ? "junk" : f.path, label: f.name + count(f.unread), symbol: f.role === "junk" ? "xmark.bin" : "folder" })),
  ].map((v) => ({ ...v, on: v.id === view }));
  const label = viewLabel(s), q = sel.q.trim(), unread = viewCount(s.folders, view, sel.accountId);
  const places = sharedTargets(s, chosen ?? [], origin);
  const picks = chosen && {
    ids: chosen.map((t) => t.id), title: chosen.length ? chosen.length + " selected" : "Select conversations", done: "Done", ...(chosen.length < s.threads.length ? { all: "Select loaded" } : {}),
    buttons: [
      ...(trash || away ? [] : [{ id: "archive", label: "Archive", symbol: "archivebox" }]),
      { id: "read", ...(!chosen.length || chosen.some((t) => t.unread) ? { label: "Mark read", symbol: "envelope.open" } : { label: "Mark unread", symbol: "envelope.badge" }) },
      { id: "flag", ...(!chosen.length || chosen.some((t) => !t.flagged) ? { label: "Flag", symbol: "flag" } : { label: "Remove flag", symbol: "flag.slash" }) },
      ...(places.length ? [{ id: "move", label: "Move to", symbol: "folder", choices: places }] : []),
      ...(trash ? [] : [{ id: "trash", label: "Move to Trash", symbol: "trash", danger: true as const }]),
    ],
  };
  const tools: NativeChoice[] = [
    ...(s.threads.length && !s.listLoading ? [{ id: "select", label: "Select", symbol: "checkmark.circle" }] : []),
    { id: "unread", label: "Unread only", symbol: "envelope.badge", on: sel.unreadOnly },
    ...(scheduled !== undefined ? [{ id: "scheduled", label: "Scheduled…", symbol: "clock" }] : []), { id: "reviews", label: "Review replies…", symbol: "text.badge.checkmark" }, ...menuTools(items),
  ];
  const empty = q ? { title: "No matches", text: s.offline ? `No loaded conversation in ${label} matches “${q}”. The mail server can’t be reached right now.` : s.searching ? `Still searching older mail in ${label}…` : `No conversation in ${label} matches “${q}”, on the mail server either.`, symbol: "magnifyingglass" }
    : sel.unreadOnly ? { title: "Nothing unread", text: "Every conversation here is read.", symbol: "checkmark.circle", button: "Show all" }
    : view === "inbox" ? { title: "You’re all caught up", text: "New mail shows up here by itself.", symbol: "checkmark.circle" }
    : view === "reminders" ? { title: "No reminders", text: "Hold a conversation and choose “Remind me…” to bring it back later.", symbol: "clock" }
    : { title: "Nothing in " + label, text: view === "vip" ? "Mail from people you add to VIP shows up here." : view === "flagged" ? "Hold a conversation to flag it." : "Mail in this mailbox shows up here.", symbol: "envelope" };
  useNativePart("list", {
    // Welches Postfach offen ist, sagt schon die Kapsel darunter.
    page: "mail", title: "Mail", detail: s.offline ? "Offline, showing the mail loaded last" : s.searching && s.threads.length ? "Searching older mail…" : unread && view !== "drafts" ? unread + " unread" : several ? s.accounts.find((a) => a.id === sel.accountId)?.name ?? "All accounts" : s.accounts[0]?.email ?? "",
    ...(several ? { scopeLabel: "Account", scopeSymbol: "person.crop.circle", scopes: [{ id: "all", label: "All accounts" }, ...s.accounts.map((a) => ({ id: a.id, label: a.name + (a.state === "reconnect" ? " · Needs attention" : count(a.unread)) }))], scope: sel.accountId ?? "all" } : {}),
    views, tools, notes: [...notes,
      ...(scheduled ? [{ id: "scheduled", symbol: "clock", lines: [scheduled === 1 ? "One message waits to be sent." : `${scheduled} messages wait to be sent.`], buttons: [{ id: "show", label: "Show" }] }] : []),
      ...(reviews ? [{ id: "reviews", symbol: "text.badge.checkmark", lines: [reviews === 1 ? "An agent prepared a reply for you." : `Agents prepared ${reviews} replies for you.`], buttons: [{ id: "show", label: "Review", primary: true as const }] }] : []),
    ],
    sections: s.listLoading || s.error ? [] : [...groups].map(([title, list]) => ({ id: title || "all", ...(title ? { title } : {}), rows: list })),
    ...(picks ? { picks } : {}), ...(q ? { searching: true as const } : {}), ...(s.more && !s.listLoading ? { more: true as const } : {}),
    ...(s.error ? { empty: { title: "Mail could not be loaded", text: s.error, symbol: "exclamationmark.triangle", button: "Try again" } } : s.listLoading ? { empty: { title: "Loading mail…", text: "" , symbol: "envelope" } } : s.threads.length ? {} : { empty }),
  }, {
    ...rows.on, search: (words: string) => store.search(words), more: () => void store.loadMore(), refresh: () => store.refresh(),
    view: (id: string) => { const f = others.find((x) => x.role !== "junk" && x.path === id); store.select({ view: id, ...(f ? { accountId: f.accountId } : {}) }); },
    scope: (id: string) => store.select({ accountId: id === "all" ? undefined : id, view: "inbox" }),
    clear: () => { if (s.error) void store.refresh(); else store.select({ unreadOnly: false }); },
    tool: (id: string) => { if (id === "select") { store.clearPicks(); setPicking(here); } else if (id === "unread") store.select({ unreadOnly: !sel.unreadOnly }); else if (id === "scheduled") onScheduled(); else if (id === "reviews") onReviews(); else items.find((i) => i.label === id)?.onSelect?.(); },
    pick: (id: string) => { if (chosen) store.togglePick(id); }, pickAll: () => { if (chosen) store.pickLoaded(); }, pickDone: picksDone,
    // Danach ist die Auswahl erledigt, wie in Apple Mail.
    picked: (id: string, choice?: string, read?: readonly string[]) => {
      if (!chosen?.length) return;
      // `read`: was in der Hülle gewählt zu sehen war. Hat sich die Auswahl seither geändert, gilt der Tipp nicht.
      if (read && (read.length !== chosen.length || chosen.some((t) => !read.includes(t.id)))) return;
      if (id === "archive") acts.archive(); else if (id === "read") acts.unread(); else if (id === "flag") acts.flag(); else if (id === "trash") acts.trash();
      else { const to = places.find((x) => x.id === choice); if (!to) return; 
        // Was schon dort liegt, bleibt.
        void store.moveMany(chosen.filter((t) => moveTargets(s, t.accountId, t.origin ?? origin).some((x) => x.id === to.id)).map((t) => t.id), to.id, (n) => "Moved " + n + " to " + to.label); }
      picksDone();
    },
    button: (id: string, button: string) => { if (id === "scheduled") onScheduled(); else if (id === "reviews") onReviews(); else onNote(id, button); },
  });
  return <>
    <div hidden data-native-page="list:mail" data-native-picks={picks ? "" : undefined} /><AreaActions {...(picks ? {} : { main: { label: "Compose", icon: <Icon name="edit" size={16} />, onClick: () => acts.compose("new") } })} />
    {reminding ? <NativeRemind thread={s.threads.find((t) => t.id === reminding)} onClose={() => setReminding(undefined)} onPick={(choice) => acts.remind(reminding, choice)} /> : null}
  </>;
}

/** Mail ohne Konto, ohne Server oder noch beim Laden. */
export function NativeMailBlank({ title, text, button, loading, run }: { title: string; text: string; button: string; loading: boolean; run: () => void }) {
  useNativePart("list", { page: "mail", title: "Mail", views: [], tools: [], sections: [], ...(loading ? {} : { empty: { title, text, symbol: "envelope", button } }) }, { clear: run });
  return <div hidden data-native-page="list:mail" />;
}

// MARK: Blätter

/** Ein Vorschlag heißt nach seiner Zeit: „Tomorrow“ meint nach Mitternacht einen anderen Tag. */
const choiceID = (c: { at: number; kind: string; label: string }) => [c.kind, c.at, c.label].join(":");
/** „Remind me“: feste Zeiten, dazu eine eigene. */
export function NativeRemind({ thread, onPick, onClose }: { thread: Pick<MailThreadSummary, "reminder"> | undefined; onPick: (choice: ReminderChoice | null) => void; onClose: () => void }) {
  const [own, setOwn] = useState<{ day: string; time: string }>();
  const [, again] = useReducer((n: number) => n + 1, 0);
  const at = own && deliveryTime({ mode: "later", ...own }), groups = reminders(thread);
  const pick = (choice: ReminderChoice | null) => { onClose(); onPick(choice); };
  useNativeForm(own ? {
    id: "remind-own", title: "Pick a time", half: true, save: { label: "Remind me", ...(at === undefined || at <= Date.now() ? { disabled: true as const } : {}) },
    sections: [{ id: "time", ...(at !== undefined && at <= Date.now() ? { note: "Choose a time in the future." } : {}), items: [{ kind: "date", id: "at", label: "Remind me", value: own.day, time: own.time }] }],
  } : {
    id: "remind", title: "Remind me", close: "Cancel", half: true, sections: [
      ...groups.map((g, i) => ({ id: String(i), title: g.title, items: [...g.choices.map((c) => ({ kind: "button" as const, id: choiceID(c), label: c.label, detail: upper(whenText(c.at)), ...(c.on ? { symbol: "checkmark" } : {}) })), ...(i ? [] : [{ kind: "button" as const, id: "own", label: "Pick a time…" }])] })),
      ...(thread?.reminder ? [{ id: "end", items: [{ kind: "button" as const, id: "none", label: "Remove reminder", role: "danger" as const }] }] : []),
    ],
  }, {
    close: onClose, set: (_, value) => { const [day, time] = String(value).split(" "); setOwn({ day: day!, time: time ?? "08:00" }); },
    save: () => {
      if (at !== undefined && at > Date.now()) pick({ at, kind: "later" });
      // Beim Zeichnen lag die Zeit noch vor uns. Neu gezeichnet sagt das Blatt, dass sie vorbei ist.
      else setOwn((now) => now && { ...now });
    },
    press: (id) => {
      if (id === "own") { const d = new Date(remindTimes().find((t) => t.label === "Tomorrow")!.at); setOwn({ day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, time: "08:00" }); return; }
      if (id === "none") { pick(null); return; }
      const c = groups.flatMap<{ label: string } & ReminderChoice>((g) => [...g.choices]).find((x) => choiceID(x) === id);
      // Das Blatt stand so lange offen, dass der Vorschlag vorbei ist oder jetzt eine andere Zeit meint: neu zeichnen statt an etwas anderes erinnern.
      if (!c || c.at <= Date.now()) again();
      else pick({ at: c.at, kind: c.kind });
    },
  });
  return null;
}

/** Eigenen Ordner anlegen oder umbenennen. */
export function NativeMailbox({ dialog, store }: { dialog: Exclude<MailboxDialog, { mode: "delete" }>; store: MailStore }) {
  const renaming = dialog.mode === "rename", [name, setName] = useState(renaming ? dialog.name : ""), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const close = () => store.showMailboxDialog(undefined), next = name.trim();
  useNativeForm({
    id: "mailbox", title: renaming ? "Rename mailbox" : "New mailbox", half: true, save: { label: renaming ? "Rename" : "Create", ...(next ? {} : { disabled: true as const }) }, ...(busy ? { busy: true as const } : {}), ...(error ? { error } : {}),
    sections: [{ id: "name", note: renaming ? "The messages stay in it." : "Created on the mail server, so it shows up on all your devices.", items: [{ kind: "text", id: "name", label: "Name", value: name, placeholder: "Invoices", focus: true }] }],
  }, {
    close, set: (_, value) => { setName(String(value)); setError(undefined); },
    save: async () => {
      if (busy || !next) return;
      if (renaming && next === dialog.name) { close(); return; }
      setBusy(true);
      try { await (renaming ? store.renameMailbox(dialog.accountId, dialog.path, next) : store.createMailbox(dialog.accountId, next)); close(); }
      catch (e) { setError(message(e)); setBusy(false); }
    },
  });
  return null;
}

/** „Redirect“: Nur die Empfänger fehlen noch. */
function NativeRedirect({ m, store, client, onClose }: { m: MailMessage; store: MailStore; client: StoreClient | undefined; onClose: () => void }) {
  const [to, setTo] = useState(""), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  /** Angefangenes, das noch keine Marke ist. */
  const [open, setOpen] = useState(""), begun = begunAddress(open);
  const refused = (text: string) => { const wrong = invalidAddresses(text); return wrong.length ? "Not an email address: " + wrong.join(", ") : undefined; };
  useNativeForm({
    id: "redirect", title: "Redirect", half: true, save: { label: "Redirect", ...(to.trim() || begun ? {} : { disabled: true as const }) }, ...(busy ? { busy: true as const } : {}), ...(error ? { error } : {}),
    sections: [{ id: "to", note: `The message goes on unchanged. Replies go to ${m.from.name || m.from.address}.`, items: [{ kind: "people", id: "to", label: "To", people: recipientChoices(to) }] }],
  }, {
    close: onClose, find: (_, words) => suggestRecipients(words, (q) => store.correspondents(q), client),
    set: (_, value, on) => {
      const text = String(value), wrong = on ? refused(text) : undefined;
      setError(wrong);
      if (on) setOpen(wrong ? text : "");
      if (!wrong) setTo(changeRecipients(to, text, !!on));
      return !wrong;
    },
    typed: (_, text) => { setOpen(text); setError(undefined); },
    save: async () => {
      // Angefangenes gehört dazu. Ist es keine Adresse, geht nichts hinaus, auch nicht an die anderen.
      const wrong = begun ? refused(begun) : undefined;
      if (wrong) { setError(wrong); return; }
      const list = parseAddressList(begun ? changeRecipients(to, begun, true) : to);
      if (busy || !list.length) return;
      setBusy(true);
      if (await store.redirect(m.id, list)) onClose(); else setBusy(false);
    },
  });
  return null;
}

// MARK: Unterhaltung

type InviteView = { note: NativeNote; run: (button: string) => void };
/** Die Einladung einer Nachricht. Sie fragt den Kalender selbst, deshalb hat jede ihren eigenen Baustein. */
function InviteSource({ m, store, client, tell }: { m: MailMessage; store: MailStore; client: StoreClient | undefined; tell: (id: string, view: InviteView | undefined) => void }) {
  const invite = useInvite(m, store, client);
  const note = invite && JSON.stringify({ id: "invite", symbol: "calendar", ...(invite.title ? { title: invite.title } : {}), lines: [invite.when, invite.facts, invite.state].filter((x): x is string => !!x),
    ...(invite.clash ? { warn: invite.clash } : {}), buttons: invite.buttons.map((b) => ({ id: b.id, label: b.label, ...(b.variant === "primary" ? { primary: true as const } : b.variant === "ghost" ? { quiet: true as const } : {}), ...(invite.busy ? { disabled: true as const } : {}) })) } satisfies NativeNote);
  const live = useRef(invite);
  live.current = invite;
  useEffect(() => { tell(m.id, note ? { note: JSON.parse(note) as NativeNote, run: (id) => live.current?.buttons.find((b) => b.id === id)?.run() } : undefined); }, [m.id, note, tell]);
  useEffect(() => () => tell(m.id, undefined), [m.id, tell]);
  return null;
}

export function NativeThread({ s, store, client, thread, title, frame, acts, menu, buttons, onButton }: {
  s: MailState; store: MailStore; client: StoreClient | undefined; thread: MailThread | undefined; title: string; frame: Omit<MailDocumentOptions, "images" | "inline" | "nonce">;
  acts: NativeMailActs; /** Menü der Unterhaltung, ohne das, was die Knöpfe schon tun. */ menu: readonly BasedMenuItem[]; buttons: NativeButton[]; onButton: (id: string) => void;
}) {
  const id = s.openId!, self = new Set(s.accounts.map((a) => a.email.toLowerCase()));
  // Aufgeklappt und wie gezeigt: gilt, solange diese Unterhaltung offen ist.
  const [shown, setShown] = useState<Record<string, { open?: boolean; original?: boolean }>>({});
  const [invites, setInvites] = useState<Record<string, InviteView>>({});
  const [sheet, setSheet] = useState<"remind" | "move" | "color">();
  // Die Nachricht selbst, nicht „die letzte“: Kommt inzwischen eine neue, ginge sonst sie an die Empfänger.
  const [redirecting, setRedirecting] = useState<MailMessage>();
  const [leaving, setLeaving] = useState<MailMessage>();
  const tell = useMemo(() => (m: string, view: InviteView | undefined) => setInvites((now) => { if (view) return { ...now, [m]: view }; const { [m]: _, ...rest } = now; return rest; }), []);
  const known = store.knowsMarks(), proxy = store.canFetchImages(), auto = s.imageMode === "auto";
  const last = thread?.messages.at(-1), summary = thread ?? s.threads.find((t) => t.id === id);

  const look = (m: MailMessage) => {
    const open = shown[m.id]?.open ?? (m === last || m.unread), original = shown[m.id]?.original ?? prefersHtml(m), allowed = s.images.has(m.id) || !!store.sender(m.from.address)?.images;
    // Kann der Server die Bilder holen, fragt das iPhone nie selbst beim Absender an.
    return { open, original: !!m.html && original, allowed, viaServer: proxy && !!m.remoteImages && !!m.html && (auto || allowed), images: allowed && !proxy };
  };
  // Was einmal offen stand, klappt beim Lesen nicht von selbst zu: weder weil es jetzt gelesen ist noch weil eine neue Mail kam.
  const fresh = (thread?.messages ?? []).filter((m) => shown[m.id]?.open === undefined && look(m).open).map((m) => m.id).join("\n");
  useEffect(() => { if (fresh) setShown((now) => ({ ...now, ...Object.fromEntries(fresh.split("\n").map((m) => [m, { ...now[m], open: now[m]?.open ?? true }])) })); }, [fresh]);
  const wanted = thread?.messages.filter((m) => { const l = look(m); return l.open && l.viaServer && !s.fetched.get(m.id) && m.html; }) ?? [];
  const asked = wanted.map((m) => m.id).join("\n");
  useEffect(() => { for (const m of store.getState().open?.messages ?? []) if (asked.split("\n").includes(m.id) && m.html) void store.fetchImages(m.id, m.html); }, [asked, store]);

  const notesOf = (m: MailMessage, l: ReturnType<typeof look>): NativeNote[] => {
    const name = displayName(m.from), u = m.unsubscribe, blocked = !!store.sender(m.from.address)?.blocked, invite = invites[m.id];
    return [
      ...(invite ? [invite.note] : []),
      ...(blocked ? [{ id: "blocked", symbol: "hand.raised", lines: [`${name} is blocked. New mail goes to Junk.`], buttons: [{ id: "unblock", label: "Unblock" }] }] : []),
      ...(!u ? [] : u.at ? [{ id: "list", symbol: "newspaper", lines: [`You unsubscribed ${whenText(u.at)}. It can take a few days until nothing more arrives.`], buttons: !blocked && known ? [{ id: "block", label: "Block sender" }] : [] }]
        : [{ id: "list", symbol: "newspaper", lines: [u.how === "web" ? `This is from a mailing list. You can leave it on ${u.to}.` : "This is from a mailing list."], buttons: [{ id: "leave", label: "Unsubscribe" }] }]),
      ...(m.remoteImages && !l.images && !l.viaServer ? [{ id: "images", symbol: "photo", lines: ["Images from the web are not loaded, so the sender cannot see that you opened this mail."],
        buttons: [{ id: "load", label: "Load images" }, ...(known && !self.has(m.from.address.toLowerCase()) ? [{ id: "always", label: "Always for this sender" }] : [])] }] : []),
    ];
  };
  const files = (m: MailMessage): NativeMailFile[] => m.attachments.filter((a) => !a.inline).map((a) => ({ id: a.id, name: a.filename || "attachment", size: fileSize(a.size), symbol: fileSymbol(a.filename || "", a.contentType), ...(previewKind(a.filename || "", a.contentType) === "image" && a.size <= 8 << 20 ? { image: true as const } : {}) }));
  const messages = thread?.messages.map((m): NativeMessage => {
    const l = look(m), name = displayName(m.from);
    // „me“ bin ich. Wer sich nur so nennt, steht mit seiner Adresse da.
    const who = self.has(m.from.address.toLowerCase()) ? "me" : /^me$/i.test(name.trim()) ? formatAddress(m.from) : name, head = { id: m.id, who, letter: firstLetter(name), address: m.from.address, time: listTime(m.date), snippet: m.snippet, open: l.open };
    if (!l.open) return head;
    const parts = splitQuoted(m.text), inline = s.fetched.get(m.id);
    return { ...head, when: fullTime(m.date), to: recipientLine(m.to, m.cc, self) || "No recipients",
      ...(l.original ? { html: [m.id, l.images, stamp(m, m.html ?? ""), inline ? Object.keys(inline).length + "." + stamp(inline, Object.values(inline).join("\n")) : "", frame.dark, frame.font].join("|"), ...(m.html && hasOwnColors(m.html) ? { paper: true as const } : {}) } : { text: parts.body, ...(parts.quoted ? { quoted: parts.quoted } : {}) }),
      notes: notesOf(m, l), files: files(m),
      details: [{ label: "From", value: formatAddress(m.from) }, { label: "To", value: m.to.map(formatAddress).join(", ") || "–" }, ...(m.cc.length ? [{ label: "Cc", value: m.cc.map(formatAddress).join(", ") }] : []), ...(m.bcc.length ? [{ label: "Bcc", value: m.bcc.map(formatAddress).join(", ") }] : []), { label: "Date", value: fullTime(m.date) }],
      tools: [{ id: "reply", label: "Reply", symbol: "arrowshape.turn.up.left" }, { id: "replyAll", label: "Reply all", symbol: "arrowshape.turn.up.left.2" }, { id: "forward", label: "Forward", symbol: "arrowshape.turn.up.right" },
        ...(m.html ? [{ id: "look", label: l.original ? "Show plain text" : "Show original formatting", symbol: l.original ? "text.alignleft" : "doc.richtext" }] : []), { id: "eml", label: "Original message (.eml)", symbol: "envelope" }],
    };
  }) ?? [];

  const r = thread?.reminder;
  const notes: NativeNote[] = !r ? [] : r.kind === "follow-up" ? [{ id: "reminder", symbol: "clock", lines: ["You asked something here and no one has replied yet."], buttons: [{ id: "follow", label: "Follow up", primary: true }, { id: "done", label: "Dismiss" }] }]
    : [{ id: "reminder", symbol: "clock", lines: [r.due ? r.kind === "later" ? `You asked to see this again ${whenText(r.at)}.` : `No one has replied. You asked to be reminded ${whenText(r.at)}.` : r.kind === "later" ? `Comes back ${whenText(r.at)}.` : `Reminds you ${whenText(r.at)} if no one replies.`],
      buttons: [{ id: "done", label: r.due ? "Done" : "Remove reminder" }] }];
  const by = (m: string) => thread?.messages.find((x) => x.id === m);
  useNativePart("thread", { page: id, title, ...(thread ? { links: mailSourceID(thread.accountId, thread.id) } : {}), ...(s.openError ? { error: s.openError } : thread ? {} : { loading: true as const }), notes, messages, buttons: thread ? buttons : [] }, {
    toggle: (m: string) => { const at = by(m); if (at) setShown((now) => ({ ...now, [m]: { ...now[m], open: !look(at).open } })); },
    document: (m: string) => { const at = by(m); return at?.html ? mailDocument(at.html, { ...frame, phone: true, images: look(at).images, inline: s.fetched.get(m) }) : null; },
    // `here`: Die Datei geht groß auf, aber nur über ihrer eigenen Unterhaltung.
    file: async (m: string, file: string, here?: boolean) => {
      const at = by(m), a = at?.attachments.find((x) => x.id === file);
      if (!at || (file && !a)) return null;
      try {
        const data = await base64(await store.attachment(m, file || undefined));
        return here && store.getState().openId !== id ? { left: true } : { name: a ? a.filename || "attachment" : emlFilename(at.subject), data };
      }
      catch (e) { store.notify(message(e), "error"); return null; }
    },
    tool: (m: string, tool: string) => { const at = by(m); if (!at) return; if (tool === "look") setShown((now) => ({ ...now, [m]: { ...now[m], original: !look(at).original } })); else store.compose(tool as ComposeMode, m); },
    note: (m: string, note: string, button: string) => {
      const at = by(m);
      if (note === "reminder") { if (button === "follow") acts.compose("replyAll"); else void store.remind([id], null); return; }
      if (!at) return;
      const name = displayName(at.from);
      if (note === "invite") invites[m]?.run(button);
      else if (button === "unblock") void store.setSender(at.from.address, { blocked: false }, `${name} is no longer blocked`);
      else if (button === "block") void store.block(at.threadId, at.from.address, name);
      else if (button === "leave") { if (at.unsubscribe?.how === "web" && at.unsubscribe.url) return { open: at.unsubscribe.url }; setLeaving(at); }
      else { setShown((now) => ({ ...now, [m]: { ...now[m], original: true } })); if (button === "always") void store.setSender(at.from.address, { images: true, name }); else store.allowImages(m); }
      return null;
    },
    press: onButton, retry: () => void store.open(id), write: (address: string) => { if (!/^mailto:/i.test(address)) { void store.writeTo([address]); return; } const { to, ...rest } = mailLink(address); void store.writeTo(to, rest); },
  });

  const moves = summary ? moveTargets(s, summary.accountId, summary.origin ?? (["flagged", "vip", "reminders"].includes(s.selection.view) ? "inbox" : s.selection.view)) : [];
  useNativePicks(sheet === "move" ? { id: "move", title: "Move to", sections: [{ choices: moves.map((f) => ({ id: f.id, label: f.label, symbol: "folder", run: () => void store.moveMany([id], f.id, () => "Moved to " + f.label) })) }] }
    : sheet === "color" ? { id: "color", title: "Flag color", sections: [{ choices: MAIL_FLAG_COLORS.map((c: MailFlagColor) => ({ label: flagLabel(c), symbol: summary?.flagColor === c ? "checkmark" : "flag", run: () => void store.setFlagColor([id], c) })) },
      ...(summary?.flagged ? [{ choices: [{ label: "Remove flag", symbol: "flag.slash", run: () => void store.setFlagColor([id], null) }] }] : [])] } : undefined, () => setSheet(undefined));
  const received = thread?.messages.filter((m) => !self.has(m.from.address.toLowerCase())).at(-1);
  const more: BasedMenuItem[] = [
    { label: summary?.unread ? "Mark as read" : "Mark as unread", onSelect: () => acts.unread(id) }, { label: summary?.flagged ? "Remove flag" : "Flag", onSelect: () => void store.toggleFlag(id) },
    ...(known ? [{ label: "Flag color…", onSelect: () => setSheet("color") }, { label: summary?.reminder ? "Change reminder…" : "Remind me…", onSelect: () => setSheet("remind") }] : []),
    ...(moves.length ? [{ label: "Move to…", onSelect: () => setSheet("move") }] : []), {}, ...menu, {}, ...(received && known ? [{ label: "Redirect…", onSelect: () => setRedirecting(received) }] : []),
  ];
  return <>
    <div hidden data-native-page={"thread:" + id} />
    <span data-native-back=""><BasedButton label="Back to the list" onClick={() => store.close()} /></span>
    <AreaActions main={{ label: "Archive", icon: <Icon name="archive" size={16} />, onClick: () => acts.archive(id) }} more={[...more, {}, { label: "Move to Trash", danger: true, onSelect: () => acts.trash(id) }]} />
    {thread?.messages.filter((m) => m.invite && look(m).open).map((m) => <InviteSource key={m.id} m={m} store={store} client={client} tell={tell} />)}
    {sheet === "remind" ? <NativeRemind thread={summary} onClose={() => setSheet(undefined)} onPick={(choice) => acts.remind(id, choice)} /> : null}
    {redirecting && (!thread || by(redirecting.id)) ? <NativeRedirect key={redirecting.id} m={redirecting} store={store} client={client} onClose={() => setRedirecting(undefined)} /> : null}
    <BasedConfirm open={!!leaving} onClose={() => setLeaving(undefined)} title="Unsubscribe?" danger={false} actionLabel="Unsubscribe"
      description={leaving?.unsubscribe?.how === "email" ? `Based sends a message to ${leaving.unsubscribe.to} asking to remove you.` : `Based asks ${leaving?.unsubscribe?.to ?? "the sender"} to remove your address.`}
      onConfirm={() => { if (leaving) void store.unsubscribe(leaving.id); }} />
  </>;
}
