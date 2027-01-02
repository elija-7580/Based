// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Connected“ an jedem Ding (Plan „Based benutzbar machen“, Etappe 4, 12.12.2026): was ein Ding nennt und was auf
// es zeigt, aus einer Quelle – der Fachlogik `domain.relationsOf` im Store-Worker (Relationen, Zuständige, Projekte,
// Läufe, Erwähnungen). Gruppiert nach Art, jede Zeile öffnet ihr Ding über dieselbe Adresse `based://<art>/<id>` und
// hat das Objektmenü der Art (data-object). Ersetzt eigene „Verbunden“-Listen der Bereiche.
//
// Codex-Review F20 (13.12.2026): Das Panel zeigte nur, man konnte nichts verbinden. Jetzt: „Link…“ (⌥⌘L im aktiven
// Bereich) wählt ein beliebiges Ding über dieselbe Suche wie @ und verbindet es in beide Richtungen (Record
// `objectLink`); von Hand Verbundenes hat „Unlink“. Was aus den Records kommt (Projekt am Lauf, Relation einer Zeile),
// ändert man weiter dort, wo es steht.
import { offerUndo } from "../shell/pageUndo.js";
import { LinkedTask } from "./LinkedTask.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { setJump } from "../calls/jump.js";
import { readDeadline } from "../shell/readDeadline.js";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { guarded } from "../shell/ViewBoundary.js";
import { domain } from "@based/brain";
import type { CalendarEvent } from "@based/brain/calendar";
import { when } from "../calendar/planner.js";
import { matchCombo, parseCombo } from "@based/ui";
import { objectLink, TASK_SUBTASKS } from "@based/core";
import { BasedButton, BasedIconButton, BasedMenu, BasedLinkRow, BasedToast } from "@based/ui/astryx";
import { Suspense, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { sidePart } from "../shell/part.js";
import { Icon } from "../icons.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { objectAttr } from "../shell/objects.js";
import { pushOpenLinks } from "../shell/openLinks.js";
import { nativeRows, symbolLead, useNativePart } from "../mobile/nativeScreens.js";
import type { StoreClient } from "../worker/client.js";
import type { ConnectedItem } from "../worker/protocol.js";
import { editorClient } from "../editorSlot.js";
import { OBJECT_ICON, ObjectPicker } from "./ObjectPicker.js";
import "./backlinks.css";

const NotionPreview = sidePart("Notion preview", () => import("../notion/NotionPreview.js").then((m) => m.default), <span>Notion…</span>);
const GROUP: Record<string, string> = {
  notion: "Notion",
  page: "Pages", task: "Tasks", project: "Projects", person: "People", company: "Companies", call: "Meetings", file: "Files", folder: "Folders",
  mail: "Mail", chat: "Chats", request: "Requests", agent: "Agents", squad: "Squads", run: "Runs", routine: "Routines", plan: "Plans", event: "Calendar",
};
const ORDER = Object.keys(GROUP);
/** Tastenkürzel für „Link…“ (Register: keymap.ts, `linkObject`). */
export const LINK_KEYS = "Mod+Alt+L";
const LINK_COMBO = parseCombo(LINK_KEYS);
const apple = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");

/** Wie die Kante heißt, in Worten („mentions this“, „Company“ für relation:Company). */
export function connectionLabel(c: ConnectedItem): string {
  if (c.label === "mention") return c.direction === "in" ? "Mentions this" : "Mentioned";
  // Abnahme G-3: Ein Kommentar an einer Seite nennt das Ding (Aufgaben und Chats behalten „Post“ mit ihren Sprüngen).
  if (c.label === "post" && c.type === "page") return c.direction === "in" ? "Mentions this in a comment" : "Mentioned in a comment";
  if (c.label.startsWith("relation:")) return c.label.slice(9);
  return c.label.charAt(0).toUpperCase() + c.label.slice(1);
}

export function groupConnected(items: readonly ConnectedItem[]): Array<{ type: string; label: string; items: ConnectedItem[] }> {
  const by = new Map<string, ConnectedItem[]>();
  for (const c of items) by.set(c.type, [...(by.get(c.type) ?? []), c]);
  return [...by.entries()]
    .sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99))
    .map(([type, list]) => ({ type, label: GROUP[type] ?? type, items: list.sort((x, y) => x.title.localeCompare(y.title)) }));
}

