// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useState } from "react";
import { BasedButton, BasedDialog, BasedField } from "@based/ui/astryx";
import { routeToHash, type Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { jobs } from "../shell/workspaceJobs.js";

type Match = { id: string; title: string; detail: string; block?: string };

export async function relatedPassages(client: Pick<StoreClient, "backlinks" | "unlinkedMentions" | "search">, page: string, title: string, query: string) {
  const results = new Map<string, Match>();
  if (!query) {
    const [links, mentions] = await Promise.all([client.backlinks(page), client.unlinkedMentions(page)]);
    for (const link of links) {
      if (link.id !== page && !link.trashed) results.set(link.id, { id: link.id, title: link.title, detail: "Links to this page" });
    }
    for (const m of mentions) {
      if (m.pageID !== page) results.set(m.pageID, { id: m.pageID, title: m.pageTitle, detail: m.snippet, block: m.blockID });
    }
  }
  const term = query || (title !== "Untitled" ? title.trim() : "");
  if (term && results.size < 12) {
    const found = await client.search(term, 13);
    for (const hit of found?.hits ?? []) {
      if (hit.pageID !== page && !results.has(hit.pageID)) {
        results.set(hit.pageID, { id: hit.pageID, title: hit.title, detail: hit.snippet || hit.path || "Title match" });
      }
    }
  }
  return [...results.values()].slice(0, 12);
}

export function RelatedPassages({ client, id, close, onNavigate }: {
  client: StoreClient; id: string; close(): void; onNavigate?: ((route: Route) => void) | undefined;
}) {
  const title = client.getState().titles.get(id) ?? "";
  const [text, setText] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [matches, setMatches] = useState<Match[] | "error">();
  const query = text.trim();
  useEffect(() => {
    let live = true;
    setMatches(undefined);
    const timer = setTimeout(() => {
      void relatedPassages(client, id, title, query).then(
        items => { if (live) setMatches(items); },
        () => { if (live) setMatches("error"); },
      );
    }, query ? 140 : 0);
    return () => { clearTimeout(timer); live = false; };
  }, [client, id, title, query, attempt]);
  const route = (m: Match): Route => ({ name: "page", id: m.id, ...(m.block ? { block: m.block } : {}) });
  const open = (m: Match) => {
    close();
    if (onNavigate) onNavigate(route(m));
    else location.hash = routeToHash(route(m));
  };
  return <BasedDialog open title={jobs.recall} subtitle={title ? "From “" + title + "”" : "From this page"} width={540}
    onClose={close} testID="related-passages">
    <BasedField autoFocus type="search" label="Search workspace" placeholder="Search for a name or phrase" value={text} onChange={setText}
      onEnter={() => { if (matches && matches !== "error" && matches[0]) open(matches[0]); }} />
    {!matches ? <p role="status" className="t-desc">Looking for related pages…</p>
      : matches === "error" ? <div role="alert">Couldn’t load related pages. <BasedButton label="Try again" onClick={() => setAttempt(n => n + 1)} /></div>
      : matches.length === 0 ? <p role="status" className="t-desc">{query ? "No other pages match. Try a shorter phrase." : "No links or mentions yet. Search for a phrase from this page to find related work."}</p>
      : <section aria-label="Related results">
        <p className="t-meta">{query ? "Workspace matches" : "Links, mentions and title matches"}</p>
        {matches.map(m => <a key={m.id} className="related-hit" href={"#" + routeToHash(route(m))} onClick={e => {
          e.preventDefault();
          open(m);
        }}>
          <strong>{m.title || "Untitled"}</strong>
          <span className="t-desc">{m.detail}</span>
        </a>)}
      </section>}
  </BasedDialog>;
}
