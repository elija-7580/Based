// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { readDeadline } from "../shell/readDeadline.js";
import { useEffect, useState } from "react";
import type { ChatHit } from "./search.js";
import type { StoreClient } from "../worker/client.js";

export function useChatSearch(client: StoreClient, query: string, titlesOnly = false, limit?: number, attempt = 0) {
  const q = query.trim();
  const [result, set] = useState<{ key: string; hits: ChatHit[]; error?: boolean; loading?: boolean }>();
  const key = JSON.stringify([q, titlesOnly, limit, attempt]);
  useEffect(() => {
    if (!q) { set(undefined); return; }
    let live = true;
    const timer = setTimeout(() => {
      void readDeadline(client.searchChats(q, titlesOnly, limit)).then(
        hits => { if (live) set({ key, hits }); },
        () => { if (live) set({ key, hits: [], error: true }); },
      );
    }, 140);
    return () => { live = false; clearTimeout(timer); };
  }, [client, key, q, titlesOnly, limit]);
  return result?.key === key ? result : { hits: [], loading: !!q, error: false };
}