export interface ConnectedProps {
  postsOnly?: boolean;
  /** Aufgabe: ihre Termine aus dem Kalender stehen mit da. */
  planned?: boolean;
  client: StoreClient;
  id: string;
  empty?: string;
  /** Titel des Dings (Untertitel im Verbinden-Dialog). */
  title?: string;
  /** Nur lesen (geteilter Workspace als Gast): kein „Link…“, kein „Unlink“. */
  readOnly?: boolean;
  /**
   * Eigener Weg zum Verbinden (Mail: der Server prüft die Unterhaltung und legt die Verbindung an). `task` legt eine
   * verbundene Aufgabe an und gibt ihre Kennung zurück; `taskTitle` ist der Vorschlag für ihren Titel.
   */
  via?: { link(targetID: string): Promise<{ ok: true; existed: boolean } | { ok: false; error: string }>; task(title: string, taskSet: string, fields?: import("../mail/store.js").MailTaskFields): Promise<string>; taskTitle?: string | undefined } | undefined;
  /** Ist nichts verbunden, steht hier gar nichts (Mail: „Link to…“ und „New task“ stehen schon in der Leiste oben). */
  quiet?: boolean;
  /** Lässt Einträge weg, die der Bereich schon an anderer Stelle zeigt (Projektseite: Läufe, eigene Aufgaben). */
  hide?: ((item: ConnectedItem) => boolean) | undefined;
  /** Zählt hoch, wenn ein Knopf außerhalb „Link…“ (`link`) oder „New task“ (`task`) auslöst. */
  ask?: { link: number; task: number } | undefined;
  /** iPhone-App: iOS zeichnet die Liste unter dieser Seite, hier stehen nur die Dialoge. */
  drawn?: boolean | undefined;
}

