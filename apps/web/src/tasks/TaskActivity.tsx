// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kommentare und Verlauf unter einer Aufgabe (Elija 11.12.2026, Multica-Abgleich Schritt 5): im Peek und auf der ganzen
// Seite einer Zeile des Aufgaben-Trackers. Der Verlauf mischt Kommentare und Läufe nach Zeit; @Agent im Kommentar gibt
// dem Agenten einen Lauf, seine Antwort erscheint als Kommentar. Gerechnet wird im Worker (brain agents/taskComments.ts).
import { runUndoable } from "../shell/pageUndo.js";
import { circleOf, StatusCircle } from "@based/ui";
import { AssignForm, AssignSource, useMayAssign } from "../components/AssignSource.js";
import type { ActivityItem } from "@based/brain";
import { useKeptDraft } from "../shell/useKeptDraft.js";
import { LoadProblem } from "../components/LoadProblem.js";
import "./tasks.css";
import { commentBody, commentText } from "../shell/composeMention.js";
import { useComposeMention } from "../components/useComposeMention.js";
import { AgentText } from "../components/AgentText.js";
import { MentionText } from "../components/MentionText.js";
import { BasedFaces, BasedButton, BasedConfirm, BasedDialog, BasedMenu, BasedTextArea, BasedToolbar } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { mentionMarkdown } from "../mobile/NativeFields.js";
import { picture } from "../mobile/nativePicture.js";
import { useNativePart } from "../mobile/nativeScreens.js";
import { answerBlocks } from "../phone/answerBlocks.js";
import type { RowActivityProps } from "../slots.js";
import type { StoreClient } from "../worker/client.js";
import { Icon } from "../icons.js";
import { useNow } from "../home/hooks.js";
import { elapsed } from "../team/model.js";

let client: StoreClient | undefined;
/** In main.tsx: den Client bekannt machen (der Steckplatz bekommt nur die Zeile). */
export function connectTaskActivity(c: StoreClient) { client = c; }

const noSub = () => () => undefined;
const STATUS: Record<string, string> = { queued: "is queued", running: "is working", needsYou: "needs you", done: "finished", failed: "could not finish", cancelled: "was stopped" };
/** Schnellaktionen (Multica-Abgleich): ein Klick schreibt einen Kommentar an den Hauptagenten, die Antwort kommt als Kommentar. */
const QUICK = [
  { label: "Summarize", prompt: "summarize this task and what has happened so far in three sentences." },
  { label: "Next steps", prompt: "suggest the next three concrete steps for this task." },
  { label: "Find risks", prompt: "list what could block or delay this task, most likely first." },
] as const;
const ago = (now: number, at: number) => { const t = elapsed(now - at); return t === "<1 min" ? "just now" : `${t} ago`; };

