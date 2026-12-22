// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Angefangene Mails überstehen ein Neuladen (Abnahme D2): vorher lag ein Antworttext nur im Speicher der Seite, und
// ⌘R oder ein Update der App nahm ihn mit. Wie die Entwürfe des Chats (shell/composerDraft.ts) liegt er je Tab im
// `sessionStorage`, getrennt je Server, nie im Workspace und nie im Sync. Anhänge (Dateien) bleiben nicht erhalten;
// wer länger aufheben will, nimmt „Save draft“ (IMAP-Ordner Drafts).
import { isGuest } from "../shell/guest.js";
import type { MailDraft } from "./store.js";

const KEY = "based:mail-unsent:";
const MODES = ["new", "reply", "replyAll", "forward"];
const text = (v: unknown): v is string => typeof v === "string";

/** Nur Entwürfe mit eigenem Text, ohne Dateien (ein `File` lässt sich nicht ablegen). */
export function packUnsent(drafts: Readonly<Record<string, MailDraft>>, hasText: (d: MailDraft) => boolean): string {
  const out: Record<string, MailDraft> = {};
  for (const [key, d] of Object.entries(drafts)) {
    if (!hasText(d)) continue;
    const { files: _files, ...rest } = d;
    // Bestand der Text nur aus Anhängen, ist ohne sie nichts mehr aufzuheben.
    if (hasText(rest)) out[key] = rest;
  }
  return Object.keys(out).length ? JSON.stringify(out) : "";
}

/** Liest nur, was wie ein Entwurf aussieht und zu einem Konto dieses Servers gehört. */
export function unpackUnsent(raw: string | null | undefined, accountIds: readonly string[]): Record<string, MailDraft> {
  if (!raw) return {};
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return {}; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out: Record<string, MailDraft> = {};
  for (const [key, v] of Object.entries(data as Record<string, unknown>)) {
    const d = v as Partial<MailDraft> | null;
    if (!d || typeof d !== "object" || !text(d.mode) || !MODES.includes(d.mode)) continue;
    if (!text(d.accountId) || !accountIds.includes(d.accountId)) continue;
    if (!text(d.to) || !text(d.cc) || !text(d.bcc) || !text(d.subject) || !text(d.text) || !text(d.initial)) continue;
    const { files: _files, ...rest } = d as MailDraft;
    out[key] = { ...rest, showCc: !!d.showCc };
  }
  return out;
}

export function unsentShelf(scope: string | undefined) {
  const key = KEY + scope;
  const enabled = () => !!scope && !isGuest();
  return {
    read(accountIds: readonly string[]): Record<string, MailDraft> {
      try { return enabled() ? unpackUnsent(sessionStorage.getItem(key), accountIds) : {}; } catch { return {}; }
    },
    write(drafts: Readonly<Record<string, MailDraft>>, hasText: (d: MailDraft) => boolean) {
      try {
        if (!enabled()) return;
        const raw = packUnsent(drafts, hasText);
        if (raw) sessionStorage.setItem(key, raw); else sessionStorage.removeItem(key);
      } catch { /* Privater Modus oder volles Kontingent: das Schreibfeld selbst arbeitet weiter. */ }
    },
  };
}