export const Connected = guarded("Connected", ConnectedContent);
function ConnectedContent({ client, id, empty, title, postsOnly, readOnly = false, via, ask, hide, quiet = false, drawn, planned = false }: ConnectedProps) {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const active = useContext(ActivePane);
  const [loadedFor, setItems] = useState<{ id: string; items: ConnectedItem[] }>();
  const loadedItems = loadedFor?.id === id ? loadedFor.items : undefined;
  const [addingTask, setAddingTask] = useState(false);
  const [picking, setPicking] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: () => void }>();
  const [version, setVersion] = useState(0);
  const { failed, setFailed, retry, attempt } = useRetry();
  const loaded = useRef<string | false>(false);
  // Neu, wenn sich Titel oder Struktur ändern (wie Backlinks), gebündelt statt bei jedem Tastendruck anderswo
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => void readDeadline(client.connected(id)).then((r) => { if (alive) { loaded.current = id; setFailed(false); setItems({ id, items: postsOnly ? r.filter(item => item.posts?.length || item.type === "notion") : r }); } }, () => alive && setFailed(true)), loaded.current === id ? 800 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [client, id, state.titles, state.outline, state.agents, postsOnly, version, attempt]);
  // Termine, die für diese Aufgabe im Kalender stehen: der Kalender nannte die Aufgabe, sie selbst sagte „Nothing linked
  // yet“ und bot einen zweiten Termin an (Astra, 26.12.2026, Befund 14). Geändert werden sie im Kalender.
  const [events, setEvents] = useState<{ id: string; items: ConnectedItem[] }>();
  const revision = state.agents?.workspaceCalendarRevision;
  useEffect(() => {
    if (!planned) return;
    let alive = true;
    void client.agents<CalendarEvent[]>({ op: "taskEvents", rowID: id }).then((r) => {
      if (alive && Array.isArray(r)) setEvents({ id, items: r.map((e) => ({ id: e.id, type: "event", title: e.title, label: when(e), direction: "in", kind: "reference" })) });
    }, () => undefined);
    return () => { alive = false; };
  }, [client, id, planned, revision, version]);
  const refresh = useCallback(() => { window.dispatchEvent(new Event("based:relations-changed")); }, []);
  useEffect(() => {
    const reload = () => { loaded.current = false; setVersion((v) => v + 1); };
    window.addEventListener("based:relations-changed", reload);
    return () => window.removeEventListener("based:relations-changed", reload);
  }, []);
  // ⌥⌘L öffnet „Link…“ – nur im aktiven Bereich (Split), nicht aus einem Eingabefeld heraus
  useEffect(() => {
    if (!active || readOnly || postsOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !matchCombo(e, LINK_COMBO, apple())) return;
      e.preventDefault();
      setPicking(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, readOnly, postsOnly]);
  const asked = useRef(ask);
  useEffect(() => {
    const before = asked.current;
    asked.current = ask;
    if (!ask || !before || readOnly) return;
    if (ask.link !== before.link) setPicking(true);
    else if (ask.task !== before.task) setAddingTask(true);
  }, [ask, readOnly]);
  const closeToast = useCallback(() => setToast(undefined), []);
  const changeFailed = () => { setToast({ text: "Couldn’t change the link. Check the connection and try again." }); refresh(); };
  // ⌘Z gilt auch noch, wenn der Hinweis weg ist (shell/pageUndo.ts).
  const say = (text: string, undo: () => Promise<boolean>, redo: () => Promise<boolean>) => {
    const change = async (run: () => Promise<boolean>) => {
      if (!await run().catch(() => false)) { changeFailed(); throw new Error("The link did not change."); }
      refresh();
    };
    setToast({ text, undo: offerUndo(undefined, () => { setToast(undefined); return change(undo); }, { label: text, redo: () => change(redo) }) });
  };
  const unlink = async (c: ConnectedItem) => {
    let token = await client.unlinkWithUndo(id, c.id).catch(() => undefined);
    if (!token) return changeFailed();
    say(`Unlinked ${c.title}`, () => client.undoUnlink(token!), async () => !!(token = await client.unlinkWithUndo(id, c.id)));
    refresh();
  };
  const openItem = (c: ConnectedItem) => {
    if (c.type === "mail") {
      void import("../mail/store.js").then(({ mailStore }) => mailStore().resolveSource(c.id))
        .then(thread => pushOpenLinks([objectLink({ type: "mail", id: thread })]),
          () => setToast({ text: "Couldn’t open this conversation in its original mail account." }));
      return;
    }
    if (c.type === "call" && c.linked) setJump(c.id, { taskID: id });
    pushOpenLinks([objectLink({ type: c.type, id: c.type === "notion" ? c.id.slice(7) : c.id })]);
  };
  const items = loadedItems && [...loadedItems.filter((c) => !hide?.(c)), ...(events?.id === id ? events.items : [])];
  const rows = nativeRows();
  useNativePart("connected", drawn && items && (items.length || !readOnly) ? {
    page: id, tools: readOnly ? [] : [{ id: "link", label: "Link…", symbol: "link" }, { id: "task", label: "Create linked task…", symbol: "checkmark.circle" }],
    sections: groupConnected(items).map((g) => ({ id: g.type, title: g.label, rows: g.items.map((c) => rows.row({ id: c.id, title: c.title, detail: connectionLabel(c), lead: symbolLead(OBJECT_ICON[c.type] ?? "link") }, () => openItem(c),
      c.linked && !readOnly ? [{ id: "unlink", label: "Unlink", symbol: "xmark", danger: true, run: () => void unlink(c) }] : [])) })),
    ...(toast ? { note: { text: toast.text, ...(toast.undo ? { button: "Undo" } : {}) } } : {}),
  } : undefined, { ...rows.on, tool: (tool: string) => (tool === "task" ? setAddingTask : setPicking)(true), note: () => { toast?.undo?.(); setToast(undefined); } });
  // Ein späterer Abruf darf scheitern, ohne die Liste und ein halb ausgefülltes Formular mitzunehmen.
  if (failed && !loadedItems) return drawn ? null : <LoadProblem what="connections" retry={retry} />;
  if (!loadedItems || !items) return null;
  const picker = picking ? (
    <ObjectPicker types={via ? domain.LINKABLE.filter(t => t !== "mail" && t !== "notion") : domain.LINKABLE} client={client} title="Link to…" {...(title ? { subtitle: title } : {})} action="Link" exclude={[id, ...loadedItems.map((c) => c.id)]} testID="connected-link-dialog"
      onClose={() => setPicking(false)}
      onPick={async (o) => {
        const r = via ? await via.link(o.id).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "Couldn’t link. Try again." })) : await client.linkObjects(id, o.id);
        setPicking(false);
        if (!r.ok) { setToast({ text: via ? r.error : r.error === "not-linkable" ? "This can't be linked." : "That item is gone." }); return; }
        if (r.existed) setToast({ text: `Already linked to ${o.title}` });
        else say(`Linked ${o.title}`, () => client.unlinkObjects(id, o.id), async () => (via ? await via.link(o.id) : await client.linkObjects(id, o.id)).ok);
        refresh();
      }} />
  ) : null;
  const taskForm = addingTask && !readOnly ? <LinkedTask inline={!drawn} key={id} id={id} client={client} close={() => setAddingTask(false)}
    mail={via ? { ...via, linked: loadedItems.filter(c => c.type === "task" && c.linked),
      linkExisting: () => { setAddingTask(false); setPicking(true); } } : undefined} /> : null;
  if (drawn) return <>{picker}{taskForm}</>;
  if (items.length === 0 && (postsOnly || (!empty && readOnly))) return null;
  const visible = via && taskForm ? items.filter(c => c.type !== "task" || !c.linked) : items;
  return (
    <section className="backlinks-mentioned" aria-label="Connected" data-testid="connected" data-empty={quiet && !items.length && !addingTask ? "" : undefined}>
      {quiet && !items.length ? null : <div className="connected-head">
        <h2 className="t-section">Connected</h2>
        {readOnly || postsOnly ? null : <BasedButton label="Link…" variant="ghost" keys={LINK_KEYS} icon={<Icon name="link" size={20} />} onClick={() => setPicking(true)} />}
        {!postsOnly && !readOnly && <BasedMenu label="Link options" icon={<Icon name="more" size={18} />} variant="ghost" align="end" items={[{ label: "Create linked task…", description: "A new task that points back here", onSelect: () => setAddingTask(true) }]} />}
      </div>}
      {failed && <LoadProblem what="new connections" retry={retry} />}
      {taskForm}
      {items.length === 0 ? (quiet || empty === "" ? null : <p className="t-desc">{empty ?? "Nothing linked yet. Link a page, task, person, file or project."}</p>) : groupConnected(visible).map((g) => (
        <div key={g.type} className="connected-group" role="group" aria-label={g.label}>
          <h3 className="t-meta backlinks-head">{g.label}</h3>
          <ul className="backlinks-list">
            {g.items.map((c) => (
              <li key={c.id}>
                {c.type === "notion" ? <Suspense fallback={<span>Notion…</span>}>
                  <NotionPreview id={c.id.slice(7)} open={() => openItem(c)} client={client} />
                  {c.linked && !readOnly && !postsOnly && <BasedIconButton label="Unlink Notion" tooltip="Unlink" icon={<Icon name="close" size={16} />} onClick={() => void unlink(c)} testID="connected-unlink" />}
                </Suspense> : <BasedLinkRow label={c.title} meta={connectionLabel(c)} icon={<Icon name={OBJECT_ICON[c.type] ?? "link"} size={18} />} {...(c.type === "mail" ? {} : { object: objectAttr(c.type, c.id) })}
                  onClick={() => openItem(c)}
                  {...(c.linked && !readOnly && !postsOnly ? { action: <BasedIconButton label={`Unlink ${c.title}`} tooltip="Unlink" icon={<Icon name="close" size={16} />} onClick={() => void unlink(c)} testID="connected-unlink" /> } : {})} />}
                {c.posts?.filter(post => post.from.id === c.id && (c.type === "task" || c.type === "chat")).map((post, index) =>
                  <BasedLinkRow key={post.postID} label={c.type === "chat" ? "Message " + (post.ordinal ?? index + 1) : "Activity " + (index + 1)}
                    meta="Open reference" onClick={() => pushOpenLinks([objectLink({ type: c.type, id: c.id, block: post.postID })])} />
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {picker}
      <BasedToast open={!!toast} onClose={closeToast} testID="connected-toast"
        {...(toast?.undo ? { action: <BasedButton label="Undo" keys={ACTION_KEYS.undo} variant="ghost" onClick={() => { toast.undo?.(); setToast(undefined); }} /> } : {})}>
        {toast?.text}
      </BasedToast>
    </section>
  );
}

/** Unteraufgaben stehen an einer Aufgabe schon in ihrer eigenen Liste (tasks/TaskSubtasks.tsx). */
const isSubtask = (c: ConnectedItem) => c.type === "task" && c.direction === "out" && c.label === "relation:" + TASK_SUBTASKS;
/** Unter jeder Datenbankzeile (Steckplatz RowActivity, Peek und ganze Seite): Connected mit „Link…“. */
export function RowConnected({ rowID, readOnly, drawn }: { rowID: string; readOnly: boolean; drawn?: boolean | undefined }) {
  const client = editorClient();
  const title = useSyncExternalStore(client?.subscribe ?? noop, () => client?.getState().titles.get(rowID));
  if (!client) return null;
  const connected = <Connected client={client} id={rowID} readOnly={readOnly} drawn={drawn} planned hide={isSubtask} {...(title ? { title } : {})} />;
  return drawn ? connected : <div className="row-connected">{connected}</div>;
}
const noop = () => () => undefined;
