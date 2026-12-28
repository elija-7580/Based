// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Signatur eines Mail-Kontos: der Dialog zum Bearbeiten (reiner Text oder HTML für das Branding, mit Vorschau) und der
// abgeschottete Rahmen, der eine HTML-Signatur zeigt – derselbe wie für Mail-Inhalte (`mailDocument`: iframe mit
// `sandbox`, strenge CSP, keine Skripte). Bilder sind in der Vorschau erlaubt: die Signatur hat der Mensch selbst
// geschrieben. Gespeichert wird über `updateAccount`; der Server bereinigt das HTML und leitet die Textfassung ab.
import { hasSignature, MAIL_SIGNATURE_LIMIT, SIGNATURE_CONTEXTS, type SignatureSlot, type MailAccount, type MailAccountPatch } from "@based/brain/mail";
import { BasedButton, BasedInlineForm, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { mailDocument } from "./body.js";
import { mailStore, type MailStore } from "./store.js";

/** Farben und Schrift der App für den abgeschotteten Rahmen; liest neu, wenn das Theme wechselt. */
export function useFrameStyle() {
  const read = () => {
    const cs = getComputedStyle(document.documentElement);
    const v = (n: string) => cs.getPropertyValue(n).trim();
    return { ink: v("--ink"), muted: v("--muted"), bg: v("--bg"), line: v("--line"), font: v("--font-ui") || "system-ui, sans-serif", dark: document.documentElement.dataset.theme === "dark" };
  };
  const [style, setStyle] = useState(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setStyle(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-typeface"] });
    return () => mo.disconnect();
  }, []);
  return style;
}

/** Das Dokument einer HTML-Signatur. Skripte laufen im Rahmen ohnehin nicht (sandbox, CSP); ohne sie meldet der Browser auch keinen Versuch. */
export const signatureDocument = (html: string, frame: ReturnType<typeof useFrameStyle>, phone = false) =>
  mailDocument(html.replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, ""), { images: true, ...frame, ...(phone ? { phone } : {}) });

/** HTML-Signatur im abgeschotteten Rahmen (feste Höhe, rollt bei Bedarf). */
export function SignatureFrame({ html, title, testID }: { html: string; title: string; testID?: string }) {
  const frame = useFrameStyle();
  const doc = useMemo(() => signatureDocument(html, frame), [html, frame]);
  return <iframe className="mail-signature-frame" data-testid={testID} title={title} sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={doc} />;
}

export const slotHint = (slot: SignatureSlot) => (slot === "signature" ? "New messages and fallback" : "Overrides the default");

type Kind = "plain" | "html";
const KINDS = [{ id: "plain", label: "Plain text" }, { id: "html", label: "HTML" }] as const;

