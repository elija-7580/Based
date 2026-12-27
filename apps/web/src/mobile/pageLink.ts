// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Eine eingetippte Adresse, wie die iPhone-App sie öffnen kann: `example.org:8080/a` wird https, `ann@example.org` eine Mail. Sonst nichts. */
export function pageLink(raw: string): string | undefined {
  const text = raw.trim();
  if (!text || /\s/.test(text)) return undefined;
  if (/^(mailto|tel):./i.test(text)) return text;
  // Ein einzelnes „%“ ist keine Kennung, die sich öffnen lässt.
  if (/^based:\/\/./i.test(text)) try { decodeURIComponent(text); return text; } catch { return undefined; }
  const web = /^https?:\/\//i.test(text);
  // Hinter einem Namen und „:“ steht ein Port oder es ist ein Schema, das hier nichts öffnet.
  if (!web && /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(text)) return undefined;
  if (!web && /^[^/?#]+@[^/?#]+$/.test(text)) return "mailto:" + text;
  const whole = web ? text : "https://" + text;
  try { return new URL(whole).hostname ? whole : undefined; } catch { return undefined; }
}

/** Nur Adressen im Web: was ein Lesezeichen oder eine Einbettung zeigen kann. */
export const webLink = (raw: string): string | undefined => { const link = pageLink(raw); return link && /^https?:/i.test(link) ? link : undefined; };
