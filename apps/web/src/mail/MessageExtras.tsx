// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: „Redirect“ und „Show source“ (Maßstab Apple Mail). Beides steht an der Stelle der Unterhaltung, nichts öffnet ein Fenster.
import { invalidAddresses, parseAddressList, type MailMessage } from "@based/brain/mail";
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState } from "react";
import type { StoreClient } from "../worker/client.js";
import { RecipientField } from "./RecipientField.js";
import type { MailStore } from "./store.js";

/** Eine Mail unverändert weiterreichen: nur die Empfänger fehlen noch. */
export function Redirect({ m, store, client, onClose }: { m: MailMessage; store: MailStore; client?: StoreClient | undefined; onClose: () => void }) {
  const [to, setTo] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const known = useMemo(() => (q: string) => store.correspondents(q), [store]);
  // Der Leser wird weiterverwendet: Kommt die Antwort erst, wenn schon eine andere Unterhaltung da steht, schließt sie dort nichts.
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const send = async () => {
    if (busy) return;
    const wrong = invalidAddresses(to), list = parseAddressList(to);
    if (wrong.length) { setError(`${wrong.join(", ")} is not an email address.`); return; }
    if (!list.length) { setError("Add at least one address."); return; }
    setBusy(true);
    const done = await store.redirect(m.id, list);
    if (!here.current) return;
    if (done) onClose(); else setBusy(false);
  };
  return (
    <div className="mail-redirect" role="group" aria-label="Redirect" data-testid="mail-redirect"
      onKeyDown={(e) => {
        if (e.defaultPrevented) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
        else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); }
      }}>
      <RecipientField label="Redirect to" value={to} onChange={(v) => { setTo(v); setError(undefined); }} placeholder="name@example.com" known={known} client={client} disabled={busy} autoFocus error={error} />
      <p className="t-desc mail-redirect-text">The message goes on unchanged. Replies go to {m.from.name || m.from.address}.</p>
      <div className="mail-redirect-actions">
        <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={onClose} />
        <BasedButton label="Redirect" variant="primary" busy={busy} onClick={() => void send()} />
      </div>
    </div>
  );
}

/** So viel zeigt die Seite; der Rest (meist Anhänge in Base64) steht in der .eml-Datei. */
const SOURCE_LIMIT = 200_000;

/** Der Quelltext, wie ihn der Mailserver hat, mit allen Kopfzeilen. */
export function MessageSource({ m, store }: { m: MailMessage; store: MailStore }) {
  const [state, setState] = useState<{ text?: string; cut?: boolean; error?: string }>({});
  useEffect(() => {
    let live = true;
    void store.attachment(m.id).then(async (b) => ({ text: await b.slice(0, SOURCE_LIMIT).text(), cut: b.size > SOURCE_LIMIT }))
      .catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }))
      .then((next) => { if (live) setState(next); });
    return () => { live = false; };
  }, [m.id, store]);
  if (state.error) return <p className="t-desc mail-note" role="alert"><span className="mail-note-text">{state.error}</span></p>;
  if (state.text === undefined) return <p className="t-desc" role="status">Loading the source…</p>;
  return (
    <>
      <pre className="mail-source" tabIndex={0} role="region" aria-label="Message source" data-testid="mail-source">{state.text}</pre>
      {state.cut ? <p className="t-desc">This is the beginning. Download the .eml file for the rest.</p> : null}
    </>
  );
}