export function TaskActivity({ rowID, readOnly, focusPost, drawn }: RowActivityProps) {
  const c = client;
  // Neu laden, wenn sich Läufe oder Kommentare ändern (der Worker schickt dann einen neuen Agenten-Stand).
  const agents = useSyncExternalStore(c ? (l) => c.subscribe(l) : noSub, () => c?.getState().agents);
  const [items, setItems] = useState<ActivityItem[] | undefined | null>(null);
  const [draft, setDraft] = useKeptDraft("task:" + rowID);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Je Kommentar ein eigener Entwurf: der nächste „Edit“ oder ein Löschen nimmt keinem anderen den Text (Astra, E2-001).
  const [kept, keep] = useKeptDraft("task-edits:" + rowID);
  const edits = useMemo(() => (kept ? JSON.parse(kept) as Record<string, string> : {}), [kept]);
  const latestEdits = useRef(edits);
  latestEdits.current = edits;
  const setEdit = (id: string, body?: string) => {
    const { [id]: _, ...rest } = latestEdits.current;
    latestEdits.current = body === undefined ? rest : { ...rest, [id]: body };
    keep(Object.keys(latestEdits.current).length ? JSON.stringify(latestEdits.current) : "");
  };
  const [failed, setFailed] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const now = useNow(30_000);
  const asked = useRef(0);
  const load = useCallback(() => {
    if (!c) return;
    const mine = ++asked.current;
    // Scheitert es, bleibt der letzte Stand samt Feld stehen (Astra, E2-021).
    void c.agents<ActivityItem[] | undefined>({ op: "taskActivity", rowID }).then((next) => { if (mine === asked.current) { setItems(next); setFailed(false); } }, () => { if (mine === asked.current) setFailed(true); });
  }, [c, rowID]);
  useEffect(() => { setItems(null); setFailed(false); }, [rowID]);
  useEffect(load, [load, agents]);
  const typed = useRef(0);
  const edit = useCallback((value: string) => { typed.current++; setDraft(value); }, [setDraft]);
  const mention = useComposeMention(c, edit);
  const target = useRef<HTMLLIElement>(null);
  const composer = useRef<HTMLFormElement>(null);
  const composing = !!items && !readOnly;
  useEffect(() => {
    const el = composer.current;
    if (!el || el.closest("[data-phone]")) return;
    const keepVisible = () => {
      if (el.contains(document.activeElement)) el.scrollIntoView({ block: "nearest", behavior: "instant" });
    };
    const observer = new ResizeObserver(keepVisible);
    // Eigenschaften, frühere Kommentare und Fenster können unabhängig voneinander wachsen.
    observer.observe(el.closest("article") ?? el.parentElement ?? el);
    observer.observe(el.closest(".panel") ?? document.documentElement);
    window.addEventListener("resize", keepVisible);
    return () => { observer.disconnect(); window.removeEventListener("resize", keepVisible); };
  }, [composing]);
  const found = !!focusPost && items?.some(item => item.id === focusPost);
  useEffect(() => {
    if (!found) return;
    target.current?.focus({ preventScroll: true });
    target.current?.scrollIntoView({ block: "center" });
  }, [found, focusPost]);

  const [assigning, setAssigning] = useState(false);
  const mayAssign = useMayAssign(c);
  /** `false`: nicht gesendet, der Text bleibt im Feld. */
  const post = async (body: string, clear: boolean): Promise<boolean> => {
    if (!c || !body.trim() || busy || readOnly) return false;
    const submitted = typed.current;
    setBusy(true);
    setError(undefined);
    try {
      await c.agents({ op: "taskComment", rowID, body });
      if (clear && typed.current === submitted) setDraft("");
      load();
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; } finally { setBusy(false); }
  };
  /** `false`: nicht geändert, der Text bleibt, wo er geschrieben wurde. */
  const change = (id: string, body?: string, written = latestEdits.current[id]): Promise<boolean> => {
    if (!c || busy) return Promise.resolve(false);
    setBusy(true);
    setError(undefined);
    return (body === undefined ? runUndoable(c, { op: "agents", q: { op: "changeTaskComment", id } }, "Comment deleted", load) : c.agents({ op: "changeTaskComment", id, body }))
      .then(() => { if (latestEdits.current[id] === written) setEdit(id); setBusy(false); load(); return true; }, (e: unknown) => { setBusy(false); setError(e instanceof Error ? e.message : String(e)); return false; });
  };
  const send = () => void post(commentBody(draft), true);
  const runLine = (it: ActivityItem & { kind: "run" }) => `${it.who} ${STATUS[it.status] ?? it.status}${it.viaComment ? " (asked in a comment)" : ""}`;
  useNativePart("talk", drawn && items ? {
    page: rowID, quick: readOnly ? [] : QUICK.map((q) => ({ id: q.label, label: q.label })),
    items: items.map((it) => ({ id: it.id, who: it.who, ...(it.kind === "comment"
      ? { when: ago(now, it.atMs) + (it.edited ? " · edited" : ""), text: it.author === "me" ? [{ kind: "text" as const, text: mentionMarkdown(commentText(it.body)) }] : answerBlocks(it.body), ...(it.own && !readOnly ? { source: commentText(it.body) } : {}) }
      : { when: ago(now, it.endMs ?? it.atMs), state: circleOf(it.status ?? ""), line: runLine(it) }) })),
    ...(readOnly ? {} : { writable: true as const, ...(mayAssign ? { assign: true as const } : {}) }), ...(busy ? { busy: true as const } : {}), ...(error ? { error } : {}), ...(found ? { focus: focusPost! } : {}),
  } : undefined, {
    image: picture, post: (text: string) => post(commentBody(text), false),
    quick: (label: string) => { const q = QUICK.find((x) => x.label === label); return q ? post(`@Main agent ${q.prompt}`, false) : false; },
    edit: (id: string, text: string) => readOnly || !text.trim() ? false : change(id, commentBody(text)),
    remove: (id: string) => { if (!readOnly) void change(id); },
    run: (id: string) => { location.hash = "agent-" + id; },
    assign: () => setAssigning(true),
  });
  if (!c || items === null || items === undefined) return failed && !drawn ? <LoadProblem what="the comments" retry={load} /> : null;
  // Auch ein geschlossener Dialog trägt `aria-modal`; die Hülle hielte die Seite darunter für verdeckt (mobile/nativeBars.ts).
  if (drawn) return assigning ? <BasedDialog open onClose={() => setAssigning(false)} title="Assign to agent">
    <AssignForm client={c} source={{ type: "task", id: rowID }} close={() => setAssigning(false)} />
  </BasedDialog> : null;
  return (
    <section className="task-activity" aria-label="Activity" data-testid="task-activity">
      {!readOnly && <AssignSource client={c} source={{ type: "task", id: rowID }} />}
      <h3 className="t-label">Activity</h3>
      {failed ? <LoadProblem what="the latest comments" retry={load} /> : null}
      {items.length ? (
        <ol className="task-activity-list">
          {items.map((it) => it.kind === "comment" ? (
            <li key={it.id} ref={it.id === focusPost ? target : undefined} tabIndex={-1} className="task-activity-comment" data-author={it.author === "me" ? "me" : it.author.startsWith("github:") ? "github" : "agent"} data-testid="task-comment">
              <span className="task-activity-avatar" aria-hidden="true"><BasedFaces names={[it.who]} /></span>
              <span className="task-activity-main">
                <span className="task-activity-head"><strong>{it.who}</strong><span className="t-meta">{ago(now, it.atMs)}{it.edited ? " · edited" : ""}</span>
                  {it.own && !readOnly && edits[it.id] === undefined && <span className="task-activity-more"><BasedMenu label="Comment actions" icon={<Icon name="more" size={16} />} variant="ghost" align="end" items={[
                    { label: "Edit", onSelect: () => setEdit(it.id, commentText(it.body)) },
                    { label: "Delete", danger: true, onSelect: () => setRemoving(it.id) },
                  ]} /></span>}
                </span>
                {edits[it.id] !== undefined && !readOnly ? <div className="task-activity-editing" onKeyDown={(e) => {
                  if (e.defaultPrevented || e.nativeEvent.isComposing) return;
                  if (document.querySelector("dialog[open], [role=listbox], [role=menu]")) return;
                  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!busy) setEdit(it.id); }
                  else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!busy && edits[it.id]!.trim()) void change(it.id, commentBody(edits[it.id]!));
                  }
                }}>
                  <BasedTextArea label="Edit comment" autoFocus value={edits[it.id]!} onChange={(body) => setEdit(it.id, body)} rows={2} />
                  <span className="task-activity-edit">
                    <BasedButton label="Cancel" variant="ghost" keys="Escape" disabled={busy} onClick={() => setEdit(it.id)} />
                    <BasedButton label="Save" variant="secondary" keys="Mod+Enter" disabled={busy || !edits[it.id]!.trim()} onClick={() => void change(it.id, commentBody(edits[it.id]!))} />
                  </span>
                </div> : it.author === "me" ? <span className="task-activity-body"><MentionText text={commentText(it.body)} /></span>
                  // Agenten und GitHub schreiben Markdown, eigene Kommentare sind Klartext mit Erwähnungen
                  : <AgentText text={it.body} />}
              </span>
            </li>
          ) : (
            <li key={it.id} ref={it.id === focusPost ? target : undefined} tabIndex={-1} className="task-activity-run" data-status={it.status} data-testid="task-run">
              <StatusCircle state={circleOf(it.status ?? "")} size={16} />
              <span className="task-activity-main t-meta">
                {runLine(it)} · {ago(now, it.endMs ?? it.atMs)}
              </span>
              <BasedButton label="Open" variant="ghost" ariaLabel={`Open run: ${it.title}`} onClick={() => { location.hash = "agent-" + it.id; }} />
            </li>
          ))}
        </ol>
      ) : <p className="t-meta">No comments yet. Mention an agent with @ to hand it this task.</p>}
      <BasedConfirm open={!!removing} onClose={() => setRemoving(undefined)} title="Delete this comment?" actionLabel="Delete"
        description="Runs it started and their answers stay. You can undo this." onConfirm={() => { if (removing) void change(removing); }} />
      {!readOnly && mention.dialog}
      {readOnly ? null : (
        <form ref={composer} className="task-activity-compose" onInput={mention.onInput} onSubmit={(e) => { e.preventDefault(); send(); }}
          onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); send(); } }}>
          <BasedToolbar className="task-activity-quick" label="Ask the main agent" testID="task-quick">
            {QUICK.map((q) => <BasedButton key={q.label} label={q.label} variant="ghost" disabled={busy} onClick={() => void post(`@Main agent ${q.prompt}`, false)} />)}
          </BasedToolbar>
          <BasedTextArea label="Comment" value={draft} onChange={edit} rows={2} placeholder="Write a comment… @Main agent to ask an agent" {...(error ? { error } : {})} />
          <BasedButton label="Comment" variant="primary" keys="Mod+Enter" busy={busy} disabled={!draft.trim()} onClick={send} />
        </form>
      )}
    </section>
  );
}
