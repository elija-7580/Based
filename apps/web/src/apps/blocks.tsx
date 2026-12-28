// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Inhalt eines Bausteins. Folgt er der Liste, zeigt er nur, was zur gewählten Zeile gehört. Mail und Termine werden
// beim Ansehen geholt und nirgends abgelegt.
import { parseObjectLink, type FilterGroup, type WorkspaceStore } from "@based/core";
import { followScope, liveDatabase, type AppBlock, type AppPage } from "@based/brain/apps/model";
import type { DueItem } from "@based/brain/home";
import { BasedButton, BasedIconButton, BasedInlineName, BasedLinkRow, useBasedShowMore } from "@based/ui/astryx";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { calendarStore } from "../calendar/store.js";
import { LoadProblem } from "../components/LoadProblem.js";
import { calendarAdapter, mailAdapter, type Conversation, type Who } from "../customers/conversations.js";
import { writeMailTo } from "../customers/mailTo.js";
import { dueLabel, fullDate, relativeTime } from "../customers/model.js";
import { Icon } from "../icons.js";
import { mailStore } from "../mail/store.js";
import { runUndoable } from "../shell/pageUndo.js";
import type { Navigate, Route } from "../shell/router.js";
import { useNow } from "../home/hooks.js";
import { slots } from "../slots.js";
import type { StoreClient } from "../worker/client.js";
import { databaseName, follows, reason, relationOf, useReplica, useSettled } from "./parts.js";

export interface Row { id: string; title: string }

export interface BlockProps {
  client: StoreClient;
  /** Replik der App: enthält ihre verknüpften Ansichten und deren Datenbanken. */
  store: WorkspaceStore;
  page: AppPage;
  block: AppBlock;
  /** Links gewählte Zeile. */
  row: Row | undefined;
  readOnly: boolean;
  /** Gerade beim Bauen gewählt: die Ansicht zeigt ihre Werkzeuge. */
  tools: boolean;
  onNavigate: Navigate;
  onOpenPage: (id: string) => void;
}

const LIMIT = 6;
const Note = ({ children, action }: { children: string; action?: ReactNode }) => <div className="app-note"><p className="t-desc">{children}</p>{action}</div>;
const Loading = () => <p className="t-desc" aria-busy="true">Loading…</p>;

export function BlockBody(p: BlockProps) {
  const { page, block, row } = p;
  if (follows(page, block) && !row) return <Note>{`Choose something from ${databaseName(p.store, page.list!.databaseID) ?? "the list"} to see it here.`}</Note>;
  switch (block.kind) {
    case "database": return <DatabaseBlock {...p} />;
    case "details": return <DetailsBlock {...p} />;
    case "notes": return <NotesBlock {...p} />;
    case "mail": return follows(page, block) ? <MailWith {...p} row={row!} /> : <Inbox {...p} />;
    case "calendar": return follows(page, block) ? <EventsWith {...p} row={row!} /> : <Agenda {...p} />;
    case "tasks": return <TasksBlock {...p} />;
    default: return <Note>This block needs a newer version of Based.</Note>;
  }
}

function DatabaseBlock({ store, page, block, row, readOnly, tools, onOpenPage }: BlockProps) {
  const db = liveDatabase(store, block.databaseID), rel = relationOf(store, page, block);
  const following = follows(page, block), relID = rel?.id, rowID = row?.id;
  // Dieselbe Datenbank wie die Liste: dann zeigt der Baustein alle Zeilen, es gibt keine Relation zu sich selbst.
  const scope = useMemo<FilterGroup | undefined>(() => (following && relID && rowID ? followScope(relID, rowID) : undefined), [following, relID, rowID]);
  const View = slots.DatabaseView;
  if (!db || !block.viewBlockID || !store.blocks.has(block.viewBlockID)) return <Note>This database was deleted.</Note>;
  if (following && !rel) return <Note>{`${databaseName(store, db.id)} has no relation to ${databaseName(store, page.list!.databaseID) ?? "the list"}. Add one, or let this block show everything.`}</Note>;
  return View ? <View store={store} blockID={block.viewBlockID} databaseID={db.id} narrowList readOnly={readOnly} inApp={tools ? "edit" : "use"} onOpenPage={onOpenPage} {...(scope ? { scope } : {})} /> : null;
}

