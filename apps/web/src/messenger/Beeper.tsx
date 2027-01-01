// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { BasedButton, BasedField, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import type { SettingsSectionProps } from "../screens/settings/registry.js";
import { useNow } from "../home/hooks.js";
import { serverAccess } from "../mail/store.js";
import { beginRead, connect, disconnect, focusMessage, receive, removeThread, updateThread, useBeeper } from "./session.js";
import { Group, Lines, Note, Row } from "../screens/settings/parts.js";
import { byline, label, searchText, suggestions, participantKey, threadKey, type Account, type Chat, type Message, type Thread } from "./model.js";

interface Page { device: string; at: number; accounts: Account[]; chats: Chat[]; messages: Message[]; cursor: string | null }
const date = (value: string | number) => new Date(value).toLocaleString();
type LocalLinks = Partial<Pick<SettingsSectionProps, "state" | "navigate">>;
const Links = createContext<LocalLinks>({});
export function Beeper(props: LocalLinks) {
  const session = useBeeper();
  if (!session) return <BasedButton label="Disconnect" onClick={() => disconnect()} />;
  return <Links.Provider value={props}><Reader key={session.epoch} session={session} /></Links.Provider>;
}

function Reader({ session }: { session: NonNullable<ReturnType<typeof useBeeper>> }) {
  const { accounts, device, threads } = session;
  const [account, setAccount] = useState("");
  const [chats, setChats] = useState<Chat[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(session.problem ?? "");
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  async function load(input: object, accept: (page: Page) => void) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const request = beginRead(controller);
    setBusy(true);
    setProblem("");
    try {
      const server = await serverAccess();
      if (!server || !request.accepts(server)) {
        throw new Error("Check your Based connection and reopen Beeper.");
      }

      const response = await fetch(server.url.replace(/\/+$/, "") + "/beeper/v1/read", {
        method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
        headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      const page = await response.json().catch(() => null);
      if (!response.ok || !page?.device) throw new Error(response.status === 404
        ? "Set BASED_BEEPER_TOKEN_FILE on the Based host and restart Based."
        : response.status === 502 && typeof page?.error === "string" ? page.error : "Check your Based connection and sign in as the owner.");
      if (!request.accepts(server) || (device && device !== page.device)) throw new Error("The connection changed. Choose your chats again.");
      accept(page);
    } catch (e) {
      if (controller.signal.aborted) return;
      disconnect(e instanceof Error && !(e instanceof TypeError) ? e.message : "Could not reach Based. Check your connection.");
    } finally { request.finish(); pending.current = null; setBusy(false); }
  }
  const list = (accountID: string, before?: string) => {
    void load({ read: "chats", accountID, userID: accounts.find(a => a.accountID === accountID)?.user.id, cursor: before }, page => {
      setAccount(accountID);
      setCursor(page.cursor);
      setChats([...new Map([...(before ? chats : []), ...page.chats].map(c => [threadKey(c), c])).values()]);
    });
  };
  const read = (chat: Chat, before?: string) => {
    void load({ read: "messages", userID: accounts.find(a => a.accountID === chat.accountID)?.user.id, accountID: chat.accountID, chatID: chat.id, cursor: before }, page => {
      const network = chat.network ?? accounts.find(a => a.accountID === chat.accountID)?.network;
      receive({ ...chat, network }, page, !!before);
    });
  };
  return <Lines gap={3}>
    <Row label={device || "Beeper"} hint="Read only · No agent access. Chosen chats appear in Inbox, search and Home in this tab. Disconnect, reload or a failed read clears messages and drafts.">
      {device || busy ? <BasedButton label="Disconnect" onClick={() => disconnect()} /> :
        <BasedButton label="Find accounts" onClick={() => void load({ read: "accounts" }, page => connect(page.device, page.accounts))} />}
    </Row>
    {!device && <Note>Use a read-only token on Beeper Desktop. Beeper Server sessions also allow writes. Based only reads.</Note>}
    {busy && <p role="status" className="t-desc">Reading Beeper…</p>}
    {problem && <p role="alert" className="t-desc">{problem}</p>}
    {device && !accounts.length && <Note>No accounts found. Sign in to Beeper on {device}.</Note>}
    {accounts.length > 0 && <Group>{accounts.map(a => <Row key={a.accountID} label={[a.network, a.user.fullName || a.user.username, a.accountID].filter(Boolean).join(" · ")} hint={a.status}>
      <BasedButton label={a.accountID === account ? "Refresh chats" : "Choose chats"} disabled={busy} onClick={() => list(a.accountID)} />
    </Row>)}</Group>}
    {account && !chats.length && <Note>No chats available for {account}.</Note>}
    {chats.length > 0 && <BasedPicker label={"Import chat · " + account} value="" disabled={busy} options={[{ id: "", label: "Choose a chat" }, ...chats.map(c => ({ id: c.id, label: c.title + " · " + c.id }))]}
      onChange={id => { const chat = chats.find(c => c.id === id); if (chat) read(chat); }} />}
    {cursor && <BasedButton label="Load more chats" disabled={busy} onClick={() => list(account, cursor)} />}
    {threads.length > 0 && <Messages threads={threads} read={read} busy={busy} remove={removeThread} />}
  </Lines>;
}

function Messages({ threads, read, busy, remove }: { threads: Thread[]; read: (chat: Chat, cursor?: string) => void; busy: boolean; remove: (key: string) => void }) {
  const target = useBeeper()?.target;
  const [query, setQuery] = useState("");
  const [view, setView] = useState("all");
  const [filter, setFilter] = useState("");
  const sources = new Map(threads.map(({ chat }) => [chat.accountID, [chat.network, chat.accountID].filter(Boolean).join(" · ")]));
  const active = sources.has(filter) ? filter : "";
  return <Lines gap={3}>
    {target && <BasedButton label="Show all messages" onClick={() => focusMessage()} />}
    {!target && <><BasedSwitcher label="Messages" value={view} items={[{ id: "all", label: "All" }, { id: "open", label: "For you" }, { id: "changes", label: "New since refresh" }]} onChange={setView} />
    {sources.size > 1 && <BasedPicker label="Account" value={active} onChange={setFilter}
      options={[{ id: "", label: "All accounts" }, ...Array.from(sources, ([id, name]) => ({ id, label: name }))]} />}
    <BasedField label="Search imported messages" type="search" value={query} onChange={setQuery} /></>}
    {threads.filter(t => !target || t.messages.includes(target)).map(thread => <div key={threadKey(thread.chat)} hidden={!target && !!active && thread.chat.accountID !== active}><Conversation thread={thread} query={query.trim().toLowerCase()} view={view} busy={busy} read={read} remove={() => remove(threadKey(thread.chat))} /></div>)}
  </Lines>;
}

function Conversation({ thread, query, view, busy, read, remove }: { thread: Thread; query: string; view: string; busy: boolean; read: (chat: Chat, cursor?: string) => void; remove: () => void }) {
  const { chat, messages, at, cursor, changes } = thread;
  const target = useBeeper()?.target;
  const links = useContext(Links);
  const draft = thread.draft;
  const [editing, edit] = useState<string>();
  const decide = (id: string, until: number) => updateThread(thread, { decisions: new Map(thread.decisions).set(id, until) });
  const [person, setPerson] = useState("");
  const participants = new Map(messages.filter(m => !m.isSender).map(m => [participantKey(chat, m), [m.senderName, m.senderID].filter(Boolean).join(" · ")]));
  const selected = participants.has(person) ? person : "";
  const now = useNow(30_000);
  const open = new Map(suggestions(thread, now).map(s => [s.message.id, s.reason]));
  const rows = messages.filter(m => target ? m === target : (!selected || selected === participantKey(chat, m)) && (view === "all" || (view === "open" ? open.has(m.id) : changes.includes(m.id))) &&
    searchText(thread, m, links.state?.agents).toLowerCase().includes(query));
  return <Lines>
    <Row label={label(chat)} hint={<>{date(at)} · {cursor ? "Partial history" : "Available history only"} · {chat.id}{chat.unreadCount !== undefined && <> · {chat.unreadCount} unread in Beeper at discovery</>}</>}>
      <BasedButton label="Refresh" disabled={busy} onClick={() => read(chat)} />
      <BasedButton label="Remove" variant="ghost" disabled={busy} onClick={remove} />
    </Row>
    {!target && participants.size > 1 && <BasedPicker label="Sender" value={selected} onChange={setPerson}
      options={[{ id: "", label: "Everyone" }, ...Array.from(participants, ([id, name]) => ({ id, label: name }))]} />}
    {rows.length ? <Group>{rows.map(m => <Row key={m.id} label={byline(m)}
      hint={<span data-selectable="">{m.text || "No text"}</span>}>
      {open.has(m.id) && <>
        <BasedButton label={open.get(m.id) + " · Dismiss"} variant="ghost" onClick={() => decide(m.id, Infinity)} />
        <BasedButton label="Snooze for 1 hour" variant="ghost" onClick={() => decide(m.id, Date.now() + 3600000)} />
      </>}
      {(thread.decisions?.get(m.id) ?? 0) > now && <BasedButton label="Restore" onClick={() => decide(m.id, 0)} />}
      <BasedButton label={editing === m.id ? "Close details" : "Details"} variant="ghost" onClick={() => edit(editing === m.id ? undefined : m.id)} />
      {editing === m.id && <Details thread={thread} message={m} />}
    </Row>)}</Group> : <Note>No matching messages.</Note>}
    {cursor && <>
      <Note>Refresh returns to the latest page. Load older messages again to search them.</Note>
      <BasedButton label="Load older messages" disabled={busy} onClick={() => read(chat, cursor)} />
    </>}
    {draft === undefined ? <BasedButton label="Draft a reply" onClick={() => updateThread(thread, { draft: { body: "", original: target?.id } })} /> : <>
      {draft.original && <Note>Reply to {byline(messages.find(m => m.id === draft.original)!)}</Note>}
      <BasedTextArea label={"Local draft · " + label(chat)} rows={3} value={draft.body} onChange={body => updateThread(thread, { draft: { ...draft, body } })} />
      <BasedButton label="Discard draft" variant="ghost" onClick={() => updateThread(thread, { draft: undefined })} />
    </>}
  </Lines>;
}

function Details({ thread, message }: { thread: Thread; message: Message }) {
  const { state, navigate } = useContext(Links);
  const notes = thread.notes?.get(message.id);
  const tasks = state?.agents?.tasks ?? [];
  const projects = state?.agents?.projects ?? [];
  const task = tasks.find(t => t.id === notes?.task);
  const project = projects.find(p => p.id === notes?.project);
  const set = (field: "task" | "project" | "person" | "company", value: string) =>
    updateThread(thread, { notes: new Map(thread.notes).set(message.id, { ...notes, [field]: value }) });
  return <Lines>
    <Note>Private labels for this message only · {message.senderID}</Note>
    {(["person", "company"] as const).map(field =>
      <BasedField key={field} label={"Local " + field} value={notes?.[field] ?? ""} onChange={value => set(field, value)} />)}
    {!!projects.length && <BasedPicker label="Project" value={project?.id ?? ""} options={[{ id: "", label: "None" },
      ...projects.map(p => ({ id: p.id, label: p.name + " · " + p.id }))]} onChange={id => set("project", id)} />}
    {project && navigate && <BasedButton label="Open project" onClick={() => navigate({ name: "project", id: project.id })} />}
    {!!tasks.length && <BasedPicker label="Existing task" value={task?.id ?? ""} options={[{ id: "", label: "None" },
      ...tasks.map(t => ({ id: t.id, label: t.title + " · " + t.data.state + " · " + t.id }))]} onChange={id => set("task", id)} />}
    {task && navigate && <BasedButton label="Open task" onClick={() =>
      navigate({ name: "tasks", request: task.id })} />}
    {notes && <BasedButton label="Remove labels" onClick={() => {
      const remaining = new Map(thread.notes);
      remaining.delete(message.id);
      updateThread(thread, { notes: remaining });
    }} />}
    {!thread.draft && <BasedButton label="Reply to this message" onClick={() => updateThread(thread, { draft: { body: "", original: message.id } })} />}
  </Lines>;
}
