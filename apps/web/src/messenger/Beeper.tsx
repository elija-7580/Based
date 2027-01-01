// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useRef, useState } from "react";
import { BasedButton, BasedField, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { serverAccess } from "../mail/store.js";
import { syncConfig } from "../shell/storage.js";
import { Group, Lines, Note, Row } from "../screens/settings/parts.js";
import { followUp, importPage, participantKey, threadKey, type Account, type Chat, type Message, type Thread } from "./model.js";

interface Page { device: string; at: number; accounts: Account[]; chats: Chat[]; messages: Message[]; cursor: string | null }
const date = (value: string | number) => new Date(value).toLocaleString();
const label = (chat: Chat) => [chat.network, chat.accountID, chat.title].filter(Boolean).join(" · ");

export function Beeper() {
  const [epoch, reset] = useState(0);
  useEffect(() => syncConfig.subscribe(() => reset(n => n + 1)), []);
  return <Reader key={epoch} disconnect={() => reset(n => n + 1)} />;
}

function Reader({ disconnect }: { disconnect: () => void }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [device, setDevice] = useState("");
  const [account, setAccount] = useState("");
  const [chats, setChats] = useState<Chat[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const pending = useRef<AbortController | null>(null);
  const source = useRef<Awaited<ReturnType<typeof serverAccess>>>(undefined);
  useEffect(() => () => pending.current?.abort(), []);

  async function load(input: object, accept: (page: Page) => void) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setProblem("");
    try {
      const server = await serverAccess();
      if (!server || (source.current && (server.url !== source.current.url || server.token !== source.current.token))) {
        throw new Error("Check your Based connection and reopen Beeper.");
      }
      source.current = server;
      const response = await fetch(server.url.replace(/\/+$/, "") + "/beeper/v1/read", {
        method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
        headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      const page = await response.json().catch(() => null);
      if (!response.ok || !page?.device) throw new Error(response.status === 404
        ? "Set BASED_BEEPER_TOKEN_FILE on the Based host and restart Based."
        : response.status === 502 && typeof page?.error === "string" ? page.error : "Check your Based connection and sign in as the owner.");
      if (!controller.signal.aborted) { setDevice(page.device); accept(page); }
    } catch (e) {
      if (controller.signal.aborted) return;
      setThreads([]); setChats([]); setAccounts([]); setDevice(""); setAccount(""); setCursor(null);
      setProblem(e instanceof Error && !(e instanceof TypeError) ? e.message : "Could not reach Based. Check your connection.");
    } finally { pending.current = null; setBusy(false); }
  }
  const list = (accountID: string, before?: string) => {
    void load({ read: "chats", accountID, cursor: before }, page => {
      setAccount(accountID);
      setCursor(page.cursor);
      setChats([...new Map([...(before ? chats : []), ...page.chats].map(c => [threadKey(c), c])).values()]);
    });
  };
  const read = (chat: Chat, before?: string) => {
    const key = threadKey(chat);
    void load({ read: "messages", accountID: chat.accountID, chatID: chat.id, cursor: before }, page => {
      setThreads(current => [importPage(chat, page, current.find(t => threadKey(t.chat) === key), !!before), ...current.filter(t => threadKey(t.chat) !== key)]);
    });
  };
  return <Lines gap={3}>
    <Row label={device || "Beeper"} hint="Read only · No agent access. Temporary view. Leaving, disconnecting or a failed request clears messages and drafts.">
      {device || busy ? <BasedButton label="Disconnect" onClick={disconnect} /> :
        <BasedButton label="Find accounts" onClick={() => void load({ read: "accounts" }, page => setAccounts(page.accounts))} />}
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
    {threads.length > 0 && <Messages threads={threads} read={read} busy={busy} remove={key => setThreads(threads.filter(t => threadKey(t.chat) !== key))} />}
  </Lines>;
}

function Messages({ threads, read, busy, remove }: { threads: Thread[]; read: (chat: Chat, cursor?: string) => void; busy: boolean; remove: (key: string) => void }) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState("all");
  const [filter, setFilter] = useState("");
  const sources = new Map(threads.map(({ chat }) => [chat.accountID, [chat.network, chat.accountID].filter(Boolean).join(" · ")]));
  const active = sources.has(filter) ? filter : "";
  return <Lines gap={3}>
    <BasedSwitcher label="Messages" value={view} items={[{ id: "all", label: "All" }, { id: "open", label: "For you" }, { id: "changes", label: "New since refresh" }]} onChange={setView} />
    {sources.size > 1 && <BasedPicker label="Account" value={active} onChange={setFilter}
      options={[{ id: "", label: "All accounts" }, ...Array.from(sources, ([id, name]) => ({ id, label: name }))]} />}
    <BasedField label="Search imported messages" type="search" value={query} onChange={setQuery} />
    {threads.map(thread => <div key={threadKey(thread.chat)} hidden={!!active && thread.chat.accountID !== active}><Conversation thread={thread} query={query.trim().toLowerCase()} view={view} busy={busy} read={read} remove={() => remove(threadKey(thread.chat))} /></div>)}
  </Lines>;
}

function Conversation({ thread, query, view, busy, read, remove }: { thread: Thread; query: string; view: string; busy: boolean; read: (chat: Chat, cursor?: string) => void; remove: () => void }) {
  const { chat, messages, at, cursor, changes } = thread;
  const [draft, setDraft] = useState<string>();
  const [done, setDone] = useState<string>();
  const [person, setPerson] = useState("");
  const participants = new Map(messages.filter(m => !m.isSender).map(m => [participantKey(chat, m), [m.senderName, m.senderID].filter(Boolean).join(" · ")]));
  const selected = participants.has(person) ? person : "";
  const suggestion = followUp(thread);
  const rows = messages.filter(m => (!selected || selected === participantKey(chat, m)) && (view === "all" || (view === "open" ? suggestion?.message.id === m.id && done !== m.id : changes.includes(m.id))) &&
    [label(chat), m.senderID, m.senderName, m.text, m.timestamp].join(" ").toLowerCase().includes(query));
  return <Lines>
    <Row label={label(chat)} hint={<>{date(at)} · {cursor ? "Partial history" : "Available history only"} · {chat.id}</>}>
      <BasedButton label="Refresh" disabled={busy} onClick={() => read(chat)} />
      <BasedButton label="Remove" variant="ghost" disabled={busy} onClick={remove} />
    </Row>
    {participants.size > 1 && <BasedPicker label="Sender" value={selected} onChange={setPerson}
      options={[{ id: "", label: "Everyone" }, ...Array.from(participants, ([id, name]) => ({ id, label: name }))]} />}
    {rows.length ? <Group>{rows.map(m => <Row key={m.id} label={(m.isSender ? "You" : m.senderName || m.senderID) + " · " + date(m.timestamp)}
      hint={<span data-selectable="">{m.text || "No text"}</span>}>
      {suggestion?.message.id === m.id && done !== m.id && <BasedButton label={suggestion.reason + " · Dismiss"} variant="ghost" onClick={() => setDone(m.id)} />}
    </Row>)}</Group> : <Note>No matching messages.</Note>}
    {cursor && <>
      <Note>Refresh returns to the latest page. Load older messages again to search them.</Note>
      <BasedButton label="Load older messages" disabled={busy} onClick={() => read(chat, cursor)} />
    </>}
    {draft === undefined ? <BasedButton label="Draft a reply" onClick={() => setDraft("")} /> : <>
      <BasedTextArea label={"Local draft · " + label(chat)} rows={3} value={draft} onChange={setDraft} />
      <BasedButton label="Discard draft" variant="ghost" onClick={() => setDraft(undefined)} />
    </>}
  </Lines>;
}
