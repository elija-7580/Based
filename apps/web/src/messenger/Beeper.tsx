// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { BasedButton, BasedConfirm, BasedField, BasedPicker, BasedSwitch, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import type { SettingsSectionProps } from "../screens/settings/registry.js";
import { useNow } from "../home/hooks.js";
import { serverAccess } from "../mail/store.js";
import { HostCopies } from "./HostCopies.js";
import { isGone } from "./host.js";
import { beginRead, pauseThread, refreshAccounts, refreshWindow, connect, disconnect, focusMessage, receive, removeThread, snapshot, updateThread, useBeeper, type Gap } from "./session.js";
import { holdChanges, keepChat, leaveHere, readKept, releaseChat, remembered, syncKept } from "./kept.js";
import { Group, Lines, Note, Row } from "../screens/settings/parts.js";
import { byline, dateConflict, DISMISSED, DRAFT_LIMIT, dueDay, hasGap, taskLink, participantMatches, refreshRange, label, searchText, suggestions, participantKey, threadKey, type Reason, type Account, type Chat, type Message, type Thread } from "./model.js";

interface Page { device: string; at: number; kept?: number; accounts: Account[]; chats: Chat[]; messages: Message[]; cursor: string | null }
const date = (value: string | number) => new Date(value).toLocaleString();
const READABLE = ["connected", "backfilling"];
const readable = (a: Account) => !a.status || READABLE.includes(a.status);
function accountState(a: Account): string | undefined {
  if (!a.status) return undefined;
  if (a.status === "connected") return "Connected";
  if (a.status === "backfilling") return "Connected · Beeper is still loading older messages";
  return `${a.status} · Reconnect this account in Beeper, then refresh accounts.`;
}
type LocalLinks = Partial<Pick<SettingsSectionProps, "state" | "navigate">>;
const Links = createContext<LocalLinks>({});
export function Beeper(props: LocalLinks) {
  const session = useBeeper();
  // How many chats the host keeps. It survives the reader, which starts anew with every connection.
  const [kept, setKept] = useState(0);
  if (!session) return <BasedButton label="Disconnect" onClick={() => disconnect()} />;
  return <Links.Provider value={props}><Lines gap={3}>
    <Reader key={session.epoch} session={session} onKept={setKept} />
    <HostCopies kept={kept} onKept={setKept} />
  </Lines></Links.Provider>;
}

interface ThreadActions {
  read: (chat: Chat, cursor?: string) => void;
  keep: (thread: Thread, on: boolean) => void;
  remove: (chat: Chat, kept?: boolean) => void;
}
/** The chats to choose from belong to one account and the person who uses it. */
interface Listed { accountID: string; userID: string; chats: Chat[]; cursor: string | null }
const NOTHING: Listed = { accountID: "", userID: "", chats: [], cursor: null };

