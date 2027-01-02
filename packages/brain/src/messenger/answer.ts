// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { dateConflict, stated } from "./dates.js";
import { threadKey, type Entry, type Thread } from "./model.js";

// A local search answers with what was really written: every fact is one message that can be opened.
// Nothing is summarised, guessed or sent to a model.

const FACTS = 6;
/** Words of a question that say nothing about what to look for. */
const FILLER: ReadonlySet<string> = new Set(("wann was wer wie wo warum welche welcher welches hat haben hatte ist sind war wird kommt soll sollte muss "
  + "ich du er sie es wir ihr mir mich uns der die das den dem ein eine einen und oder mit von zu zum zur im in am an auf für über bis "
  + "when what who how where why which has have had is are was will does did do should must i you he she it we they me us the a an and or with "
  + "from to in on at for about until").split(" "));

/** What to look for. A question works too: "Wann kommt die Lieferung?" looks for "lieferung". */
export function queryWords(query: string): string[] {
  const all = query.toLowerCase().split(/\s+/).map(w => w.replace(/^[^\p{L}\p{N}@+#]+|[^\p{L}\p{N}]+$/gu, "")).filter(Boolean);
  const telling = all.filter(w => !FILLER.has(w));
  return telling.length ? telling : all;
}

/** One message and why it answers: "Latest", an open reason, "Names Montag". */
export interface Fact extends Entry { says: string[] }
export interface LocalAnswer {
  facts: Fact[];
  /** The messages name different dates, or one rules out what another says. */
  conflict: boolean;
  /** Older messages exist that are not here, so something may be missing. */
  incomplete: boolean;
}

/** True when older messages are known to exist but are not held here. */
export const hasGap = (thread: Pick<Thread, "cursor" | "trimmed">): boolean => !!thread.cursor || !!thread.trimmed;

/** The newest statement, what is still open and the last message about each day, newest first. */
export function localAnswer(matches: readonly Entry[]): LocalAnswer {
  const written = matches.filter(m => m.message.text?.trim())
    .sort((a, b) => Date.parse(b.message.timestamp) - Date.parse(a.message.timestamp));
  const named = new Set<string>();
  const facts = written.flatMap((entry, index): Fact[] => {
    const days = stated(entry.message.text).filter(d => !named.has(d.key));
    for (const day of days) named.add(day.key);
    const says = [...index === 0 ? ["Latest"] : [], ...entry.reason ? [entry.reason] : [], ...days.map(d => "Names " + d.word)];
    return says.length ? [{ ...entry, says }] : [];
  });
  const threads = [...new Map(matches.map(m => [threadKey(m.thread.chat), m.thread])).values()];
  return { facts: facts.slice(0, FACTS), conflict: dateConflict(written.map(m => m.message)), incomplete: threads.some(hasGap) };
}
