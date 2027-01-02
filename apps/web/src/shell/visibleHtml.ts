// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** HTML ohne Kommentare, Skripte und Stile, um darin einen Titel zu suchen. In einem Durchgang: `<!--` in einem Skript
 *  beginnt keinen Kommentar, `<script>` in einem Kommentar kein Skript. `<!-->` und `<!--->` sind leere Kommentare. */
export const visibleHtml = (html: string): string =>
  html.replace(/<!--(?:-?>|[\s\S]*?--!?>)|<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "");
