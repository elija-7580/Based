// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { LiveNotion, clearNotion } from "@based/brain/mcp";
import { activeMcpRuntime, type McpRuntime } from "../chat/mcp.js";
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
export async function searchNotion(query:string, signal?:AbortSignal) {
  const api = liveNotion();
  if (!api) return [];
  const seq = ++last;
  await new Promise(resolve => setTimeout(resolve,250));
  if (seq!==last || signal?.aborted) return [];
  const hits = await api.search(query,signal);
  return hits.map(h => ({id:h.id,title:h.title,detail:[h.icon,"Notion",h.database?"Database":"Page"].filter(Boolean).join(" · ")}));
}