function DetailsBlock({ store, page, row, readOnly, onOpenPage }: BlockProps) {
  const db = liveDatabase(store, page.list?.databaseID);
  const View = slots.DatabaseView;
  if (!db || !row) return <Note>Details belong to a list. Give this page one first.</Note>;
  return View ? <View key={row.id} store={store} blockID={db.blockID} databaseID={db.id} rowID={row.id} readOnly={readOnly} onOpenPage={onOpenPage} /> : null;
}

function NotesBlock({ client, page, row, readOnly, onOpenPage }: BlockProps) {
  const rowID = useSettled(row?.id);
  const { store, failed, retry } = useReplica(client, rowID);
  const Editor = slots.PageEditor;
  if (!page.list || !row) return <Note>Notes belong to a list. Give this page one first.</Note>;
  if (failed) return <LoadProblem what="these notes" retry={retry} />;
  if (!store || rowID !== row.id || !Editor) return <Loading />;
  return <div className="app-notes"><Editor key={rowID} store={store} pageID={rowID} readOnly={readOnly} onOpenPage={onOpenPage} embedded /></div>;
}

/** Etwas laden, das sich mit `key` ändert. Altes verschwindet sofort: Mails der vorigen Firma stünden sonst unter der neuen. */
function useLoaded<T>(key: string, load: () => Promise<T>): { value?: T | undefined; failed?: boolean | undefined; retry: () => void } {
  const [got, setGot] = useState<{ key: string; value?: T; failed?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    load().then((value) => { if (live) setGot({ key, value }); }, () => { if (live) setGot({ key, failed: true }); });
    return () => { live = false; };
    // `load` gehört zu `key`
  }, [key, attempt]);
  return { ...(got?.key === key ? got : {}), retry: () => { setGot(undefined); setAttempt((n) => n + 1); } };
}

/** Adressen der gewählten Zeile (bei einer Firma: ihrer Personen). Erst, wenn man kurz auf ihr bleibt. */
function useContact(client: StoreClient, store: WorkspaceStore, rowID: string) {
  const settled = useSettled(rowID);
  // Trägt jemand eben eine Adresse ein, gilt sie sofort
  const stamp = JSON.stringify(store.blocks.get(settled)?.values ?? null);
  const got = useLoaded<Who>(settled + stamp, () => client.apps<Who>({ op: "contact", rowID: settled }));
  return settled === rowID ? got : { ...got, value: undefined, failed: false };
}

const mailRoute = (c: Conversation): Route => {
  const ref = c.link ? parseObjectLink(c.link) : undefined;
  return ref?.type === "mail" ? { name: "mail", thread: ref.id } : { name: "mail" };
};

function Rows<T>({ items, noun, label, action, children }: { items: readonly T[]; noun: string; label: string; action?: ReactNode; children: (item: T, index: number) => ReactNode }) {
  const { shown, toggle } = useBasedShowMore(items, LIMIT, noun);
  return <><ul className="apps-rows" aria-label={label}>{shown.map((item, i) => <li key={i}>{children(item, i)}</li>)}</ul>{toggle || action ? <div className="app-actions">{toggle}{action}</div> : null}</>;
}

/** Ob es überhaupt ein Mailkonto gibt; `undefined`, solange das nicht feststeht. */
function useMailAccount(): boolean | undefined {
  const store = mailStore();
  const s = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => { void store.mailApi().catch(() => undefined); }, [store]);
  return s.availability === "loading" ? undefined : s.availability === "ready" && s.accounts.length > 0;
}

