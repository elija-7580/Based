// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** So weit vorn steht ein Titel. Dahinter weiterzusuchen kostet bei kaputten großen Dateien Sekunden. */
const HEAD_CHARS = 20_000;

/** Der Anfang von HTML oder SVG ohne Kommentare, Skripte und Stile, um darin einen Titel zu suchen. In einem Durchgang:
 *  `<!--` in einem Skript beginnt keinen Kommentar, `<script>` in einem Kommentar kein Skript. `<!-->` und `<!--->` sind
 *  leere Kommentare, `<script/>` ist ein leeres Skript (SVG). Was nicht endet, reicht wie im Browser bis zum Schluss. */
export const visibleHtml = (html: string): string =>
  html.replace(/<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<(script|style)(?=[\s/>])(?:[^>]*\/>|[\s\S]*?(?:<\/\1\s*>|$))/gi, "").slice(0, HEAD_CHARS);
