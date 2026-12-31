// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Startseite: die Vorschau rechts neben der Liste (Elija 11.12.2026). Zeigt den gewählten Eintrag mit dem, was man
// an Ort und Stelle tun kann: eine fällige Zeile lesen und abhaken, einem Agenten antworten oder etwas erlauben,
// einen Lauf anhalten, ein Ergebnis öffnen. Ohne Auswahl steht hier der Composer (Home.tsx).
import { IssueReview } from "./IssueReview.js";
import { TaskContext } from "./TaskContext.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import type { AgentSnapshot } from "@based/brain";
import { dateText, markdownPlain } from "@based/core";
import type { HomeItem, NeedsYou } from "@based/brain/home";
import { approvalSentence } from "@based/brain/home";
import { BasedButton, BasedEmbed, BasedIconButton, BasedMenu } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { BlockView } from "../components/BlockView.js";
import { Icon } from "../icons.js";
import { slots } from "../slots.js";
import type { PageReplica, StoreClient } from "../worker/client.js";
import { clock } from "./hooks.js";
import { askedPage } from "./ApprovalDetails.js";
import { ApprovalRequest } from "./ApprovalRequest.js";
import { MAIL_REVIEW, questionKey } from "./today.js";
import { KIND_LABEL } from "./HomeList.js";
import { RunResultPage } from "./RunResultPage.js";
import { TaskAnswer, TaskCard, type TaskCardHandlers } from "./TaskCard.js";

const dayLabel = (ms: number) => dateText(ms, { weekday: "long", day: "numeric", month: "long" });

/** „Friday 11 December · 14:00–15:00“ bzw. „… · all day“. */
function eventTime(it: HomeItem): string {
  if (it.allDay) return `${dayLabel(it.atMs)} · all day`;
  const end = it.endMs !== undefined && it.endMs > it.atMs ? `–${clock(it.endMs)}` : "";
  return `${dayLabel(it.atMs)} · ${clock(it.atMs)}${end}`;
}

/**
 * Inhalt einer Seite. Seit 24.12.2026 (Elija: „eigentlich sollte das ja einfach eine Seite sein“) lässt sie sich hier
 * auch bearbeiten und ihre Kästchen abhaken, wenn der Workspace schreibbar ist. `onEdited` meldet beim Verlassen der
 * Seite, dass sich etwas geändert hat – nicht währenddessen, sonst fiele der gewählte Eintrag mitten im Schreiben
 * aus der Liste.
 */
function PagePreview({ client, pageID, focusBlock, writable, onEdited, onOpenPage }: { client: StoreClient; pageID: string; focusBlock?: string | undefined; writable: boolean; onEdited?: (() => void) | undefined; onOpenPage: (id: string) => void }) {
  const edited = useRef(onEdited);
  edited.current = onEdited;
  const [replica, setReplica] = useState<PageReplica>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let opened: PageReplica | undefined;
    setReplica(undefined);
    setFailed(false);
    let before = 0;
    client.openPage(pageID).then((r) => {
      if (alive) { opened = r; before = r.store.revision; setReplica(r); } else r.close();
    }, () => alive && setFailed(true));
    return () => {
      alive = false;
      if (opened && opened.store.revision !== before) edited.current?.();
      opened?.close();
    };
  }, [client, pageID]);
  if (failed) return <p className="t-desc" role="status">This page could not be opened.</p>;
  if (!replica) return <p className="t-desc" aria-busy="true">Opening…</p>;
  if (!writable && replica.store.children("b:" + pageID).length === 0) return <p className="t-desc home-preview-sub" data-testid="home-preview-page">Nothing written on this page yet.</p>;
  const Editor = slots.PageEditor;
  return (
    <div className="home-preview-page" data-testid="home-preview-page">
      {Editor
        ? <Editor key={pageID} store={replica.store} pageID={pageID} readOnly={!writable} focusBlock={focusBlock} onOpenPage={onOpenPage} />
        : <BlockView key={pageID} store={replica.store} pageID={pageID} readOnly={!writable} onOpenPage={onOpenPage} />}
    </div>
  );
}

/** Taste, die in der Vorschau einer Aufgabe das Menü „Assign“ öffnet (shell/keymap.ts, `home.assign`). */
export const ASSIGN_KEY = ACTION_KEYS.assign;

/** Zuweisen in der Vorschau (Abnahme B4, 22.12.2026): wer an der Aufgabe arbeitet und wem man sie geben kann. */
export interface PreviewAssign {
  /** Namen der Agenten und Squads, die im Feld der Aufgabe stehen. */
  assigned: readonly string[];
  /** Stand des Laufs dazu („Queued“, „Running“ …), wenn es einen gibt. */
  status?: string | undefined;
  options: readonly { value: string; name: string; kind: "agent" | "squad"; assigned: boolean }[];
  onAssign: (value: string) => void;
  onUnassign: () => void;
}

