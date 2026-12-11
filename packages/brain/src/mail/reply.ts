// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: der Anfang einer Antwort oder Weiterleitung – Empfänger, Betreff und der zitierte Text. Die App füllt damit
// das Schreibfenster, die Werkzeuge `mail_draft` und `mail_send` hängen das Zitat unter den Text des Agenten.
import { formatAddress, prefixedSubject } from "./text.js";
import type { MailAddress, MailMessage } from "./types.js";

export type ReplyMode = "reply" | "replyAll" | "forward";

export interface ReplyDraft {
  to: MailAddress[];
  cc: MailAddress[];
  subject: string;
  /** Zwei leere Zeilen (Platz für die Antwort), dann die Zeile „On … wrote:“ und das Zitat bzw. der Weiterleitungsblock. */
  text: string;
  /** Kennung der Nachricht, auf die geantwortet wird (für `MailSendInput.replyTo`); bei „forward“ keine. */
  replyTo?: string;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const two = (n: number) => String(n).padStart(2, "0");

/** „Fri, 11 Dec 2026 at 12:30“ in der Zeit des Geräts (fest englisch, unabhängig von der Sprache des Systems). */
export function mailDateLabel(ms: number, joiner = " at "): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "unknown date";
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}${joiner}${two(d.getHours())}:${two(d.getMinutes())}`;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Ohne `skip`-Adressen und ohne Doppelte (erste Nennung gewinnt). */
function distinct(list: readonly MailAddress[], skip: readonly string[]): MailAddress[] {
  const seen = new Set(skip.map((s) => s.trim().toLowerCase()));
  const out: MailAddress[] = [];
  for (const a of list) {
    const key = a.address.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

/** Jede Zeile mit „> “ davor; schon Zitiertes rückt eine Ebene tiefer („>> …“). */
export function quoteText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\s+$/, "").split("\n").map((l) => (l.startsWith(">") ? `>${l}` : l ? `> ${l}` : ">")).join("\n");
}

/**
 * Antwort, Antwort an alle oder Weiterleitung zu einer Nachricht. `self` ist die Adresse des eigenen Kontos: sie
 * steht nie unter den Empfängern, und auf eine eigene (gesendete) Mail geht die Antwort an deren Empfänger.
 */
export function replyDraft(message: MailMessage, mode: ReplyMode, self: string): ReplyDraft {
  const body = message.text.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  if (mode === "forward") {
    const head = [
      "---------- Forwarded message ----------",
      `From: ${formatAddress(message.from)}`,
      `Date: ${mailDateLabel(message.date)}`,
      `Subject: ${message.subject}`,
      `To: ${message.to.map(formatAddress).join(", ")}`,
      ...(message.cc.length ? [`Cc: ${message.cc.map(formatAddress).join(", ")}`] : []),
    ];
    return { to: [], cc: [], subject: prefixedSubject(message.subject, "forward"), text: `\n\n${head.join("\n")}\n\n${body}\n` };
  }
  const own = same(message.from.address, self);
  // Reply-To gewinnt (Listen, Ticket-Systeme); auf eine eigene Mail antwortet man denen, an die sie ging.
  const direct = message.replyTo.length ? message.replyTo : own ? message.to : [message.from];
  let to = distinct(direct, [self]);
  // Mail an sich selbst: dann bleibt die eigene Adresse der Empfänger.
  if (!to.length) to = distinct(direct, []);
  let cc: MailAddress[] = [];
  if (mode === "replyAll") {
    const taken = to.map((a) => a.address);
    const others = distinct(own ? [] : message.to, [self, ...taken]);
    to = [...to, ...others];
    cc = distinct(message.cc, [self, ...to.map((a) => a.address)]);
  }
  const text = `\n\nOn ${mailDateLabel(message.date)}, ${formatAddress(message.from)} wrote:\n${quoteText(body)}\n`;
  return { to, cc, subject: prefixedSubject(message.subject, "reply"), text, replyTo: message.id };
}
