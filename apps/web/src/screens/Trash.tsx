// Papierkorb: gelöschte Seiten, Datenbanken und Zeilen (neueste zuerst) – wiederherstellen oder endgültig löschen.
import { AreaActions } from "../shell/AreaActions.js";
import { useBatchSelection, useListPreference } from "../shell/batchSelection.js";
import { guarded } from "../shell/ViewBoundary.js";
import { ASK_SETTLE_MS, BasedAsk, BasedButton, BasedEmpty, BasedField, BasedPicker } from "@based/ui/astryx";
import { useRef, useState, type MouseEvent } from "react";
import { Icon } from "../icons.js";
import { fromSwift, relative } from "../shell/format.js";
import { guestKeepsTrash, guestTrashHint, mayDeleteForever } from "../shell/guest.js";
import { restoreTargets } from "../shell/guestTrash.js";
import { emptyTrashItems, trashItems } from "../shell/trashItems.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import type { TrashedProject } from "@based/brain";
import type { ShellState, StoreClient } from "../worker/client.js";
import "./trash.css";

/** So nah (px) liegt der zweite Klick eines Doppelklicks am ersten. */
const SAME_SPOT = 24;
const PAGE = 100;
const NONE: readonly TrashedProject[] = [];

export const Trash = guarded("Trash", TrashContent);
function TrashContent({ client, state, onOpenPage }: { client: StoreClient; state: ShellState; onOpenPage: (id: string) => void }) {
  useSnapshot(client, "agents", state.ready && !state.agents);
  const projects = state.agents?.trashedProjects ?? NONE;
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const nameOf = (id: string) => names.get(id) ?? state.titles.get(id) ?? "Untitled";
  const items = trashItems(state);
  const isProject = (id: string) => names.has(id);
  const kind = (n: number) => projects.length ? (n === 1 ? "item" : "items") : n === 1 ? "page" : "pages";
  const what = projects.length ? "Pages and projects" : "Pages";
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const [sort, setSort] = useListPreference("trash.sort", "recent");
  const entries = items.filter(e => nameOf(e.id).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  if (sort === "name") entries.sort((a,b) => nameOf(a.id).localeCompare(nameOf(b.id)));
  const [restored, setRestored] = useState<string[]>([]);
  const restoredProjects = useRef(new Set<string>());
  const [error, setError] = useState(false);
  // Die Frage gilt für genau diese Seiten; was währenddessen in den Papierkorb kommt, bleibt liegen.
  const [confirm, setConfirm] = useState<string[]>();
  // BSD-505: „Delete forever“ an einer Zeile fragt in der Zeile nach (wie „Empty Trash“) – ein Klick löscht nichts.
  const [asking, setAsking] = useState<string | undefined>();
  const forever = mayDeleteForever();
  // Nur wer hier weniger darf, braucht einen Satz dazu.
  const hint = guestKeepsTrash() ? guestTrashHint(forever) : forever ? undefined : `${what} stay here until the owner deletes them.`;
  // Nach „alles löschen“ liegen hier Tausende Seiten; alle als Zeilen zu zeichnen machte jeden Klick träge.
  // Erst eine Seite voll, auf Wunsch mehr. „Empty Trash“ gilt immer für alle.
  const [shown, setShown] = useState(PAGE);
  // „Papierkorb leeren“ mit Tausenden Seiten dauert: sofort zeigen, dass es läuft, und nicht doppelt auslösen.
  const [emptying, setEmptying] = useState<number | undefined>();
  // Kommt eine Seite zurück, rückt eine andere unter den Zeiger: der zweite Klick eines Doppelklicks holte auch sie zurück
  // oder öffnete sie. Bis sie da ist und einen Moment danach zählt an derselben Stelle kein Klick (Tasten haben immer 0, 0).
  const last = useRef({ x: 0, y: 0 }), calm = useRef({ until: 0, x: 0, y: 0 }), turns = useRef(0);
  const again = (e: MouseEvent) => {
    const c = calm.current;
    // Ein Druck auf Enter hat keine Stelle; Safari nennt trotzdem die Mitte des Knopfes.
    const at = e.detail === 0 ? { x: 0, y: 0 } : { x: e.clientX, y: e.clientY };
    if (performance.now() >= c.until || Math.hypot(at.x - c.x, at.y - c.y) >= SAME_SPOT) { last.current = at; return; }
    e.preventDefault();
    e.stopPropagation();
    // Eine gehaltene Taste drückt weiter: Die Ruhe endet erst, wenn sie losgelassen ist.
    calm.current = { ...c, until: Math.max(c.until, performance.now() + ASK_SETTLE_MS) };
  };
  const restoreRow = (id: string) => {
    calm.current = { until: Infinity, ...last.current };
    const turn = ++turns.current;
    void restore([id]).finally(() => { if (turn === turns.current) calm.current = { ...calm.current, until: performance.now() + ASK_SETTLE_MS }; });
  };
  const batch = useBatchSelection(entries.slice(0, shown).map(e => e.id));
  const restore = async (picked: string[], undo = false) => {
    setError(false);
    // Der Hinweis von vorhin gilt nicht mehr, und „Undo“ nimmt nur zurück, was diesmal wirklich ging (Astra, 27.12.2026, E14-005).
    setRestored([]);
    const done: string[] = [];
    try {
      // Gast: eine Seite kommt nur an ihre alte Stelle zurück – liegt die Seite darüber auch hier, kommt sie mit.
      const pages = picked.filter((id) => !(undo ? restoredProjects.current.has(id) : isProject(id)));
      const back = picked.filter((id) => !pages.includes(id));
      const ids = undo ? pages : await restoreTargets(client, pages, state.outline?.trash ?? []);
      if (ids.length) await client.command({ op: undo ? "trash" : "restore", ids });
      done.push(...ids);
      for (const id of back) {
        await client.agents({ op: undo ? "trashProject" : "restoreProject", id });
        restoredProjects.current.add(id);
        done.push(id);
      }
      batch.clear();
    } catch { setError(true); }
    setRestored(undo ? picked.filter((id) => !done.includes(id)) : done);
  };
  const empty = (ids: string[]) => {
    setConfirm(undefined);
    setEmptying(ids.length);
    setError(false);
    void emptyTrashItems(client, ids.map((id) => (isProject(id) ? { id, project: true } : { id }))).catch(() => setError(true)).finally(() => setEmptying(undefined));
  };
  return (
    <div className="content">
      <div className="column">
        <AreaActions>
          {emptying !== undefined ? (
            <span className="t-desc" role="status" data-testid="trash-emptying">Deleting {emptying} {kind(emptying)} forever…</span>
          ) : items.length && forever && !query ? (
            confirm ? (
              <BasedAsk label={`Delete ${confirm.length} forever`} onConfirm={() => empty(confirm)} onCancel={() => setConfirm(undefined)} />
            ) : (
              <BasedButton label="Empty Trash" variant="danger" onClick={() => setConfirm(items.map((e) => e.id))} />
            )
          ) : null}
        </AreaActions>
        {hint ? <p className="t-desc trash-hint" data-testid="trash-hint">{hint}</p> : null}
        {error && <p role="alert">Couldn’t update Trash. Try again.</p>}
        {!!restored.length && <section role="status">Restored {restored.length} <BasedButton label="Undo" onClick={() => void restore(restored, true)} /></section>}
        {!!items.length && <section className="trash-head" aria-label="Trash filters">
          <BasedField label="Search Trash" labelHidden placeholder="Search Trash" inputRef={search} type="search" value={query} onChange={value => {
            setConfirm(undefined);
            setAsking(undefined);
            setQuery(value);
          }} />
          <BasedPicker label="Sort" value={sort} options={[{ id: "recent", label: "Recently deleted" }, { id: "name", label: "Name" }]} onChange={setSort} />
          {batch.controls}
          {!!batch.ids.length && <BasedButton label="Restore selected" onClick={() => void restore(batch.ids)} />}
        </section>}
        {!entries.length && items.length ? (
          <div role="status">
            <BasedEmpty icon={<Icon name="search" />} title="No results in Trash"
              action={{ label: "Clear search", onClick: () => { setQuery(""); search.current?.focus(); } }} />
          </div>
        ) : entries.length === 0 ? (
          <BasedEmpty icon={<Icon name="trash" />} title="The Trash is empty" {...(hint ? {} : { description: "Deleted pages stay here until you delete them forever." })} testID="trash-empty" />
        ) : (
          <ul data-batch-list="" onClickCapture={again} className="group trash-list" aria-label={projects.length ? "Pages and projects in Trash" : "Pages in Trash"}>
            {entries.slice(0, shown).map((e) => {
              const title = nameOf(e.id), project = isProject(e.id);
              return (
                <li {...(!asking && batch.row(e.id))} data-object={(project ? "project:" : "page:") + e.id} key={e.id} className="row" aria-label={title}>
                  <span className="trash-icon" {...(project ? { role: "img", "aria-label": "Project" } : { "aria-hidden": true })}><Icon name={project ? "folder" : "page"} size={18} /></span>
                  {project ? <span className="grow trash-name"><strong>{title}</strong></span> : <button type="button" className="grow link-button trash-name" onClick={() => onOpenPage(e.id)}>
                    <strong>{title}</strong>
                    {e.from ? <span className="t-desc">in {e.from}</span> : null}
                  </button>}
                  {batch.check(e.id, title)}
                  {forever && asking !== e.id ? <span className="trash-rare"><BasedButton label="Delete forever" variant="ghost" onClick={() => setAsking(e.id)} /></span> : null}
                  <span className="t-meta trash-date"><span className="sr-only">Deleted </span>{relative(fromSwift(e.trashedAt))}</span>
                  {asking === e.id ? (
                    <BasedAsk label="Delete forever" ariaLabel={`Delete “${title}” forever`} onCancel={() => setAsking(undefined)}
                      onConfirm={() => { setAsking(undefined); void (project ? client.agents({ op: "deleteProjectForever", id: e.id }) : client.command({ op: "deleteForever", ids: [e.id], trashedOnly: true })).catch(() => setError(true)); }} />
                  ) : (
                    <BasedButton label="Restore" icon={<Icon name="restore" size={16} />} onClick={() => restoreRow(e.id)} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {entries.length > shown ? (
          <p className="t-desc trash-more" data-testid="trash-more">
            {entries.length - shown} more in Trash{" "}
            <BasedButton label="Show more" variant="ghost" onClick={() => setShown((n) => n + PAGE * 5)} />
          </p>
        ) : null}
      </div>
    </div>
  );
}
