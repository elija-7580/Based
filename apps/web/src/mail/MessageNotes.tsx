// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Hinweise an einer Unterhaltung und an einer Nachricht – die gesetzte Erinnerung, ein blockierter Absender und
// „Unsubscribe“ (Maßstab Apple Mail). Alles steht in der Zeile selbst; auch die Rückfrage vor dem Abbestellen.
import { displayName, type MailMessage, type MailReminder, type MailThreadSummary } from "@based/brain/mail";
import { BasedButton, visibleKeys } from "@based/ui/astryx";
import { showMenu, type MenuEntry } from "@based/ui/native";
import { useState } from "react";
import { openRemindMenu, whenText } from "./remind.js";
import { originOf, type MailState, type MailStore } from "./store.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import type { ObjectAction } from "../shell/objects.js";

const openPage = (url: string) => { window.open(url, "_blank", "noopener,noreferrer"); };

/** Wer die Unterhaltung geschickt hat: der Absender der neuesten Nachricht, die nicht von einem selbst ist. */
export const correspondent = (messages: readonly MailMessage[], self: ReadonlySet<string>) =>
  messages.map((m) => m.from).filter((a) => a.address && !self.has(a.address.toLowerCase())).at(-1);

export function ReminderNote({ id, reminder, store, onFollowUp }: { id: string; reminder: MailReminder; store: MailStore; onFollowUp: () => void }) {
  if (reminder.kind === "follow-up") {
    return (
      <p className="t-desc mail-note mail-reminder-note" data-testid="mail-reminder-note" data-kind="follow-up" data-due={reminder.due ? "" : undefined}>
        <span className="mail-note-text">You asked something here and no one has replied yet.</span>
        <BasedButton label="Follow up" variant="ghost" onClick={onFollowUp} />
        <BasedButton label="Dismiss" variant="ghost" onClick={() => void store.remind([id], null)} />
      </p>
    );
  }
  const text = reminder.due
    ? (reminder.kind === "later" ? `You asked to see this again ${whenText(reminder.at)}.` : `No one has replied. You asked to be reminded ${whenText(reminder.at)}.`)
    : (reminder.kind === "later" ? `Comes back ${whenText(reminder.at)}.` : `Reminds you ${whenText(reminder.at)} if no one replies.`);
  return (
    <p className="t-desc mail-note mail-reminder-note" data-testid="mail-reminder-note" data-due={reminder.due ? "" : undefined}>
      <span className="mail-note-text">{text}</span>
      <BasedButton label={reminder.due ? "Done" : "Remove reminder"} variant="ghost" onClick={() => void store.remind([id], null)} />
    </p>
  );
}

/** Abbestellen: sagen, was geschieht, einmal fragen, danach das Ergebnis zeigen. */
export function ListNote({ m, store }: { m: MailMessage; store: MailStore }) {
  const [step, setStep] = useState<"idle" | "ask" | "busy">("idle");
  const u = m.unsubscribe;
  if (!u) return null;
  const name = displayName(m.from);
  const blocked = !!store.sender(m.from.address)?.blocked;
  if (u.at) {
    return (
      <p className="t-desc mail-note" data-testid="mail-list-note" data-state="done">
        <span className="mail-note-text">You unsubscribed {whenText(u.at)}. It can take a few days until nothing more arrives.</span>
        {!blocked && store.knowsMarks() ? <BasedButton label="Block sender" variant="ghost" onClick={() => void store.block(m.threadId, m.from.address, name)} /> : null}
      </p>
    );
  }
  const go = async (block: boolean) => {
    setStep("busy");
    const ok = await store.unsubscribe(m.id);
    setStep("idle");
    if (ok && block) await store.block(m.threadId, m.from.address, name);
  };
  if (step === "idle") {
    return (
      <p className="t-desc mail-note" data-testid="mail-list-note" data-state="idle">
        <span className="mail-note-text">{u.how === "web" ? `This is from a mailing list. You can leave it on ${u.to}.` : "This is from a mailing list."}</span>
        <BasedButton label="Unsubscribe" ariaLabel={u.how === "web" ? `Unsubscribe on ${u.to}` : "Unsubscribe"} variant="ghost" onClick={() => { if (u.how === "web" && u.url) openPage(u.url); else setStep("ask"); }} />
      </p>
    );
  }
  return (
    <p className="t-desc mail-note" role="group" aria-label="Unsubscribe" data-testid="mail-list-note" data-state={step}>
      <span className="mail-note-text">{u.how === "email" ? `Based sends a message to ${u.to} asking to remove you.` : `Based asks ${u.to} to remove your address.`}</span>
      <BasedButton label="Cancel" variant="ghost" disabled={step === "busy"} onClick={() => setStep("idle")} />
      {store.knowsMarks() && !blocked ? <BasedButton label="Unsubscribe and block" disabled={step === "busy"} onClick={() => void go(true)} /> : null}
      <BasedButton label="Unsubscribe" variant="primary" busy={step === "busy"} onClick={() => void go(false)} />
    </p>
  );
}

