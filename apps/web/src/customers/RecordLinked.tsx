// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was mit einer Person oder Firma verbunden ist, nach Arten getrennt (28.12.2026): „Tasks“ (Aufgaben, Projekte) und
// „Files“ (Dateien, Ordner, Seiten). Auch als Baustein für andere Seiten. Dieselben Kanten wie „Connected“; bei einer
// Firma zählt mit, was an ihren Personen hängt.
import { objectLink } from "@based/core";
import { StatusCircle, type CircleState } from "@based/ui";
import { BasedButton, BasedIconButton, BasedToast, useBasedShowMore } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import { LinkedTask } from "../components/LinkedTask.js";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { OBJECT_ICON, ObjectPicker } from "../components/ObjectPicker.js";
import { Icon } from "../icons.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { pushOpenLinks } from "../shell/openLinks.js";
import { offerUndo } from "../shell/pageUndo.js";
import { useObjectRevision } from "../shell/useObjectRevision.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { LinkedItem, LinkedType } from "../worker/customers.js";
import { dueLabel } from "./model.js";

export type LinkedKind = "tasks" | "files";
const TYPES: Record<LinkedKind, readonly LinkedType[]> = { tasks: ["task", "project"], files: ["file", "folder", "page"] };
const PHASE: Record<NonNullable<LinkedItem["phase"]>, CircleState> = { open: "open", active: "running", waiting: "needs", review: "needs", failed: "failed", done: "done", cancelled: "stopped" };

/** Die Art sagt das Zeichen; eine offene Aufgabe sagt ihr Kreis. */
const detailOf = (i: LinkedItem, now: number) => [
  i.type === "task" && i.phase && i.phase !== "open" ? i.status : undefined,
  i.dueMs !== undefined && i.phase !== "done" && i.phase !== "cancelled" ? dueLabel(i.dueMs, now) : undefined, i.via?.name,
].filter(Boolean).join(" · ");

export function RecordLinked({ client, state, id, name, kind, now, max = 30, readOnly = false, keyed = true, onUse }: { client: StoreClient; state: ShellState; id: string; name: string; kind: LinkedKind; now: number; max?: number; readOnly?: boolean; /** „New task“ trägt die Taste N. */ keyed?: boolean; /** Etwas darin wurde angeklickt. */ onUse?: () => void }) {
  const [items, setItems] = useState<LinkedItem[]>();
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [version, setVersion] = useState(0);
  const { failed, setFailed, retry, attempt } = useRetry();
  const revision = useObjectRevision(client);
  useEffect(() => {
    const changed = () => setVersion((v) => v + 1);
    window.addEventListener("based:relations-changed", changed);
    return () => window.removeEventListener("based:relations-changed", changed);
  }, []);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.customers<LinkedItem[]>({ op: "linked", id }).then((r) => { if (live) { setFailed(false); setItems(r); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, id, state.ready, state.titles, state.outline, revision, version, attempt, setFailed]);
  // Projekte und Seiten, die direkt hier hängen, zeigt „Connected“; hier nur die an den Personen einer Firma.
  const mine = (items ?? []).filter((i) => TYPES[kind].includes(i.type) && (i.via || (i.type !== "project" && i.type !== "page")));
  const { shown, toggle } = useBasedShowMore(mine, max, kind);
  const refresh = () => window.dispatchEvent(new Event("based:relations-changed"));
  const step = async (run: () => Promise<boolean>) => {
    if (!await run().catch(() => false)) { setNotice("Couldn’t change the link. Check the connection and try again."); throw new Error("The link did not change."); }
    refresh();
  };
  const unlink = async (i: LinkedItem) => {
    let token = await client.unlinkWithUndo(id, i.id).catch(() => undefined);
    if (!token) return setNotice("Couldn’t change the link. Check the connection and try again.");
    refresh();
    offerUndo(`Unlinked ${i.title}`, () => step(() => client.undoUnlink(token!)), { label: `Unlinked ${i.title}`, redo: () => step(async () => !!(token = await client.unlinkWithUndo(id, i.id))) });
  };
  if (failed) return <LoadProblem what={kind === "tasks" ? "tasks" : "files"} retry={retry} />;
  // Ein leerer Abschnitt erklärt sich nicht: Dateien fehlen dann („Link…“ steht unter „Connected“), Aufgaben zeigen nur „New task“.
  const empty = !mine.length;
  if (empty && !picking && (kind === "files" || readOnly)) return notice ? <BasedToast open onClose={() => setNotice(undefined)}>{notice}</BasedToast> : null;
  return (
    <section className="cust-section cust-list" aria-label={kind === "tasks" ? "Tasks" : "Files"} data-testid={`customer-${kind}`} data-part={kind} onClickCapture={onUse}>
      <div className="cust-section-head">
        <h2 className="t-section">{kind === "tasks" ? "Tasks" : "Files"}</h2>
        {readOnly || adding ? null : <span className="cust-actions">
          <BasedButton label="Link…" variant="ghost" ariaLabel={kind === "tasks" ? "Link a task" : "Link a file or folder"} onClick={() => setPicking(true)} />
          {kind === "tasks" ? <BasedButton label="New task" variant="ghost" {...(keyed ? { keys: ACTION_KEYS.create } : {})} icon={<Icon name="plus" size={16} />} onClick={() => setAdding(true)} /> : null}
        </span>}
      </div>
      {adding ? <LinkedTask inline key={id} id={id} client={client} close={() => setAdding(false)} /> : null}
      {empty ? null : (
        <ul className="group" data-testid={`customer-${kind}-list`}>
          {shown.map((i) => (
            <li key={i.id} className="cust-pair">
              <a className="row" href={objectLink({ type: i.type, id: i.id })} aria-label={i.title} data-object={`${i.type}:${i.id}`}
                onClick={(e) => { e.preventDefault(); pushOpenLinks([objectLink({ type: i.type, id: i.id })]); }}>
                <span className="tile">{i.type === "task" ? <StatusCircle state={PHASE[i.phase ?? "open"]} /> : <Icon name={OBJECT_ICON[i.type] ?? "link"} />}</span>
                <span className="grow cust-text"><strong>{i.title}</strong>{detailOf(i, now) ? <span className="t-desc">{detailOf(i, now)}</span> : null}</span>
              </a>
              {i.linked && !readOnly ? <span className="cust-quiet"><BasedIconButton label={`Unlink ${i.title}`} tooltip="Unlink" icon={<Icon name="close" size={16} />} onClick={() => void unlink(i)} /></span> : null}
            </li>
          ))}
        </ul>
      )}
      {toggle}
      {picking ? <ObjectPicker client={client} types={TYPES[kind].filter((t) => t !== "project" && t !== "page")} title="Link to…" subtitle={name} action="Link" exclude={[id, ...(items ?? []).map((i) => i.id)]} testID="customer-link-dialog" onClose={() => setPicking(false)}
        onPick={async (o) => {
          const r = await client.linkObjects(id, o.id);
          setPicking(false);
          if (!r.ok) return setNotice(r.error === "not-linkable" ? "This can't be linked." : "That item is gone.");
          refresh();
          if (!r.existed) offerUndo(`Linked ${o.title}`, () => step(() => client.unlinkObjects(id, o.id)), { label: `Linked ${o.title}`, redo: () => step(async () => (await client.linkObjects(id, o.id)).ok) });
        }} /> : null}
      <BasedToast open={notice !== undefined} onClose={() => setNotice(undefined)}>{notice}</BasedToast>
    </section>
  );
}
