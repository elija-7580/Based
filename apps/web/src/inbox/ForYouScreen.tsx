// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „For you“ (Elija 11.12.2026: Aufbau wie Macro): Vorschläge, was als Nächstes zu tun ist – kein zweiter
// Benachrichtigungs-Eingang. In der Leiste des Bereichs (AreaSidebar) die Listen (Today, To do = selbst tun, Suggestions = kann ein Agent oder eine
// Routine übernehmen, Done) und die Themen, rechts die Zeilen nach Wichtigkeit. Ein Klick öffnet den Vorschlag als
// Dialog; erst dort wird etwas gestartet („Run“ ist die Zustimmung). Erledigtes und Verworfenes bleibt bis zum
// Verlassen an seinem Platz stehen, mit Undo. Daten: Records `suggestion` (@based/brain inbox/).
import { EmptyDesk } from "../screens/Desk.js";
import { offerUndo } from "../shell/pageUndo.js";
import { AreaActions } from "../shell/AreaActions.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { ModelState } from "../components/ModelState.js";
import { guarded } from "../shell/ViewBoundary.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import {
  deviceTimeZone, primaryAction, REFRESH_EVERY_MS, routineRights, scheduleInWords, SUGGESTION_LISTS, suggestionCounts, suggestionLine, suggestionList, suggestionSections, suggestionTopics, toMs, visibleText, waitingAge,
  type AgentData, type Rec, type SuggestionData, type SuggestionList, type SuggestionView,
} from "@based/brain";
import { BasedButton, BasedEmpty, BasedDialog, BasedIconButton, BasedNavRow, BasedPicker, BasedToast } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { clock, useNow } from "../home/hooks.js";
import { Icon, type IconName } from "../icons.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { useAreaView } from "../shell/areaView.js";
import { AreaSection, AreaSidebar, useAreaSidebarShown } from "../shell/areaSidebar.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { forYouDateLine, forYouKey, refreshWaitLabel, suggestionIcon, targetLabel, targetRoute } from "./model.js";
import { inboxTicker } from "./ticker.js";
import { nativeRows, symbolLead, useNativePart } from "../mobile/nativeScreens.js";
import type { InboxFrame } from "./nativeInboxList.js";
import "./inbox.css";

const LIST_ICON: Record<SuggestionList, IconName> = { today: "bulb", toDo: "tasks", suggestions: "agent", done: "check" };
const EMPTY: Record<Exclude<SuggestionList, "today">, string> = { toDo: "Nothing is waiting on you.", suggestions: "Based has nothing to suggest right now.", done: "Nothing is done yet." };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^read-only: ?/, "This workspace is read-only right now. ");
const press = (run: () => void) => (e: KeyboardEvent) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  run();
};

function suggestionKey(e: KeyboardEvent, writable: boolean) {
  const key = forYouKey(e);
  if (!writable && key && (key.do === "done" || key.do === "dismiss" || key.do === "undo" || key.do === "refresh")) return;
  return key;
}

