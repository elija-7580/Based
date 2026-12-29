// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Teilen wie in Notion (Elija 11.12.2026: „so einfach wie in Notion“): reine Regeln hinter dem Share-Panel, ohne DOM.
// Ein Feld „Name oder E-Mail“ lädt ein, „General access“ ist eine Wahl (nur Eingeladene / jeder mit dem Link + Rolle),
// „Copy link“ geht immer. Die Server-API bleibt unverändert (docs/sharing.md): ein Access-Link ist „jeder mit dem Link“,
// ein Invite mit einer Nutzung ist eine Einladung an eine Person.
import { ShareAPIError, type PageAccess, type ShareLinkInfo, type ShareRole } from "@based/sync";

export type GeneralAccess =
  | { mode: "restricted" }
  /** `own`: der Link liegt auf dieser Seite (änderbar); sonst von einer Seite darüber geerbt. */
  | { mode: "link"; role: ShareRole; link: ShareLinkInfo; own: boolean };

const WIDTH: Record<ShareRole, number> = { view: 0, comment: 1, edit: 2, full: 3 };

/**
 * „Wer den Link hat“: der aktive Access-Link dieser Seite, sonst einer von weiter oben, sonst nur Eingeladene. Haben
 * mehrere eigene Links verschiedene Rollen, zählt die weiteste: das Panel zeigt nie weniger, als jemand wirklich darf.
 */
export function generalAccess(access: PageAccess | undefined): GeneralAccess {
  const links = (access?.links ?? []).filter((l) => l.kind === "access" && l.active);
  const own = links.filter((l) => !l.inherited).reduce<ShareLinkInfo | undefined>((a, l) => (a && WIDTH[a.role] >= WIDTH[l.role] ? a : l), undefined);
  const link = own ?? links[0];
  return link ? { mode: "link", role: link.role, link, own: !link.inherited } : { mode: "restricted" };
}

/** Eigene aktive Access-Links (beim Umstellen von „General access“ werden alle widerrufen). */
export function ownAccessLinks(access: PageAccess | undefined): ShareLinkInfo[] {
  return (access?.links ?? []).filter((l) => l.kind === "access" && l.active && !l.inherited);
}

/** Nach „Only people invited“: die eigenen Links sind weg. Was die Seite sonst noch öffnet, steht dabei, statt dass „nur Eingeladene“ nicht stimmt. */
export function stillOpen(access: PageAccess): string {
  const links = access.links.filter((l) => l.active), live = links.some((l) => l.kind === "publish"), above = links.some((l) => l.kind === "access" && l.inherited);
  if (!live && !above) return "Only invited people can open this page now. Old links stop working.";
  return `Old links stop working. ${live ? "The page is still published on the web" : ""}${live && above ? ", and a" : above ? "A" : ""}${above ? " link from a page above still opens it" : ""}.`;
}

/** Offene Einladungen (eigene, aktive Invite-Links) – erscheinen in der Liste unter den Personen. */
export function pendingInvites(access: PageAccess | undefined): ShareLinkInfo[] {
  return (access?.links ?? []).filter((l) => l.kind === "invite" && l.active);
}

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

export function looksLikeEmail(s: string): boolean {
  return EMAIL.test(s.trim());
}

/** Mail an die eingeladene Person – öffnet das eigene Mailprogramm, Based verschickt selbst nichts. */
export function inviteMailto(email: string, pageTitle: string, url: string, from?: string): string {
  const title = pageTitle.trim() || "Untitled";
  const subject = `${from ? `${from} shared` : "Shared with you:"} “${title}”`;
  const body = [`You're invited to “${title}” in Based.`, "", `Open this link to join: ${url}`, "", "The link works once and is just for you."].join("\n");
  return `mailto:${encodeURIComponent(email.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/**
 * Server nur im Tailscale-Netz (MagicDNS `*.ts.net` oder eine Adresse aus 100.64.0.0/10): Links öffnen nur Geräte im
 * eigenen Tailnet. Das Panel sagt es, statt dass Empfänger an einer toten Adresse landen.
 */
export function isTailnetURL(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host.endsWith(".ts.net")) return true;
  const m = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  return m !== null && Number(m[1]) >= 64 && Number(m[1]) <= 127;
}

/** Nur auf diesem Rechner erreichbar (localhost, 127.x, ::1). */
export function isLocalURL(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "localhost" || host === "[::1]" || host === "::1" || /^127\./.test(host);
  } catch {
    return false;
  }
}

/** Name des Geheimnisses im verschlüsselten Tresor des Geräts (shell/secrets.ts): der Server kennt nur den Hash. */
export const linkSecretName = (linkID: string): string => `share.link.${linkID}`;

/** Only build invitation URLs from a valid server base. */
export function shareHost(base?: string): string | undefined {
  if (!base) return;
  try {
    const url = new URL(base);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && !url.search && !url.hash) return url.host;
  } catch { /* An incomplete server address can be corrected in Settings. */ }
  return undefined;
}

/**
 * Rolle eines Links an Ort und Stelle ändern (POST /share/v1/links/<id>/role): der Link bleibt derselbe, wer ihn schon
 * hat, bekommt die neue Rolle. `false`: der Server kennt den Weg noch nicht (älter) oder den Link nicht mehr – dann
 * ersetzt das Panel den Link wie früher. Andere Fehler kommen als `ShareAPIError` (Meldung über `shareErrorMessage`).
 */
export async function changeLinkRole(server: { url: string; token: string }, linkID: string, role: ShareRole, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<boolean> {
  const res = await fetcher(`${server.url.replace(/\/+$/, "")}/share/v1/links/${encodeURIComponent(linkID)}/role`, {
    method: "POST",
    headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ role }),
  });
  if (res.ok) return true;
  if (res.status === 404 || res.status === 405) return false;
  const data = (await res.json().catch(() => undefined)) as { error?: string } | undefined;
  throw new ShareAPIError(res.status, data?.error ?? "");
}

/**
 * Hinweis im Panel, wenn der Server die Adresse seiner Web-App nicht kennt (`guestApp: false` in /share/v1/me): Links
 * öffnen dann nur die Leseansicht, Eingeladene können die Seite nicht in Based öffnen. `undefined` (älterer Server,
 * noch nicht geladen) sagt nichts.
 */
export function guestAppHint(guestApp: boolean | undefined): string | undefined {
  return guestApp === false
    ? "People you share with can only read this page in their browser. To let them comment and edit, set the address of your Based web app on the server (BASED_WEB_URL)."
    : undefined;
}

export interface ShareMember { login: string; name: string; shareUser: string }

/** Mitglieder am Server, die diese Seite noch nicht erreichen, passend zum Getippten (Name oder Adresse), nach Namen. */
export function membersToAdd(members: readonly { login: string; name: string; shareUser?: string }[], access: PageAccess | undefined, typed: string): ShareMember[] {
  const has = new Set((access?.people ?? []).map((p) => p.userID)), q = typed.trim().toLowerCase();
  return members.filter((m): m is ShareMember => !!m.shareUser && !has.has(m.shareUser) && (!q || m.name.toLowerCase().includes(q) || m.login.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Wer die Adresse eines Mitglieds eintippt, meint dessen Konto: eine Einladung per Link machte daraus einen zweiten Zugang. */
export const memberByLogin = <T extends { login: string; shareUser?: string }>(members: readonly T[], typed: string): (T & { shareUser: string }) | undefined =>
  members.find((m): m is T & { shareUser: string } => !!m.shareUser && m.login.toLowerCase() === typed.trim().toLowerCase());
