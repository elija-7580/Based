// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail schreiben: unten in der offenen Unterhaltung (Reply, Reply all, Forward – vorbelegt über `replyDraft`) und als
// Dialog für eine neue Mail. Geschrieben wird reiner Text; die Signatur des Absenderkontos steht als leise Vorschau
// darunter und wird beim Senden unter den eigenen Text und über das Zitat gesetzt (`withSignature`) – mit einer
// HTML-Signatur geht die Nachricht als Text und HTML hinaus. Der Entwurf lebt im Speicher (mail/store.ts) und übersteht ein
// versehentliches Schließen; ⌘↵ sendet. Schlägt das Senden fehl, bleibt alles stehen und der Grund steht am Formular.
import { hasSignature, invalidAddresses, parseAddressList, splitDraftText, withSignature, type MailSendInput, type MailSignature } from "@based/brain/mail";
import { BasedButton, BasedCheck, BasedConfirm, BasedDialog, BasedField, BasedKeys, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { SignatureFrame } from "./Signature.js";
import { draftHasText, mailStore, NEW_DRAFT, type MailDraft, type MailStore } from "./store.js";

import type { StoreClient } from "../worker/client.js";
import type { domain } from "@based/brain";

const TITLE: Record<MailDraft["mode"], string> = { new: "New message", reply: "Reply", replyAll: "Reply all", forward: "Forward" };

interface Problems { to?: string; cc?: string; bcc?: string }

/** Empfänger prüfen: mindestens eine Adresse, und jedes Stück muss eine sein. */
export function draftProblems(d: MailDraft): Problems {
  const bad = (v: string) => { const b = invalidAddresses(v); return b.length ? `Not an email address: ${b.join(", ")}` : undefined; };
  const out: Problems = {};
  const to = bad(d.to), cc = bad(d.cc), bcc = bad(d.bcc);
  if (to) out.to = to;
  else if (!parseAddressList(d.to).length && !parseAddressList(d.cc).length && !parseAddressList(d.bcc).length) out.to = "Add at least one recipient.";
  if (cc) out.cc = cc;
  if (bcc) out.bcc = bcc;
  return out;
}

/**
 * Was gesendet wird. Mit `signature` (der des Absenderkontos, wenn der Entwurf sie will): eigener Text, Signatur,
 * Zitat – und bei einer HTML-Signatur dazu die HTML-Fassung. Ohne bleibt der Text, wie er im Feld steht.
 */
export function draftInput(d: MailDraft, signature?: MailSignature | undefined): MailSendInput {
  const cc = parseAddressList(d.cc), bcc = parseAddressList(d.bcc);
  const signed = d.signature !== false && hasSignature(signature) ? withSignature(splitDraftText(d.text), signature) : undefined;
  return {
    accountId: d.accountId, to: parseAddressList(d.to), ...(cc.length ? { cc } : {}), ...(bcc.length ? { bcc } : {}), subject: d.subject.trim(),
    text: signed ? signed.text : d.text, ...(signed?.html ? { html: signed.html } : {}), ...(d.replyTo ? { replyTo: d.replyTo } : {}),
  };
}

/** Das Formular. `draftKey`: Unterhaltung oder `NEW_DRAFT`. */
export function Composer({ draftKey, store = mailStore(), onClose, client }: { client?: StoreClient | undefined; draftKey: string; store?: MailStore; onClose: () => void }) {
  const s = useSyncExternalStore(store.subscribe, store.getState);
  const d = s.drafts[draftKey];
  const [problems, setProblems] = useState<Problems>({});
  const root = useRef<HTMLDivElement>(null);
  const mode = d?.mode;
  const recipients = d && !d.cc && !d.bcc ? parseAddressList(d.to) : [];
  const email = recipients.length === 1 ? recipients[0]!.address.toLowerCase() : "";
  const [choices, setChoices] = useState<domain.OpenCallTask[]>([]);
  const [selected, select] = useState<domain.OpenCallTask>();
  useEffect(() => {
    setChoices([]); select(undefined);
    if (!client || !email.includes("@")) return;
    let active = true;
    const timer = setTimeout(() => {
      void client.agents<domain.OpenCallTask[]>({ op: "callTasks", email }).then((rows) => { if (active) setChoices(rows); }, () => undefined);
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [client, email, d?.accountId]);
  // Antwort: die Einfügemarke steht oben, über dem Zitat – dort wird geschrieben.
  useEffect(() => {
    if (mode !== "reply" && mode !== "replyAll") return;
    const area = root.current?.querySelector("textarea");
    area?.setSelectionRange(0, 0);
    if (area) area.scrollTop = 0;
  }, [mode]);
  if (!d) return null;
  const signature = s.accounts.find((a) => a.id === d.accountId)?.signature;
  const signing = d.signature !== false;
  const set = (patch: Partial<MailDraft>) => { store.updateDraft(draftKey, patch); if (Object.keys(problems).length) setProblems({}); };
  const check = (): MailSendInput | undefined => {
    const p = draftProblems(d);
    setProblems(p);
    if (p.cc || p.bcc) store.updateDraft(draftKey, { showCc: true });
    return Object.keys(p).length ? undefined : draftInput(d, signature);
  };
  const send = () => {
    const input = check();
    if (input) void store.send(draftKey, input, selected && client && email
      ? () => client.agents<boolean>({ op: "finishCallTask", email, task: selected }) : undefined);
  };
  const save = () => { void store.saveDraft(draftKey, draftInput(d, signature)); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); if (!s.sending) send(); }
  };
  const lines = d.text.split("\n").length;
  const inline = d.mode !== "new";
  return (
    <div className="mail-composer" ref={root} data-testid="mail-composer" data-mode={d.mode} role={inline ? "group" : undefined} aria-label={inline ? TITLE[d.mode] : undefined} onKeyDown={onKey}>
      <div className="mail-form-fields">
        {/* Ein Blatt statt eines Formulars: Empfänger und Betreff als Zeilen mit leiser Beschriftung, darunter der Text. */}
        <div className="mail-sheet">
          {inline ? <h3 className="t-meta mail-composer-title">{TITLE[d.mode]}</h3> : null}
          {s.accounts.length > 1 ? (
            <div className="mail-composer-from">
              <BasedPicker label="From" value={d.accountId} onChange={(accountId) => set({ accountId })} options={s.accounts.map((a) => ({ id: a.id, label: a.email }))} testID="mail-composer-from" />
            </div>
          ) : null}
          <div className="mail-line mail-composer-to">
            <BasedField label="To" value={d.to} onChange={(to) => set({ to })} placeholder="name@example.com" autoComplete="off" disabled={s.sending} autoFocus={d.mode === "new" || d.mode === "forward"} {...(problems.to ? { error: problems.to } : {})} />
            {!d.showCc ? <BasedButton label="Cc/Bcc" variant="ghost" ariaLabel="Add Cc/Bcc" onClick={() => set({ showCc: true })} /> : null}
          </div>
          {d.showCc ? (
            <>
              <div className="mail-line"><BasedField label="Cc" value={d.cc} onChange={(cc) => set({ cc })} autoComplete="off" disabled={s.sending} {...(problems.cc ? { error: problems.cc } : {})} /></div>
              <div className="mail-line"><BasedField label="Bcc" value={d.bcc} onChange={(bcc) => set({ bcc })} autoComplete="off" disabled={s.sending} {...(problems.bcc ? { error: problems.bcc } : {})} /></div>
            </>
          ) : null}
          <div className="mail-line"><BasedField label="Subject" value={d.subject} onChange={(subject) => set({ subject })} autoComplete="off" disabled={s.sending} /></div>
          <div className="mail-body">
            <BasedTextArea label="Message" placeholder="Write your message" value={d.text} onChange={(text) => set({ text })} rows={Math.min(18, Math.max(inline ? 6 : 10, lines + 1))} disabled={s.sending} autoFocus={d.mode === "reply" || d.mode === "replyAll"} />
          </div>
          {choices.length ? <div className="mail-signature">
            <BasedPicker label="After sending" value={selected?.taskID ?? "none"} defaultValue="none"
              onChange={(id) => { if (!s.sending) select(choices.find((task) => task.taskID === id)); }}
              options={[{ id: "none", label: "Leave tasks open" }, ...choices.map((task) => ({ id: task.taskID, label: "Complete " + task.title, description: task.source }))]} />
            {selected ? <p className="t-desc">{selected.source} · Updates last contact after sending.</p> : null}
          </div> : null}
          {hasSignature(signature) ? (
            <div className="mail-signature" data-testid="mail-composer-signature" data-on={signing ? "" : undefined}>
              <BasedCheck label="Signature" checked={signing} onChange={(on) => set({ signature: on })} disabled={s.sending}
                {...(inline && signing ? { description: "Goes between your text and the quoted message." } : {})} />
              {!signing ? null : signature.html
                ? <SignatureFrame html={signature.html} title="Your signature" testID="mail-composer-signature-frame" />
                : <p className="mail-signature-text" data-testid="mail-composer-signature-text">{signature.text}</p>}
            </div>
          ) : null}
        </div>
        {s.sendError ? <p className="mail-form-alert" role="alert" data-testid="mail-send-error">{s.sendError} Your message is still here.</p> : null}
      </div>
      <div className="mail-form-actions">
        <span className="mail-form-extra">
          <BasedButton label="Discard" variant="ghost" disabled={s.sending} onClick={() => { store.closeComposer(true); onClose(); }} />
        </span>
        <BasedButton label="Save draft" variant="ghost" disabled={s.sending} onClick={save} />
        <span className="mail-composer-send">
          <BasedKeys keys="Mod+Enter" />
          <BasedButton label={s.sending ? "Sending…" : "Send"} variant="primary" busy={s.sending} onClick={send} />
        </span>
      </div>
    </div>
  );
}

/** Dialog „New message“. Schließen mit Text fragt nach; ohne Text schließt er einfach. */
export function ComposeDialog({ store = mailStore(), client }: { store?: MailStore; client?: StoreClient | undefined }) {
  const s = useSyncExternalStore(store.subscribe, store.getState);
  const [asking, setAsking] = useState(false);
  const open = s.composing === NEW_DRAFT;
  if (!open && !asking) return null;
  const close = () => {
    if (draftHasText(store.getState().drafts[NEW_DRAFT])) setAsking(true);
    else store.closeComposer(true);
  };
  return (
    <>
      <BasedDialog open={open && !asking} onClose={close} title="New message" form busy={s.sending} width={640} testID="mail-compose-dialog">
        <Composer client={client} draftKey={NEW_DRAFT} store={store} onClose={() => undefined} />
      </BasedDialog>
      <BasedConfirm open={asking} onClose={() => setAsking(false)} title="Discard this message?" description="What you wrote will be lost. Choose “Save draft” in the message to keep it in Drafts." actionLabel="Discard"
        onConfirm={() => { store.closeComposer(true); }} />
    </>
  );
}
