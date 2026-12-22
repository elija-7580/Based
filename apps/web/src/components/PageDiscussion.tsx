// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ShareAPI, shareErrorMessage, type PageComment } from "@based/sync";
import { BasedButton, BasedConfirm, BasedDialog, BasedIconButton, BasedMenu, BasedTextArea } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { useNow } from "../home/hooks.js";
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { ago } from "../team/routines.js";
import { shareHost } from "./shareModel.js";
import "./pageDiscussion.css";

type Props = { client: StoreClient; pageID: string; title: string };
type Feed = { comments: PageComment[]; canComment: boolean };

/**
 * Kommentare stehen als Records im eigenen Workspace und werden wie Seiten abgeglichen: der Besitzer liest und schreibt
 * sie deshalb hier, auch offline. Gäste haben sie nicht in ihrer Kopie, für sie fragt die App den Server.
 */
async function discuss(client: StoreClient, api: ShareAPI | undefined, pageID: string, message?: { body: string; threadID?: string }): Promise<Feed | undefined> {
  if (!isGuest()) {
    const result = await client.agents<Feed>({ op: "pageDiscussion", pageID, ...(message && { message }) });
    return message ? undefined : result;
  }
  if (!api) throw new Error("Reconnect to the shared page.");
  if (!message) return api.pageComments(pageID);
  await api.addPageComment(pageID, message.body, message.threadID);
  return undefined;
}

/** Kommentare in offenen Gesprächen: das, was noch jemand lesen oder beantworten soll. */
function openCount(comments: readonly PageComment[]): number {
  const done = new Set(comments.filter((c) => c.resolvedAtMs).map((c) => c.id));
  return comments.filter((c) => !done.has(c.threadID ?? c.id)).length;
}

export function PageDiscussion(props: Props) {
  const [open, setOpen] = useState(false);
  const config = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const api = useMemo(() => config?.token && shareHost(config.url)
    ? new ShareAPI({ url: config.url, token: config.token }) : undefined, [config]);
  useEffect(() => setOpen(false), [config, props.pageID]);
  // Der Worker schickt einen neuen Stand, wenn ein Kommentar dazukommt (auch von einem anderen Gerät oder Gast).
  const agents = useSyncExternalStore(props.client.subscribe, () => props.client.getState().agents);
  const [count, setCount] = useState(0);
  const { client, pageID } = props;
  useEffect(() => {
    let live = true;
    void discuss(client, api, pageID).then((f) => { if (live) setCount(openCount(f?.comments ?? [])); }, () => undefined);
    return () => { live = false; };
  }, [client, api, pageID, agents, open]);
  const icon = <Icon name="comments" size={18} />;
  return <>
    {count ? <BasedButton variant="ghost" label={String(count)} ariaLabel={`Page comments, ${count}`} icon={icon} onClick={() => setOpen(true)} />
      : <BasedIconButton label="Page comments" testID="page-comments" icon={icon} onClick={() => setOpen(true)} />}
    {open && <Discussion key={props.pageID} {...props} api={api} close={() => setOpen(false)} />}
  </>;
}

type Change = { body: string } | { resolved: boolean } | { remove: true };