function Reader({ session, onKept }: { session: NonNullable<ReturnType<typeof useBeeper>>; onKept: (count: number) => void }) {
  const { accounts, device, threads } = session;
  const personOf = (accountID: string) => accounts.find(a => a.accountID === accountID)?.user.id;
  const [listed, setListed] = useState<Listed>();
  // The account left Beeper or someone else uses it now. Their chats are nothing to choose from.
  if (listed && personOf(listed.accountID) !== listed.userID) setListed(undefined);
  const { accountID: account, chats, cursor } = listed && personOf(listed.accountID) === listed.userID ? listed : NOTHING;
  const [removing, setRemoving] = useState<Chat>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(session.problem ?? "");
  const [leaving, setLeaving] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const keptHere = [...threads, ...session.gaps ?? []].filter(t => t.kept).length, kept = keptHere > 0;
  const shown = problem || session.problem;

  useEffect(() => () => pending.current?.abort(), []);

  async function load(input: object, accept: (page: Page) => void, source?: Chat, older = false) {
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

      const fetchPage = async (body: object): Promise<Page> => {
        if (!request.accepts(server)) throw new Error("The connection changed.");
        const response = await fetch(server.url.replace(/\/+$/, "") + "/beeper/v1/read", {
          method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
          headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
        const page = await response.json().catch(() => null);
        if (response.status === 503) throw new TypeError();
        if (!response.ok || !page?.device) throw new Error(response.status === 404
          ? "Set BASED_BEEPER_TOKEN_FILE on the Based host and restart Based."
          : response.status === 502 && typeof page?.error === "string" ? page.error : "Check your Based connection and sign in as the owner.");
        if (!request.accepts(server) || (snapshot()?.device && snapshot()?.device !== page.device)) throw new Error("The connection changed. Choose your chats again.");
        return page;
      };
      const previous = source && refreshWindow(source);
      const first = await fetchPage(input);
      const page = previous && !older ? await refreshRange(previous, first, cursor => fetchPage({ ...input, cursor })) : first;
      if (!request.accepts(server) || (previous && !refreshWindow(previous.chat))) return;
      accept(page);
    } catch (e) {
      if (controller.signal.aborted) return;
      if (source && e instanceof TypeError && refreshWindow(source)) {
        pauseThread(source);
        setProblem("Refresh interrupted. Check Based and Beeper on the host, then retry.");
        return;
      }
      holdChanges();
      disconnect(e instanceof Error && !(e instanceof TypeError) ? e.message : "Could not reach Based. Check your connection.");
      // Kept chats do not depend on this tab's reading. The host says whether they may still be shown.
      void syncKept();
    } finally { request.finish(); pending.current = null; setBusy(false); }
  }
  /** Changes at the host. It answers with the chat as it is now. */
  async function atHost(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      await action();
    } catch (e) {
      if (!isGone(e)) setProblem(e instanceof Error ? e.message : "Could not reach Based. Check your connection.");
    } finally { setBusy(false); }
  }
  const findAccounts = () => void load({ read: "accounts" }, page => {
    // Kept chats may have arrived since this was asked. They stay.
    holdChanges();
    if (snapshot()?.device) refreshAccounts(page.accounts); else connect(page.device, page.accounts);
    onKept(page.kept ?? 0);
    void syncKept();
  });
  const list = (accountID: string, before?: string) => {
    const userID = personOf(accountID);
    if (!userID) return;
    void load({ read: "chats", accountID, userID, cursor: before }, page => setListed({ accountID, userID, cursor: page.cursor,
      chats: [...new Map([...(before ? chats : []), ...page.chats].map(c => [threadKey(c), c])).values()] }));
  };
  const read = (chat: Chat, before?: string) => {
    if (threads.some(t => t.kept && threadKey(t.chat) === threadKey(chat))) return void atHost(() => readKept(chat, !!before));
    void load({ read: "messages", userID: personOf(chat.accountID), accountID: chat.accountID, chatID: chat.id, cursor: before }, page => {
      const network = chat.network ?? accounts.find(a => a.accountID === chat.accountID)?.network;
      receive({ ...chat, network }, page, !!before);
    }, chat, !!before);
  };
  const release = async (chat: Chat, remove: boolean) => {
    await releaseChat(chat, remove);
    // That was the last one.
    if (!remembered()) onKept(0);
  };
  const actions: ThreadActions = {
    read,
    keep: (thread, on) => void atHost(() => on ? keepChat(thread) : release(thread.chat, false)),
    remove: (chat, onHost) => onHost ? setRemoving(chat) : removeThread(threadKey(chat)),
  };
  return <Lines gap={3}>
    <Row label={device || "Beeper"} {...(device ? { hint: kept ? "Kept chats are stored on the Based host. Reloading clears all others." : "Disconnecting or reloading clears these messages and drafts." } : {})}>
      {device && <BasedButton label="Refresh accounts" variant="ghost" disabled={busy} onClick={findAccounts} />}
      {device || busy ? <BasedButton label="Disconnect" onClick={() => kept ? setLeaving(true) : disconnect()} /> :
        <BasedButton label="Find accounts" onClick={findAccounts} />}
      <BasedConfirm open={leaving} title="Disconnect Beeper on this device?" actionLabel="Disconnect" danger={false}
        description={"The kept chats stay on the Based host and on your other devices. Chats read only in this tab are cleared"
          + (session.unsaved?.size ? ", and so are the changes that are not saved yet." : ".") + " To delete the copies, use Copies on the Based host."}
        onClose={() => setLeaving(false)} onConfirm={() => { onKept(keptHere); leaveHere(); }} />
    </Row>
    <BasedConfirm open={!!removing} title={`Remove ${removing ? label(removing) : "this chat"}?`} actionLabel="Remove and delete copy" busy={busy}
      description="This deletes the copy on the Based host with your notes and draft, for all your devices. Nothing changes in Beeper."
      onClose={() => setRemoving(undefined)} onConfirm={() => atHost(async () => { if (removing) await release(removing, true); })} />
    <Note>Based only reads accounts, chats and messages. It never sends, edits or marks anything as read in Beeper. Use a read-only token from Beeper Desktop. A Beeper Server session could do more.</Note>
    {busy && <p role="status" className="t-desc">Reading Beeper…</p>}
    {shown && <p role="alert" className="t-desc">{shown}</p>}
    {device && !accounts.length && !session.gaps?.length && <Note>No accounts found. Sign in to Beeper on {device}.</Note>}
    {accounts.length > 0 && <Group>{accounts.map(a => <Row key={a.accountID} label={[a.network, a.user.fullName || a.user.username, a.accountID].filter(Boolean).join(" · ")} hint={accountState(a)}>
      <BasedButton label={a.accountID === account ? "Refresh chats" : "Choose chats"} disabled={busy || !readable(a)} onClick={() => list(a.accountID)} />
    </Row>)}</Group>}
    {account && !chats.length && <Note>No chats available for {account}.</Note>}
    {chats.length > 0 && <BasedPicker label={"Import chat · " + account} value="" disabled={busy} options={[{ id: "", label: "Choose a chat" }, ...chats.map(c => ({ id: c.id, label: c.title + " · " + c.id }))]}
      onChange={id => { const chat = chats.find(c => c.id === id); if (chat) read(chat); }} />}
    {cursor && <BasedButton label="Load more chats" disabled={busy} onClick={() => list(account, cursor)} />}
    {session.gaps?.map(({ chat, at, kept: onHost }: Gap) => <Row key={threadKey(chat)} label={label(chat)} hint={["Offline", "Last successful refresh " + date(at),
      session.unsaved?.has(threadKey(chat)) && "Your latest changes are not saved yet"].filter(Boolean).join(" · ")}>
      <BasedButton label="Retry" disabled={busy} onClick={() => onHost ? void atHost(() => readKept(chat, false)) : read(chat)} />
      <BasedButton label="Remove" variant="ghost" disabled={busy} onClick={() => actions.remove(chat, onHost)} />
    </Row>)}
    {threads.length > 0 && <Messages threads={threads} actions={actions} busy={busy} />}
  </Lines>;
}

