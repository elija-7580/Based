// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Private Notiz an einer Person (Etappe 5, 12.12.2026): deine Einschätzung neben dem Verlauf. Eigener Record, nicht
// Teil der Zeile; Agenten lesen sie nur mit Haken. Speichert von selbst kurz nach dem Tippen (wie eine Seite).
import { BasedCheck, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import type { StoreClient } from "../worker/client.js";
import type { PrivateNote as Note } from "../worker/customers.js";

const SAVE_MS = 700;

/** Je Person eine eigene Instanz: ein noch nicht gespeicherter Text gehört der Person, bei der er getippt wurde. */
export function PrivateNote(props: { client: StoreClient; personID: string; name: string }) {
  return <NoteEditor key={props.personID} {...props} />;
}

function NoteEditor({ client, personID, name }: { client: StoreClient; personID: string; name: string }) {
  const [note, setNote] = useState<Note>();
  const [body, setBody] = useState("");
  const [saved, setSaved] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Getippt, aber noch nicht gespeichert. */
  const pending = useRef<string>(undefined);
  const revision = useObjectRevision(client);
  // Auch nach dem Zusammenführen, Rückgängig oder einer Änderung auf einem anderen Gerät; Getipptes bleibt stehen.
  useEffect(() => {
    let live = true;
    void client.customers<Note>({ op: "note", id: personID }).then((n) => {
      if (!live) return;
      setNote(n);
      if (pending.current === undefined) setBody(n.body);
    }, () => undefined);
    return () => { live = false; };
  }, [client, personID, revision]);
  // Beim Verlassen nichts verlieren
  useEffect(() => () => {
    clearTimeout(timer.current);
    if (pending.current !== undefined) void client.customers({ op: "saveNote", id: personID, body: pending.current }).catch(() => undefined);
  }, [client, personID]);
  if (!note) return null;
  const save = (patch: { body?: string; agents?: boolean }) =>
    client.customers<Note>({ op: "saveNote", id: personID, ...patch }).then((n) => {
      setNote(n);
      // Inzwischen weitergetippt: der nächste Aufruf speichert den Rest
      if (patch.body === undefined || pending.current !== patch.body) return;
      pending.current = undefined;
      setSaved(true);
    }, () => undefined);
  const change = (v: string) => {
    setBody(v);
    setSaved(false);
    pending.current = v;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save({ body: v }), SAVE_MS);
  };
  return (
    <section className="cust-section" aria-label="Private note" data-testid="customer-private-note">
      <h2 className="t-section">Private note</h2>
      <BasedTextArea label={`Your note about ${name || "this person"}`} value={body} onChange={change} rows={3}
        placeholder="How it's going, what matters to them, what to remember next time"
        hint={saved ? "Kept apart from the record: sharing this person or the database never includes it." : "Saving…"} />
      <BasedCheck label="Agents may read this note" description="Off: agents only learn that there is a note, never what it says."
        checked={note.agents} onChange={(v) => void save({ agents: v })} />
    </section>
  );
}
