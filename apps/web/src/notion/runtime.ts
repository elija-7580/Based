// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { LiveNotion, clearNotion, notionLink } from "@based/brain/mcp";
import { activeMcpRuntime, mcpRuntime, type McpRuntime } from "../chat/mcp.js";
import type { StoreClient } from "../worker/client.js";
import { isGuest } from "../shell/guest.js";
import { forgetNotionTitles } from "../shell/objectDirectory.js";

const clients = new WeakMap<object, LiveNotion>();
export function liveNotion(rt: McpRuntime | undefined = activeMcpRuntime()) {
  const conn = rt?.notionConnection();
  if (!rt || !conn || isGuest()) return;
  let live = clients.get(conn);
  if (!live) {
    const current = () => !isGuest() && activeMcpRuntime() === rt && rt.notionConnection() === conn;
    live = new LiveNotion(conn,current);
    clients.set(conn,live);
    const off = rt.subscribe(() => {
      if (!current()) { off(); clearNotion(conn); clients.delete(conn); forgetNotionTitles(); }
    });
  }
  return live;
}

let last = 0;
export async function searchNotion(query:string, signal?:AbortSignal, client?:StoreClient) {
  // The directory also serves local mentions and pickers. Do not initialize a connection
  // or send a search until the person explicitly selects Notion for this query.
  const raw = query.trim();
  const term = /^notion:\s*(.*)$/i.exec(raw)?.[1] ?? (!/\s/.test(raw) && notionLink(raw) ? raw : "");
  const seq = ++last;
  if (term.length < 2 || isGuest() || signal?.aborted) return [];
  await new Promise(resolve => setTimeout(resolve,250));
  if (seq!==last || signal?.aborted) return [];
  const rt = activeMcpRuntime() ?? (client && mcpRuntime(client));
  if (!rt?.notionConnection()) await rt?.ready();
  if (seq!==last || signal?.aborted) return [];
  const api = liveNotion(rt);
  if (!api) return [];
  const hits = await api.search(term,signal);
  return hits.map(h => ({id:h.id,title:h.title,detail:[h.icon,"Notion",h.database?"Database":"Page"].filter(Boolean).join(" · ")}));
}
