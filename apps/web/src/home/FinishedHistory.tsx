// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState } from "react";
import { dayText, type FinishedCursor, type FinishedPage, type HomeItem } from "@based/brain/home";
import { BasedButton, BasedDialog, BasedLinkRow } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";

/** The worker fixes the end of the interval on page one. Keep it stable while browsing. */
export function FinishedHistory({ client, sinceMs, onOpen, onClose }: {
  client: StoreClient; sinceMs: number; onOpen: (item: HomeItem) => void; onClose: () => void;
}) {
  const [request, setRequest] = useState<{ cursor?: FinishedCursor }>({});
  const [result, setResult] = useState<FinishedPage>();
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    let live = true;
    setStatus("loading");
    void client.agents<FinishedPage>({ op: "finishedSince", sinceMs, limit: 50, ...request }).then(page => {
      if (!live) return;
      setResult(prev => {
        if (!request.cursor || !prev) return page;
        const seen = new Set(prev.items.map(item => item.key));
        return { ...page, items: [...prev.items, ...page.items.filter(item => !seen.has(item.key))] };
      });
      setStatus("ready");
    }, () => { if (live) setStatus("error"); });
    return () => { live = false; };
  }, [client, sinceMs, request]);

  return <BasedDialog open title="Completed work" onClose={onClose} testID="finished-history"
    subtitle={"On this device since " + dayText(sinceMs, "dayYear")}>
    {result?.items.map(item => <section key={item.key}>
      {item.pageID || item.runID
        ? <BasedLinkRow label={item.title} meta={dayText(item.atMs, "dayYear")} onClick={() => onOpen(item)} />
        : <strong>{item.title}</strong>}
      {item.context && <p className="t-desc">{item.context}</p>}
    </section>)}
    {status === "loading" && <span role="status">Loading results…</span>}
    {status === "error" && <>
      <span role="alert">Couldn’t load the results.</span>
      <BasedButton label="Retry" onClick={() => setRequest({ ...request })} />
    </>}
    {status === "ready" && !result?.items.length && <span role="status">No completed work in this period.</span>}
    {status === "ready" && result?.nextCursor &&
      <BasedButton label="Show more" onClick={() => setRequest({ cursor: result.nextCursor! })} />}
  </BasedDialog>;
}