const TOPIC = "topic/";
export const ForYouScreen = guarded("ForYouScreen", ForYouScreenContent);
function ForYouScreenContent({ client, state, onNavigate }: { client: StoreClient; state: ShellState; onNavigate: (r: Route) => void }) {
  const writable = state.status.state !== "readonly";
  const snap = state.agents;
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const now = useNow(30_000);
  // Liste oder Thema steht in der Adresse: Zurück geht durch sie.
  const place = useAreaView();
  const sideShown = useAreaSidebarShown();
  const topic = place.at?.startsWith(TOPIC) ? place.at.slice(TOPIC.length) : undefined;
  const list = SUGGESTION_LISTS.find((l) => l.id === place.at)?.id ?? "today";
  const setList = (l: SuggestionList) => place.go(l);
  const { held, openID, setOpenID, toast, setToast, lastSettled, act, undo, settle, primary } = useSuggestionActions(client, onNavigate, ui.ready);
  const [refreshing, setRefreshing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Der Bereich nimmt den Fokus, damit die Tasten ohne Klick gelten.
  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);

  const loadError = useSnapshot(client, "agents", state.ready && !snap);
  useEffect(() => { if (state.ready && writable) void inboxTicker(client).tick(); }, [state.ready, writable, snap === undefined, client]);

  const all = snap?.suggestions ?? [];
  const counts = useMemo(() => suggestionCounts(all, now), [all, now]);
  const topics = useMemo(() => suggestionTopics(all), [all]);
  const rows = useMemo(() => suggestionList(all, topic ? "today" : list, now, { held, ...(topic ? { topic } : {}) }), [all, list, topic, now, held]);
  const sections = useMemo(() => (list === "today" && !topic ? suggestionSections(rows) : [{ rows }]), [rows, list, topic]);
  const opened = all.find((s) => s.id === openID);
  const title = topic ? topics.find((t) => t.key === topic)?.name ?? "Topic" : SUGGESTION_LISTS.find((l) => l.id === list)!.label;
  const wait = Math.max(0, (snap?.inboxPrefs?.refreshedAt !== undefined ? toMs(snap.inboxPrefs.refreshedAt) + REFRESH_EVERY_MS : 0) - now);

  const refresh = () => {
    setRefreshing(true);
    const askAgent = ui.ready && wait === 0;
    void (async () => {
      try {
        const fresh = await inboxTicker(client).tick();
        if (askAgent) await client.agents({ op: "suggestionsRefresh" });
        setToast({ text: askAgent ? "Looking through your workspace. New suggestions show up here in a moment." : !fresh ? "Couldn’t refresh suggestions. Try again." : !ui.ready ? "Local suggestions are up to date." : refreshWaitLabel(wait) });
      } catch (e) {
        setToast({ text: message(e) });
      } finally {
        setRefreshing(false);
      }
    })();
  };

  // Tasten wie in Notifications: J/K wandern (der Fokus ist die Auswahl), ↵ öffnet, E erledigt, D verwirft, Z holt zurück.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (el.closest("input, textarea, [contenteditable=true], [role=dialog], [role=menu]")) return;
    const k = suggestionKey(e, writable);
    if (!k) return;
    const rowEls = [...(rootRef.current?.querySelectorAll<HTMLElement>(".foryou-row") ?? [])];
    const at = rowEls.findIndex((r) => r === el || r.contains(el));
    const focused = at >= 0 ? all.find((s) => s.id === rowEls[at]!.dataset.id) : undefined;
    const waiting = focused && (focused.data.status === "open" || focused.data.status === "failed");
    switch (k.do) {
      case "move": {
        const next = at < 0 ? (k.by > 0 ? rowEls[0] : rowEls[rowEls.length - 1]) : rowEls[Math.min(rowEls.length - 1, Math.max(0, at + k.by))];
        if (!next) return;
        next.focus();
        next.scrollIntoView({ block: "nearest" });
        break;
      }
      case "done": if (waiting && !e.repeat && focused.data.kind !== "routine") settle(focused, "done"); else return; break;
      case "dismiss": if (waiting && !e.repeat) settle(focused, "dismissed"); else return; break;
      case "undo": if (lastSettled.current) undo(lastSettled.current.id); else return; break;
      case "list": setList(k.list); break;
      case "refresh": if (snap && !refreshing) refresh(); else return; break;
      case "leave": if (at >= 0) rootRef.current?.focus({ preventScroll: true }); else return; break;
    }
    e.preventDefault();
  };

  return (
    <div className="inbox" data-testid="foryou-screen" tabIndex={-1} ref={rootRef} onKeyDown={onKeyDown}>
      <div className="inbox-panes foryou-panes">
        <AreaSidebar label="Suggestion lists" sub={<>
          <BasedNavRow label="Notifications" onClick={() => onNavigate({ name: "notifications" })} />
          <BasedNavRow label="Suggestion lists" current onClick={() => setList("today")} />
          <BasedNavRow label="Your routines" count={snap?.schedules.length ?? 0} onClick={() => onNavigate({ name: "team", tab: "routines" })} />
        </>}>
          <AreaSection label="Suggestion lists">
            {SUGGESTION_LISTS.map((l) => <BasedNavRow key={l.id} label={l.label} icon={<Icon name={LIST_ICON[l.id]} size={16} filled={false} />} count={counts[l.id]} current={!topic && list === l.id} onClick={() => setList(l.id)} testID={`foryou-list-${l.id}`} />)}
          </AreaSection>
          {topics.length ? (
            <AreaSection label="Topics">
              {topics.map((t) => <BasedNavRow key={t.key} label={t.name} icon={<Icon name="pick" size={16} />} count={t.count} current={topic === t.key} onClick={() => place.go(TOPIC + t.key)} />)}
            </AreaSection>
          ) : null}
        </AreaSidebar>
        <div className="foryou-main" data-arrow-nav="off">
          <div className="foryou-column">
            <AreaActions count={<p className="t-meta area-count" data-testid="foryou-date">{snap ? forYouDateLine(now, counts.today) : ""}</p>}
              more={[
                ...(writable ? [{ label: refreshing ? "Refreshing…" : "Refresh suggestions", onSelect: refresh, disabled: !snap || refreshing }] : []),
                ...(sideShown ? [] : [
                  { label: "Notifications", onSelect: () => onNavigate({ name: "notifications" }) },
                  { label: "Your routines", onSelect: () => onNavigate({ name: "team", tab: "routines" }) },
                ]),
              ]} />
            {sideShown ? <h2 className="t-label foryou-title">{title}</h2> :
              <div className="inbox-bar"><BasedPicker testID="foryou-picker" label="List" value={topic ? TOPIC + topic : list}
                options={[...SUGGESTION_LISTS, ...topics.map((t) => ({ id: TOPIC + t.key, label: t.name }))]} onChange={(id) => place.go(id)} /></div>}
            {snap && !opened && <ModelState context="feed" ready={ui.ready} onSetup={onNavigate} />}
            {!snap ? loadError ?? <p className="t-desc" role="status">Loading…</p> : rows.length === 0 ? (
              list === "today" && !topic ? (
                <div className="inbox-empty">
                  <BasedEmpty testID="foryou-empty" figure={<EmptyDesk area="inbox" />} title="You're all caught up"
                    description={`${counts.done ? `${counts.done} ${counts.done === 1 ? "thing" : "things"} done today. ` : ""}New suggestions show up here as agents finish, tasks come due and meetings approach.`}
                    action={{ label: "Browse routines", onClick: () => onNavigate({ name: "team", tab: "routines" }) }}
                    {...(counts.done ? { secondary: { label: "See what's done", onClick: () => setList("done") } } : {})} />
                </div>
              ) : (
                <div className="inbox-empty" data-testid="foryou-empty"><p className="t-desc">{topic ? "Nothing is waiting in this topic." : EMPTY[list as Exclude<SuggestionList, "today">]}</p></div>
              )
            ) : sections.map((sec) => (
              <section key={sec.topic?.key ?? "none"} className="foryou-section" aria-label={sec.topic?.name ?? title}>
                {sec.topic ? <h2 className="t-meta">{sec.topic.name}</h2> : null}
                <ul className="group lines foryou-list" data-testid="foryou-list">
                  {sec.rows.map((s) => <SuggestionRow writable={writable} key={s.id} s={s} now={now} onOpen={() => setOpenID(s.id)} onUndo={() => undo(s.id)} onDismiss={() => settle(s, "dismissed")} />)}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </div>
      {rows.length ? <AreaKeys testID="foryou-keys" hints={writable ? KEY_LINE : READ_KEYS} /> : null}
      <BasedToast open={!!toast} onClose={() => setToast(undefined)} testID="foryou-toast" {...(writable && toast?.action ? { action: <BasedButton label={toast.action.label} {...(toast.action.label === "Undo" ? { keys: ACTION_KEYS.undo } : {})} variant="ghost" onClick={toast.action.run} /> } : {})}>{toast?.text}</BasedToast>
      {opened ? <Detail writable={writable} s={opened} main={snap?.main} modelReady={ui.ready} onClose={() => setOpenID(undefined)} onPrimary={() => primary(opened)} onSettle={(as) => settle(opened, as)}
        onStop={() => { setOpenID(undefined); act(() => client.agents({ op: "suggestionStop", id: opened.id })); }} onNavigate={(r) => { setOpenID(undefined); onNavigate(r); }} /> : null}
    </div>
  );
}

const READ_KEYS = [{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }];
const KEY_LINE = [...READ_KEYS, { keys: ACTION_KEYS.done, label: "done" }, { keys: "D", label: "dismiss" }, { keys: ACTION_KEYS.undo, label: "undo" }];

type Toast = { text: string; action?: { label: string; run: () => void } };

/**
 * Codex-Review F21: an Vorschlägen handeln – derselbe Ablauf in For you und im Eingang (Inbox → Suggestions):
 * erledigen, verwerfen, zurückholen, starten. Erledigtes bleibt bis zum Verlassen stehen (`held`), mit Undo.
 */
export function useSuggestionActions(client: StoreClient, onNavigate: (r: Route) => void, modelReady: boolean) {
  /** In diesem Besuch erledigt oder verworfen: bleibt stehen, bis man den Bereich verlässt. */
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const [openID, setOpenID] = useState<string>();
  const [toast, setToast] = useState<Toast>();
  /** Zuletzt erledigt oder verworfen: das holt Z zurück. */
  const lastSettled = useRef<{ id: string; back: () => void } | undefined>(undefined);
  const act = (run: () => Promise<unknown>, after?: () => void) => void run().then(() => after?.()).catch((e: unknown) => setToast({ text: message(e) }));
  const hold = (id: string) => setHeld((h) => new Set([...h, id]));
  const takeBack = async (id: string) => { await client.agents({ op: "suggestionUndo", id }); setToast(undefined); };
  /** Der zuletzt erledigte Vorschlag geht über die gemeinsame Liste zurück, sonst nähme ⌘Z ihn ein zweites Mal zurück. */
  const undo = (id: string) => {
    if (lastSettled.current?.id === id) { lastSettled.current.back(); lastSettled.current = undefined; }
    else act(() => takeBack(id));
  };
  const settle = (s: Rec<SuggestionData> | SuggestionView, as: "done" | "dismissed") => {
    hold(s.id);
    setOpenID(undefined);
    // Der Hinweis zum vorigen Vorschlag zeigt „Undo Z“, Z meint aber ab jetzt diesen.
    setToast(undefined);
    const text = as === "done" ? "Marked done" : "Dismissed";
    const run = () => client.agents({ op: "suggestionSettle", id: s.id, as });
    const job = run();
    let failed = false;
    const settled = job.catch(() => { failed = true; if (lastSettled.current === mine) lastSettled.current = undefined; setHeld((h) => new Set([...h].filter((id) => id !== s.id))); });
    // Sofort anmelden, nicht erst mit der Antwort: Z oder ⌘Z direkt danach geht so nicht verloren.
    // Ging es nicht, gibt es auch nichts zurückzunehmen (Astra, E1-017).
    const mine = { id: s.id, back: offerUndo(undefined, async () => { await settled; if (!failed) await takeBack(s.id); }, { label: text, redo: run, valid: () => !failed }) };
    lastSettled.current = mine;
    // Der Hinweis gehört zum jüngsten Schritt: sonst nähme sein Knopf etwas anderes zurück als Z (Astra, E1-016).
    act(() => job, () => lastSettled.current === mine && setToast({ text: as === "dismissed" && s.data.kind === "routine" && s.data.source === "agent" ? "Dismissed. It won't be suggested again." : text, action: { label: "Undo", run: () => undo(s.id) } }));
  };
  const primary = (s: Rec<SuggestionData>) => {
    const d = s.data;
    setOpenID(undefined);
    if (d.kind === "routine") {
      hold(s.id);
      const timeZone = deviceTimeZone(); // dieselbe, die der Dialog zeigt
      act(() => client.agents({ op: "suggestionTurnOn", id: s.id, ...(timeZone ? { timeZone } : {}) }), () => setToast({ text: "Routine turned on", action: { label: "View routines", run: () => onNavigate({ name: "team", tab: "routines" }) } }));
    } else if (d.kind === "prompt") {
      act(() => client.agents({ op: "suggestionRun", id: s.id }), () => setToast({ text: modelReady ? "Started. The result shows up here and in Notifications." : "Queued. Check the run for its status." }));
    } else {
      const route = targetRoute(d.about?.[0]);
      if (d.action !== "reply") hold(s.id);
      act(() => client.agents({ op: "suggestionOpened", id: s.id }), () => { if (route) onNavigate(route); });
    }
  };
  return { held, openID, setOpenID, toast, setToast, lastSettled, act, undo, settle, primary };
}

/** Eine Vorschlags-Zeile (For you und Inbox → Suggestions). */
export function SuggestionRow({ writable, s, now, onOpen, onUndo, onDismiss }: { writable: boolean; s: SuggestionView; now: number; onOpen: () => void; onUndo: () => void; onDismiss: () => void }) {
  const d = s.data;
  const settled = d.status === "done" || d.status === "dismissed";
  const line = suggestionLine(d);
  return (
    <li className="row foryou-row" data-id={s.id} tabIndex={-1} aria-label={d.title} data-status={d.status} data-settled={settled ? "" : undefined} data-running={d.status === "running" ? "" : undefined}
      onClick={onOpen} onKeyDown={(e) => { if (e.target === e.currentTarget) press(onOpen)(e); }}>
      <span className="tile" aria-hidden="true"><Icon name={suggestionIcon(d)} /></span>
      <span className="grow inbox-text" role="button" tabIndex={0} aria-haspopup="dialog" onKeyDown={press(onOpen)}>
        <strong title={d.title}>{d.title}</strong>
        <span className="t-desc" title={line}>{line}</span>
      </span>
      <span className="foryou-side" onClick={(e) => e.stopPropagation()}>
        {writable && s.held ? <BasedButton label="Undo" variant="ghost" ariaLabel={`Undo: ${d.title}`} onClick={onUndo} />
          : settled ? <span className="t-meta">{clock(toMs(d.stateChangedAt))}</span>
            : <><span className="t-meta">{waitingAge(toMs(d.createdAt), now)}</span>{writable && <BasedIconButton label={`Dismiss: ${d.title}`} tooltip="Dismiss (D)" icon={<Icon name="close" />} onClick={onDismiss} />}</>}
      </span>
    </li>
  );
}

/**
 * Codex-Review F21: die Vorschläge von heute direkt im Eingang (Inbox → Suggestions), mit denselben Tasten wie in
 * For you: J/K, Enter öffnet, E erledigt, D verwirft, Z holt zurück. Kein Wechsel in eine andere Liste.
 */
export function SuggestionQueue({ client, state, onNavigate, frame }: { client: StoreClient; state: ShellState; onNavigate: (r: Route) => void; /** Der Kopf des Eingangs, wenn SwiftUI die Liste zeichnet. */ frame?: InboxFrame | undefined }) {
  const writable = state.status.state !== "readonly";
  const snap = state.agents;
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const now = useNow(30_000);
  const { held, openID, setOpenID, toast, setToast, lastSettled, act, undo, settle, primary } = useSuggestionActions(client, onNavigate, ui.ready);
  const all = snap?.suggestions ?? [];
  const rows = useMemo(() => suggestionList(all, "today", now, { held }), [all, now, held]);
  const opened = all.find((s) => s.id === openID);
  const native = nativeRows();
  useNativePart("inbox", frame && snap ? { title: frame.title, views: frame.views, view: frame.view,
    sections: rows.length ? [{ id: "suggestions", rows: rows.map((s) => {
      const settled = s.data.status === "done" || s.data.status === "dismissed", line = suggestionLine(s.data);
      return native.row({ id: s.id, title: s.data.title, ...(line ? { detail: line } : {}), lead: symbolLead(suggestionIcon(s.data)),
        end: s.held ? "Done" : settled ? clock(toMs(s.data.stateChangedAt)) : waitingAge(toMs(s.data.createdAt), now) }, () => setOpenID(s.id),
      !writable ? [] : s.held ? [{ id: "undo", label: "Undo", symbol: "arrow.uturn.backward", edge: "trailing", run: () => undo(s.id) }]
        : settled ? [] : [{ id: "dismiss", label: "Dismiss", symbol: "xmark", edge: "trailing", leaves: true, run: () => settle(s, "dismissed") }]);
    }) }] : [],
    ...(rows.length ? {} : { empty: { title: "No suggestions right now", text: "New suggestions show up here as agents finish, tasks come due and meetings approach." } }),
  } : undefined, { ...native.on, view: frame?.onView ?? (() => undefined), refresh: frame?.onRefresh ?? (() => undefined) });
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    // Wer gerade schreibt (Q), behält die Schreibmarke, wenn der erste Vorschlag eintrifft (Astra, E1-033).
    const at = document.activeElement;
    if (at?.matches("textarea, [contenteditable=true], input:not([type=radio], [type=checkbox])") || at?.closest(".based-form, dialog")) return;
    listRef.current?.querySelector<HTMLElement>(".foryou-row")?.focus({ preventScroll: true });
  }, [rows.length > 0]);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (el.closest("input, textarea, [contenteditable=true], [role=dialog], [role=menu]")) return;
    const k = suggestionKey(e, writable);
    if (!k || k.do === "list" || k.do === "refresh" || k.do === "leave") return;
    const rowEls = [...(listRef.current?.querySelectorAll<HTMLElement>(".foryou-row") ?? [])];
    const at = rowEls.findIndex((r) => r === el || r.contains(el));
    const focused = at >= 0 ? all.find((s) => s.id === rowEls[at]!.dataset.id) : undefined;
    const waiting = focused && (focused.data.status === "open" || focused.data.status === "failed");
    switch (k.do) {
      case "move": {
        const next = at < 0 ? (k.by > 0 ? rowEls[0] : rowEls[rowEls.length - 1]) : rowEls[Math.min(rowEls.length - 1, Math.max(0, at + k.by))];
        if (!next) return;
        next.focus();
        next.scrollIntoView({ block: "nearest" });
        break;
      }
      case "done": if (waiting && !e.repeat && focused.data.kind !== "routine") settle(focused, "done"); else return; break;
      case "dismiss": if (waiting && !e.repeat) settle(focused, "dismissed"); else return; break;
      case "undo": if (lastSettled.current) undo(lastSettled.current.id); else return; break;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div className="inbox-suggestions" data-testid="inbox-suggestions" onKeyDown={onKeyDown}>
      {rows.length === 0 ? (
        <div className="inbox-empty">
          {snap ? <BasedEmpty testID="inbox-suggestions-empty" figure={<EmptyDesk area="inbox" />} title="No suggestions right now" description="New suggestions show up here as agents finish, tasks come due and meetings approach." />
            : <p className="t-desc" role="status">Loading…</p>}
        </div>
      ) : (
        <ul className="group lines foryou-list" ref={listRef} aria-label="Suggestions" data-list-keys={writable ? "open done" : "open"}>
          {rows.map((s) => <SuggestionRow writable={writable} key={s.id} s={s} now={now} onOpen={() => setOpenID(s.id)} onUndo={() => undo(s.id)} onDismiss={() => settle(s, "dismissed")} />)}
        </ul>
      )}
      <AreaKeys testID="inbox-suggestions-keys" hints={writable ? KEY_LINE : READ_KEYS} />
      <BasedToast open={!!toast} onClose={() => setToast(undefined)} testID="inbox-suggestions-toast" {...(writable && toast?.action ? { action: <BasedButton label={toast.action.label} {...(toast.action.label === "Undo" ? { keys: ACTION_KEYS.undo } : {})} variant="ghost" onClick={toast.action.run} /> } : {})}>{toast?.text}</BasedToast>
      {opened ? <Detail writable={writable} s={opened} main={snap?.main} modelReady={ui.ready} onClose={() => setOpenID(undefined)} onPrimary={() => primary(opened)} onSettle={(as) => settle(opened, as)}
        onStop={() => { setOpenID(undefined); act(() => client.agents({ op: "suggestionStop", id: opened.id })); }} onNavigate={(r) => { setOpenID(undefined); onNavigate(r); }} /> : null}
    </div>
  );
}

