// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ShareAPI, shareErrorMessage, type PageComment } from "@based/sync";
import { BasedButton, BasedDialog, BasedIconButton, BasedTextArea } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { shareHost } from "./shareModel.js";
import "./pageDiscussion.css";

type Props = { client: StoreClient; pageID: string; title: string };
type Feed = { comments: PageComment[]; canComment: boolean };

export function PageDiscussion(props: Props) {
  const [open, setOpen] = useState(false);
  const config = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const api = useMemo(() => config?.token && shareHost(config.url)
    ? new ShareAPI({ url: config.url, token: config.token }) : undefined, [config]);
  useEffect(() => setOpen(false), [config, props.pageID]);
  return <>
    <BasedIconButton label="Page comments" testID="page-comments" icon={<Icon name="comments" size={18} />} onClick={() => setOpen(true)} />
    {open && <Discussion key={props.pageID} {...props} api={api} close={() => setOpen(false)} />}
  </>;
}

function Discussion({ client, pageID, title, api, close }: Props & { api: ShareAPI | undefined; close: () => void }) {
  const [feed, setFeed] = useState<Feed>();
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState<PageComment>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const sending = useRef(false);
  const load = useCallback(async () => {
    if (sending.current) return;
    const id = ++sequence.current;
    try {
      if (!api && isGuest()) throw new Error("Reconnect to the shared page.");
      const result = await (api ? api.pageComments(pageID) : client.agents<Feed>({ op: "pageDiscussion", pageID }));
      if (id === sequence.current) { setFeed(result); setError(""); }
    } catch (e) {
      if (id === sequence.current) { setFeed(undefined); setError(shareErrorMessage(e)); }
    }
  }, [client, api, pageID]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 15000);
    return () => { sequence.current++; clearInterval(timer); };
  }, [load]);
  const submit = async () => {
    if (!feed?.canComment || sending.current || !draft.trim()) return;
    sending.current = true;
    sequence.current++;
    setBusy(true);
    try {
      const message = { body: draft.trim(), ...(reply && { threadID: reply.id }) };
      if (api) await api.addPageComment(pageID, message.body, message.threadID);
      else if (!isGuest()) await client.agents({ op: "pageDiscussion", pageID, message });
      else throw new Error("Reconnect to the shared page.");
      setDraft("");
      setReply(undefined);
      sending.current = false;
      await load();
    } catch (e) {
      setError(shareErrorMessage(e));
      setFeed(undefined);
    } finally { sending.current = false; setBusy(false); }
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
  const entry = (c: PageComment) => <article key={c.id}>
    <strong className="t-label">{c.name}</strong> <time className="t-meta">{new Date(c.atMs).toLocaleString()}</time>
    <p>{c.body}</p>
  </article>;
  return <BasedDialog open title="Comments" subtitle={title} onClose={close} form busy={busy}
    onSubmit={() => void submit()} testID="page-discussion" actions={<>
      <BasedButton variant="ghost" label="Refresh" disabled={busy} onClick={() => void load()} />
      <BasedButton variant="secondary" label="Close" disabled={busy} onClick={close} />
      {feed?.canComment && <BasedButton variant="primary" label={reply ? "Post reply" : "Post comment"}
        busy={busy} disabled={!draft.trim()} onClick={() => void submit()} />}
    </>}>
    {error && <p role="alert" className="t-desc">{error}</p>}
    {!feed && !error && <p className="t-desc">Loading comments…</p>}
    {feed && <>
      <section className="page-discussion">
        {!roots.length && <p className="t-desc">No comments yet.</p>}
        {roots.map(root => <section key={root.id} className="discussion-thread" aria-label={"Thread by " + root.name}>
          {entry(root)}
          {replies.get(root.id)?.map(entry)}
          {feed.canComment && <BasedButton variant="ghost" label="Reply" disabled={busy} onClick={() => setReply(root)} />}
        </section>)}
      </section>
      {feed.canComment ? <>
        {reply && <BasedButton variant="ghost" label="Start a new thread" onClick={() => setReply(undefined)} />}
        <BasedTextArea rows={3} value={draft} maxLength={8000} disabled={busy} onChange={setDraft}
          label={reply ? "Reply to " + reply.name + " · " + reply.body.slice(0, 48) : "New comment"} />
        <p className="t-desc">Anyone with access to this page can read comments.</p>
      </> : <p className="t-desc">You can read comments on this page.</p>}
    </>}
  </BasedDialog>;
}
