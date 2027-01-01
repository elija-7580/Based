// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Ding wählen (Codex-Review F16/F20, 13.12.2026): ein Dialog mit Suchfeld und Trefferliste, dieselbe Suche wie
// das @-Menü im Editor – Seiten und Aufgaben über die Seitensuche des Workers, alles andere (Personen, Firmen, Calls,
// Dateien, Projekte, Agenten, Läufe, Pläne) über das Objekt-Verzeichnis. Für „Connected → Link…“ und überall, wo
// ein bestehendes Ding gebraucht wird. Ganz per Tastatur: tippen, ↑/↓, ↩ wählt, Esc schließt.
import { composing } from "../shell/composing.js";
import { readDeadline } from "../shell/readDeadline.js";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { guarded } from "../shell/ViewBoundary.js";
import { parseObjectLink } from "@based/core";
import { BasedButton, BasedDialog, BasedField, BasedLinkRow } from "@based/ui/astryx";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { objectSearch } from "../editorSlot.js";
import { Icon, type IconName } from "../icons.js";
import { objectNoun } from "../shell/objectDirectory.js";
import type { StoreClient } from "../worker/client.js";

export const OBJECT_ICON: Record<string, IconName> = {
  page: "page", task: "tasks", project: "board", person: "person", company: "buildings", call: "phone", file: "page", folder: "folder",
  agent: "agent", squad: "agent", run: "agent", routine: "sync", plan: "graph", mail: "mail", event: "calendar",
};

export interface PickedObject { id: string; type: string; title: string; eventTime?: string }

/** Wer ein Ding wählen lässt, sagt, welche Arten zählen (`page` umfasst Zeilen und Aufgaben) und welche nicht in Frage kommen. */
export interface ObjectPickerProps {
  client: StoreClient;
  title: string;
  subtitle?: string;
  /** Erlaubte Arten; fehlt = alle außer Mail (Mails liegen auf dem Server, nicht im Workspace). */
  types?: readonly string[];
  /** Kennungen, die nicht angeboten werden (das Ding selbst, schon Verbundenes). */
  exclude?: readonly string[];
  /** Beschriftung der Hauptaktion („Link“, „Attach“). */
  action: string;
  onPick: (o: PickedObject) => void | Promise<void>;
  onClose: () => void;
  testID?: string;
}

/** Treffer zusammenführen: Seiten zuerst, gleiche Kennung nur einmal, höchstens `limit`. */
export function mergeHits(pages: readonly PickedObject[], objects: readonly PickedObject[], exclude: ReadonlySet<string>, limit = 12): PickedObject[] {
  const out: PickedObject[] = [];
  const seen = new Set(exclude);
  // Wie im Blockeditor: Kontakte und Firmen sind auch Zeilen. Die Fachansicht kennt den Rückverweis.
  const typed = new Map(objects.filter(o => o.type === "person" || o.type === "company").map(o => [o.id, o]));
  // Läufe von Agenten heißen wie die Aufgabe, aus der sie kamen: sie stehen hinter allem, was man eher meint.
  const rest = [...objects.filter(o => o.type !== "run"), ...objects.filter(o => o.type === "run")];
  for (const o of [...pages.map(p => typed.get(p.id) ?? p), ...rest]) {
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    out.push(o);
    if (out.length >= limit) break;
  }
  return out;
}