function Messages({ threads, actions, busy }: { threads: Thread[]; actions: ThreadActions; busy: boolean }) {
  const target = useBeeper()?.target;
  const [query, setQuery] = useState("");
  const [view, setView] = useState("all");
  const [filter, setFilter] = useState("");
  const sources = new Map(threads.map(({ chat }) => [chat.accountID, [chat.network, chat.accountID].filter(Boolean).join(" · ")]));
  const [channel, setChannel] = useState("");
  const networks = [...new Set(threads.map(t => t.chat.network).filter((n): n is string => !!n))];
  const network = networks.includes(channel) ? channel : "";
  const active = sources.has(filter) ? filter : "";
  return <Lines gap={3}>
    {target && <BasedButton label="Show all messages" onClick={() => focusMessage()} />}
    {!target && <><BasedSwitcher label="Messages" value={view} items={[{ id: "all", label: "All" }, { id: "open", label: "For you" }, { id: "changes", label: "New since refresh" }]} onChange={setView} />
    {sources.size > 1 && <BasedPicker label="Account" value={active} onChange={setFilter}
      options={[{ id: "", label: "All accounts" }, ...Array.from(sources, ([id, name]) => ({ id, label: name }))]} />}
    {networks.length > 1 && <BasedPicker label="Network" value={network} onChange={setChannel}
      options={[{ id: "", label: "All networks" }, ...networks.map(id => ({ id, label: id }))]} />}
    <BasedField label="Search imported messages" type="search" value={query} onChange={setQuery} /></>}
    {threads.filter(t => target ? t.messages.includes(target) : (!network || t.chat.network === network) && (!active || t.chat.accountID === active)).map(thread => <div key={threadKey(thread.chat)}><Conversation thread={thread} query={query.trim().toLowerCase()} view={view} busy={busy} actions={actions} /></div>)}
  </Lines>;
}

