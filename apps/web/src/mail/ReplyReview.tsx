// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Rec, ScheduleData } from "@based/brain";
import {
  REVIEW_BATCH, REVIEW_MAX, SIGNATURE_CONTEXTS, reviewMarker, reviewPrompt, signatureSlot,
  type MailAccount, type ReplyReview, type ReviewSend,
} from "@based/brain/mail";
import { BasedButton, BasedConfirm, BasedDialog, BasedField, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";
import type { MailStore } from "./store.js";
import { SignatureFrame } from "./Signature.js";
import "./review.css";
import "./mail.css";

type Props = { account: MailAccount; store: MailStore; client?: StoreClient };
const reason = (e: unknown) => e instanceof Error ? e.message : "Could not load the review.";
const upgrade = "Update your Based server to use reply review.";

function DailySchedule({ client, account }: Pick<Props, "client" | "account">) {
  const [saved, setSaved] = useState<Rec<ScheduleData>>();
  const [time, setTime] = useState("08:00");
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!client) return;
    let live = true;
    void client.agents<Rec<ScheduleData>[]>({ op: "schedules" }).then(rows => {
      if (!live) return;
      const found = rows.find(s => s.data.prompt.startsWith(reviewMarker(account.id)));
      setSaved(found);
      if (found) setTime(found.data.when.replace(/^daily /, ""));
      setLoaded(true);
      setBusy(false);
    }, e => { if (live) { setError(reason(e)); setBusy(false); } });
    return () => { live = false; };
  }, [client, account.id]);

  async function run(action: "save" | "pause" | "now") {
    if (!client || !loaded || busy) return;
    if (action === "save" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) { setError("Use a time such as 08:00 or 17:30."); return; }
    setError(""); setStatus(""); setBusy(true);
    try {
      if (action === "now" && saved) {
        await client.agents({ op: "runSchedule", id: saved.id });
        setStatus("Queued in Routines. Refresh when it finishes.");
        return;
      }
      const when = "daily " + time;
      if (saved) {
        const patch = action === "pause" ? { enabled: false } : { when, enabled: true };
        await client.agents({ op: "updateSchedule", id: saved.id, patch });
        setSaved({ ...saved, data: { ...saved.data, ...patch } });
      } else {
        const schedule = await client.agents<Rec<ScheduleData>>({
          op: "createSchedule", when, name: "Daily replies · " + account.name, prompt: reviewPrompt(account.id),
        });
        setSaved(schedule);
      }
      setStatus(action === "pause" ? "Daily preparation paused." : "Scheduled in Routines.");
    } catch (e) { setError(reason(e)); } finally { setBusy(false); }
  }

  if (!client) return <p>Open Mail in the workspace to set up a daily routine.</p>;
  return <section className="mail-review" aria-label="Daily preparation">
    <h3 className="t-section">{saved?.data.enabled ? "Every day at " + saved.data.when.replace(/^daily /, "") : "Daily preparation is off"}</h3>
    <p>Based drafts up to {REVIEW_BATCH} replies to unanswered emails from the past 24 hours. You approve each reply before sending.</p>
    <p className="t-desc">Your model receives email excerpts. Workspace history may store them. With the app closed, this requires a synced server and a model with mail tools.</p>
    <BasedField label="Daily time" value={time} onChange={setTime} placeholder="08:00" disabled={busy} hint={saved?.data.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} />
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="mail-form-alert">{error}</p>}
    <div className="mail-review-tools">
      {saved?.data.enabled && <>
        <BasedButton label="Pause" variant="ghost" disabled={busy} onClick={() => void run("pause")} />
        <BasedButton label="Prepare now" disabled={busy} onClick={() => void run("now")} />
      </>}
      <BasedButton variant="primary" label={saved?.data.enabled ? "Save time" : "Enable daily replies"} disabled={busy || !loaded} onClick={() => void run("save")} />
    </div>
  </section>;
}

