// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Message, Thread } from "./model.js";

// Reads named days and plain agreement out of messages. Everything here prefers "unclear" over a guess:
// a wrong "you confirmed" costs an appointment, a question too many costs a glance.

const DAYS = ["monday", "montag", "tuesday", "dienstag", "wednesday", "mittwoch", "thursday", "donnerstag", "friday", "freitag", "saturday", "samstag", "sunday", "sonntag"];
const DAY = new RegExp("\\b(" + DAYS.join("|") + "|\\d{4}-\\d{2}-\\d{2})\\b", "gi");
const CLAUSE = /[.,;:!?\n]|\b(?:sondern|aber|but|dafür)\b/i;
/** "instead of Friday", "statt Freitag": the day that no longer applies. */
const REPLACED = /\b(?:instead of|rather than|from|statt|anstatt|von)\s+(?:on\s+|am\s+)?$/i;
const NOT_THIS = /\b(?:not|nicht|kein(?:e[nmrs]?)?)\s+(?:on\s+|by\s+|before\s+|until\s+|am\s+|bis\s+|vor\s+)?$/i;
const NEGATED = /\b(?:not|nicht|kein(?:e[nmrs]?)?|never|nie|cannot)\b|n['’]t\b/i;
/** Takes an earlier agreement back, even without naming a day. */
const TAKEN_BACK = new RegExp("\\b(?:doch nicht|(?:klappt|geht|passt|schaffe|kann|können)\\b[^.!?]*\\bnicht|nein|cannot|cancel\\w*|abgesagt|absage\\w*"
  + "|verschieb\\w*|verschoben|postpon\\w*|reschedul\\w*)\\b|\\b(?:can|won|doesn|isn)['’]t\\b", "i");

const words = (list: string): ReadonlySet<string> => new Set(list.split(" "));
const AGREEMENT = words("confirmed yes ja bestätigt bestätige passt agreed einverstanden");
/** All an answer may contain besides the day and the agreement itself. Any other word leaves it open. */
const POLITE = words("ok okay danke thanks thank you vielen dank super perfekt perfect gut good great fine gerne klar sure "
  + "das that mir uns me us für for ich i we wir es it is ist so dann then am on der den the works geht auch statt instead of");
/** A question that only asks whether the day suits. "Passt das?", "Können wir auf Montag verschieben?" */
const CONSENT = words("passt geht klappt ok okay einverstanden recht ordnung das dir ihnen euch so für dich in ist es auch am auf statt "
  + "können wir verschieben is that fine agreed does do you work works for can we move it to on instead of");
/** What may stand beside the sentence with the day without giving a yes a second meaning. */
const SMALL_TALK = words("hallo hi hey guten morgen tag abend leider sorry bitte please viele liebe beste grüße gruß danke thanks thank you "
  + "kurz kannst du can um bestätigen bestätigung confirm let me know gib mir bescheid");

export interface Day { key: string; word: string }
export interface Mention extends Day { dropped: boolean }

const wordsOf = (text: string): string[] => text.replace(DAY, " ").toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? [];

/** Every day a text names, and whether the text rules it out. */
export function mentions(text = ""): Mention[] {
  return text.split(CLAUSE).flatMap(clause => {
    const hits = [...clause.matchAll(DAY)].map(hit => ({ word: hit[0], before: clause.slice(0, hit.index) }));
    const aimed = hits.some(h => NOT_THIS.test(h.before));
    return hits.map(({ word, before }) => {
      const index = DAYS.indexOf(word.toLowerCase());
      return { key: index === -1 ? word : String(Math.floor(index / 2)), word,
        dropped: REPLACED.test(before) || (aimed ? NOT_THIS.test(before) : NEGATED.test(clause)) };
    });
  });
}

/** The days a text stands by, each once. */
export function stated(text?: string): Day[] {
  return [...new Map(mentions(text).filter(m => !m.dropped).map(({ key, word }) => [key, { key, word }])).values()];
}

/** Two different days, or one that another message rules out. */
export function dateConflict(messages: readonly Pick<Message, "text">[]): boolean {
  const all = messages.flatMap(m => mentions(m.text));
  const kept = new Set(all.filter(m => !m.dropped).map(m => m.key));
  return kept.size > 1 || messages.some(m => mentions(m.text).some(d => d.dropped && kept.has(d.key)));
}

/** A plain yes. A question, a condition or any further statement is none. */
function agrees(text = ""): boolean {
  const said = wordsOf(text);
  return !text.includes("?") && said.some(w => AGREEMENT.has(w)) && said.every(w => AGREEMENT.has(w) || POLITE.has(w));
}

/** Nothing but the date is up for an answer. "Montag statt Freitag. Hast du die Rechnung?" leaves a yes open. */
function onlyAboutDate(text = ""): boolean {
  const questions = text.match(/[^.,;:!?\n]+\?/g) ?? [];
  const rest = text.split(/[.!?\n]+/).filter(sentence => !mentions(sentence).length);
  return questions.every(q => wordsOf(q).every(w => CONSENT.has(w)))
    && rest.every(sentence => wordsOf(sentence).every(w => CONSENT.has(w) || SMALL_TALK.has(w)));
}

/** Whether a text stands by this one day and no other. */
function namesOnly(text: string | undefined, key: string): boolean {
  return mentions(text).every(m => m.dropped ? m.key !== key : m.key === key);
}

/**
 * The message an own yes answers: the last one of the other side before it, if that names exactly one day and
 * asks nothing else. Only in a direct chat, because in a group nobody knows who was meant.
 */
export function answeredDate({ chat, messages }: Thread, reply: Message): Message | undefined {
  if (chat.type !== "single" || !reply.isSender || !agrees(reply.text)) return undefined;
  const earlier = messages.slice(messages.findIndex(m => m.id === reply.id) + 1);
  const index = earlier.findIndex(m => !m.isSender), asked = earlier[index];
  const days = stated(asked?.text);
  if (!asked || days.length !== 1 || !onlyAboutDate(asked.text) || !namesOnly(reply.text, days[0]!.key)) return undefined;
  // Something else the owner asked or dated in between may be what the yes is about.
  return earlier.slice(0, index).some(m => m.text?.includes("?") || mentions(m.text).length) ? undefined : asked;
}

/** The own yes to this day still stands: nothing after it names another day or takes it back. */
export function confirmsDay(thread: Thread, reply: Message, key: string, linked: boolean): boolean {
  const asked = answeredDate(thread, reply);
  const agreed = asked ? stated(asked.text)[0]?.key === key
    : linked && thread.chat.type === "single" && reply.isSender && agrees(reply.text) && stated(reply.text).length === 1 && namesOnly(reply.text, key);
  const later = thread.messages.slice(0, Math.max(0, thread.messages.findIndex(m => m.id === reply.id)));
  return agreed && later.every(m => namesOnly(m.text, key) && !TAKEN_BACK.test(m.text ?? ""));
}