const ME = "me";
const count = (n: number) => n.toLocaleString("en");
/** Who sees the chat next to the main chat, as it really is for a kept chat and for one that only this tab holds. */
function mainChatHint({ localAccess, kept }: Thread): string {
  if (localAccess) return (kept ? "Shown next to your main chat on every device that shows your kept chats." : "Shown next to your main chat in this tab only.") + " Nothing goes to a model.";
  return (kept ? "Not shown there. Allowing it applies to every device that shows your kept chats." : "Not shown there. Allowing it applies to this tab only.") + " Nothing goes to a model.";
}
function keepHint({ localAccess, kept }: Thread, device = "the Based host"): string {
  if (kept) return `Stored encrypted on ${device} with your notes and draft, and refreshed every few minutes. Turning this off deletes that copy and leaves the chat in this tab.`;
  return `Off. This chat is only in this tab's memory. Turn on to store it encrypted on ${device} and refresh it every few minutes.`
    + (localAccess ? " Your other devices can then show it, so main chat access starts off again." : "");
}
/** When it was read and how far back. Beeper never confirms that a history is complete. */
function coverage({ chat, messages, at }: Thread): string {
  const first = messages.at(-1);
  return ["Refreshed " + date(at), first && "Loaded back to " + date(first.timestamp),
    chat.unreadCount ? `${chat.unreadCount} unread in Beeper when chosen` : undefined].filter(Boolean).join(" · ");
}