function Detail({ writable, s, main, modelReady, onClose, onPrimary, onSettle, onStop, onNavigate }: { writable: boolean; s: Rec<SuggestionData>; main: AgentData | undefined; modelReady: boolean; onClose: () => void; onPrimary: () => void; onSettle: (as: "done" | "dismissed") => void; onStop: () => void; onNavigate: (r: Route) => void }) {
  const d = s.data;
  const waiting = d.status === "open" || d.status === "failed";
  const running = d.status === "running";
  const closeOnly = writable ? !waiting && !running : !(running && d.runID);
  const about = d.about ?? [];
  const subtitle = d.kind === "routine" ? (d.source === "agent" ? "An agent prepared this routine. It starts only if you turn it on." : "A routine you can turn on") : d.kind === "prompt" ? "An agent can do this for you" : d.action === "reply" ? "Waiting for your answer" : "Something for you to look at";
  return (
    <BasedDialog open onClose={onClose} title={d.title} subtitle={subtitle} width={d.kind === "routine" ? 640 : 560} testID="foryou-dialog"
      actions={(
        <span className="foryou-dialog-actions">
          {writable && waiting ? <BasedButton label="Dismiss" variant="ghost" onClick={() => onSettle("dismissed")} /> : null}
          {writable && waiting && d.kind !== "routine" ? <BasedButton label="Mark done" onClick={() => onSettle("done")} /> : null}
          {writable && running ? <BasedButton label="Stop" onClick={onStop} /> : null}
          {running && d.runID ? <BasedButton label="Open run" variant="primary" onClick={() => onNavigate({ name: "agent", id: d.runID! })} /> : null}
          {writable && waiting ? <BasedButton label={d.kind === "entity" ? targetLabel(about[0]) : primaryAction(d)} variant="primary" onClick={onPrimary} /> : null}
          {closeOnly ? <BasedButton label="Close" variant="primary" onClick={onClose} /> : null}
        </span>
      )}>
      <div className="foryou-dialog">
        {d.summary ? <p>{d.summary}</p> : null}
        {d.status === "failed" ? <p className="t-desc">The last run didn't finish. Nothing more happens unless you retry it.</p> : null}
        {d.report && !waiting ? <section><h3 className="t-meta">Result</h3><p>{d.report}</p></section> : null}
        {d.kind === "prompt" ? (
          <section>
            <h3 className="t-meta">What Based will do</h3>
            {d.sends ? <p>{d.sends}</p> : null}
            {d.prompt ? <p className="t-desc foryou-prompt">{d.prompt}</p> : null}
            {writable && waiting && <ModelState context="suggestion" ready={modelReady} onSetup={onNavigate} />}
          </section>
        ) : null}
        {d.kind === "routine" && d.routine ? (
          // Elijá 24.12.2026 („Ja, mit Freigabe“): Dieser Dialog ist die Freigabe. Er zeigt Zeitplan, den ganzen Auftrag
          // und die Rechte, bevor „Turn on“ die Routine anlegt.
          <>
            <section className="foryou-part" data-testid="foryou-routine-schedule">
              <h3 className="t-meta">Schedule</h3>
              <p>{[scheduleInWords(d.routine.when), deviceTimeZone()].filter(Boolean).join(" · ")}</p>
            </section>
            {waiting ? (
              <section className="foryou-part" data-testid="foryou-routine-rights">
                <h3 className="t-meta">What it may do</h3>
                <ul className="foryou-rights">{routineRights(main ?? {}).map((line) => <li key={line}>{line}</li>)}</ul>
              </section>
            ) : null}
            <section className="foryou-part" data-testid="foryou-routine-prompt">
              <h3 className="t-meta">Instructions</h3>
              {waiting && d.source === "agent" ? <p className="t-desc" data-testid="foryou-routine-origin">Written by an agent from your workspace, mail and calendar. Read it before you turn it on.</p> : null}
              <p className="foryou-instructions">{visibleText(d.routine.prompt)}</p>
            </section>
          </>
        ) : null}
        {about.length ? (
          <section>
            <h3 className="t-meta">About</h3>
            <ul className="group lines foryou-list">
              {about.map((a) => {
                const route = targetRoute(a);
                return (
                  <li key={a.type + a.id} className="row">
                    <span className="grow inbox-text"><strong>{a.title ?? targetLabel(a).replace(/^Open /, "")}</strong></span>
                    {route && (!writable || d.kind !== "entity") ? <BasedButton label="Open" variant="ghost" ariaLabel={`Open ${a.title ?? a.type}`} onClick={() => onNavigate(route)} /> : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </BasedDialog>
  );
}
