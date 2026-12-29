// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Private Notiz an einer Person (Etappe 5, 12.12.2026): deine Einschätzung neben dem Verlauf. Eigener Record, nicht
// Teil der Zeile; Agenten lesen sie nur mit Haken. Speichert von selbst kurz nach dem Tippen (wie eine Seite).
import { BasedCheck, BasedTextArea } from "@based/ui/astryx";
import { deviceDraft } from "../shell/composerDraft.js";
import { LoadFailure } from "../shell/useSnapshot.js";
import { useEffect, useRef, useState } from "react";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import type { StoreClient } from "../worker/client.js";
import type { PrivateNote as Note } from "../worker/customers.js";

const SAVE_MS = 700;
const MAX_WAIT_MS = 2_000;
/** Nach einem gescheiterten Speichern wieder versuchen, erst bald, dann seltener. */
const RETRY_MS = [2_000, 10_000, 60_000];
const wait = (n: number) => RETRY_MS[Math.min(n, RETRY_MS.length - 1)]!;

/**
 * Was noch nicht gespeichert ist, liegt auch auf diesem Gerät: ein Neuladen nähme es sonst mit (Astra Runde 2, E8-008). `base` ist
 * der Stand, auf dem es getippt wurde. Hat die Notiz inzwischen einen anderen, bleiben beide Texte stehen.
 */
const onDevice = (id: string) => {
  const d = deviceDraft("private-note:" + id);
  return {
    read(): { body: string; base: string } | undefined {
      try { const v = JSON.parse(d.read()) as { body?: unknown; base?: unknown }; return typeof v.body === "string" && typeof v.base === "string" ? { body: v.body, base: v.base } : undefined; } catch { return undefined; }
    },
    keep: (body: string, base: string) => { d.write(JSON.stringify({ body, base })); },
    /** Nur, wenn dort noch genau das Gespeicherte liegt. */
    saved(body: string) { if (this.read()?.body === body) d.write(""); },
  };
};
export const joinNote = (kept: { body: string; base: string }, latest: string): string =>
  latest === kept.base || latest === kept.body || !latest.trim() ? kept.body : `${latest}\n\n${kept.body}`;

/** Getipptes, das sich noch nicht speichern ließ, je Person: es überlebt das Verlassen der Seite. */
const unsaved = new WeakMap<StoreClient, Map<string, string>>();
const waiting = (client: StoreClient) => {
  let map = unsaved.get(client);
  if (!map) unsaved.set(client, map = new Map());
  return map;
};
/** Speichert auch ohne geöffnete Notiz weiter, bis es klappt oder eine neuere Fassung an der Reihe ist. */
async function saveLater(client: StoreClient, id: string, body: string): Promise<void> {
  const map = waiting(client);
  map.set(id, body);
  for (let n = 0; map.get(id) === body; n++) {
    try {
      await client.customers({ op: "saveNote", id, body });
      if (map.get(id) === body) map.delete(id);
      onDevice(id).saved(body);
      return;
    } catch { await new Promise((next) => setTimeout(next, wait(n))); }
  }
}

/** Je Person eine eigene Instanz: ein noch nicht gespeicherter Text gehört der Person, bei der er getippt wurde. */
export function PrivateNote(props: { client: StoreClient; personID: string; name: string }) {
  return <NoteEditor key={props.personID} {...props} />;
}