const ConnectMail = ({ onNavigate }: { onNavigate: Navigate }) =>
  <Note action={<BasedButton label="Connect mail" variant="secondary" onClick={() => onNavigate({ name: "connections" })} />}>Connect a mail account to see conversations here.</Note>;

function MailWith({ client, store, row, onNavigate }: BlockProps & { row: Row }) {
  const who = useContact(client, store, row.id);
  if (who.failed) return <LoadProblem what="mail" retry={who.retry} />;
  if (!who.value) return <Loading />;
  if (!who.value.emails.length) return <Note>{`${row.title} has no email address yet.`}</Note>;
  return <Threads who={who.value} title={row.title} onNavigate={onNavigate} />;
}

function Threads({ who, title, onNavigate }: { who: Who; title: string; onNavigate: Navigate }) {
  const now = useNow(60_000), account = useMailAccount();
  const { value, failed, retry } = useLoaded(`${account}:${who.emails.join(",")}`, async () => (account ? (await mailAdapter.load(who)).sort((a, b) => b.atMs - a.atMs) : undefined));
  if (account === false) return <ConnectMail onNavigate={onNavigate} />;
  if (failed) return <LoadProblem what="mail" retry={retry} />;
  if (!value) return <Loading />;
  const write = <BasedButton label="Write mail" variant="ghost" onClick={() => void writeMailTo(who.emails.slice(0, 1), () => onNavigate({ name: "mail" }))} />;
  if (!value.length) return <Note action={write}>{`No mail with ${title} yet.`}</Note>;
  return <>
    <Rows items={value} noun="conversations" label={`Mail with ${title}`} action={write}>{(c) => <BasedLinkRow label={c.title} snippet={c.detail ?? ""} meta={relativeTime(c.atMs, now)} onClick={() => onNavigate(mailRoute(c))} />}</Rows>
  </>;
}

function Inbox({ onNavigate }: BlockProps) {
  const now = useNow(60_000), account = useMailAccount();
  const { value, failed, retry } = useLoaded(String(account), async () => {
    const api = account ? await mailStore().mailApi() : undefined;
    return api ? (await api.threads({ folder: "inbox", limit: 20 })).threads : undefined;
  });
  if (account === false) return <ConnectMail onNavigate={onNavigate} />;
  if (failed) return <LoadProblem what="mail" retry={retry} />;
  if (!value) return <Loading />;
  if (!value.length) return <Note>Your inbox is empty.</Note>;
  return <Rows items={value} noun="conversations" label="Inbox">{(t) => (
    <BasedLinkRow label={t.participants[0]?.name || t.participants[0]?.address || "Unknown"} snippet={t.subject || "(no subject)"} meta={relativeTime(t.date, now)} onClick={() => onNavigate({ name: "mail", thread: t.id })} />
  )}</Rows>;
}

function EventsWith({ client, store, row, onNavigate }: BlockProps & { row: Row }) {
  const now = useNow(60_000), who = useContact(client, store, row.id);
  const emails = who.value?.emails ?? [];
  const { value, failed, retry } = useLoaded(emails.join(","), async () => {
    const all = await calendarAdapter.load({ emails, names: [] });
    // Zuerst, was kommt (das nächste oben), dann der Verlauf
    return [...all.filter((c) => c.upcoming).sort((a, b) => a.atMs - b.atMs), ...all.filter((c) => !c.upcoming).sort((a, b) => b.atMs - a.atMs)];
  });
  if (who.failed || failed) return <LoadProblem what="your calendar" retry={() => { who.retry(); retry(); }} />;
  if (!who.value) return <Loading />;
  if (!emails.length) return <Note>{`${row.title} has no email address yet.`}</Note>;
  if (!value) return <Loading />;
  if (!value.length) return <Note>{`No events with ${row.title}.`}</Note>;
  return <Rows items={value} noun="events" label={`Events with ${row.title}`}>{(c) => (
    <BasedLinkRow label={c.title} snippet={c.detail ?? ""} meta={c.upcoming ? fullDate(c.atMs) : relativeTime(c.atMs, now)} onClick={() => onNavigate({ name: "calendar", ...(c.eventID ? { event: c.eventID } : {}) })} />
  )}</Rows>;
}