export interface PreviewHandlers {
  /** Aufgeklappt in der eigenen Zeile von „Needs you“, statt die Fläche zu ersetzen (Elijá 26.12.2026). */
  inline?: boolean;
  onClose: () => void;
  onDismiss?: ((item: HomeItem) => void) | undefined;
  onOpen: (item: HomeItem) => void;
  onDone: (item: HomeItem) => void;
  /** Den Termin im Kalender zeigen; Enter und Doppelklick öffnen dagegen seine Notizen. */
  onMeetingNotes: (item: HomeItem) => void;
  onRetry?: (() => void) | undefined;
  retrying?: boolean;
  blocked?: string | undefined;
  sourceTask?: AgentSnapshot["tasks"][number] | undefined;
  onSnooze?: ((item: HomeItem) => void) | undefined;
  reviewInInbox?: boolean;
  canRemember?: boolean;
  approvalInput?: unknown;
  /** Der Agent, der um die Freigabe bittet. */
  agentName?: string | undefined;
  writable?: boolean;
  notificationLinked?: boolean;
  answer?: string | undefined;
  onApprove: (n: Extract<NeedsYou, { kind: "approval" }>, how: "allow" | "always" | "no") => void;
  onStopRun: (runID: string) => void;
  onUndoTask: (taskID: string) => void;
  /** Fertiger Lauf: Folgeauftrag über das Eingabefeld von Home (Taste F); `following`, solange das Feld darauf zeigt. */
  onFollowUp?: (() => void) | undefined;
  following?: boolean;
  /** Fertiger Lauf an einer Aufgabe: die Aufgabe öffnen. */
  onOpenTask?: (() => void) | undefined;
  /** Aufgabe aus dem Tracker: einem Agenten oder Squad geben, oder wieder nehmen (Taste W). */
  assign?: PreviewAssign | undefined;
  /** Offenes Kästchen aus einer Seite (BSD-686): daraus eine Aufgabe im Bereich Tasks machen. */
  onTodoToTask?: (() => void) | undefined;
  /** Die Seite in der Vorschau wurde bearbeitet (gemeldet, wenn die Vorschau die Seite verlässt). */
  onPageEdited?: (() => void) | undefined;
  /** Handler der Auftragskarte für eine Rückfrage aus der Liste. */
  taskHandlers: (taskID: string) => TaskCardHandlers;
  projectName: (id: string) => string | undefined;
}

/** Fertiger Lauf mit Ergebnis, das keine eigene Seite angelegt hat: dann ist das Ergebnis die Vorschau. */
const resultRun = (it: HomeItem) => it.kind === "finished" && it.card?.state === "done" && !!it.card.result && !!it.runID && !it.pageID;