function Discussion({ client, pageID, title, api, close }: Props & { api: ShareAPI | undefined; close: () => void }) {
  const agents = useSyncExternalStore(client.subscribe, () => client.getState().agents);
  const now = useNow(30_000);
  const [feed, setFeed] = useState<Feed>();
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState<PageComment>();
  const [editing, setEditing] = useState<{ id: string; body: string }>();
  const [removing, setRemoving] = useState<PageComment>();
  const [showResolved, setShowResolved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const sending = useRef(false);
  const composer = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  // Das Menü gibt den Fokus beim Schließen an seinen Knopf zurück; das Feld bekommt ihn danach.
  useEffect(() => {
    if (!editing?.id) return;
    const frame = requestAnimationFrame(() => editor.current?.querySelector("textarea")?.focus());
    return () => cancelAnimationFrame(frame);
  }, [editing?.id]);
  const load = useCallback(async () => {
    if (sending.current) return;
    const id = ++sequence.current;
    try {
      const result = await discuss(client, api, pageID);
      if (id === sequence.current) { setFeed(result); setError(""); }
    } catch (e) {
      if (id === sequence.current) { setFeed(undefined); setError(shareErrorMessage(e)); }
    }
  }, [client, api, pageID]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 15000);
    return () => { sequence.current++; clearInterval(timer); };
  }, [load, agents]);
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
    if (!isGuest()) await client.agents({ op: "changePageComment", pageID, id, change: to });
    else if (api) await api.changePageComment(pageID, id, to);
  }, done);
  const post = () => {
    if (!feed?.canComment || !draft.trim()) return;
    void run(() => discuss(client, api, pageID, { body: draft.trim(), ...(reply && { threadID: reply.id }) }), () => { setDraft(""); setReply(undefined); });
  };
  const save = () => {
    if (editing?.body.trim()) void change(editing.id, { body: editing.body.trim() }, () => setEditing(undefined));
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
  const open = roots.filter((r) => !r.resolvedAtMs), resolved = roots.filter((r) => r.resolvedAtMs);
  const entry = (c: PageComment) => {
    const actions = [
      ...(c.canEdit ? [{ label: "Edit", onSelect: () => setEditing({ id: c.id, body: c.body }) }] : []),
      ...(c.canDelete ? [{ label: "Delete", danger: true, onSelect: () => setRemoving(c) }] : []),
    ];
    return <article key={c.id} data-testid="page-comment">
      <header>
        <strong className="t-label">{c.name}</strong>
        <time className="t-meta" dateTime={new Date(c.atMs).toISOString()} title={new Date(c.atMs).toLocaleString()}>{ago(c.atMs, now)}{c.editedAtMs ? " · edited" : ""}</time>
        {editing?.id !== c.id && <span className="discussion-actions">
          {c.canResolve && !c.resolvedAtMs && <BasedIconButton label="Resolve" icon={<Icon name="check" size={16} />} disabled={busy}
            onClick={() => void change(c.id, { resolved: true })} />}
          {actions.length > 0 && <BasedMenu label={`Actions for comment by ${c.name}`} icon={<Icon name="more" size={16} />} variant="ghost" align="end" items={actions} />}
        </span>}
      </header>
      {editing?.id === c.id ? <div ref={editor}>
        <BasedTextArea label="Edit comment" rows={3} value={editing.body} maxLength={8000} disabled={busy} onChange={(body) => setEditing({ id: c.id, body })} />
        <span className="discussion-edit">
          <BasedButton variant="ghost" label="Cancel" disabled={busy} onClick={() => setEditing(undefined)} />
          <BasedButton variant="primary" label="Save" disabled={busy || !editing.body.trim()} onClick={save} />
        </span>
      </div> : <p>{c.body}</p>}
    </article>;
  };
  const thread = (root: PageComment) => <section key={root.id} className="discussion-thread" aria-label={"Thread by " + root.name} data-resolved={root.resolvedAtMs ? "" : undefined}>
    {entry(root)}
    {replies.get(root.id)?.map(entry)}
    {root.resolvedAtMs ? <footer className="discussion-resolved">
      <span className="t-meta">Resolved{root.resolvedBy ? ` by ${root.resolvedBy}` : ""} · {ago(root.resolvedAtMs, now)}</span>
      {root.canResolve && <BasedButton variant="ghost" label="Reopen" disabled={busy} onClick={() => void change(root.id, { resolved: false })} />}
    </footer>
      : feed?.canComment && !editing && reply?.id !== root.id && <BasedButton variant="ghost" label="Reply" disabled={busy} onClick={() => { setReply(root); composer.current?.querySelector("textarea")?.focus(); }} />}
  </section>;
  const removingReplies = removing && !removing.threadID ? replies.get(removing.id)?.length ?? 0 : 0;
  return <>
    <BasedDialog open title="Comments" subtitle={title} onClose={close} form busy={busy}
      onSubmit={() => { if (removing) return; if (editing) save(); else post(); }} testID="page-discussion" actions={<>
        {isGuest() && <BasedButton variant="ghost" label="Refresh" disabled={busy} onClick={() => void load()} />}
        <BasedButton variant="secondary" label="Close" disabled={busy} onClick={close} />
        {feed?.canComment && !editing && <BasedButton variant="primary" label={reply ? "Post reply" : "Post comment"}
          busy={busy} disabled={!draft.trim()} onClick={post} />}
      </>}>
      {error && <p role="alert" className="t-desc">{error}</p>}
      {!feed && !error && <p className="t-desc">Loading comments…</p>}
      {feed && <>
        <section className="page-discussion" data-editing={editing ? "" : undefined}>
          {!open.length && <p className="t-desc">{resolved.length ? "No open comments." : "No comments yet."}</p>}
          {open.map(thread)}
          {resolved.length > 0 && <BasedButton variant="ghost" label={showResolved ? "Hide resolved" : `Show resolved (${resolved.length})`} onClick={() => setShowResolved(!showResolved)} />}
          {showResolved && resolved.map(thread)}
        </section>
        {editing ? null : feed.canComment ? <div ref={composer}>
          {reply && <BasedButton variant="ghost" label="Start a new thread" onClick={() => setReply(undefined)} />}
          <BasedTextArea rows={3} value={draft} maxLength={8000} disabled={busy} onChange={setDraft}
            label={reply ? "Reply to " + reply.name + " · " + reply.body.slice(0, 48) : "New comment"} />
          <p className="t-desc">Anyone with access to this page can read comments.</p>
        </div> : <p className="t-desc">You can read comments on this page.</p>}
      </>}
    </BasedDialog>
    <BasedConfirm open={!!removing} onClose={() => setRemoving(undefined)} title={removingReplies ? "Delete this thread?" : "Delete this comment?"}
      description={removingReplies ? `The comment and ${removingReplies === 1 ? "its reply" : `its ${removingReplies} replies`} are deleted for everyone. This can't be undone.` : "It is deleted for everyone. This can't be undone."}
      actionLabel="Delete" busy={busy} onConfirm={async () => {
        if (!removing) return;
        await change(removing.id, { remove: true }, () => { if (reply?.id === removing.id) setReply(undefined); if (editing?.id === removing.id) setEditing(undefined); });
      }} />
  </>;
}