function NoteEditor({ client, personID, name }: { client: StoreClient; personID: string; name: string }) {
  const [note, setNote] = useState<Note>();
  // Was beim letzten Verlassen nicht gespeichert werden konnte, steht wieder da und gilt weiter als getippt.
  const [kept] = useState(() => waiting(client).get(personID));
  const [body, setBody] = useState(kept ?? "");
  const [state, setState] = useState<"saved" | "saving" | "failed">(kept === undefined ? "saved" : "saving");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Getippt, aber noch nicht gespeichert. */
  const pending = useRef(kept);
  const tries = useRef(0);
  /** Seit wann das erste Ungesicherte wartet. */
  const since = useRef(0);
  /** Vor dem Neuladen getippt: erst mit der Notiz vergleichen, dann speichern. */
  const left = useRef(kept === undefined ? onDevice(personID).read() : undefined);
  const base = useRef("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const [shareFailed, setShareFailed] = useState(false);
  const revision = useObjectRevision(client);
  const save = (patch: { body?: string; agents?: boolean }) =>
    client.customers<Note>({ op: "saveNote", id: personID, ...patch }).then((n) => {
      setNote(n);
      base.current = n.body;
      if (patch.agents !== undefined) setShareFailed(false);
      if (patch.body !== undefined) onDevice(personID).saved(patch.body);
      // Inzwischen weitergetippt: der nächste Aufruf speichert den Rest
      if (patch.body === undefined || pending.current !== patch.body) return;
      pending.current = undefined;
      tries.current = 0;
      setState("saved");
    }, () => {
      if (patch.agents !== undefined) setShareFailed(true);
      if (patch.body === undefined || pending.current !== patch.body) return;
      setState("failed");
      if (open.current) later(patch.body, wait(tries.current++));
    });
  const later = (v: string, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = undefined; void save({ body: v }); }, ms);
  };
  // Auch nach dem Zusammenführen, Rückgängig oder einer Änderung auf einem anderen Gerät; Getipptes bleibt stehen.
  useEffect(() => {
    let live = true;
    void client.customers<Note>({ op: "note", id: personID }).then((n) => {
      if (!live) return;
      setNote(n);
      setLoadFailed(false);
      base.current = n.body;
      const draft = left.current;
      left.current = undefined;
      if (draft && pending.current === undefined && draft.body !== n.body) return change(joinNote(draft, n.body));
      if (pending.current === undefined) setBody(n.body);
    }, () => { if (live) setLoadFailed(true); });
    return () => { live = false; };
  }, [client, personID, revision, again]);
  // Beim Verlassen nichts verlieren; beim Öffnen übernimmt das Feld, was im Hintergrund noch wartet.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    waiting(client).delete(personID);
    if (pending.current !== undefined) later(pending.current, 0);
    return () => {
      open.current = false;
      clearTimeout(timer.current);
      if (pending.current !== undefined) void saveLater(client, personID, pending.current);
    };
  }, [client, personID]);
  const change = (v: string) => {
    setBody(v);
    setState("saving");
    pending.current = v;
    onDevice(personID).keep(v, base.current);
    tries.current = 0;
    // Wer durchschreibt, bekommt trotzdem alle paar Augenblicke etwas gesichert, nicht erst nach einer Pause.
    const now = Date.now();
    if (timer.current === undefined || !since.current) since.current = now;
    later(v, now - since.current >= MAX_WAIT_MS ? 0 : SAVE_MS);
  };
  if (!note) return loadFailed ? <section className="cust-section" aria-label="Private note"><h2 className="t-section">Private note</h2><LoadFailure label="your private note" retry={() => setAgain((n) => n + 1)} /></section> : null;
  return (
    <section className="cust-section" aria-label="Private note" data-testid="customer-private-note" data-part="note">
      <h2 className="t-section">Private note</h2>
      <BasedTextArea label={`Your note about ${name || "this person"}`} value={body} onChange={change} rows={3}
        placeholder="How it's going, what matters to them, what to remember next time"
        hint={state === "saved" ? "Kept apart from the record: sharing this person or the database never includes it." : state === "saving" ? "Saving…" : "Not saved yet. Based keeps trying."} />
      <BasedCheck label="Agents may read this note" description="Off: agents only learn that there is a note, never what it says."
        checked={note.agents} onChange={(v) => void save({ agents: v })} />
      {shareFailed ? <p className="t-desc" role="alert">This could not be saved. {note.agents ? "Agents may still read this note." : "Agents still can't read this note."} Try again.</p> : null}
    </section>
  );
}
