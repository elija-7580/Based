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
    void discuss(client, api, pageID).then((f) => { if (live) setCount(f?.comments.length ?? 0); }, () => undefined);
    return () => { live = false; };
  }, [client, api, pageID, agents, open]);
  const icon = <Icon name="comments" size={18} />;
  return <>
    {count ? <BasedButton variant="ghost" label={String(count)} ariaLabel={`Page comments, ${count}`} icon={icon} onClick={() => setOpen(true)} />
      : <BasedIconButton label="Page comments" testID="page-comments" icon={icon} onClick={() => setOpen(true)} />}
    {open && <Discussion key={props.pageID} {...props} api={api} close={() => setOpen(false)} />}
  </>;
}

function Discussion({ client, pageID, title, api, close }: Props & { api: ShareAPI | undefined; close: () => void }) {
  const agents = useSyncExternalStore(client.subscribe, () => client.getState().agents);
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
  const submit = async () => {
    if (!feed?.canComment || sending.current || !draft.trim()) return;
    sending.current = true;
    sequence.current++;
    setBusy(true);
    try {
      const message = { body: draft.trim(), ...(reply && { threadID: reply.id }) };
      await discuss(client, api, pageID, message);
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
