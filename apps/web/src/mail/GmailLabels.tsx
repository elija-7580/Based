// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState } from "react";
import type { MailThreadSummary } from "@based/brain/mail";
import { BasedButton, BasedDialog, BasedField } from "@based/ui/astryx";
import { gmailLabels, supportsGmailLabels, type GmailLabel } from "./gmail.js";
import type { MailState, MailStore } from "./store.js";
import "./review.css";

const reason = (e: unknown) => e instanceof Error ? e.message : "Could not load labels. Try again.";

export function GmailLabelsButton({ rows, s, store }: { rows: MailThreadSummary[]; s: MailState; store: MailStore }) {
  // Freeze the target at open. A refresh or a newly arriving reply must never expand the selection.
  const [ids, setIds] = useState<string[]>();
  const account = s.accounts.find(a => a.id === rows[0]?.accountId);
  if (!account || !supportsGmailLabels(account) || rows.some(row => row.accountId !== account.id)) return null;

  return <>
    <BasedButton label="Labels" variant="ghost" onClick={() => {
      const selection = [...new Set(rows.flatMap(row => row.messageIds))];
      if (selection.length > 200) { store.notify("Select up to 200 messages from one account.", "error"); return; }
      setIds(selection);
    }} />
    {ids && <LabelsDialog ids={ids} store={store} email={account.email} onClose={() => setIds(undefined)} />}
  </>;
}

function LabelsDialog({ ids, store, email, onClose }: { ids: string[]; store: MailStore; email: string; onClose: () => void }) {
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void gmailLabels(ids).then(list => { if (live) setLabels(list); }, e => { if (live) setError(reason(e)); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [ids, attempt]);

  const visible = labels.filter(label => label.name.toLowerCase().includes(query.trim().toLowerCase()));
  async function change(label: string, add: boolean) {
    if (busy) return;
    setBusy(true); setChanged(true); setError("");
    try { setLabels(await gmailLabels(ids, { label, add })); }
    catch (e) { setError(reason(e)); }
    finally { setBusy(false); }
  }
  function close() {
    if (busy && changed) return;
    if (changed) void store.refresh();
    onClose();
  }
  return <BasedDialog open title="Gmail labels" subtitle={email + " · " + ids.length + (ids.length === 1 ? " message" : " messages")} onClose={close} busy={busy && changed} width={500} form testID="gmail-labels">
    <div className="mail-review">
      {labels.length > 5 && <BasedField type="search" label="Find a label" value={query} onChange={setQuery} />}
      {busy && <p role="status" className="t-meta">Syncing labels…</p>}
      {error && <div className="mail-review-tools">
        <p role="alert" className="mail-form-alert">{error}</p>
        <BasedButton label="Refresh" onClick={() => { setError(""); setBusy(true); setAttempt(n => n + 1); }} />
      </div>}
      {!busy && !error && !visible.length && <p className="t-desc">{labels.length ? "No matching labels." : "No custom labels are visible over IMAP. Check your label settings in Gmail."}</p>}
      {!!visible.length && <ul className="mail-archive-list" aria-label="Available labels">
        {visible.map(({ name, state }) => <li key={name} className="mail-review-tools">
          <span className="t-meta"><bdi>{name}</bdi> · {state === "all" ? "Applied" : state === "some" ? "Some messages" : "Not applied"}</span>
          {state !== "all" && <BasedButton label={state === "some" ? "Add to all" : "Add"} ariaLabel={"Add " + name} disabled={busy || !!error} onClick={() => void change(name, true)} />}
          {state !== "none" && <BasedButton label="Remove" ariaLabel={"Remove " + name} variant="ghost" disabled={busy || !!error} onClick={() => void change(name, false)} />}
        </li>)}
      </ul>}
      <div className="mail-review-tools">
        <span className="t-meta">Changes sync directly to Gmail.</span>
        <BasedButton label="Done" disabled={busy && changed} onClick={close} />
      </div>
    </div>
  </BasedDialog>;
}
