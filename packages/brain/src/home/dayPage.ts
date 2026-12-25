// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tagesseiten (25.12.2026, Bild von Elijá: 31 überfällige „Aufgaben“, fast alle hießen „@May 14, 2026“). Eine Zeile, deren
// Name nur aus einem Datum besteht, ist die Seite eines Tages (Journal, Daily Notes, aus Notion übernommen) und keine
// Aufgabe: ihr Datum sagt, wovon sie handelt, nicht bis wann sie fertig sein soll. Rein, ohne DOM; geschrieben wird nichts.

const MONTH = "jan(?:uary|uar)?|jän(?:ner)?|feb(?:ruary|ruar|er)?|mar(?:ch)?|märz?|apr(?:il)?|may|mai|june?|juni|july?|juli|aug(?:ust)?|sept?(?:ember)?|o[ck]t(?:ober)?|nov(?:ember)?|de[cz](?:ember)?";
const WEEKDAY = "mon(?:day|tag)?|tue(?:s|sday)?|di(?:enstag)?|wed(?:nesday)?|mi(?:ttwoch)?|thu(?:rs|rsday)?|do(?:nnerstag)?|fri(?:day)?|fr(?:eitag)?|sat(?:urday)?|sa(?:mstag)?|sun(?:day)?|so(?:nntag)?|mo";
const DAY = "\\d{1,2}(?:st|nd|rd|th|\\.)?";
const YEAR = "\\d{4}";
const TIME = "(?:,?\\s*(?:at|um)?\\s*\\d{1,2}:\\d{2}(?:\\s*[ap]m)?)?";
const ONE = "(?:(?:" + WEEKDAY + ")[.,]?\\s+)?(?:" + [
  `(?:${MONTH})\\.?\\s+${DAY}(?:,?\\s*${YEAR})?`, // May 14, 2026
  `${DAY}\\s*(?:${MONTH})\\.?(?:,?\\s*${YEAR})?`, // 14. Mai 2026
  `(?:${MONTH})\\.?,?\\s+${YEAR}`, // June 2026
  "\\d{4}-\\d{1,2}-\\d{1,2}", // 2026-05-14
  "\\d{1,2}[./]\\d{1,2}[./]\\d{4}", // 14.05.2026, 5/14/2026
].join("|") + ")" + TIME;
const DATE_ONLY = new RegExp(`^@?\\s*${ONE}(?:\\s*(?:→|–|-|to|bis)\\s*@?\\s*${ONE})?$`, "i");

/** Besteht der Name nur aus einem Datum („@May 14, 2026“, „Montag, 14. Mai“, „2026-05-14“, „June 2026“)? */
export const isDayTitle = (title: string): boolean => DATE_ONLY.test(title.replace(/\s+/g, " ").trim());