function Agenda({ onNavigate }: BlockProps) {
  const now = useNow(60_000), store = calendarStore();
  const s = useSyncExternalStore(store.subscribe, store.getState);
  const { failed, retry, value } = useLoaded("agenda", async () => { await store.refresh(); return true; });
  const next = useMemo(() => s.events.filter((e) => e.endMs > now).sort((a, b) => a.startMs - b.startMs), [s.events, now]);
  if (failed && !next.length) return <LoadProblem what="your calendar" retry={retry} />;
  if (!value && !next.length) return <Loading />;
  if (!next.length) return <Note action={<BasedButton label="Open calendar" variant="ghost" onClick={() => onNavigate({ name: "calendar" })} />}>Nothing coming up.</Note>;
  return <Rows items={next} noun="events" label="Coming up">{(e) => (
    <BasedLinkRow label={e.title || "Event"} snippet={e.location ?? ""} meta={e.allDay ? dueLabel(e.startMs, now) : fullDate(e.startMs)} onClick={() => onNavigate({ name: "calendar", event: e.id })} />
  )}</Rows>;
}

function TasksBlock({ client, store, page, block, row, readOnly, onOpenPage }: BlockProps) {
  const now = useNow(60_000);
  const linked = follows(page, block) ? row : undefined, id = useSettled(linked?.id);
  const [items, setItems] = useState<{ id: string | undefined; list: DueItem[] }>();
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [tick, setTick] = useState(0);
  // Jede Änderung im Workspace kann eine Aufgabe betreffen (abgehakt, verschoben, verbunden)
  const changed = useSyncExternalStore(client.subscribe, () => client.getState().outline);
  useEffect(() => {
    let live = true;
    client.apps<DueItem[]>({ op: "tasks", ...(id ? { rowID: id } : {}) }).then((list) => { if (live) { setItems({ id, list }); setFailed(false); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, id, tick, changed, store.revision]);
  useEffect(() => setAdding(false), [id]);
  const reload = () => setTick((n) => n + 1);
  const add = async (title: string) => {
    if (linked) await client.command({ op: "linkedTask", from: linked.id, title });
    else await runUndoable(client, { op: "newTask", title });
    reload();
  };
  const complete = (rowID: string) => runUndoable(client, { op: "completeDue", rowID }, "Task done").catch((e) => client.showNotice(reason(e))).finally(reload);
  if (failed) return <LoadProblem what="tasks" retry={reload} />;
  if (!items || items.id !== linked?.id) return <Loading />;
  return <>
    {items.list.length ? <Rows items={items.list} noun="tasks" label={linked ? `Tasks for ${linked.title}` : "Open tasks"}>{(t) => (
      <BasedLinkRow label={t.title} {...(t.undated ? {} : { meta: dueLabel(t.dueMs, now) })} onClick={() => onOpenPage(t.rowID)}
        {...(readOnly ? {} : { action: <BasedIconButton label={`Complete ${t.title}`} tooltip="Complete" icon={<Icon name="check" size={16} />} onClick={() => void complete(t.rowID)} /> })} />
    )}</Rows> : adding ? null : <p className="t-desc app-note">{linked ? `No open tasks for ${linked.title}.` : "No open tasks."}</p>}
    {readOnly ? null : adding ? <BasedInlineName label="Task title" value="" placeholder="Task title" onSave={add} onClose={() => setAdding(false)} />
      : <BasedButton label="Add task" variant="ghost" icon={<Icon name="plus" size={16} />} onClick={() => setAdding(true)} />}
  </>;
}
