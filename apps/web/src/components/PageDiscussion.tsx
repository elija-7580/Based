// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { runUndoable } from "../shell/pageUndo.js";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import type { AnchoredThread } from "@based/editor";
import { ShareAPI, ShareAPIError, shareErrorMessage, type CommentAnchor, type PageComment } from "@based/sync";
import { BasedButton, BasedConfirm, BasedIconButton, BasedInlineForm, BasedMenu, BasedTextArea } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { useNow } from "../home/hooks.js";
import { composerDraft } from "../shell/composerDraft.js";
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { ago } from "../team/routines.js";
import { shareHost } from "./shareModel.js";
import { mentionPlain } from "@based/core";
import { appShellPort } from "../desktop.js";
import { AgentText } from "./AgentText.js";
import { MentionText } from "./MentionText.js";
import { AgentPicker, answerLine, OrderStatus, usePageAsk } from "./PageOrders.js";
import { useComposeMention } from "./useComposeMention.js";
import "./pageDiscussion.css";

const MAX_COMMENT = 8000;
/** Der Zähler steht erst da, wenn es eng wird. */
const nearLimit = (text: string) => (text.length > MAX_COMMENT * 0.9 ? { maxLength: MAX_COMMENT } : {});

/** Womit die Kommentare aufgehen: neuer Kommentar zu einer Textstelle, die Gespräche an einem Block, oder alles. */
export type TalkRequest = { anchor: CommentAnchor } | { threads: string[] } | "all";
/** Aus dem Eingang geöffnet: diese Seite zeigt ihre Kommentare, sobald sie da ist. */
let wanted: string | undefined;
export function openTalkOn(pageID: string) { wanted = pageID; }
/** Was die Seite über ihre Kommentare wissen muss, um sie im Text zu zeigen. */
export interface PageTalk { canComment: boolean; threads: readonly AnchoredThread[] }
type Props = {
  client: StoreClient; pageID: string;
  /** Wo die Kommentare stehen (25.12.2026, vorher ein Fenster): neben dem Text der Seite, in der Vorschau unter ihr. */
  place: HTMLElement | null;
  /** Nur neben dem Seitentext (PageView): dort öffnet auch der Text die Kommentare. Ohne: nur der Knopf. */
  text?: PageTalkHost;
};
export interface PageTalkHost {
  /** Die Seite zeichnet iOS: Hier gibt es keinen Text, in dem eine Stelle zu finden wäre. Ob der Wortlaut noch da ist, sagt sie selbst. */ gone?: (anchor: CommentAnchor) => boolean;
  request: TalkRequest | undefined; onRequest: (r: TalkRequest | undefined) => void; onTalk: (t: PageTalk) => void;
  /** Zur Textstelle eines Gesprächs springen; `undefined`, wenn der Wortlaut nicht mehr da ist. */
  reveal: (threadID: string) => (() => void) | undefined;
  /** Die Gespräche, die gerade im Text stehen, als Text zum Vergleichen; `subscribe` meldet jede Änderung daran. */
  placed: { get: () => string; subscribe: (changed: () => void) => () => void };
}
type Feed = { comments: PageComment[]; canComment: boolean };

/**
 * Kommentare stehen als Records im eigenen Workspace und werden wie Seiten abgeglichen: der Besitzer liest und schreibt
 * sie deshalb hier, auch offline. Gäste haben sie nicht in ihrer Kopie, für sie fragt die App den Server.
 */
async function discuss(client: StoreClient, api: ShareAPI | undefined, pageID: string, message?: { body: string; threadID?: string; anchor?: CommentAnchor }): Promise<Feed | undefined> {
  if (!isGuest()) {
    const result = await client.agents<Feed>({ op: "pageDiscussion", pageID, ...(message && { message }) });
    return message ? undefined : result;
  }
  if (!api) throw new Error("Reconnect to the shared page.");
  if (!message) return api.pageComments(pageID);
  await api.addPageComment(pageID, message.body, message.threadID, message.anchor);
  return undefined;
}

/** Kommentare in offenen Gesprächen: das, was noch jemand lesen oder beantworten soll. */
function openCount(comments: readonly PageComment[]): number {
  const done = new Set(comments.filter((c) => c.resolvedAtMs).map((c) => c.id));
  return comments.filter((c) => !done.has(c.threadID ?? c.id)).length;
}