/** Die eine Suche über Seiten und Objekt-Verzeichnis: für den Dialog und für die Liste am Textfeld (@). */
export function useObjectHits(client: StoreClient, q: string, types?: readonly string[], exclude: readonly string[] = [], limit = 12) {
  const [hits, setHits] = useState<PickedObject[]>([]);
  const { failed, setFailed, retry, attempt } = useRetry();
  const [loading, setLoading] = useState(true);
  const allowed = (t: string) => (types ? types.includes(t) : t !== "mail" && t !== "notion");
  const excludeKey = exclude.join(",");
  const typesKey = types?.join(",") ?? "";
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    setHits([]);
    setLoading(true);
    setFailed(false);
    const unavailable = () => { if (n === seq.current) setFailed(true); return []; };
    const t = setTimeout(() => {
      const query = q.trim();
      const pages = allowed("page") && query ? readDeadline(client.findPages(query, 8)).then((ps) => ps.filter((p) => p.kind !== "database").map((p): PickedObject => ({ id: p.id, type: "page", title: p.title || "Untitled" }))) : Promise.resolve([]);
      const dir = objectSearch();
      const objects = dir ? dir.search(query, (type) => { if (allowed(type)) unavailable(); }).then((refs) => refs.flatMap((r): PickedObject[] => {
        const ref = parseObjectLink(r.link);
        return ref && allowed(ref.type) ? [{ id: ref.type === "notion" ? "notion:" + ref.id : ref.id, type: ref.type, title: r.title, ...(ref.type === "event" && r.detail ? { eventTime: r.detail } : {}) }] : [];
      })) : Promise.resolve([]);
      void Promise.all([pages.catch(unavailable), objects.catch(unavailable)]).then(([p, o]) => {
        if (n !== seq.current) return;
        setLoading(false);
        setHits(mergeHits(p.filter(x => !dir?.hidden?.(x.id)), o, new Set(exclude), limit));
      });
    }, q ? 120 : 0);
    return () => { ++seq.current; clearTimeout(t); };
  }, [client, q, excludeKey, typesKey, attempt, limit]);
  return { hits, loading, failed, retry };
}

export const ObjectPicker = guarded("ObjectPicker", ObjectPickerContent);
function ObjectPickerContent({ client, title, subtitle, types, exclude = [], action, onPick, onClose, testID }: ObjectPickerProps) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [pickError, setPickError] = useState(false);
  const [busy, setBusy] = useState(false);
  const { hits, loading, failed, retry } = useObjectHits(client, q, types, exclude);
  useEffect(() => setAt(0), [hits]);
  const listID = useId();
  const choose = async (o: PickedObject | undefined) => {
    if (!o || busy) return;
    setBusy(true);
    setPickError(false);
    try { await onPick(o); } catch { setPickError(true); } finally { setBusy(false); }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (composing(e)) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(hits.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); void choose(hits[at]); }
  };
  const current = hits[at];
  return (
    <BasedDialog open onClose={onClose} title={title} {...(subtitle ? { subtitle } : {})} busy={busy} onSubmit={() => void choose(current)} {...(testID ? { testID } : {})}
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label={action} variant="primary" keys="Enter" busy={busy} disabled={!current} onClick={() => void choose(current)} /></>}>
      <BasedField label="Search" labelHidden type="search" value={q} onChange={setQ} placeholder="Find a page, task, person, file, project, agent…" autoFocus onKeyDown={onKeyDown} />
      {pickError && <p role="alert">Couldn’t save. Check the connection and try again.</p>}
      {failed && <LoadProblem what="some results" retry={retry} />}
      {loading ? <p role="status">Searching…</p> : failed && !hits.length ? null : hits.length === 0 ? <p className="t-desc">{q.trim() ? "Nothing found." : "Type to search."}</p> : (
        <div className="backlinks-list object-picker-list" role="listbox" id={listID} aria-label="Results" aria-activedescendant={current ? `${listID}-${at}` : undefined}>
          {hits.map((h, i) => (
            <BasedLinkRow object={`${h.type}:${h.id}`} key={`${h.type}:${h.id}`} id={`${listID}-${i}`} option selected={i === at} label={h.title} meta={h.eventTime ? "Event · " + h.eventTime : objectNoun(h.type)}
              icon={<Icon name={OBJECT_ICON[h.type] ?? "link"} size={18} />} onClick={() => { setAt(i); void choose(h); }} testID="object-picker-hit" />
          ))}
        </div>
      )}
    </BasedDialog>
  );
}