function Conversation({ thread, query, view, busy, actions }: { thread: Thread; query: string; view: string; busy: boolean; actions: ThreadActions }) {
  const { chat, messages, cursor, changes } = thread;
  const session = useBeeper();
  const target = session?.target;
  const links = useContext(Links);
  const draft = thread.draft;
  const original = draft?.original ? messages.find(m => m.id === draft.original) : undefined;
  const unsaved = session?.unsaved?.get(threadKey(chat));
  const account = session?.accounts.find(a => a.accountID === chat.accountID);
  const [editing, edit] = useState<string>();
  const decide = (id: string, until: number) => updateThread(thread, { decisions: new Map(thread.decisions).set(id, until) });
  const [person, setPerson] = useState("");
  const participants = new Map(messages.map((m): [string, string] => m.isSender ? [ME, "You"] : [participantKey(chat, m), [m.senderName, m.senderID].filter(Boolean).join(" · ")]));
  const selected = participants.has(person) ? person : "";
  const now = useNow(30_000);
  const open = new Map(suggestions(thread, now, links.state?.agents?.tasks).map(s => [s.message.id, s.reason]));
  const rows = messages.filter(m => target ? m === target : (!selected || selected === (m.isSender ? ME : participantKey(chat, m))) && (view === "all" || (view === "open" ? open.has(m.id) : changes.includes(m.id))) &&
    searchText(thread, m, links.state?.agents).toLowerCase().includes(query));
  return <Lines>
    <Row label={label(chat)} hint={coverage(thread)}>
      <BasedButton label="Refresh" disabled={busy} onClick={() => actions.read(chat)} />
      <BasedButton label="Remove" variant="ghost" disabled={busy} onClick={() => actions.remove(chat, thread.kept)} />
    </Row>
    {unsaved && <p role="status" className="t-desc">Not saved on {session?.device} yet. {unsaved}</p>}
    <Row label="Keep up to date" hint={keepHint(thread, session?.device)}>
      <BasedSwitch label={"Keep up to date · " + label(chat)} on={!!thread.kept} disabled={busy} onChange={on => actions.keep(thread, on)} />
    </Row>
    <Row label="Main chat" hint={mainChatHint(thread)}>
      <BasedButton label={thread.localAccess ? "Revoke local access" : "Allow local access"} onClick={() => updateThread(thread, { localAccess: !thread.localAccess })} />
    </Row>
    {!target && participants.size > 1 && <BasedPicker label="Sender" value={selected} onChange={setPerson}
      options={[{ id: "", label: "Everyone" }, ...Array.from(participants, ([id, name]) => ({ id, label: name }))]} />}
    {rows.length ? <Group>{rows.map(m => <Row key={m.id} label={byline(m) + (thread.notes?.get(m.id)?.read ? " · Read in Based" : "")}
      hint={<span data-selectable="">{m.text || "No text"}</span>}>
      {open.has(m.id) && <>
        {open.get(m.id) !== "Question for you" && <Deadline message={m} />}
        <BasedButton label={open.get(m.id) + " · Dismiss"} variant="ghost" onClick={() => decide(m.id, DISMISSED)} />
        <BasedButton label="Snooze for 1 hour" variant="ghost" onClick={() => decide(m.id, Date.now() + 3600000)} />
      </>}
      {(thread.decisions?.get(m.id) ?? 0) > now && <BasedButton label="Restore" onClick={() => decide(m.id, 0)} />}
      <BasedButton label={editing === m.id ? "Close details" : "Details"} variant="ghost" onClick={() => edit(editing === m.id ? undefined : m.id)} />
      {editing === m.id && <Details thread={thread} message={m} />}
    </Row>)}</Group> : <Note>No matching messages.</Note>}
    {cursor ? <>
      <Note>Older messages may be missing.</Note>
      <BasedButton label="Load older messages" disabled={busy} onClick={() => actions.read(chat, cursor)} />
    </> : hasGap(thread) ? <Note>Based holds the latest {count(messages.length)} messages of this chat. Older ones are only in Beeper.</Note>
      : !target && <Note>Beeper reports no older messages. That does not prove the history is complete.</Note>}
    {draft === undefined ? <BasedButton label="Draft a reply" onClick={() => updateThread(thread, { draft: { body: "", original: target?.id } })} /> : <>
      <Note>{chat.network ? chat.network + " · " : ""}From {account?.user.fullName || account?.user.username || account?.user.id} · {chat.accountID} · To {chat.title} · {chat.id}</Note>
      {draft.original && <Note>{original ? "Reply to " + byline(original) : "The message this replies to is not loaded."}</Note>}
      <BasedTextArea label={"Local draft · " + label(chat)} rows={3} value={draft.body} onChange={body => updateThread(thread, { draft: { ...draft, body } })} />
      {draft.body.length > DRAFT_LIMIT && <Note>{count(draft.body.length)} of {count(DRAFT_LIMIT)} characters. A draft this long stays only in this tab. Shorten it to store it on the Based host.</Note>}
      <BasedButton label="Discard draft" variant="ghost" onClick={() => updateThread(thread, { draft: undefined })} />
    </>}
  </Lines>;
}

