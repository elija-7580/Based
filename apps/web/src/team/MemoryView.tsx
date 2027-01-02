// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
import { EmptyDesk } from "../screens/Desk.js";
import { offerUndo } from "../shell/pageUndo.js";
import { useBatchSelection, useListPreference } from "../shell/batchSelection.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { guarded } from "../shell/ViewBoundary.js";
import { factText, localModels, toMs, type AgentSnapshot, type MemoryEdit } from "@based/brain";
import { BasedButton, BasedEmpty, BasedField, BasedInlineForm, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useMemo, useState } from "react";
import { BrainClient } from "../brain/client.js";
import type { Route } from "../shell/router.js";
import type { MemoryEmbeddingStatus } from "../worker/protocol.js";
import type { StoreClient } from "../worker/client.js";
import { matchesMemory, memoryGroups, origins, type Entry } from "./memory.js";

import { objectAttr, routeOfObject } from "../shell/objects.js";
const memoryModel = localModels.catalogFor("embeddings");
const modelSize = Math.ceil((memoryModel?.files.reduce((sum, f) => sum + f.size, 0) ?? 0) / 1_000_000);

function MemoryEmbeddings({ client }: { client: StoreClient }) {
  const [status, setStatus] = useState<MemoryEmbeddingStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [transfer, setTransfer] = useState<number>();
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    const read = () => {
      void client.request<MemoryEmbeddingStatus>({ type: "memoryEmbeddings" }).then(result => {
        if (live) { setStatus(result); setError(false); }
      }, () => { if (live) setError(true); });
    };
    const progress = (event: { id: string; loaded: number; total: number; done?: boolean }) => {
      if (event.id !== memoryModel?.id) return;
      if (event.done) { setTransfer(undefined); read(); }
      else if (event.total) setTransfer(Math.floor(event.loaded * 100 / event.total));
    };
    client.modelProgress.add(progress);
    read();
    return () => { live = false; client.modelProgress.delete(progress); };
  }, [client]);
  const change = async (allow?: boolean) => {
    if (allow !== undefined) setProblem("");
    setBusy(true);
    try {
      setStatus(await client.request<MemoryEmbeddingStatus>({ type: "memoryEmbeddings", ...(allow === undefined ? {} : { allow }) }));
      setError(false);
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  const downloading = transfer !== undefined || status?.model === "downloading";
  const manage = async (op: "download" | "cancel" | "remove") => {
    if (!memoryModel) return;
    setProblem("");
    if (op === "download") setTransfer(0);
    try {
      await client.localModels({ op, id: memoryModel.id }, op === "download" ? ["embeddings"] : []);
    } catch {
      setProblem(op === "download" ? "Download failed. Check the network and free space, then retry." : "Couldn’t update the local model.");
    } finally {
      setTransfer(undefined);
      await change();
    }
  };
  // Der Knopf sagt schon, ob es erlaubt ist; hier steht nur, was davon abweicht.
  const state = error ? "Couldn’t check the current setting." : downloading ? `Downloading the local model (${transfer ?? 0}%)`
    : status?.allowed && status.model !== "installed" && status.model !== "missing" ? "Local model unavailable" : "";
  return (
    <div className="memory-controls" role="group" aria-label="Local memory matching">
      <div className="grow">
        <strong>Match memories by meaning</strong>
        <div className="t-desc">Uses an index on this device. Selected facts go to the chosen AI model.{status?.allowed ? " Revoke deletes the index." : ""}</div>
        <div className="t-desc" role="status">{state}</div>
        {memoryModel && status?.allowed && status.model === "missing" && !downloading &&
          <div className="t-desc">The model E5 comes from huggingface.co. Your memories are not sent there.</div>}
        {problem && <div role="alert" className="t-desc">{problem}</div>}
      </div>
      {memoryModel && (downloading
        ? <BasedButton label="Cancel download" onClick={() => void manage("cancel")} />
        : status?.model === "installed"
          ? <BasedButton variant="ghost" label="Remove model" disabled={busy} onClick={() => void manage("remove")} />
          : status?.allowed && status.model === "missing" &&
            <BasedButton label={`Download model · ${modelSize} MB`} disabled={busy} onClick={() => void manage("download")} />)}
      {error ? <BasedButton label="Retry" busy={busy} onClick={() => void change()} /> : status ?
        <BasedButton label={status.allowed ? "Revoke" : "Allow this session"} busy={busy} onClick={() => void change(!status.allowed)} /> : null}
    </div>
  );
}

export const MemoryView = guarded("MemoryView", MemoryViewContent);
function MemoryViewContent({ client, snap, only, onShowAll, onNavigate }: {
  client: StoreClient; snap: AgentSnapshot | undefined; only?: string | undefined; onShowAll: () => void; onNavigate: (r: Route) => void;
}) {
  const brain = useMemo(() => new BrainClient(client), [client]);
  const [memories, setMemories] = useState<Entry[]>();
  const [refresh, reload] = useState(0);
  const [failed, setFailed] = useState(false);
  const [agent, setAgent] = useState("");
  const [kind, setKind] = useListPreference("memory.kind");
  const [source, setSource] = useListPreference("memory.source");
  const [squad, setSquad] = useState("");
  const [query, setQuery] = useState("");
  /** Angefangene Namen je Erinnerung: Bei B zu ändern verwirft A nicht (Astra Runde 2, E5-012). */
  type Draft = { before: MemoryEdit; next: MemoryEdit };
  const [edits, setEdits] = useState<Readonly<Record<string, Draft>>>({});
  const setEdit = (id: string, draft?: Draft) => setEdits(({ [id]: _, ...rest }) => (draft ? { ...rest, [id]: draft } : rest));
  type Command = Parameters<StoreClient["command"]>[0];
  const [undo, setUndo] = useState<{ message: string; run: () => void }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    void brain.memories().then(rows => {
      if (current) { setFailed(false); setMemories(rows); }
    }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [brain, snap, refresh]);

  async function change(command: Command, inverse?: Command, message = "") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await client.command(command);
      const again = (c: Command) => async () => { setUndo(undefined); await client.command(c); reload(n => n + 1); };
      setUndo(inverse ? { message, run: offerUndo(undefined, again(inverse), { label: message.replace(/\.$/, ""), redo: again(command) }) } : undefined);
      // Eine angefangene Änderung an einer anderen Zeile bleibt offen (C05-8).
      if (command.op === "trash") setEdits(now => Object.fromEntries(Object.entries(now).filter(([id]) => !command.ids.includes(id))));
      reload(n => n + 1);
    } catch { setError("Could not change the memory. Try again."); }
    finally { setBusy(false); }
  }
  async function correct(draft: Draft) {
    if (busy) return;
    const { before } = draft;
    const next = { ...draft.next, title: draft.next.title.trim(),
      paragraphs: draft.next.paragraphs.map(p => ({ ...p, text: p.text.trim() })) };
    setBusy(true);
    setError("");
    try {
      await brain.correctMemory(before, next);
      const again = (from: MemoryEdit, to: MemoryEdit) => async () => {
        await brain.correctMemory(from, to);
        setUndo(undefined);
        reload(n => n + 1);
      };
      setUndo({ message: "Memory edited.", run: offerUndo(undefined, again(next, before), { label: "Memory edited", redo: again(before, next) }) });
      setEdits(now => Object.fromEntries(Object.entries(now).filter(([, open]) => open !== draft)));
      reload(n => n + 1);
    } catch { setError("Couldn’t save the change. Review the current memory and try again."); }
    finally { setBusy(false); }
  }
  const groups = memoryGroups((memories ?? []).filter(m => matchesMemory(m, snap, query, kind, source, squad)), snap, only || agent, true);
  const [sort, setSort] = useListPreference("memory.sort", "recent");
  if (sort === "name") for (const group of groups) group.rows.sort((a, b) => a.title.localeCompare(b.title));
  const batch = useBatchSelection(groups.flatMap(g => g.rows.map(r => r.entry.id)));
  if (failed) return <p role="alert">Could not load memories. <BasedButton label="Reload memories" onClick={() => reload(n => n + 1)} /></p>;
  if (!memories) return null;
  const all = memoryGroups(memories, snap, undefined, true);

  // Ein Filter mit nur einer möglichen Antwort fehlt; ein gesetzter bleibt stehen, damit man ihn lösen kann.
  const any = { id: "", label: "All" };
  const kinds = Array.from(new Set(memories.map(m => m.kind)));
  const sources = ["Page", "Run", "Chat", "Unknown"].filter(label => label.toLowerCase() === source || memories.some(m => matchesMemory(m, snap, "", "", label.toLowerCase(), "")));
  const squads = snap?.squads ?? [];
  return (
    <section data-batch-list="" aria-label="Memory selection">
      {undo && <div role="status">{undo.message} <BasedButton label="Undo" keys={ACTION_KEYS.undo} disabled={busy} onClick={undo.run} /></div>}
      {error && <p role="alert">{error}</p>}
      {(all.length > 0 || only) && <div className="memory-controls">
        {batch.ids.length > 0 && batch.controls}
        {batch.ids.length > 0 && <BasedButton label="Pin selected" disabled={busy} onClick={() => {
          const pinned = new Set(memories.filter(m => m.pinned).map(m => m.id));
          const ids = batch.ids.filter(id => !pinned.has(id));
          if (ids.length) void change({ op: "favorite", ids, on: true }, { op: "favorite", ids, on: false }, "Pinned to Favorites.");
          batch.clear();
        }} />}
        {batch.ids.length > 0 && <BasedButton label="Forget selected" disabled={busy} onClick={() => {
          const ids = batch.ids;
          void change({ op: "trash", ids }, { op: "restore", ids }, "Moved to Trash.");
          batch.clear();
        }} />}
        <BasedField label="Search memories" labelHidden type="search" placeholder="Search memories" value={query} onChange={setQuery} />
        {memories.length > 1 && <BasedPicker label="Sort" value={sort} options={[{ id: "recent", label: "Pinned first" }, { id: "name", label: "Name" }]} onChange={setSort} />}
        {only ? <BasedButton label="Show all agents" variant="ghost" onClick={() => { setAgent(""); onShowAll(); }} /> : (all.length > 1 || agent) &&
          <BasedPicker label="Agent" options={[any, ...all.map(g => ({ id: g.agentID, label: g.name }))]} value={agent} defaultValue="" onChange={setAgent} />}
        {(squads.length > 0 || squad) && <BasedPicker label="Squad" options={[any, ...squads.map(q => ({ id: q.id, label: q.name }))]} value={squad} defaultValue="" onChange={setSquad} />}
        {(kinds.length > 1 || kind) && <BasedPicker label="Kind" options={[any, ...kinds.map(id => ({ id, label: id }))]} value={kind} defaultValue="" onChange={setKind} />}
        {(sources.length > 1 || source) && <BasedPicker label="Source" options={[any, ...sources.map(label => ({ id: label.toLowerCase(), label }))]} value={source} defaultValue="" onChange={setSource} />}
      </div>}
      {!all.length ? <BasedEmpty figure={<EmptyDesk area="memory" />} title="Nothing remembered yet" testID="team-memory-empty"
        description="Ask Based to remember a decision." action={{ label: "Open chat", onClick: () => onNavigate({ name: "chat" }) }} /> :
        !groups.some(g => g.rows.length) && <section role="status">No matching memories. <BasedButton label="Clear filters" onClick={() => { setSource(""); setKind(""); setSquad(""); setQuery(""); setAgent(""); }} /></section>}
      {groups.map(g => (
        <section key={g.agentID} className="team-work" aria-label={g.agentID === "user" ? "Your memory" : g.name + " memory"} data-testid="team-memory-group">
          <h2 className="t-section team-memory-head">{g.name}</h2>
          <ul className="group" aria-label={g.agentID === "user" ? "Your memories" : "What " + g.name + " remembers"}>
            {g.rows.map(({ entry: m, title, status }) => {
              const ids = [m.id];
              const draft = edits[m.id];
              const valid = draft?.next.title.trim() && draft.next.paragraphs.every(p => p.text.trim());
              const save = () => { if (draft && valid) void correct(draft); };
              const text = factText(m.body);
              return <li {...batch.row(m.id)} key={m.id} className="row memory-controls memory-row" data-object={objectAttr("page", m.id)} aria-label={title} data-testid="team-memory-row">
                {draft ? <div className="grow">
                  <BasedInlineForm title="Edit memory" onClose={() => setEdit(m.id)} busy={busy} onSubmit={save}
                    actions={<>
                      <BasedButton label="Cancel" disabled={busy} variant="ghost" onClick={() => setEdit(m.id)} />
                      <BasedButton label="Save" disabled={busy || !valid} variant="primary" keys="Mod+Enter" onClick={save} />
                    </>}>
                    <BasedField label="Memory title" autoFocus required value={draft.next.title} disabled={busy}
                      onChange={title => setEdit(m.id, { ...draft, next: { ...draft.next, title } })} onEnter={save} />
                    {draft.next.paragraphs.map((p, index) => <BasedTextArea key={p.id} rows={2} required disabled={busy}
                      label={draft.next.paragraphs.length === 1 ? "Memory text" : "Memory text " + (index + 1)} value={p.text}
                      onChange={text => setEdit(m.id, { ...draft, next: { ...draft.next, paragraphs: draft.next.paragraphs.map(v => v.id === p.id ? { ...v, text } : v) } })} />)}
                  </BasedInlineForm>
                </div> : <>
                <span className="grow">
                  <strong>{title}</strong>
                  {text && text !== title && <span> · {text}</span>}
                  <span className="t-desc" title={["This workspace", g.agentID === "user" ? "Saved by you" : g.agentID === "shared" ? "Origin unknown" : "Saved by " + g.name,
                    m.createdAt === undefined ? "" : new Date(toMs(m.createdAt)).toLocaleString()].filter(Boolean).join(" · ")}> · {m.kind}{status !== "Active" && " · " + status}</span>
                  {origins(m.body).map((link, i) => {
                    const route = routeOfObject(link);
                    return route && <span key={i}> · from <BasedButton variant="ghost" label={link.title} onClick={() => onNavigate(route)} /></span>;
                  })}
                </span>
                <span className="memory-actions" data-picked={batch.ids.includes(m.id) ? "" : undefined}>
                  {batch.check(m.id, title)}
                  <BasedButton label="Open" variant="ghost" ariaLabel={"Open memory " + title} onClick={() => onNavigate({ name: "page", id: m.id })} />
                  {m.edit && <BasedButton label="Edit" variant="ghost" onClick={() => m.edit && setEdit(m.id, { before: m.edit, next: m.edit })} />}
                  <BasedButton label={m.pinned ? "Unpin" : "Pin"} variant="ghost" disabled={busy} onClick={() => void change({ op: "favorite", ids, on: !m.pinned }, { op: "favorite", ids, on: !!m.pinned }, m.pinned ? "Removed from Favorites." : "Pinned to Favorites.")} />
                  <BasedButton label="Forget" variant="ghost" disabled={busy} ariaLabel={"Forget " + title} onClick={() => void change({ op: "trash", ids }, { op: "restore", ids }, "Moved to Trash.")} />
                </span>
                </>}
              </li>;
            })}
          </ul>
        </section>
      ))}
      <MemoryEmbeddings client={client} />
    </section>
  );
}
