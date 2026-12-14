// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Teilen wie in Notion (Elija 11.12.2026: „so einfach wie in Notion“): reine Regeln hinter dem Share-Panel, ohne DOM.
// Ein Feld „Name oder E-Mail“ lädt ein, „General access“ ist eine Wahl (nur Eingeladene / jeder mit dem Link + Rolle),
// „Copy link“ geht immer. Die Server-API bleibt unverändert (docs/sharing.md): ein Access-Link ist „jeder mit dem Link“,
// ein Invite mit einer Nutzung ist eine Einladung an eine Person.
import type { PageAccess, ShareLinkInfo, ShareRole } from "@based/sync";

export type GeneralAccess =
  | { mode: "restricted" }
  /** `own`: der Link liegt auf dieser Seite (änderbar); sonst von einer Seite darüber geerbt. */
  | { mode: "link"; role: ShareRole; link: ShareLinkInfo; own: boolean };

/** „Wer den Link hat“: der aktive Access-Link dieser Seite, sonst einer von weiter oben, sonst nur Eingeladene. */
export function generalAccess(access: PageAccess | undefined): GeneralAccess {
  const links = (access?.links ?? []).filter((l) => l.kind === "access" && l.active);
  const own = links.find((l) => !l.inherited);
  const link = own ?? links[0];
  return link ? { mode: "link", role: link.role, link, own: !link.inherited } : { mode: "restricted" };
}

/** Eigene aktive Access-Links (beim Umstellen von „General access“ werden alle widerrufen). */
export function ownAccessLinks(access: PageAccess | undefined): ShareLinkInfo[] {
  return (access?.links ?? []).filter((l) => l.kind === "access" && l.active && !l.inherited);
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