/** Stand, Prüfung und Speichern der Signaturen eines Kontos. Der Dialog und die iPhone-App (mobile/NativeMailSignature.tsx) teilen sich das. */
export function useSignatureForm(account: MailAccount, store: MailStore, onClose: () => void) {
  const [slot, setSlot] = useState<SignatureSlot>("signature");
  const [edits, setEdits] = useState<Partial<Record<SignatureSlot, { kind: Kind; text: string; html: string }>>>({});
  const current = account[slot];
  const at = (id: SignatureSlot) => edits[id] ?? { kind: account[id]?.html ? "html" as const : "plain" as const, text: account[id]?.text ?? "", html: account[id]?.html ?? "" };
  const { kind, text, html } = at(slot);
  const edit = (change: Partial<{ kind: Kind; text: string; html: string }>, id = slot) => {
    setEdits({ ...edits, [id]: { ...at(id), ...change } });
    setError(undefined);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const value = kind === "html" ? html : text;
  const empty = !value.trim();

  const save = async () => {
    if (busy) return;
    const patch: MailAccountPatch = {};
    for (const { id, label } of SIGNATURE_CONTEXTS) {
      const edited = edits[id];
      if (!edited) continue;
      const content = edited.kind === "html" ? edited.html : edited.text;
      if (new Blob([content]).size > MAIL_SIGNATURE_LIMIT) {
        setSlot(id);
        setError(label + " exceeds " + MAIL_SIGNATURE_LIMIT / 1000 + " KB. Use a smaller logo image.");
        return;
      }
      patch[id] = !content.trim() ? null : edited.kind === "html" ? { text: "", html: content } : { text: content };
    }
    if (!Object.keys(patch).length) { onClose(); return; }
    setBusy(true);
    setError(undefined);
    try {
      const saved = await store.updateAccount(account.id, patch);
      if (SIGNATURE_CONTEXTS.some(({ id }) => patch[id] && !hasSignature(saved[id]))) {
        setError("A signature was not saved. Check the content and update your Based server.");
        setBusy(false);
        return;
      }
      const changed = Object.values(patch);
      store.notify(changed.length > 1 ? "Signatures saved" : changed[0] === null ? "Signature removed" : "Signature saved", "info");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const note = !empty ? undefined : slot !== "signature" ? "Leave blank to use the default." : current ? "Save to remove the signature. Reply and forward signatures stay unchanged." : kind === "html" ? "No signature yet. Paste HTML to preview it." : "No signature yet.";
  return { slot, setSlot, kind, text, html, at, edit, busy, error, empty, note, save, changed: Object.keys(edits).length > 0 };
}

function SignatureForm({ account, store, onClose }: { account: MailAccount; store: MailStore; onClose: () => void }) {
  const { slot, setSlot, kind, text, html, edit, busy, error, empty, note, save } = useSignatureForm(account, store, onClose);
  const form = useRef<HTMLDivElement>(null);
  // The context chooser now precedes the editor. Return to the text field when the dialog
  // opens and when a slot changes, even in browsers that focus the first dialog button.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const editor = form.current?.querySelector("textarea");
      if (editor && document.activeElement !== editor) editor.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [slot]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); void save(); }
  };

  return (
    <div ref={form} className="mail-form" data-testid="mail-signature-form" onKeyDown={onKey}>
      <div className="mail-form-fields">
        <BasedPicker label="Use for" value={slot} options={SIGNATURE_CONTEXTS.map(context => ({ ...context,
          description: slotHint(context.id),
        }))} onChange={id => setSlot(id as SignatureSlot)} />
        <div className="mail-signature-kind"><BasedSwitcher label="Signature format" items={KINDS} value={kind} onChange={(k) => { edit({ kind: k as Kind }); }} disabled={busy} testID="mail-signature-kind" /></div>
        {kind === "plain" ? (
          <BasedTextArea label="Signature" value={text} onChange={(v) => { edit({ text: v }); }} rows={5} placeholder={"Your name\nCompany · example.com"} disabled={busy} autoFocus />
        ) : (
          <>
            <div className="mail-signature-code">
              <BasedTextArea label="HTML code" value={html} onChange={(v) => { edit({ html: v }); }} rows={5} placeholder={"<table>…</table>"} disabled={busy} autoFocus
                hint="Recipients see this HTML. A plain-text version is created automatically." />
            </div>
            {empty ? null : (
              <div className="mail-signature-preview" role="group" aria-label="Preview">
                <h3 className="t-meta">Preview</h3>
                <SignatureFrame html={html} title="Signature preview" testID="mail-signature-preview" />
              </div>
            )}
          </>
        )}
        {note ? <p className="t-desc mail-form-note" data-testid="mail-signature-empty">{note}</p> : null}
        {error ? <p className="mail-form-alert" role="alert" data-testid="mail-signature-error">{error}</p> : null}
      </div>
      <div className="mail-form-actions">
        <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={onClose} />
        <span className="mail-composer-send">
          <BasedButton label={busy ? "Saving…" : "Save"} keys="Mod+Enter" variant="primary" busy={busy} onClick={() => void save()} />
        </span>
      </div>
    </div>
  );
}

/** Dialog „Signature“ für das Konto in `signatureDialog`. Esc schließt, ⌘↵ speichert. */
export function SignatureDialog({ store = mailStore() }: { store?: MailStore }) {
  const s = useSyncExternalStore(store.subscribe, store.getState);
  // Auf einem anderen Gerät entfernt, während das Formular offen ist: der Text bleibt stehen, bis man es schließt.
  const last = useRef<MailAccount>(undefined);
  const account = s.signatureDialog === undefined ? undefined : s.accounts.find((a) => a.id === s.signatureDialog) ?? (last.current?.id === s.signatureDialog ? last.current : undefined);
  last.current = account;
  if (!account) return null;
  // Ein spätes „gespeichert“ schließt nur das eigene Formular, nicht das inzwischen geöffnete eines anderen Kontos.
  const close = () => { if (store.getState().signatureDialog === account.id) store.showSignatureDialog(undefined); };
  return (
    <BasedInlineForm guard onClose={close} title="Signature" subtitle={account.email} testID="mail-signature-dialog">
      <SignatureForm key={account.id} account={account} store={store} onClose={close} />
    </BasedInlineForm>
  );
}
