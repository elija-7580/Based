// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { ChangePreview } from "../components/ChangePreview.js";
import { guarded } from "../shell/ViewBoundary.js";
import { useEffect, useRef, useState } from "react";
import { showsBrowser } from "@based/brain/agent-browser";
import { BasedButton, BasedDialog, useChecked } from "@based/ui/astryx";
import { ShowBrowser } from "../chat/AgentBrowserPanel.js";
import { ApprovalDetails } from "../home/ApprovalDetails.js";
import { MAIL_UNCHECKED, useMailEnvelope } from "../home/useMailEnvelope.js";
import type { StoreClient, ShellState } from "../worker/client.js";
import type { Review } from "./approval.js";

export const ApprovalDialog = guarded("ApprovalDialog", ApprovalDialogContent);
function ApprovalDialogContent({ client, snapshot, request, onClose }: {
  client: StoreClient; snapshot: ShellState["agents"]; request?: string; onClose: () => void;
}) {
  const [items, setItems] = useState<Review[]>();
  const [selected, setSelected] = useState<Review>();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const locked = useRef(false);
  const initial = useRef(request);
  useEffect(() => {
    let live = true;
    // The usual agent snapshot is capped at 200 runs. Query all pending
    // requests while this dialog is open, including muted and cleared alerts.
    void client.agents<Review[]>({ op: "pendingReviews" }).then(rows => {
      if (!live) return;
      setItems(rows);
      setFailed(false);
      if (initial.current) {
        const match = rows.find(row => row.id === initial.current);
        initial.current = undefined;
        if (match) setSelected(match);
        else setMessage("This request is no longer pending.");
      }
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, snapshot, refresh]);

  const stale = selected && !items?.some(item => item.id === selected.id && item.revision === selected.revision);
  const mail = useMailEnvelope(selected?.tool, selected?.input);
  const free = useChecked(!mail.needed || !!mail.envelope);
  const decide = async (ok: boolean) => {
    if (!selected || (ok && !free) || stale || failed || locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      const status = await client.agents<string>({ op: "reviewRequest", id: selected.id, revision: selected.revision, ok });
      setMessage(!ok ? "Request declined." : status === "queued" ? "Allowed. Waiting for the server." :
        status === "done" ? "Request completed." : "Check the run for its result.");
      setItems(rows => rows?.filter(row => row.id !== selected.id));
    } catch {
      setItems(undefined);
      setMessage("Could not confirm the decision. Check the latest request before trying again.");
    } finally {
      setSelected(undefined);
      setRefresh(n => n + 1);
      locked.current = false;
      setBusy(false);
    }
  };

  return <BasedDialog open busy={busy} onClose={onClose} title="AI requests" testID="inbox-requests"
    subtitle="Clearing a notification leaves the request pending. Check the app, action and details before allowing it."
    actions={selected && !failed && !stale ? <>
      <BasedButton label="Back" variant="ghost" disabled={busy} onClick={() => setSelected(undefined)} />
      <BasedButton label="Decline" disabled={busy} onClick={() => void decide(false)} />
      <BasedButton label="Allow once" variant="primary" disabled={busy || !free} onClick={() => void decide(true)} />
    </> : <BasedButton label="Close" onClick={onClose} />}>
    {message ? <p role="status">{message}</p> : null}
    {failed ? <><p role="alert">Could not load requests.</p><BasedButton label="Retry" onClick={() => setRefresh(n => n + 1)} /></>
      : !items ? <p role="status">Loading requests…</p>
      : stale ? <><p role="alert">This request changed or was answered elsewhere.</p><BasedButton label="View pending requests" onClick={() => setSelected(undefined)} /></>
      : selected ? <section className="inbox-request">
        <p className="t-meta">{selected.app} · {selected.tool} · {new Date(selected.askedAt).toLocaleString()}</p>
        <h2 className="t-heading">{selected.question}</h2>
        <p>{selected.effect}</p>
        {mail.needed ? null : <ChangePreview text={selected.preview} />}
        {mail.needed ? <ApprovalDetails input={selected.input} envelope={mail.envelope} mail />
          : showsBrowser(selected.tool) ? null : <pre tabIndex={0} aria-label="Request details">{selected.details}</pre>}
        <ShowBrowser tool={selected.tool} input={selected.input} name={selected.app} />
        {mail.failed ? <p role="alert">{MAIL_UNCHECKED}</p> : null}
      </section>
      : items.length === 0 ? <p>No pending requests.</p> :
        <ul className="group">{items.map(row => <li className="row" key={row.id}>
          <div className="grow inbox-text"><strong>{row.question}</strong><span className="t-meta">{row.app} · {row.tool}</span></div>
          <BasedButton label="Review" ariaLabel={`Review: ${row.question}`} onClick={() => { setMessage(""); setSelected(row); }} />
        </li>)}</ul>}
  </BasedDialog>;
}