function Details({ thread, message }: { thread: Thread; message: Message }) {
  const { state, navigate } = useContext(Links);
  const notes = thread.notes?.get(message.id);
  const matches = participantMatches(useBeeper()?.threads ?? [], thread.chat, message);
  const patch = (change: Partial<NonNullable<typeof notes>>) =>
    updateThread(thread, { notes: new Map(thread.notes).set(message.id, { ...notes, ...change }) });
  const tasks = state?.agents?.tasks ?? [];
  const projects = state?.agents?.projects ?? [];
  const task = tasks.find(t => t.id === notes?.task);
  const project = projects.find(p => p.id === notes?.project);
  const set = (field: "project" | "person" | "company", value: string) =>
    patch({ [field]: value });
  return <Lines>
    <Note>Private, for this message only · {message.senderID}</Note>
    <Note>Find it in Beeper under {thread.chat.title} · {date(message.timestamp)}</Note>
    <BasedButton label={notes?.read ? "Mark unread in Based" : "Mark read in Based"} onClick={() => patch({ read: !notes?.read })} />
    {thread.chat.type === "single" && <BasedPicker label="Follow-up" value={notes?.reason ?? ""} options={[
      { id: "", label: "Automatic" }, ...["Your promise", "Question for you", "Waiting for them"].map(id => ({ id, label: id })),
    ]} onChange={id => patch({ reason: id ? id as Reason : undefined })} />}
    {!message.isSender && thread.chat.network && <>
      {!notes?.confirmed && !notes?.rejected && !!matches.length && <>
        <Note>Confirmed for this sender before. Choose the right contact.</Note>
        {matches.map(n => <BasedButton key={n.email} label={"Use " + n.email} onClick={() => patch({ ...n, confirmed: true })} />)}
        <BasedButton label="Dismiss matches" onClick={() => patch({ rejected: true })} />
      </>}
      <BasedField label="Contact email" value={notes?.email ?? ""} onChange={email => patch({ email, confirmed: false })} />
      {notes?.confirmed ? <BasedButton label="Unlink contact" onClick={() => patch({ confirmed: false, email: "" })} /> :
        <BasedButton label="Show on private contact timeline" disabled={!/^\S+@\S+\.\S+$/.test(notes?.email?.trim() ?? "")}
          onClick={() => patch({ confirmed: true, email: notes?.email?.trim().toLowerCase() })} />}
    </>}
    {(["person", "company"] as const).map(field =>
      <BasedField key={field} label={"Local " + field} value={notes?.[field] ?? ""} onChange={value => set(field, value)} />)}
    {!!projects.length && <BasedPicker label="Project" value={project?.id ?? ""} options={[{ id: "", label: "None" },
      ...projects.map(p => ({ id: p.id, label: p.name + " · " + p.id }))]} onChange={id => set("project", id)} />}
    {project && navigate && <BasedButton label="Open project" onClick={() => navigate({ name: "project", id: project.id })} />}
    {!!tasks.length && <BasedPicker label="Existing task" value={task?.id ?? ""} options={[{ id: "", label: "None" },
      ...tasks.map(t => ({ id: t.id, label: t.title + " · " + t.data.state + " · " + t.id }))]} onChange={id => patch(taskLink(tasks.find(t => t.id === id)))} />}
    {task && notes?.completedTask && <Note>Already completed when linked.</Note>}
    {task && dateConflict([message, { text: task.title }]) && <Note>Dates differ. Confirm the deadline before changing the task.</Note>}
    {task && navigate && <BasedButton label="Open task" onClick={() =>
      navigate({ name: "tasks", request: task.id })} />}
    {notes && (notes.task || notes.project || notes.person || notes.company || notes.email || notes.rejected) && <BasedButton label="Remove labels" onClick={() => {
      const remaining = new Map(thread.notes);
      if (notes.read || notes.reason) remaining.set(message.id, { read: notes.read, reason: notes.reason });
      else remaining.delete(message.id);
      updateThread(thread, { notes: remaining });
    }} />}
    {!thread.draft && <BasedButton label="Reply to this message" onClick={() => updateThread(thread, { draft: { body: "", original: message.id } })} />}
  </Lines>;
}


function Deadline({ message }: { message: Message }) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day = dueDay(message, zone);
  return day ? <Note>Due {day} · {zone} (your time zone)</Note> : null;
}