function anchored(comments: readonly PageComment[]): AnchoredThread[] {
  return comments.flatMap((c) => c.anchor && !c.threadID && !c.resolvedAtMs
    ? [{ id: c.id, ...c.anchor, count: 1 + comments.filter((r) => r.threadID === c.id).length }] : []);
}

export function PageDiscussion(props: Props) {
  const config = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const api = useMemo(() => config?.token && shareHost(config.url)
    ? new ShareAPI({ url: config.url, token: config.token }) : undefined, [config]);
  const { client, pageID, text } = props;
  const [own, setOwn] = useState<TalkRequest>();
  const request = text ? text.request : own, onRequest = text?.onRequest ?? setOwn, onTalk = text?.onTalk;
  const open = request !== undefined;
  const connection = useRef(config);
  useEffect(() => { if (connection.current !== config) { connection.current = config; onRequest(undefined); } }, [config, onRequest]);
  // Der Worker schickt einen neuen Stand, wenn ein Kommentar dazukommt (auch von einem anderen Gerät oder Gast).
  const agents = useSyncExternalStore(props.client.subscribe, () => props.client.getState().agents);
  const [known, setKnown] = useState<Feed>();
  const count = openCount(known?.comments ?? []);
  /** Zahl am Knopf, Markierungen im Text und die offene Liste kommen aus derselben Antwort. */
  const take = useCallback((f: Feed | undefined) => {
    setKnown(f);
    onTalk?.({ canComment: f?.canComment === true, threads: anchored(f?.comments ?? []) });
  }, [onTalk]);
  useEffect(() => {
    let live = true;
    void discuss(client, api, pageID).then((f) => { if (live) take(f); }, () => undefined);
    return () => { live = false; };
  }, [client, api, pageID, agents, open, take]);
  useEffect(() => {
    if (wanted === pageID && known) { wanted = undefined; onRequest("all"); }
  }, [pageID, known, onRequest]);
  useEffect(() => { if (wanted !== pageID) wanted = undefined; }, [pageID]);
  // Der Entwurf überlebt den Wechsel zu einer anderen Textstelle, die Seite und das Ende der App; „Close“ verwirft ihn.
  const store = useMemo(() => composerDraft("page-comment:" + pageID), [pageID]);
  const [begun] = useState(() => begunTalk(store.read()));
  const [draft, setDraft] = useState(begun.draft ?? "");
  // Ebenso, worauf er antwortet und der Kommentar, den man gerade ändert.
  const [reply, setReply] = useState(begun.reply);
  // Wer mitten in einer Änderung eine zweite beginnt, findet die erste danach wieder vor: die letzte ist die offene.
  const [edits, setEdits] = useState<readonly Editing[]>(begun.edits ?? []);
  const comments = known?.comments;
  const changed = edits.filter((e) => comments?.find((c) => c.id === e.id)?.body !== e.body);
  const kept = keptTalk({ draft, reply, edits: changed });
  useEffect(() => { if (kept !== store.read()) store.write(kept); }, [kept, store]);
  // Inzwischen anderswo gelöscht: Der Text wird ein neuer Kommentar. Eine Änderung bleibt zum Kopieren stehen (unten).
  useEffect(() => {
    if (comments && begun.reply && !comments.some((c) => c.id === begun.reply!.id)) setReply((r) => r?.id === begun.reply!.id ? undefined : r);
  }, [comments, begun]);
  // Gleich weg, nicht erst mit dem nächsten Bild: Die Seite kann inzwischen verlassen sein. Nur, was wirklich gesendet ist.
  const settle = (sent: { draft?: string; edit?: Editing }) => {
    const now = begunTalk(store.read()), done = sent.draft !== undefined && now.draft?.trim() === sent.draft;
    store.write(keptTalk({ draft: done ? "" : now.draft, reply: done ? undefined : now.reply, edits: now.edits?.filter((e) => e.id !== sent.edit?.id || e.body.trim() !== sent.edit.body) }));
  };
  const close = () => { store.write(""); setDraft(""); setReply(undefined); setEdits([]); onRequest(undefined); };
  const toggle = () => { if (open) close(); else onRequest("all"); };
  const icon = <Icon name="comments" size={18} />;
  return <>
    {count ? <BasedButton variant="ghost" label={String(count)} ariaLabel={`Page comments, ${count}`} icon={icon} onClick={toggle} />
      : <BasedIconButton label="Page comments" testID="page-comments" icon={icon} pressed={open} onClick={toggle} />}
    {request && props.place ? createPortal(<Discussion key={JSON.stringify(request)} {...props} request={request} known={known} onFeed={take} api={api} draft={draft} setDraft={setDraft}
      reply={typeof request === "object" && "anchor" in request ? undefined : reply} setReply={setReply} edits={edits} setEdits={setEdits} settle={settle} close={close} />, props.place) : null}
  </>;
}

