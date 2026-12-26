// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Die Suche öffnen, von jeder Stelle der Telefon-Oberfläche aus. */
export const PHONE_SEARCH = "based:phone-search";
/** Das Blatt „Ask Based“ öffnen; `detail`: Kennung eines Auftrags, dessen Antwort es zeigen soll. */
export const PHONE_ASK = "based:phone-ask";
/** Eine Idee festhalten; `detail`: „voice“ nimmt auf oder beendet die Aufnahme, „text“ öffnet die Notiz. */
export const QUICK_NOTE = "based:phone-quick-note";

/** Zwischen Startseite und Agenda wechseln; `detail`: „pages“ oder „agenda“. */
export const PHONE_SECTION = "based:phone-section";

export const openPhoneAsk = (taskID?: string) => window.dispatchEvent(new CustomEvent(PHONE_ASK, { detail: taskID }));

/** Eine Frage zu einer Seite nennt sie am Ende als Link; im Titel steht nur die Frage. */
export const aboutPage = (text: string, title: string, link: string) => `${text}\n\nAbout: [${title.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim()}](${link})`;
export const questionOnly = (text: string) => text.replace(/\n\nAbout: \[[^\]]*\]\(based:[^)]*\)$/, "");
