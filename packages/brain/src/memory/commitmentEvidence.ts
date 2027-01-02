// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { parseTypedDate } from "@based/core";
import type { BriefingItem } from "../home/sourceState.js";
import { taskIDs, unclear } from "./commitmentScope.js";
import { containsForward } from "./quotes.js";

const automatic = /\b(out of office|auto(?:matic)?[ -]?(?:reply|response)|abwesenheits(?:notiz|meldung)|automatische antwort)\b/i;
const positive = /\b(?:confirmed|approved|agreed|works for me|sounds good|bestätigt|einverstanden|passt(?: für mich)?|zugesagt)\b/i;
const negative = /\b(?:not|no|never|cannot|can't|unconfirmed|nicht|kein\w*|nein|leider|vielleicht|maybe|if|falls|wenn)\b/i;
const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const wochentage = ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag"];

/** A single unquoted date is a candidate for a question, never a decision. A weekday
 * is relative to the message, not to the day a late sync happens to deliver it. */
function proposedDate(text: string, atMs: number) {
  const dates = text.toLowerCase().match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4}|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch)\b/g);
  const date = dates?.[0];
  if (!date || dates?.length !== 1 || negative.test(text)) return;
  const when = new Date(atMs);
  const idx = Math.max(weekdays.indexOf(date), wochentage.indexOf(date));
  if (idx === -1) return parseTypedDate(date, when)?.getTime();
  return new Date(when.getFullYear(), when.getMonth(), when.getDate() + (idx - when.getDay() + 7) % 7).getTime();
}

/** An incoming question, a quote or an acknowledgement by an agent is not evidence that the person replied.
 * Neither is a message which could belong to several people, projects or tasks. */
export function classifyMessage(item: BriefingItem): BriefingItem {
  const text = item.title + "\n" + (item.detail ?? "");
  if (item.quoted || containsForward(text)) return { ...item, quoted: true, reply: "ambiguous" };
  if (automatic.test(text) || item.reply === "auto") return { ...item, reply: "auto" };
  const body = item.detail?.trim() || item.title;
  const proposal = item.dueMs ?? proposedDate(body, item.atMs);
  const out: BriefingItem = proposal === undefined ? item : { ...item, dueMs: proposal };
  if (item.direction !== "in") return out;
  if (item.reply) return item.reply === "answer" && unclear(item) ? { ...out, reply: "ambiguous" } : out;
  const answer = positive.test(body) && !negative.test(body) && !body.includes("?") && !unclear(item);
  return { ...out, reply: answer ? "answer" : "ambiguous" };
}

/** Only explicitly linked messages can contribute. */
export const commitmentEvidence = (item: BriefingItem): BriefingItem =>
  taskIDs(item).length && item.reply !== "other" ? classifyMessage(item) : item;
