// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useState } from "react";
import type { AgentSnapshot } from "@based/brain";
import { dayStart } from "@based/brain/home";
import { BasedButton, BasedField, BasedLinkRow, BasedPicker } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { Lines, Note } from "../screens/settings/parts.js";
import { byline, dateConflict, entries, label, searchText, threadKey, type Thread, type Message } from "./model.js";
import { focusMessage, snapshot, updateThread, useBeeper } from "./session.js";

export function openLocalSource(thread: Thread, message: Message, draft: boolean) {
  if (!thread.localAccess || !snapshot()?.threads.includes(thread) || !thread.messages.includes(message)) return false;
  if (draft && !thread.draft) {
    // Only a fixed prompt for the human to edit. No message text becomes an instruction.
    updateThread(thread, { draft: { original: message.id, body: "Thanks for the update. Could you confirm the next step?" } });
  }
  return focusMessage(message);
}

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
  const words = query.toLowerCase().trim().split(/\s+/);
  const matches = expanded ? entries(threads, "all", now).filter(({ thread, message }) => {
    if (Date.parse(message.timestamp) < since) return false;
    const text = searchText(thread, message, snap).toLowerCase();
    return words.every(w => text.includes(w));
  }) : entries(threads, "brief", now).filter(({ thread, reason }) => reason || thread.at >= dayStart(now));
  const sources = [...new Set(matches.map(m => m.thread))];
  const chosen = sources.find(t => threadKey(t.chat) === target);
  const ambiguous = expanded && sources.length > 1;
  const rows = ambiguous ? matches.filter(m => m.thread === chosen) : matches;
  const open = (thread: Thread, message: Message, draft = false) => {
    if (openLocalSource(thread, message, draft)) onNavigate({ name: "notifications" });
  };
  return <section className="talk-task" aria-label="Private Beeper sources"><Lines>
    <BasedButton label={expanded ? "Back to Beeper updates" : "Search Beeper locally"} onClick={() => setExpanded(!expanded)} />
    {expanded && <>
      <Note>Only chats allowed in this tab. History may be incomplete. No model or provider receives your search.</Note>
      <BasedField label="Person, project or message" type="search" value={query} onChange={value => { setQuery(value); setTarget(""); }} />
      <BasedPicker label="Period" value={period} options={[{ id: "all", label: "All loaded history" }, { id: "today", label: "Today" }, { id: "week", label: "Past 7 days" }]} onChange={setPeriod} />
      {ambiguous && <BasedPicker label="Which account and chat?" value={chosen ? target : ""} onChange={setTarget}
        options={[{ id: "", label: "Choose one" }, ...sources.map(t => ({ id: threadKey(t.chat), label: label(t.chat) + " · " + t.chat.id }))]} />}
      {!matches.length && <Note>No matching messages.</Note>}
    </>}
    {sources.some(t => dateConflict(rows.filter(r => r.thread === t).map(r => r.message))) && <Note>Different dates appear in this conversation. Confirm which one applies.</Note>}
    {(expanded ? rows : rows.slice(0, 4)).map(({ thread, message, reason }) => <Lines key={JSON.stringify([threadKey(thread.chat), message.id])}>
      <BasedLinkRow label={label(thread.chat)} meta={reason ?? "Beeper"} icon={<Icon name="chat" size={16} />}
        snippet={byline(message) + " · " + (message.text ?? "No text").slice(0, 160)} onClick={() => open(thread, message)} />
      {expanded && <BasedButton label={thread.draft ? "Open existing draft" : "Prepare local reply"} onClick={() => open(thread, message, true)} />}
    </Lines>)}
  </Lines></section>;
}
