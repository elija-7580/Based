// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeichen eines Anhangs nach seiner Art (Astra, 26.12.2026, Befund 82: Bild, Tabelle und PDF trugen dieselbe Büroklammer).
import type { IconName } from "../icons.js";

const BY_ENDING: readonly [IconName, RegExp][] = [
  ["image", /\.(png|jpe?g|gif|webp|avif|heic|heif|svg|bmp|tiff?)$/i],
  ["database", /\.(csv|tsv|xlsx?|xlsm|numbers|ods)$/i],
  ["calendar", /\.(ics|vcs)$/i],
  ["speaker", /\.(mp3|m4a|wav|aac|flac|ogg|opus)$/i],
  ["archive", /\.(zip|gz|tgz|tar|7z|rar)$/i],
  ["page", /\.(pdf|docx?|odt|pages|rtf|txt|md)$/i],
];
const BY_MIME: readonly [IconName, RegExp][] = [
  ["image", /^image\//], ["database", /csv|spreadsheet|ms-excel/], ["calendar", /^text\/calendar/], ["speaker", /^audio\//],
  ["archive", /zip|x-tar|x-7z/], ["page", /pdf|word|opendocument\.text|^text\/(plain|markdown|rtf)/],
];

/** Die Endung zählt zuerst: viele Mailprogramme schicken alles als `application/octet-stream`. Unbekanntes behält die Büroklammer. */
export function fileIcon(name: string, mime = ""): IconName {
  return (BY_ENDING.find(([, r]) => r.test(name.trim())) ?? BY_MIME.find(([, r]) => r.test(mime.toLowerCase())))?.[0] ?? "attach";
}