function ReviewPanel({ client, store, account }: Props) {
  const [tab, setTab] = useState("batch");
  const [loaded, setRows] = useState<ReplyReview[]>([]);
  const [more, setMore] = useState(false);
  const [at, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failure, setError] = useState("");
  const [info, setInfo] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [confirm, setConfirm] = useState(false);
  // Die Änderungen liegen im Mail-Speicher: Schließen und Kontowechsel bauen dieses Fenster neu auf.
  const [edits, setEdits] = useState<Record<string, string>>(() => Object.fromEntries(store.reviewEdits));
  const [slots, setSlots] = useState<Record<string, ReviewSend["signature"]>>(() => Object.fromEntries(store.reviewSlots));
  useSyncExternalStore(store.subscribe, store.getState);
  const defaultSlot = signatureSlot(account, "reply");
  // Was schon hinausging, bietet auch eine ältere Antwort des Servers nicht noch einmal an.
  const rows = loaded.filter(r => !store.reviewSends.get(r.messageId)?.sent), index = Math.max(0, Math.min(at, rows.length - 1));
  const item = rows[index], going = item && store.reviewSends.get(item.messageId);
  const busy = loading || !!going?.busy, uncertain = !!(item?.uncertain || going?.uncertain), error = failure || going?.error;
  const signature = item && slots[item.messageId] || (account[defaultSlot] ? defaultSlot : "none");
  const sign = signature !== "none" ? account[signature] : undefined;
  const text = item ? edits[item.messageId] ?? item.text : "";
  useEffect(() => {
    let live = true;
    setLoading(true); setError("");
    void store.mailApi().then(async api => {
      if (!api?.reviewBatch) throw new Error(upgrade);
      const batch = await api.reviewBatch(account.id);
      if (live) { setRows(batch.rows); setMore(batch.more); setIndex(0); }
    }).catch(e => { if (live) setError((e as { status?: number })?.status === 404 ? upgrade : reason(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [account.id, store, refresh]);

  async function finish(send: boolean) {
    if (!item || busy) return;
    setConfirm(false); setError(""); setInfo("");
    if (!await store.finishReview(item.messageId, send ? { text, signature } : undefined)) return;
    setInfo(send ? "Sent to " + item.to.address + "." : "Suggestion dismissed. Your email is unchanged.");
    setRows(rs => rs.filter(r => r !== item));
  }

  return <>
    <BasedSwitcher label="Reply review" value={tab} onChange={setTab} disabled={busy}
      items={[{ id: "batch", label: "Review" }, { id: "daily", label: "Daily routine" }]} />
    {tab === "daily" ? <DailySchedule client={client} account={account} /> :
      <section className="mail-review" aria-label="Reply suggestions">
        {info && <p role="status">{info}</p>}
        {error && <p role="alert" className="mail-form-alert">{error}</p>}
        {item ? <>
          <div className="mail-review-tools">
            <span className="t-meta">{index + 1} of {rows.length}{more ? " · more waiting" : ""}</span>
            <BasedButton label="Previous" variant="ghost" disabled={busy || index === 0} onClick={() => setIndex(index - 1)} />
            <BasedButton label="Next" variant="ghost" disabled={busy || index + 1 === rows.length} onClick={() => setIndex(index + 1)} />
          </div>
          <h3 className="t-section">{item.subject}</h3>
          <p className="t-desc">{item.from.address} · {new Date(item.date).toLocaleString()}</p>
          <blockquote className="mail-review-source" tabIndex={0}>{item.source}</blockquote>
          <BasedTextArea label={"Reply to " + item.to.address} rows={6} maxLength={REVIEW_MAX} disabled={busy || uncertain}
            value={text} onChange={value => { store.reviewEdits.set(item.messageId, value); setEdits({ ...edits, [item.messageId]: value }); }} />
          <BasedPicker label="Signature" value={signature} options={[{ id: "none", label: "No signature" }, ...SIGNATURE_CONTEXTS.filter(({ id }) => account[id])]}
            onChange={id => { if (busy) return; store.reviewSlots.set(item.messageId, id as ReviewSend["signature"]); setSlots({ ...slots, [item.messageId]: id as ReviewSend["signature"] }); }} />
          {sign?.html ? <SignatureFrame title="Signature" html={sign.html} /> : sign && <p className="mail-signature-text">{sign.text}</p>}
          {uncertain && <p role="alert">Delivery is uncertain. Check Sent before replying manually. Automatic retry is disabled.</p>}
          <div className="mail-review-tools">
            <BasedButton label="Dismiss" variant="ghost" disabled={busy} onClick={() => void finish(false)} />
            <BasedButton label="Send reply…" variant="primary" disabled={busy || !text.trim() || uncertain} onClick={() => setConfirm(true)} />
          </div>
          <BasedConfirm open={confirm} onClose={() => setConfirm(false)} title={"Send to " + item.to.address + "?"}
            description={"From " + account.email + " · " + item.subject + ". Only this reply will be sent."}
            actionLabel="Send this reply" onConfirm={() => finish(true)} />
        </> : <>
          <h3 className="t-section">{busy ? "Loading replies…" : more ? "Batch complete" : "No replies waiting"}</h3>
          {!busy && !more && !error && <p className="t-desc">Set up Daily routine to prepare replies.</p>}
          <div className="mail-review-tools">
            <BasedButton label={more ? "Next batch" : "Refresh"} disabled={busy} onClick={() => { setInfo(""); setRefresh(refresh + 1); }} />
          </div>
        </>}
      </section>}
  </>;
}

export function ReplyReviewDialog({ store, client, initialAccount, onClose }: {
  store: MailStore; client?: StoreClient; initialAccount: string; onClose: () => void;
}) {
  const [selected, setSelected] = useState(initialAccount);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const account = state.accounts.find(a => a.id === selected);
  if (!account) return null;
  return <BasedDialog open title="Review replies" subtitle={account.email} onClose={onClose} width={600} form testID="mail-reply-review">
    {state.accounts.length > 1 && <BasedPicker label="Account" value={account.id} options={state.accounts.map(a => ({
      id: a.id, label: a.email, description: a.replyReviewCount ? a.replyReviewCount + " waiting" : "No replies waiting",
    }))} onChange={setSelected} />}
    <ReviewPanel key={account.id} account={account} store={store} client={client} />
  </BasedDialog>;
}

/** `quiet`: ohne wartende Antworten kein Knopf; geöffnet wird dann über das Menü „More“ (open/onOpen). `drawn`: Den Knopf zeichnet iOS. */
export function ReplyReviewButton({ store, client, open, onOpen, quiet, drawn }: { store: MailStore; client?: StoreClient; open: boolean; onOpen: (open: boolean) => void; quiet: boolean; drawn?: boolean }) {
  const state = store.getState();
  const targets = state.accounts.filter(a => !state.selection.accountId || a.id === state.selection.accountId);
  const count = targets.reduce((total, a) => total + (a.replyReviewCount ?? 0), 0);
  const selected = open ? targets.find(a => a.replyReviewCount)?.id ?? targets[0]?.id : undefined;
  return <>
    {drawn || (quiet && !count) ? null : <BasedButton label={count ? "Review " + count : "Review"} ariaLabel={count ? "Review replies, " + count + " waiting" : "Review replies"}
      onClick={() => onOpen(true)} />}
    {selected && <ReplyReviewDialog store={store} client={client} initialAccount={selected} onClose={() => onOpen(false)} />}
  </>;
}
