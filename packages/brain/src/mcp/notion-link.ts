// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Datei: die App prüft damit schon beim Start eingefügte Links (shell/objects.ts), ohne den Notion-Client zu laden.
import { notionIDInName } from "@based/core";

export function notionLink(raw: string) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password || u.port || !/(^|\.)notion\.(so|site|com)$/i.test(u.hostname)) return;
    return notionIDInName(u.pathname);
  } catch { return; }
}