export function BlockedNote({ m, store }: { m: MailMessage; store: MailStore }) {
  const name = displayName(m.from);
  return store.sender(m.from.address)?.blocked ? (
    <p className="t-desc mail-note" data-testid="mail-blocked-note">
      <span className="mail-note-text">{name} is blocked. New mail goes to Junk.</span>
      <BasedButton label="Unblock" variant="ghost" onClick={() => void store.setSender(m.from.address, { blocked: false }, `${name} is no longer blocked`)} />
    </p>
  ) : null;
}

interface ReaderMenu {
  store: MailStore; thread: MailThreadSummary; from: { name?: string | undefined; address: string } | undefined; inJunk: boolean; onJunk: () => void;
  onFlagColor?: () => void; onPrint?: () => void; onRedirect: (() => void) | undefined;
}
/** Menü „More“ der Lesefläche: seltene Handgriffe an Unterhaltung und Absender. */
export function readerEntries({ store, thread, from, inJunk, onJunk, onFlagColor, onPrint, onRedirect }: ReaderMenu): MenuEntry[] {
  const known = store.knowsMarks(), name = from ? displayName(from) : "", rule = from ? store.sender(from.address) : undefined;
  return [
    ...(onRedirect ? [{ label: "Redirect…", icon: "forwardMail", run: onRedirect }] : []),
    ...(onPrint ? [{ label: "Print…", hint: "P", icon: "print", run: onPrint }] : []),
    { separator: true },
    ...(known ? [
      ...(onFlagColor ? [{ label: "Flag color…", hint: "⇧L", icon: "flag", run: onFlagColor }] : []),
      { label: thread.muted ? "Turn notifications on" : "Mute conversation", hint: "M", icon: thread.muted ? "bell" : "bellOff", run: () => void store.setMuted(thread.id, !thread.muted) },
    ] : []),
    { label: inJunk ? "Not junk" : "Move to Junk", hint: "!", icon: inJunk ? "inbox" : "junk", run: onJunk },
    ...(known && from ? [
      { separator: true } as const, { heading: name },
      rule?.vip ? { label: "Remove from VIP", icon: "star", run: () => void store.setSender(from.address, { vip: false }, `${name} is no longer a VIP`) }
        : { label: "Add to VIP", icon: "star", run: () => void store.setSender(from.address, { vip: true, name }, `${name} is a VIP now`) },
      rule?.blocked ? { label: "Unblock sender", icon: "block", run: () => void store.setSender(from.address, { blocked: false }, `${name} is no longer blocked`) }
        : { label: "Block sender", icon: "block", danger: true, run: () => void store.block(thread.id, from.address, name) },
    ] : []),
  ];
}
export const openReaderMenu = (at: HTMLElement, menu: ReaderMenu) => { showMenu(readerEntries(menu), at, { label: "More actions" }); };

