// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: welcher IMAP-Ordner ist Posteingang, Gesendet, Entwürfe, Archiv, Papierkorb, Spam? Zuerst zählt, was der
// Server selbst sagt (Special-Use, RFC 6154), sonst der Name – englisch, deutsch und die Namen von Gmail.
import type { MailFolderRole } from "@based/brain/mail";
import type { RemoteFolder } from "./transport.js";

const SPECIAL_USE: Readonly<Record<string, MailFolderRole>> = {
  "\\inbox": "inbox", "\\sent": "sent", "\\drafts": "drafts", "\\archive": "archive", "\\all": "archive", "\\trash": "trash", "\\junk": "junk",
};

// Verglichen wird der letzte Abschnitt des Pfads, klein, ohne Leerraum am Rand.
const NAMES: Readonly<Record<Exclude<MailFolderRole, "inbox" | "other">, readonly string[]>> = {
  sent: ["sent", "sent mail", "sent items", "sent messages", "gesendet", "gesendete elemente", "gesendete objekte", "gesendete nachrichten", "gesendete e-mails"],
  drafts: ["drafts", "draft", "entwürfe", "entwurf"],
  archive: ["archive", "archives", "archiv", "all mail", "alle nachrichten", "alle e-mails"],
  trash: ["trash", "deleted", "deleted items", "deleted messages", "bin", "papierkorb", "gelöscht", "gelöschte elemente", "gelöschte objekte", "gelöschte nachrichten"],
  junk: ["junk", "spam", "junk e-mail", "junk email", "junk-e-mail", "bulk mail", "spamverdacht", "unerwünscht", "unerwünschte werbung"],
};

export const ROLE_NAMES: Readonly<Record<MailFolderRole, string>> = { inbox: "Inbox", sent: "Sent", drafts: "Drafts", archive: "Archive", trash: "Trash", junk: "Junk", other: "" };

/** Rolle eines einzelnen Ordners, ohne die anderen zu kennen. */
export function folderRole(folder: Pick<RemoteFolder, "path" | "name" | "specialUse">): MailFolderRole {
  if (folder.path.toUpperCase() === "INBOX") return "inbox";
  const special = folder.specialUse ? SPECIAL_USE[folder.specialUse.toLowerCase()] : undefined;
  if (special) return special;
  const name = folder.name.trim().toLowerCase();
  for (const [role, names] of Object.entries(NAMES) as [MailFolderRole, readonly string[]][]) if (names.includes(name)) return role;
  return "other";
}

/**
 * Rollen für alle Ordner eines Kontos: jede Rolle höchstens einmal. Der Server-Hinweis schlägt den Namen, und unter
 * gleichen gewinnt der kürzere Pfad („Archive“ vor „Projects/Archive“). Nicht wählbare Ordner (`\Noselect`) haben
 * nie eine Rolle.
 */
export function assignRoles(folders: readonly RemoteFolder[]): Map<string, MailFolderRole> {
  const out = new Map<string, MailFolderRole>();
  const taken = new Map<MailFolderRole, { path: string; strong: boolean }>();
  const selectable = (f: RemoteFolder) => !f.flags.some((x) => /^\\(noselect|nonexistent)$/i.test(x));
  const ordered = [...folders].sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path));
  for (const f of ordered) {
    const role = selectable(f) ? folderRole(f) : "other";
    if (role === "other") { out.set(f.path, "other"); continue; }
    // „\All“ (Gmail: Alle Nachrichten) ist nur dann das Archiv, wenn es kein „\Archive“ gibt.
    const strong = f.path.toUpperCase() === "INBOX" || (!!f.specialUse && f.specialUse.toLowerCase() !== "\\all" && !!SPECIAL_USE[f.specialUse.toLowerCase()]);
    const before = taken.get(role);
    if (!before) { taken.set(role, { path: f.path, strong }); out.set(f.path, role); }
    else if (strong && !before.strong) { out.set(before.path, "other"); taken.set(role, { path: f.path, strong }); out.set(f.path, role); }
    else out.set(f.path, "other");
  }
  return out;
}

/** Legt der Anbieter Gesendetes selbst im Ordner „Gesendet“ ab? (Gmail tut es; ein zweites Ablegen gäbe Doppelte.) */
export function providerStoresSent(imapHost: string, smtpHost: string, folderPaths: readonly string[]): boolean {
  const google = (h: string) => /(^|\.)(gmail|googlemail)\.com$/i.test(h.trim());
  return google(imapHost) || google(smtpHost) || folderPaths.some((p) => /^\[(Gmail|Google Mail)\]/i.test(p));
}
