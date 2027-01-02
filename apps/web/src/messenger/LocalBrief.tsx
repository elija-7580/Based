// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState } from "react";
import type { AgentSnapshot } from "@based/brain";
import { dayStart } from "@based/brain/home";
import { BasedButton, BasedField, BasedLinkRow, BasedPicker } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { Lines, Note } from "../screens/settings/parts.js";
import { Evidence } from "./Evidence.js";
import { briefLine, byline, dateConflict, entries, hasGap, label, localAnswer, queryWords, searchText, threadKey, type BriefRow, type Entry, type Thread, type Message } from "./model.js";
import { focusMessage, snapshot, updateThread, useBeeper } from "./session.js";
import { BRIEF_ROWS, todaysBrief } from "./today.js";

export function openLocalSource(thread: Thread, message: Message, draft: boolean) {
  if (!thread.localAccess || !snapshot()?.threads.includes(thread) || !thread.messages.includes(message)) return false;
  if (draft && !thread.draft) {
    // Only a fixed prompt for the human to edit. No message text becomes an instruction.
    updateThread(thread, { draft: { original: message.id, body: "Thanks for the update. Could you confirm the next step?" } });
  }
  return focusMessage(message);
}

const messageKey = ({ thread, message }: Entry) => JSON.stringify([threadKey(thread.chat), message.id]);
const excerpt = (message: Message) => byline(message) + " · " + (message.text ?? "No text").slice(0, 160);
const dateNote = (change: NonNullable<BriefRow["change"]>) => change.unclear
  ? "The messages do not settle on one date. Ask which one applies before you change the task."
  : "You have not confirmed the new date. Check it before you change the task.";

export function LocalBrief({ now, snap, onNavigate }: { now: number; snap: Pick<AgentSnapshot, "projects" | "tasks">; onNavigate: (route: Route) => void }) {
  const session = useBeeper();
  const threads = session?.threads.filter(t => t.localAccess) ?? [];
  if (!threads.length) return null;
  return <PrivateSearch key={session?.epoch} threads={threads} now={now} snap={snap} onNavigate={onNavigate} />;
}

function PrivateSearch({ threads, now, snap, onNavigate }: Parameters<typeof LocalBrief>[0] & { threads: Thread[] }) {
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [period, setPeriod] = useState("all");
  const since = period === "today" ? dayStart(now) : period === "week" ? now - 7 * 86400000 : -Infinity;
  const words = queryWords(query);
  const brief = expanded ? [] : todaysBrief(threads, now, snap.tasks);
  const matches = expanded ? entries(threads, "all", now, snap.tasks).filter(({ thread, message }) => {
    if (Date.parse(message.timestamp) < since) return false;
    const text = searchText(thread, message, snap).toLowerCase();
    return words.every(w => text.includes(w));
  }) : [];
  const sources = [...new Set(matches.map(m => m.thread))];
  const chosen = sources.find(t => threadKey(t.chat) === target);
  const ambiguous = expanded && sources.length > 1;
  const rows = ambiguous ? matches.filter(m => m.thread === chosen) : matches;
  const answer = words.length > 0 && rows.length > 1 ? localAnswer(rows) : undefined;
  // A moved date of a linked task already says so in its own line.
  const shown = expanded ? rows : brief.filter(r => !r.change).flatMap(r => r.evidence);
  const conflict = answer ? answer.conflict
    : [...new Set(shown.map(r => r.thread))].some(t => dateConflict(shown.filter(r => r.thread === t).map(r => r.message)));
  const partial = ambiguous ? chosen && [chosen] : threads;
  const open = (thread: Thread, message: Message, draft = false) => {
    if (openLocalSource(thread, message, draft)) onNavigate({ name: "notifications" });
  };
  return <section className="talk-task" aria-label="Private Beeper sources"><Lines>
    <BasedButton label={expanded ? "Back to Beeper updates" : "Search Beeper locally"} onClick={() => setExpanded(!expanded)} />
    {expanded && <>
      <Note>Searches only the chats you allowed here. Nothing goes to a model.</Note>
      <BasedField label="Person, project or message" type="search" value={query} onChange={value => { setQuery(value); setTarget(""); }} />
      <BasedPicker label="Period" value={period} options={[{ id: "all", label: "All loaded history" }, { id: "today", label: "Today" }, { id: "week", label: "Past 7 days" }]} onChange={setPeriod} />
      {ambiguous && <BasedPicker label="Which account and chat?" value={chosen ? target : ""} onChange={setTarget}
        options={[{ id: "", label: "Choose one" }, ...sources.map(t => ({ id: threadKey(t.chat), label: label(t.chat) + " · " + t.chat.id }))]} />}
      {!matches.length && <Note>No matching messages.</Note>}
      {partial?.some(hasGap) && <Note>Older messages are not loaded. Something may be missing here.</Note>}
    </>}
    {conflict && <Note>This conversation names different dates. Ask which one applies.</Note>}
    {answer && <Lines>
      <Note>What the {rows.length} messages say. Each line is one original message.</Note>
      {answer.facts.map(fact => <BasedLinkRow key={messageKey(fact)} label={fact.says.join(" · ")} meta={label(fact.thread.chat)}
        icon={<Icon name="chat" size={16} />} snippet={excerpt(fact.message)} onClick={() => open(fact.thread, fact.message)} />)}
      <Note>All matching messages</Note>
    </Lines>}
    {brief.slice(0, BRIEF_ROWS).map(row => <Lines key={row.key}>
      <BasedLinkRow label={label(row.thread.chat)} meta={row.reason ?? "Beeper"} icon={<Icon name="chat" size={16} />}
        snippet={briefLine(row)} onClick={() => open(row.thread, row.message)} />
      {row.change && !row.change.confirmed && <Note>{dateNote(row.change)}</Note>}
      <Evidence row={row} onOpen={entry => open(entry.thread, entry.message)} />
    </Lines>)}
    {brief.length > BRIEF_ROWS && <BasedLinkRow label={`${brief.length - BRIEF_ROWS} more from Beeper`} snippet="Open them in the inbox" onClick={() => onNavigate({ name: "notifications" })} />}
    {rows.map(({ thread, message, reason }) => <Lines key={messageKey({ thread, message })}>
      <BasedLinkRow label={label(thread.chat)} meta={reason ?? "Beeper"} icon={<Icon name="chat" size={16} />}
        snippet={excerpt(message)} onClick={() => open(thread, message)} />
      <BasedButton label={thread.draft ? "Open existing draft" : "Prepare local reply"} onClick={() => open(thread, message, true)} />
    </Lines>)}
  </Lines></section>;
}
