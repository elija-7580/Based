// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail schreiben: unten in der offenen Unterhaltung (Reply, Reply all, Forward – vorbelegt über `replyDraft`) und als
// Dialog für eine neue Mail. Geschrieben wird reiner Text; die Signatur des Absenderkontos steht als leise Vorschau
// darunter und wird beim Senden unter den eigenen Text und über das Zitat gesetzt (`withSignature`) – mit einer
// HTML-Signatur geht die Nachricht als Text und HTML hinaus. Der Entwurf lebt im Speicher (mail/store.ts) und übersteht ein
// versehentliches Schließen; ⌘↵ sendet. Schlägt das Senden fehl, bleibt alles stehen und der Grund steht am Formular.
import { hasSignature, SIGNATURE_CONTEXTS, signatureSlot, type SignatureSlot, invalidAddresses, parseAddressList, splitDraftText, withSignature, type MailAddress, type MailSendInput, type MailSignature } from "@based/brain/mail";
import { useComposeMention } from "../components/useComposeMention.js";
import { MentionText } from "../components/MentionText.js";
import { BasedButton, BasedCheck, BasedConfirm, BasedInlineForm, BasedField, BasedIconButton, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { RichBody } from "./RichBody.js";
import { draftParts, reopenRich, textToRich } from "./richText.js";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { RecipientField } from "./RecipientField.js";
import { deliveryChoice, deliveryPreset, deliveryTime, deliveryZone, type DeliveryChoice } from "./delivery.js";
import { DeliveryPicker } from "./ScheduledMail.js";
import { MailFiles } from "./MailFiles.js";
import { SignatureFrame } from "./Signature.js";
import { chooseSender, draftHasText, draftSender, mailStore, senderChoice, NEW_DRAFT, sendingAt, type MailDraft, type MailStore } from "./store.js";

import type { StoreClient } from "../worker/client.js";
import type { domain } from "@based/brain";

export const TITLE: Record<MailDraft["mode"], string> = { new: "New message", reply: "Reply", replyAll: "Reply all", forward: "Forward" };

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
export function draftInput(d: MailDraft, signature?: MailSignature | undefined, from?: MailAddress | undefined): MailSendInput {
  const cc = parseAddressList(d.cc), bcc = parseAddressList(d.bcc);
  const parts = draftParts(d);
  // Mit Formatierung gibt es immer eine HTML-Fassung, auch ohne Signatur.
  const signed = d.html ? withSignature({ ...parts, html: d.html }, d.signature !== false ? signature : undefined)
    : d.signature !== false && hasSignature(signature) ? withSignature(parts, signature) : undefined;
  return {
    accountId: d.accountId, ...(from ? { from } : {}), to: parseAddressList(d.to), ...(cc.length ? { cc } : {}), ...(bcc.length ? { bcc } : {}), subject: d.subject.trim(),
    text: signed ? signed.text : d.text, ...(signed?.html ? { html: signed.html } : d.restoredHTML ? { html: d.restoredHTML } : {}), ...(d.replyTo ? { replyTo: d.replyTo } : {}),
  };
}

/** „Format“ ein- oder ausschalten. Aus und gleich wieder ein bringt Fett, Links und Bilder zurück, solange der Text derselbe ist (C07-10). */
export function toggleRich(d: MailDraft): Partial<MailDraft> {
  if (d.html !== undefined) return { html: undefined, quoted: undefined, wasRich: { html: d.html, text: d.text, quoted: draftParts(d).quoted } };
  if (d.wasRich?.text === d.text) return { html: d.wasRich.html, quoted: d.wasRich.quoted, wasRich: undefined };
  const again = reopenRich(d.restoredHTML, d.text), own = splitDraftText(d.text);
  return { ...(again ?? { html: textToRich(own.text) }), quoted: own.quoted, wasRich: undefined };
}

/** Stand und Handgriffe eines Entwurfs. Der Browser und die iPhone-App (mobile/NativeCompose.tsx) prüfen und senden damit gleich. */
export function useComposer(draftKey: string, store: MailStore, client: StoreClient | undefined) {
  const now = useSyncExternalStore(store.subscribe, store.getState);
  // Gesperrt ist nur der Entwurf, der gerade hinausgeht; an einem anderen schreibt man weiter.
  const s = now.sending && !sendingAt(now, draftKey) ? { ...now, sending: false } : now;
  const d = s.drafts[draftKey];
  const [deliveryError, setDeliveryError] = useState("");
  const [preset] = useState<DeliveryChoice>(() => deliveryPreset("tomorrow"));
  const [problems, setProblems] = useState<Problems>({});
  const known = useMemo(() => (q: string) => store.correspondents(q), [store]);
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
  if (!d) return undefined;
  const account = s.accounts.find((a) => a.id === d.accountId);
  const options = SIGNATURE_CONTEXTS.filter(({ id }) => hasSignature(account?.[id]));
  const slot = d.signatureSlot ?? signatureSlot(account, d.mode);
  const signature = account?.[slot];
  const signing = d.signature !== false;
  const set = (patch: Partial<MailDraft>) => {
    // Ein Feld, das erst durch die Prüfung aufklappt, meldet beim Erscheinen seinen alten Text: das ist keine Änderung, der Hinweis bleibt.
    const now = store.getState().drafts[draftKey];
    if (now && (Object.keys(patch) as (keyof MailDraft)[]).every((k) => patch[k] === now[k])) return;
    store.updateDraft(draftKey, patch);
    if (Object.keys(problems).length) setProblems({});
  };
  const check = (): MailSendInput | undefined => {
    const p = draftProblems(d);
    setProblems(p);
    if (p.cc || p.bcc) store.updateDraft(draftKey, { showCc: true });
    return Object.keys(p).length ? undefined : draftInput(d, signature, draftSender(d, s.accounts));
  };
  const available = !!(account?.delivery && store.deliveryApi());
  const choice = deliveryChoice(d.delivery, preset, available);
  const later = choice.mode === "later";
  const send = () => {
    const input = check();
    if (!input) return;
    if (choice.mode !== "now") {
      // Fehlt das Absenderkonto selbst, sagt das der Speicher.
      if (account && !available) return setDeliveryError("Scheduling unavailable. Select Send now to continue.");
      if (selected) return setDeliveryError("To schedule, choose Leave tasks open.");
      const zone = deliveryZone();
      if (choice.mode === "later") {
        const at = deliveryTime(choice);
        if (at === undefined) return setDeliveryError("Enter a valid local date (YYYY-MM-DD) and time (HH:MM).");
        if (at < Date.now() + 5000) return setDeliveryError("Choose a time in the future.");
        void store.schedule(draftKey, input, { at, zone });
      } else void store.schedule(draftKey, input, { delay: choice.mode === "10" ? 10 : 30, zone });
      return;
    }
    void store.send(draftKey, input, selected && client && email
      ? () => client.agents<boolean>({ op: "finishCallTask", email, task: selected }) : undefined);
  };
  const save = () => {
    // Ohne Empfänger geht Sichern, aber was keine Adresse ist, ginge im gesicherten Entwurf verloren (Astra E7-005).
    const p = draftProblems(d);
    if (!invalidAddresses(d.to).length) delete p.to;
    setProblems(p);
    if (p.cc || p.bcc) store.updateDraft(draftKey, { showCc: true });
    if (!Object.keys(p).length) void store.saveDraft(draftKey, draftInput(d, signature, draftSender(d, s.accounts)));
  };
  return { s, d, account, known, set, send, save, problems, choices, selected, select, options, slot, signature, signing, choice, later, deliveryError, setDeliveryError, deliverable: !!(available || d.delivery) };
}

/** Das Formular. `draftKey`: Unterhaltung oder `NEW_DRAFT`. */
export function Composer({ draftKey, store = mailStore(), onClose, client }: { client?: StoreClient | undefined; draftKey: string; store?: MailStore; onClose: () => void }) {
  const form = useComposer(draftKey, store, client);
  const root = useRef<HTMLDivElement>(null);
  const mode = form?.d.mode;
  const rich = form?.d.html !== undefined;
  const wasRich = useRef(rich);
  useEffect(() => {
    // Beim Wechsel zu Klartext fällt der Fokus in WebKit sonst aus dem Formular.
    if (wasRich.current && !rich) root.current?.querySelector<HTMLTextAreaElement>(".mail-body textarea")?.focus();
    wasRich.current = rich;
  }, [rich]);
  // Antwort: die Einfügemarke steht oben, über dem Zitat – dort wird geschrieben.
  useEffect(() => {
    if (mode !== "reply" && mode !== "replyAll") return;
    const area = root.current?.querySelector("textarea");
    area?.setSelectionRange(0, 0);
    if (area) area.scrollTop = 0;
  }, [mode]);
  const mention = useComposeMention(client, text => form?.set({ text }), "mail");
  if (!form) return null;
  const { s, d, account, known, set, send, save, problems, choices, selected, select, options, slot, signature, signing, choice, later, deliveryError, setDeliveryError } = form;
  const sender = senderChoice(d, s.accounts);
  const quotedPart = d.html !== undefined ? draftParts(d).quoted : "";
  // In der Einfangphase: steht der Fokus auf dem Knopf „Delivery“, öffnete ⌘Enter sonst zugleich dessen Menü.
  const onKey = (e: KeyboardEvent) => {
    // Nur genau ⌘/Strg+Enter sendet. Mitten in einer IME-Eingabe schließt Enter das Wort ab, im Link-Feld den Link.
    if (e.nativeEvent.isComposing || e.shiftKey || e.altKey || (e.target as HTMLElement).closest(".mail-rich-link")) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); if (!s.sending) send(); }
  };
  const lines = d.text.split("\n").length;
  const inline = d.mode !== "new";
  return (
    <>
    {mention.dialog}
    <div className="mail-composer" ref={root} data-native-web="" data-testid="mail-composer" data-mode={d.mode} role={inline ? "group" : undefined} aria-label={inline ? TITLE[d.mode] : undefined} onKeyDownCapture={onKey}>
      <div className="mail-form-fields">
        {/* Ein Blatt statt eines Formulars: Empfänger und Betreff als Zeilen mit leiser Beschriftung, darunter der Text. */}
        <div className="mail-sheet">
          {inline ? <h3 className="t-meta mail-composer-title">{TITLE[d.mode]}</h3> : null}
          {/* Auch bei nur einem Konto, wenn das des Entwurfs weg ist: dann wählt man hier den Absender. */}
          {sender.shown ? (
            <div className="mail-composer-from">
              <BasedPicker label="From" value={sender.value} onChange={(id) => set(chooseSender(d, id))} options={sender.options} testID="mail-composer-from" />
            </div>
          ) : null}
          <div className="mail-line mail-composer-to">
            <RecipientField label="To" value={d.to} onChange={(to) => set({ to })} placeholder="name@example.com" known={known} client={client} disabled={s.sending} autoFocus={d.mode === "new" || d.mode === "forward"} error={problems.to} />
            {!d.showCc ? <BasedButton label="Cc/Bcc" variant="ghost" ariaLabel="Add Cc/Bcc" onClick={() => set({ showCc: true })} /> : null}
          </div>
          {d.showCc ? (
            <>
              <div className="mail-line"><RecipientField label="Cc" value={d.cc} onChange={(cc) => set({ cc })} known={known} client={client} disabled={s.sending} error={problems.cc} /></div>
              <div className="mail-line"><RecipientField label="Bcc" value={d.bcc} onChange={(bcc) => set({ bcc })} known={known} client={client} disabled={s.sending} error={problems.bcc} /></div>
            </>
          ) : null}
          <div className="mail-line"><BasedField label="Subject" value={d.subject} onChange={(subject) => set({ subject })} autoComplete="off" disabled={s.sending} /></div>
          {d.html !== undefined ? (
            // Mit Formatierung: bearbeitet wird der eigene Teil; das Zitat der Antwort steht darunter und geht unverändert mit.
            <div className="mail-body" data-rich="">
              <RichBody html={d.html} disabled={s.sending} autoFocus onImage={() => store.addImage(d.uid)} onChange={({ html, text }) => set({ html, quoted: quotedPart, text: quotedPart ? `${text}\n\n${quotedPart}` : text })} />
              {quotedPart ? <p className="mail-rich-quoted" data-testid="mail-rich-quoted">{quotedPart}</p> : null}
            </div>
          ) : (
            <div onInput={mention.onInput} className="mail-body">
              <BasedTextArea label="Message" placeholder="Write your message" value={d.text} onChange={(text) => set({ text })} rows={Math.min(18, Math.max(inline ? 6 : 10, lines + 1))} disabled={s.sending} autoFocus={d.mode === "reply" || d.mode === "replyAll"} />
              {!s.sending && <MentionText text={d.text} preview={() => store.closeComposer()} />}
            </div>
          )}
          {d.original && <div className="mail-compose-files">
            <span className="t-meta">{d.savedAs ? "Attachments saved with this draft" : "Choose original attachments to forward"}</span>
            {d.original.files.map(file => <BasedCheck key={file.id} label={file.filename} disabled={s.sending}
              checked={!!d.included?.includes(file.id)} onChange={on => set({
                included: on ? [...(d.included ?? []), file.id] : (d.included ?? []).filter(id => id !== file.id),
              })} />)}
          </div>}
          <MailFiles files={d.files ?? []} disabled={s.sending} onChange={files => set({ files })} />
          {choices.length ? <div className="mail-signature">
            <BasedPicker label="After sending" value={selected?.taskID ?? "none"} defaultValue="none"
              onChange={(id) => { if (!s.sending) { select(choices.find((task) => task.taskID === id)); setDeliveryError(""); } }}
              options={[{ id: "none", label: "Leave tasks open" }, ...choices.map((task) => ({ id: task.taskID, label: "Complete " + task.title, description: task.source }))]} />
            {selected ? <p className="t-desc">{selected.source} · {choice.mode === "now" ? "Updates last contact after sending." : "Choose Send now to complete the task."}</p> : null}
          </div> : null}
          {options.some(({ id }) => id !== "signature") ? (
            <BasedPicker label="Use signature" value={slot} options={SIGNATURE_CONTEXTS.filter(({ id }) => id === "signature" || hasSignature(account?.[id]))
              .map(o => o.id === "signature" && !account?.signature ? { id: o.id, label: "No default" } : o)}
              onChange={id => { if (!s.sending) set({ signatureSlot: id as SignatureSlot, signature: true }); }} />
          ) : null}
          {hasSignature(signature) ? (
            <div className="mail-signature" data-testid="mail-composer-signature" data-on={signing ? "" : undefined}>
              <BasedCheck label="Signature" checked={signing} onChange={(on) => set({ signature: on })} disabled={s.sending}
                {...(inline && signing ? { description: "Above the quoted message." } : {})} />
              {!signing ? null : signature.html
                ? <SignatureFrame html={signature.html} title="Your signature" testID="mail-composer-signature-frame" />
                : <p className="mail-signature-text" data-testid="mail-composer-signature-text">{signature.text}</p>}
            </div>
          ) : null}
        </div>
        {form.deliverable && <DeliveryPicker choice={choice} busy={s.sending} error={deliveryError}
          onChange={delivery => { setDeliveryError(""); set({ delivery }); }} />}
        {s.sendError ? <p className="mail-form-alert" role="alert" data-testid="mail-send-error">{s.sendError} Your message is still here.</p> : null}
      </div>
      <div className="mail-form-actions">
        <span className="mail-form-extra">
          <BasedButton label="Discard" variant="ghost" disabled={s.sending} onClick={() => { store.closeComposer(true); onClose(); }} />
          <BasedIconButton label="Format" tooltip={d.html !== undefined ? "Back to plain text" : "Format text: bold, colour, lists, images"} icon={<Icon name="textSize" size={16} />} pressed={d.html !== undefined} disabled={s.sending}
            onClick={() => set(toggleRich(d))} testID="mail-format-toggle" />
        </span>
        <BasedButton label="Save draft" variant="ghost" disabled={s.sending} onClick={save} />
        <span className="mail-composer-send">
          <BasedButton label={later ? (s.sending ? "Scheduling…" : "Schedule") : (s.sending ? "Sending…" : "Send")} keys="Mod+Enter" variant="primary" busy={s.sending} onClick={send} />
        </span>
      </div>
    </div>
    </>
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
      {open ? <BasedInlineForm onClose={close} title="New message" busy={sendingAt(s, NEW_DRAFT)} testID="mail-compose-dialog">
        <Composer key={s.drafts[NEW_DRAFT]?.uid} client={client} draftKey={NEW_DRAFT} store={store} onClose={() => undefined} />
      </BasedInlineForm> : null}
      <BasedConfirm open={asking} onClose={() => setAsking(false)} title="Discard this message?" description="You can bring it back with Undo right after. To keep it for later, cancel and choose Save draft." actionLabel="Discard"
        onConfirm={() => { store.closeComposer(true); }} />
    </>
  );
}