/** „Remind me“ an einem Knopf oder einer Zeile; wirkt auf eine Unterhaltung oder die Mehrfachauswahl. */
export function askReminder(at: Element, store: MailStore, ids: readonly string[], run: (choice: Parameters<MailStore["remind"]>[1]) => void) {
  const s = store.getState();
  const current = ids.length === 1 ? (s.threads.find((t) => t.id === ids[0]) ?? (s.open?.id === ids[0] ? s.open : undefined))?.reminder : undefined;
  openRemindMenu(at, run, current, (text) => store.notify(text, "error"));
}

/** Ordner, in die sich diese Unterhaltungen verschieben lassen; bei mehreren Konten keiner. */
export function moveTargets(s: MailState, store: MailStore, rows: readonly MailThreadSummary[]): { label: string; run: () => void }[] {
  const first = rows[0];
  if (!first || rows.some((r) => r.accountId !== first.accountId)) return [];
  const current = first.origin ?? originOf(s.selection);
  return s.folders.flatMap((folder) => {
    if (folder.accountId !== first.accountId || folder.role === "drafts" || folder.role === "sent") return [];
    const destination = folder.role === "other" ? folder.path : folder.role;
    if (destination === current || folder.path === current) return [];
    const label = folder.role === "other" ? folder.path : folder.name;
    return [{ label, run: () => {
      store.clearPicks();
      void store.moveMany(rows.map((row) => row.id), destination, (count) => "Moved " + count + " to " + label);
    } }];
  });
}
export const openRowMove = (at: HTMLElement, targets: { label: string; run: () => void }[]) => { showMenu(targets.map((t) => ({ ...t, icon: "folder" })), at, { label: "Move to" }); };

type RowAct = Record<"archive" | "trash" | "unread" | "flag" | "flagColor" | "junk" | "remind" | "move", () => void> & { compose: (mode: "reply" | "replyAll" | "forward") => void };
/** Rechtsklick auf Zeilen der Liste: antworten, wegräumen, kennzeichnen. Was im gezeigten Ordner nichts täte, fehlt. */
export function rowActions({ s, store, rows, act }: { s: MailState; store: MailStore; rows: readonly MailThreadSummary[]; act: RowAct }): ObjectAction[][] {
  const one = rows.length === 1 ? rows[0]! : undefined, marks = store.knowsMarks(), drafts = store.inDrafts();
  const at = originOf(s.selection), inJunk = rows.every((t) => store.inJunk(t.id));
  return [
    !one ? [] : [
      ...(drafts ? [{ label: "Edit draft", icon: "edit", hint: "Enter", run: () => void store.editDraft(one.id) }] : [
        { label: "Reply", icon: "reply", hint: "R", run: () => act.compose("reply") },
        { label: "Reply all", icon: "replyAll", hint: "⇧R", run: () => act.compose("replyAll") },
      ]),
      { label: "Forward", icon: "forwardMail", hint: "F", run: () => act.compose("forward") },
    ],
    [
      ...(at === "archive" ? [] : [{ label: "Archive", icon: "archive", hint: "E", run: act.archive }]),
      ...(at === "trash" ? [] : [{ label: "Move to Trash", icon: "trash", hint: visibleKeys(ACTION_KEYS.remove), run: act.trash }]),
      ...(moveTargets(s, store, rows).length ? [{ label: "Move to…", icon: "folder", run: act.move }] : []),
      ...(drafts ? [] : [{ label: inJunk ? "Not junk" : "Move to Junk", icon: inJunk ? "inbox" : "junk", hint: "!", run: act.junk }]),
    ],
    [
      { label: rows.some((t) => t.unread) ? "Mark as read" : "Mark as unread", icon: "mail", hint: "U", run: act.unread },
      { label: rows.some((t) => !t.flagged) ? "Flag" : "Remove flag", icon: "flag", hint: "L", run: act.flag },
      ...(marks ? [
        { label: "Flag color…", icon: "flag", hint: "⇧L", run: act.flagColor },
        { label: "Remind me…", icon: "history", hint: "H", run: act.remind },
        ...(one ? [{ label: one.muted ? "Turn notifications on" : "Mute conversation", icon: one.muted ? "bell" : "bellOff", hint: "M", run: () => void store.setMuted(one.id, !one.muted) }] : []),
      ] : []),
    ],
  ];
}