const unchanged = () => () => undefined;
const nowhere = () => "";

type Editing = { id: string; body: string };
type Begun = { draft?: string | undefined; reply?: PageComment | undefined; edits?: readonly Editing[] | undefined };
const begunTalk = (kept: string): Begun => { try { return kept ? JSON.parse(kept) as Begun : {}; } catch { return {}; } };
const keptTalk = ({ draft = "", reply, edits = [] }: Begun) => draft.trim() || edits.length ? JSON.stringify({ draft, ...(reply && { reply }), ...(edits.length && { edits }) }) : "";
type Change = { body: string } | { resolved: boolean } | { remove: true };

function Discussion({ client, pageID, request, known, onFeed, text, api, close, draft, setDraft, reply, setReply, edits, setEdits, settle }: Props & { request: TalkRequest; known: Feed | undefined; onFeed: (f: Feed | undefined) => void; api: ShareAPI | undefined; settle: (sent: { draft?: string; edit?: Editing }) => void; close: () => void; reply: PageComment | undefined; setReply: (c: PageComment | undefined) => void; edits: readonly Editing[]; setEdits: Dispatch<SetStateAction<readonly Editing[]>>; draft: string; setDraft: (v: string | ((d: string) => string)) => void }) {
  const agents = useSyncExternalStore(client.subscribe, () => client.getState().agents);
  const now = useNow(30_000);
  const editing = edits.at(-1);
  /** Text der offenen Änderung. */
  const write = (id: string, body: string) => setEdits((all) => all.map((e) => (e.id === id ? { id, body } : e)));
  /** Eine Änderung beenden. Mit `sent` nur, wenn seither nichts dazukam: Die Antwort kann spät kommen. */
  const endEdit = (id: string, sent?: string) => setEdits((all) => all.filter((e) => e.id !== id || (sent !== undefined && e.body.trim() !== sent)));
  // Mit dem Stand, den die Seite schon hat: das Eingabefeld steht sofort da und kein Tastendruck geht verloren.
  const [feed, setFeed] = useState(known);
  const [spot, setAnchor] = useState(typeof request === "object" && "anchor" in request ? request.anchor : undefined);
  // Eine angefangene Änderung geht vor: erst sie, dann der neue Kommentar an der Textstelle.
  const anchor = editing ? undefined : spot;
  const [only, setOnly] = useState(typeof request === "object" && "threads" in request ? request.threads : undefined);
  const [removing, setRemoving] = useState<PageComment>();
  const [showResolved, setShowResolved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const sending = useRef(false);
  /** Steht dieses Fenster noch? Eine späte Antwort gilt nicht dem, das inzwischen neu aufging. */
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const composer = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  // Abnahme G-3: „@“ im Kommentar öffnet dieselbe Auswahl wie an Aufgaben; gespeichert wird der Text mit
  // `[Titel](based://<art>/<id>)`. Gäste haben nur ihre Kopie der Seite, dort gibt es nichts zu wählen.
  const mentionClient = isGuest() ? undefined : client;
  const mention = useComposeMention(mentionClient, setDraft);
  const editMention = useComposeMention(mentionClient, (body) => { if (editing) write(editing.id, body); });
  const writes = anchor !== undefined && feed?.canComment === true;
  useEffect(() => { if (writes) composer.current?.querySelector("textarea")?.focus(); }, [writes]);
  // Das Menü gibt den Fokus beim Schließen an seinen Knopf zurück; das Feld bekommt ihn danach.
  useEffect(() => {
    if (!editing?.id) return;
    const frame = requestAnimationFrame(() => editor.current?.querySelector("textarea")?.focus());
    return () => cancelAnimationFrame(frame);
  }, [editing?.id]);
  const ask = usePageAsk(api, pageID);
  const { reload, working } = ask;
  const load = useCallback(async () => {
    if (sending.current) return;
    void reload();
    const id = ++sequence.current;
    try {
      const result = await discuss(client, api, pageID);
      if (id === sequence.current) { setFeed(result); onFeed(result); setError(""); }
    } catch (e) {
      if (id === sequence.current) { 
        // Netz kurz weg: was dasteht, bleibt stehen (sonst verschwände das Feld mitten im Tippen).
        if (e instanceof ShareAPIError && [401, 403, 404].includes(e.status)) setFeed(undefined);
        setError(shareErrorMessage(e));
      }
    }
  }, [client, api, pageID, onFeed, reload]);
  useEffect(() => {
    void load();
    // Solange ein Agent arbeitet, soll seine Antwort bald dastehen.
    const timer = setInterval(() => { if (!document.hidden) void load(); }, working ? 3000 : 15000);
    return () => { sequence.current++; clearInterval(timer); };
  }, [load, agents, working]);
  /** Eine Änderung zur Zeit; danach kommt der neue Stand. Bei einem Fehler bleibt stehen, was geschrieben ist. */
  const run = async (work: () => Promise<unknown>, done: () => void) => {
    if (sending.current) return;
    sending.current = true;
    sequence.current++;
    setBusy(true);
    let failed = "";
    try { await work(); done(); } catch (e) { failed = shareErrorMessage(e); }
    sending.current = false;
    setBusy(false);
    await load();
    if (failed) setError(failed);
  };
  const change = (id: string, to: Change, done: () => void = () => undefined) => run(async () => {
    const q = { op: "changePageComment" as const, pageID, id, change: to };
    if (!isGuest()) await ("body" in to ? client.agents(q) : runUndoable(client, { op: "agents", q }, "remove" in to ? "Comment deleted" : to.resolved ? "Comment resolved" : "Comment reopened", () => void load()));
    else if (api) await api.changePageComment(pageID, id, to);
  }, done);
  // An einer Textstelle beginnt immer ein Mensch das Gespräch; gefragt wird dann in einer Antwort darauf.
  const asking = anchor ? undefined : ask.agent;
  const post = () => {
    const body = draft.trim();
    if (!feed?.canComment || !body) return;
    void run(() => asking ? ask.send(asking, body, reply?.id) : discuss(client, api, pageID, { body, ...(reply ? { threadID: reply.id } : anchor && { anchor }) }), () => {
      settle({ draft: body });
      if (!mounted.current) return;
      setDraft((d) => (d.trim() === body ? "" : d));
      setReply(undefined);
      if (anchor) close();
    });
  };
  const save = () => {
    const body = editing?.body.trim();
    if (editing && body) void change(editing.id, { body }, () => { settle({ edit: { id: editing.id, body } }); endEdit(editing.id, body); });
  };
  const replies = new Map<string, PageComment[]>();
  const roots: PageComment[] = [];
  for (const c of feed?.comments ?? []) {
    if (!c.threadID) roots.push(c);
    else {
      if (!replies.has(c.threadID)) replies.set(c.threadID, []);
      replies.get(c.threadID)!.push(c);
    }
  }
  // Wird der Wortlaut gelöscht, sagt es das Gespräch sofort und nicht erst beim nächsten Abgleich (26.12.2026).
  useSyncExternalStore(text?.placed.subscribe ?? unchanged, text?.placed.get ?? nowhere);
  // Gehen die Kommentare zusammen mit der Seite auf, zeichnet der Editor die Stellen erst danach: kurz nachsehen, statt
  // „No longer in the text“ stehen zu lassen.
  const [looks, look] = useReducer((n: number) => n + 1, 0);
  const inText = !!text && !text.gone;
  const unplaced = inText && looks < 10 && roots.some((r) => r.anchor && !r.resolvedAtMs && !text.reveal(r.id));
  useEffect(() => {
    if (!unplaced) return;
    const timer = setTimeout(look, 100);
    return () => clearTimeout(timer);
  }, [unplaced, looks]);
  // Nach dem Erledigen oder Löschen des letzten Gesprächs einer Stelle steht wieder alles da.
  const here = only && !editing && roots.some((r) => only.includes(r.id) && !r.resolvedAtMs) ? only : undefined;
  const open = roots.filter((r) => !r.resolvedAtMs && (!here || here.includes(r.id))), resolved = here ? [] : roots.filter((r) => r.resolvedAtMs);
  const entry = (c: PageComment) => {
    const actions = [
      ...(c.canEdit ? [{ label: "Edit", onSelect: () => setEdits((all) => [...all.filter((e) => e.id !== c.id && e.body !== feed?.comments.find((x) => x.id === e.id)?.body), all.find((e) => e.id === c.id) ?? { id: c.id, body: c.body }]) }] : []),
      ...(c.canDelete ? [{ label: "Delete", danger: true, onSelect: () => setRemoving(c) }] : []),
    ];
    return <article key={c.id} data-testid="page-comment">
      <header>
        <strong className="t-label">{c.name}</strong>
        <time className="t-meta" dateTime={new Date(c.atMs).toISOString()} title={new Date(c.atMs).toLocaleString()}>{ago(c.atMs, now)}{c.editedAtMs ? " · edited" : ""}{c.from === "notion" ? " · from Notion" : ""}</time>
        {editing?.id !== c.id && <span className="discussion-actions">
          {c.canResolve && !c.resolvedAtMs && <BasedIconButton label="Resolve" icon={<Icon name="check" size={16} />} disabled={busy}
            onClick={() => void change(c.id, { resolved: true })} />}
          {actions.length > 0 && <BasedMenu label={`Actions for comment by ${c.name}`} icon={<Icon name="more" size={16} />} variant="ghost" align="end" items={actions} />}
        </span>}
      </header>
      {editing?.id === c.id ? <div ref={editor} onInput={editMention.onInput} onKeyDown={(e) => {
        if (e.defaultPrevented || e.nativeEvent.isComposing) return;
        if (document.querySelector("dialog[open], [role=listbox], [role=menu]")) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!busy) endEdit(c.id); }
        else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); if (!busy && editing.body.trim()) save(); }
      }}>
        <BasedTextArea label="Edit comment" autoFocus rows={3} value={editing.body} {...nearLimit(editing.body)} disabled={busy} onChange={(body) => write(c.id, body)} />
        <span className="discussion-edit">
          <BasedButton variant="ghost" label="Cancel" keys="Escape" disabled={busy} onClick={() => endEdit(c.id)} />
          <BasedButton variant="primary" label="Save" keys="Mod+Enter" disabled={busy || !editing.body.trim()} onClick={save} />
        </span>
      </div> : c.author === "agent" ? <>
        <p className="t-meta">{answerLine(c, feed?.comments ?? [])}</p>
        <AgentText text={c.body} testID="page-agent-answer" />
      </> : <p><MentionText text={c.body} /></p>}
      {ask.feed?.orders.filter((o) => o.messageID === c.id).map((o) => <OrderStatus key={o.id} order={o} busy={busy} onStop={(id) => void run(() => ask.cancel(id), () => undefined)} />)}
    </article>;
  };
  const quote = (words: string, show?: () => void, missing = false) => <blockquote className="discussion-quote t-desc" data-testid="comment-quote">
    <span>{words}</span>
    {show ? <BasedButton variant="ghost" label="Show in text" onClick={show} /> : missing ? <span className="t-meta">No longer in the text</span> : null}
  </blockquote>;
  const thread = (root: PageComment) => <section key={root.id} className="discussion-thread" aria-label={"Thread by " + root.name} data-resolved={root.resolvedAtMs ? "" : undefined}>
    {root.anchor && quote(root.anchor.quote, root.resolvedAtMs ? undefined : text?.reveal(root.id), !root.resolvedAtMs && (text?.gone ? text.gone(root.anchor) : inText && !unplaced))}
    {entry(root)}
    {replies.get(root.id)?.map(entry)}
    {root.resolvedAtMs ? <footer className="discussion-resolved">
      <span className="t-meta">Resolved{root.resolvedBy ? ` by ${root.resolvedBy}` : ""} · {ago(root.resolvedAtMs, now)}</span>
      {root.canResolve && <BasedButton variant="ghost" label="Reopen" disabled={busy} onClick={() => void change(root.id, { resolved: false })} />}
    </footer>
      : feed?.canComment && !editing && reply?.id !== root.id && <BasedButton variant="ghost" label="Reply" disabled={busy} onClick={() => { setReply(root); composer.current?.querySelector("textarea")?.focus(); }} />}
  </section>;
  // Der Kommentar wurde anderswo gelöscht, während man ihn änderte: Der Text bleibt zum Kopieren da.
  const orphan = editing && feed && !feed.comments.some((c) => c.id === editing.id) ? editing : undefined;
  const removingReplies = removing && !removing.threadID ? replies.get(removing.id)?.length ?? 0 : 0;
  return <>
    <BasedInlineForm title="Comments" onClose={close} busy={busy} restored={!!draft.trim() || !!editing}
      onSubmit={() => { if (removing) return; if (orphan) return; if (editing) save(); else post(); }} testID="page-discussion" actions={<>
        {isGuest() && <BasedButton variant="ghost" label="Refresh" disabled={busy} onClick={() => void load()} />}
        <BasedButton variant="secondary" label="Close" disabled={busy} onClick={close} />
        {feed?.canComment && !editing && <BasedButton variant="primary" label={asking ? "Ask agent" : appShellPort() ? "Post" : reply ? "Post reply" : "Post comment"}
          busy={busy} disabled={!draft.trim()} onClick={post} />}
      </>}>
      {error && <p role="alert" className="t-desc">{error}</p>}
      {!feed && !error && <p className="t-desc">Loading comments…</p>}
      {feed && <>
        {anchor ? quote(anchor.quote) : <section className="page-discussion" data-editing={editing ? "" : undefined}>
          {!feed.canComment && !roots.length && <p className="t-desc">No comments yet.</p>}
          {open.map(thread)}
          {resolved.length > 0 && <BasedButton variant="ghost" label={showResolved ? "Hide resolved" : `Show resolved (${resolved.length})`} onClick={() => setShowResolved(!showResolved)} />}
          {(showResolved || resolved.some((r) => r.id === editing?.id || replies.get(r.id)?.some((c) => c.id === editing?.id))) && resolved.map(thread)}
          {here && roots.length > open.length && <BasedButton variant="ghost" label="Show all comments" onClick={() => setOnly(undefined)} />}
        </section>}
        {orphan ? <div ref={editor}>
          <p role="status" className="t-desc">This comment was deleted. Your text is still here to copy.</p>
          <BasedTextArea label="Edit comment" rows={3} value={orphan.body} {...nearLimit(orphan.body)} onChange={(body) => write(orphan.id, body)} />
          <span className="discussion-edit"><BasedButton variant="ghost" label="Discard" onClick={() => endEdit(orphan.id)} /></span>
        </div> : null}
        {editing ? null : feed.canComment ? <div ref={composer} onInput={mention.onInput}>
          {reply && <BasedButton variant="ghost" label="Start a new thread" onClick={() => setReply(undefined)} />}
          <BasedTextArea rows={3} value={draft} {...nearLimit(draft)} disabled={busy} onChange={setDraft} labelHidden={!reply && !anchor && !here} placeholder="Add a comment…"
            label={reply ? "Reply to " + reply.name + " · " + mentionPlain(reply.body).slice(0, 48) : anchor ? "Comment on this text" : here ? "New comment on the page" : "New comment"} />
          {anchor ? <BasedButton variant="ghost" label="Comment on the whole page instead" onClick={() => setAnchor(undefined)} />
            // Das Menü gibt den Fokus an seinen Knopf zurück, den es dann nicht mehr gibt; das Feld bekommt ihn danach.
            : <AgentPicker ask={ask} busy={busy} onChosen={() => requestAnimationFrame(() => composer.current?.querySelector("textarea")?.focus())} />}
          <p className="t-desc">{asking ? `${asking.name} reads only this conversation and answers here. Everyone with access to this page sees it.` : "Visible to everyone with access to this page."}</p>
        </div> : roots.length ? <p className="t-desc">You can read comments on this page, not write them.</p> : null}
      </>}
    </BasedInlineForm>
    {mention.dialog}{editMention.dialog}
    <BasedConfirm open={!!removing} onClose={() => setRemoving(undefined)} title={removingReplies ? "Delete this thread?" : "Delete this comment?"}
      description={removingReplies ? `The comment and ${removingReplies === 1 ? "its reply" : `its ${removingReplies} replies`} are deleted for everyone.${isGuest() ? " This can't be undone." : " You can undo this."}` : `It is deleted for everyone.${isGuest() ? " This can't be undone." : " You can undo this."}`}
      actionLabel="Delete" busy={busy} onConfirm={async () => {
        if (!removing) return;
        await change(removing.id, { remove: true }, () => { if (reply?.id === removing.id) setReply(undefined); endEdit(removing.id); });
      }} />
  </>;
}
