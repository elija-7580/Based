// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { isPageLike, isTrashed, plainText, titleOf } from "@based/core";
import { BasedActionStrip, BasedButton, BasedDialog, BasedObjectLink } from "@based/ui/astryx";
import { readMentions } from "../shell/composeMention.js";
import { routeToHash } from "../shell/router.js";
import type { PageReplica, StoreClient } from "../worker/client.js";

export function DraftPages({ client, field, text }: { client: StoreClient; field: RefObject<HTMLTextAreaElement | null>; text: string }) {
  const [selected, select] = useState<{ id: string; start: number; end: number; direction: HTMLTextAreaElement["selectionDirection"] }>();
  const pages = new Map<string, string>();
  for (const { ref, label } of readMentions(text)) if (ref.type === "page") pages.set(ref.id, label);
  if (!pages.size) return null;
  const preview = (id: string) => {
    const el = field.current;
    if (el) select({ id, start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection });
  };
  const close = () => {
    select(undefined);
    const el = field.current;
    if (!el || !selected) return;
    requestAnimationFrame(() => {
      if (el !== field.current || !el.isConnected || el.disabled || document.querySelector("dialog[open]")) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(selected.start, selected.end, selected.direction);
    });
  };
  return <>
    <BasedActionStrip label="Pages in this draft" testID="draft-pages">
      {[...pages].map(([id, label], i) => <BasedButton key={id} label={"@" + label} ariaLabel={`Preview page ${i + 1}: ${label}`} variant="ghost" onClick={() => preview(id)} />)}
    </BasedActionStrip>
    {selected && pages.has(selected.id) && <DraftPreview key={selected.id} id={selected.id} client={client} close={close} leave={() => select(undefined)} />}
  </>;
}

function DraftPreview({ id, client, close, leave }: { id: string; client: StoreClient; close: () => void; leave: () => void }) {
  const available = useSyncExternalStore(client.subscribe, () => client.getState().ready && client.getState().titles.has(id));
  const [page, setPage] = useState<PageReplica | null>();
  useEffect(() => {
    if (!available) { setPage(null); return; }
    let active = true;
    let opened: PageReplica | undefined;
    setPage(undefined);
    void client.openPage(id).then(replica => {
      if (!active) { replica.close(); return; }
      opened = replica;
      setPage(replica);
    }, () => { if (active) setPage(null); });
    return () => { active = false; opened?.close(); };
  }, [id, client, available]);
  const store = available && page ? page.store : undefined;
  useSyncExternalStore(store ? notify => store.observe(() => notify()) : () => () => undefined, () => store?.revision ?? -1);
  const block = store?.blocks.get(id);
  const valid = store && block && isPageLike(block) && !isTrashed(store, id);
  const title = valid ? titleOf(store, id) : "Page preview";
  const lines: string[] = [];
  if (valid) {
    for (const child of store.children("b:" + id).slice(0, 20)) {
      const row = store.blocks.get(child);
      if (!row || row.trashedAt !== undefined || row.parent !== "b:" + id || row.type !== "text") continue;
      const content = plainText(row.text).trim();
      if (content) lines.push(content.slice(0, 240));
      if (lines.length === 3) break;
    }
  }
  return <BasedDialog open title={title} onClose={close} testID="draft-page-preview" actions={<>
    <BasedButton label="Close" onClick={close} />
    {valid && <BasedObjectLink label="Open page" href={`#${routeToHash({ name: "page", id })}`} onOpen={leave} />}
  </>}>
    {valid ? (lines.length ? lines.map((line, i) => <p className="t-desc" key={i}>{line}</p>) : <p className="t-desc">No text to preview.</p>)
      : <p role="status" className="t-desc">{available && page === undefined ? "Opening…" : "Page unavailable. It may have been removed or access changed."}</p>}
  </BasedDialog>;
}
