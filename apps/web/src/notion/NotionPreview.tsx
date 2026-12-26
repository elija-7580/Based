// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { NotionPage } from "@based/brain/mcp";
import { BasedLinkRow } from "@based/ui/astryx";
import { objectAttr } from "../shell/objects.js";
import type { StoreClient } from "../worker/client.js";
import { mcpRuntime } from "../chat/mcp.js";
import { liveNotion } from "./runtime.js";

// A relation contains only the external ID. Keep the excerpt out of the editor and workspace.
export default function NotionPreview({id, client, open}: { id: string; client: StoreClient; open: () => void }) {
  const rt = mcpRuntime(client);
  useSyncExternalStore(rt.subscribe, rt.getState);
  const api = liveNotion(rt);
  const element = useRef<HTMLDivElement>(null);
  const [visible, show] = useState(false);
  const [preview, set] = useState<Pick<NotionPage, "icon" | "title" | "content" | "loaded" | "database">>();
  const [error, fail] = useState("");
  useEffect(() => {
    const observer = new IntersectionObserver(entries => show(entries.some(entry => entry.isIntersecting)));
    if (element.current) observer.observe(element.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    set(undefined);
    fail("");
    if (!api || !visible) return;
    const c = new AbortController();
    const timer = setTimeout(() => {
      void api.fetch(id, c.signal, false).then(({title, icon, content, database, loaded}) => {
        if (!c.signal.aborted) set({ title, icon, content:content.slice(0,240), loaded, database });
      }, e => {
        if (!c.signal.aborted) fail(e instanceof Error ? e.message : "Notion unavailable");
      });
    }, 250);
    return () => { clearTimeout(timer); c.abort(); };
  }, [api, id, visible]);
  const current = api && visible && preview;
  const status = !api ? "No access. Reconnect in Connections." : error ||
    (current ? (current.database ? "Database" : "Page") + " · Loaded " + new Date(current.loaded).toLocaleTimeString() : "Loading…");
  return <div ref={element} data-testid="notion-preview">
    <BasedLinkRow object={objectAttr("notion", id)} label={current ? [current.icon, current.title].filter(Boolean).join(" ") : "Notion"}
      meta={status} onClick={open} />
    {current && current.content ? <p className="t-desc">{current.content}</p> : null}
  </div>;
}