export function HomePreview({ item, client, ...h }: { item: HomeItem; client: StoreClient } & PreviewHandlers) {
  const mail = item.key === MAIL_REVIEW;
  const openable = mail || item.pageID !== undefined || item.runID !== undefined || h.notificationLinked;
  const n = item.needs;
  const subtitle = item.kind === "event" ? [eventTime(item), item.context].filter(Boolean).join(" · ")
    : item.kind === "due" && item.due?.todoID ? `To-do in ${item.context ?? "a page"}`
    : item.kind === "due" && item.due?.undated ? `${item.context ?? ""} · no date`
    : item.kind === "due" ? `${item.context ?? ""} · due ${dayLabel(item.atMs)}${item.allDay ? "" : ` ${clock(item.atMs)}`}`
    : item.kind === "question" ? undefined
    // Ein fertiger Lauf zeigt darunter sein Ergebnis als Seite; warum einer scheiterte, steht hier ganz.
    : item.kind === "finished" && item.card?.state === "failed" ? markdownPlain(item.card.result ?? item.context ?? "")
    : resultRun(item) ? undefined : item.context;
  // Eine Zeile für das, was als Nächstes geht: Lauf anhalten, nachfassen, zuweisen, Aufgabe öffnen.
  const next = (item.kind === "finished" && !!h.onFollowUp) || !!h.onOpenTask || !!h.assign;
  const stop = (item.kind === "running" || item.kind === "queued") && item.runID
    ? <BasedButton label="Stop run" icon={<Icon name="stop" size={16} />} onClick={() => h.onStopRun(item.runID!)} /> : null;
  const project = item.projectID ? h.projectName(item.projectID) : undefined;
  // The task already shows its question or change below the heading. The inline
  // card omits the original request, so leave that context above the choices.
  const heading = n?.kind === "task" && h.inline
    ? (n.card.input.trim() === n.card.question?.text.trim() ? n.card.head : n.card.input.trim()) || item.title
    : item.title;
  const title = <h2 tabIndex={-1} className={h.inline ? "t-label home-preview-title" : "t-section home-preview-title"}>{heading}</h2>;
  const approval = (ask: Extract<NeedsYou, { kind: "approval" }>) => <div className="home-preview-approval" data-testid="home-approval">
    {h.reviewInInbox ? <BasedButton label="Review in Inbox" onClick={() => h.onOpen(item)} />
      : <ApprovalRequest key={JSON.stringify([ask.runID, ask.callID, ask.expected])} tool={ask.tool} input={h.approvalInput ?? ask.args} always={!!h.canRemember} text={approvalSentence(h.agentName ?? "An agent", ask.tool, ask.args, askedPage(h.approvalInput ?? ask.args))}
        onAnswer={(c) => h.onApprove(ask, c === "deny" ? "no" : c)} />}
  </div>;
  return (
    <section className="home-preview" data-inline={h.inline ? "" : undefined} data-testid="home-preview" data-kind={item.kind} aria-label={`Preview: ${item.title}`}>
      <header className="home-preview-head" data-retry={h.onRetry ? "" : undefined}>
        {h.inline ? title : <span className="home-preview-kind t-meta">{mail ? "Mail" : item.card?.state === "failed" && h.onSnooze ? "Failed" : KIND_LABEL[item.kind]}</span>}
        <span className="home-preview-tools">
          {h.onRetry && <BasedButton label={h.retrying ? "Retrying…" : "Retry"} keys="R" disabled={!!h.retrying} onClick={h.onRetry} />}
          {item.canDone ? (
            <span className="home-preview-done">
              <BasedButton label={item.kind === "due" ? "Mark done" : item.kind === "event" ? "Hide" : "Done"} {...(item.kind === "event" ? { ariaLabel: "Hide from Home" } : {})} icon={<Icon name="check" size={16} />} keys={ACTION_KEYS.done} onClick={() => h.onDone(item)} />
            </span>
          ) : null}
          {h.onDismiss && questionKey(item) && <BasedButton label="Dismiss" variant="ghost" onClick={() => h.onDismiss?.(item)} />}
          {(item.canDone || questionKey(item)) && h.onSnooze ? <BasedButton label="Snooze 1h" variant="ghost" keys="H" onClick={() => h.onSnooze?.(item)} /> : null}
          {openable ? <BasedButton label={mail ? "Review replies" : item.pageID ? "Open" : "Details"} variant="ghost" onClick={() => h.onOpen(item)} /> : null}
          {h.inline && project && item.taskID ? <BasedButton label={project} ariaLabel={`Open project ${project}`} variant="ghost" onClick={() => h.taskHandlers(item.taskID!).onOpenProject(item.projectID!)} /> : null}
          <BasedIconButton label="Close preview" tooltip="Close preview (Esc)" keys="Esc" icon={<Icon name="close" size={20} />} onClick={h.onClose} testID="home-preview-close" />
        </span>
      </header>
      {h.inline ? null : title}
      {h.blocked && <p className="t-desc" style={{ overflowWrap: "anywhere" }}>Retry blocked · {h.blocked}</p>}
      {h.sourceTask?.data.githubIssue && <IssueReview task={h.sourceTask} writable={!!h.writable} />}
      {h.answer !== undefined && item.taskID ? <TaskAnswer writable={!!h.writable} answer={h.answer} {...h.taskHandlers(item.taskID)} /> : null}
      {h.answer === undefined && subtitle && !(h.inline && n?.kind === "approval") ? <p className="t-desc home-preview-sub">{subtitle}</p> : null}
      {item.due?.priority && <TaskContext key={item.due.rowID} priority={item.due.priority} />}
      {h.assign?.assigned.length ? (
        <p className="t-desc home-preview-sub" data-testid="home-preview-assignee">Assigned to {h.assign.assigned.join(", ")}{h.assign.status ? ` · ${h.assign.status}` : ""}</p>
      ) : null}

      {item.kind === "notification" && !openable ? <p className="t-desc">No linked item is available for this update.</p> : null}
      {/* „Hide“ nimmt den Termin nur aus dieser Liste; ansehen und ändern geht im Kalender (Astra, 26. 12. 2026, Befund 33). */}
      {item.event ? <section className="home-preview-actions">
        <BasedButton label="Open event" icon={<Icon name="calendar" size={16} />} onClick={() => h.onOpen(item)} />
        {h.writable ? <>
          <BasedButton label="Meeting notes" icon={<Icon name="page" size={16} />} onClick={() => h.onMeetingNotes(item)} />
          <p className="t-desc">Notes open this event’s page or start a new one. Recording stays off.</p>
        </> : null}
      </section> : null}
      {project && !h.inline ? <p className="t-desc">{project}</p> : null}
      {n?.kind === "approval" ? (h.inline ? approval(n) :
        <BasedEmbed tone="needs" icon={<Icon name="perm" size={16} />} title={n.tool.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}>{approval(n)}</BasedEmbed>
      ) : null}
      {n?.kind === "task" ? <TaskCard card={n.card} bare={!!h.inline} projectName={h.projectName} {...h.taskHandlers(n.taskID)} /> : null}
      {n?.kind === "stale" ? (
        <>
          <p className="t-desc home-preview-sub">This run was waiting for an answer when Based was closed. Stop it, or open it to see how far it got.</p>
          <div className="home-preview-actions"><BasedButton label="Stop run" onClick={() => h.onStopRun(n.runID)} /></div>
        </>
      ) : null}
      {stop && !next ? <div className="home-preview-actions">{stop}</div> : null}
      {h.onTodoToTask ? (
        <div className="home-preview-actions" data-testid="home-preview-todo">
          <BasedButton label="Turn into task" icon={<Icon name="tasks" size={16} />} onClick={h.onTodoToTask} />
        </div>
      ) : null}
      {next ? (
        <div className="home-preview-actions" data-testid="home-preview-next">
          {stop}
          {item.kind === "finished" && h.onFollowUp ? <BasedButton label="Follow up" keys="F" disabled={!!h.following} onClick={h.onFollowUp} /> : null}
          {h.assign ? (
            <span data-testid="home-preview-assign">
              <BasedMenu label="Assign" keys={ASSIGN_KEY} items={[
                ...h.assign.options.map((o) => ({
                  label: o.name, onSelect: () => h.assign!.onAssign(o.value),
                  ...(o.assigned ? { description: "Assigned" } : o.kind === "squad" ? { description: "Squad" } : {}),
                })),
                {},
                ...(h.assign.assigned.length ? [{ label: "Unassign", onSelect: h.assign.onUnassign }] : []),
              ]} />
            </span>
          ) : null}
          {h.onOpenTask ? <BasedButton label="Open task" variant="ghost" onClick={h.onOpenTask} /> : null}
        </div>
      ) : null}
      {item.kind === "finished" && item.card?.canUndo && item.taskID ? (
        <div className="home-preview-actions"><BasedButton label="Undo" keys={ACTION_KEYS.undo} icon={<Icon name="restore" size={16} />} onClick={() => h.onUndoTask(item.taskID!)} /></div>
      ) : null}
      {resultRun(item) && h.answer === undefined ? <RunResultPage client={client} runID={item.runID!} fallback={item.card?.result ?? ""} plain={false} readOnly={!h.writable} onOpenPage={(id) => h.onOpen({ ...item, pageID: id })} /> : null}
      {item.pageID ? <PagePreview client={client} pageID={item.pageID} focusBlock={item.due?.todoID} writable={!!h.writable} onEdited={h.onPageEdited} onOpenPage={(id) => h.onOpen({ ...item, pageID: id })} /> : null}
    </section>
  );
}

/** Mehrere Einträge gewählt (24.12.2026): die Aktionen der Auswahl stehen dort, wo sonst die Vorschau eines Eintrags steht. */
export function HomeBatch({ items, onDone, onClear }: { items: readonly HomeItem[]; onDone: () => void; onClear: () => void }) {
  const shown = items.slice(0, 8);
  return (
    <section className="home-preview" data-testid="home-batch" aria-label={`${items.length} selected`}>
      <header className="home-preview-head">
        <span className="home-preview-kind t-meta">Selection</span>
        <span className="home-preview-tools">
          <span className="home-preview-done">
            <BasedButton label="Mark done" icon={<Icon name="check" size={16} />} keys={ACTION_KEYS.done} onClick={onDone} />
          </span>
          <BasedButton label="Clear" variant="ghost" keys="Esc" onClick={onClear} />
        </span>
      </header>
      <h2 tabIndex={-1} className="t-section home-preview-title">{items.length} selected</h2>
      <p className="t-desc home-preview-sub">{shown.map((it) => it.title).join(" · ")}{items.length > shown.length ? ` · and ${items.length - shown.length} more` : ""}</p>
    </section>
  );
}
