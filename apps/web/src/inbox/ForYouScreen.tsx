// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „For you“ (Elija 11.12.2026: Aufbau wie Macro): Vorschläge, was als Nächstes zu tun ist – kein zweiter
// Benachrichtigungs-Eingang. Links die Listen (Today, To do = selbst tun, Suggestions = kann ein Agent oder eine
// Routine übernehmen, Done) und die Themen, rechts die Zeilen nach Wichtigkeit. Ein Klick öffnet den Vorschlag als
// Dialog; erst dort wird etwas gestartet („Run“ ist die Zustimmung). Erledigtes und Verworfenes bleibt bis zum
// Verlassen an seinem Platz stehen, mit Undo. Daten: Records `suggestion` (@based/brain inbox/).
import {
  primaryAction, REFRESH_EVERY_MS, SUGGESTION_LISTS, suggestionCounts, suggestionLine, suggestionList, suggestionSections, suggestionTopics, toMs, waitingAge,
  type Rec, type SuggestionData, type SuggestionList, type SuggestionView,
} from "@based/brain";
import { BasedButton, BasedDialog, BasedIconButton, BasedToast } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { clock, useNow } from "../home/hooks.js";
import { Icon, type IconName } from "../icons.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { forYouDateLine, forYouKey, refreshWaitLabel, suggestionIcon, targetLabel, targetRoute } from "./model.js";
import { inboxTicker } from "./ticker.js";
import "./inbox.css";

const LIST_ICON: Record<SuggestionList, IconName> = { today: "bulb", toDo: "tasks", suggestions: "agent", done: "check" };
const EMPTY: Record<Exclude<SuggestionList, "today">, string> = { toDo: "Nothing is waiting on you.", suggestions: "Based has nothing to suggest right now.", done: "Nothing is done yet." };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^read-only: ?/, "This workspace is read-only right now. ");
const press = (run: () => void) => (e: KeyboardEvent) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  run();
};

export function ForYouScreen({ client, state, onNavigate }: { client: StoreClient; state: ShellState; onNavigate: (r: Route) => void }) {
  const snap = state.agents;
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const now = useNow(30_000);
  const [list, setList] = useState<SuggestionList>("today");
  const [topic, setTopic] = useState<string>();
  /** In diesem Besuch erledigt oder verworfen: bleibt stehen, bis man den Bereich verlässt. */
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const [openID, setOpenID] = useState<string>();
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void } }>();
  const [refreshing, setRefreshing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  /** Zuletzt erledigt oder verworfen: das holt U zurück. */
  const lastSettled = useRef<string | undefined>(undefined);

  // Der Bereich nimmt den Fokus, damit die Tasten ohne Klick gelten.
  useEffect(() => { rootRef.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
    if (!state.ready) return;
    if (!snap) void client.agentSnapshot().catch(() => undefined);
    void inboxTicker(client).tick();
  }, [state.ready, snap === undefined, client]);

  const all = snap?.suggestions ?? [];
  const counts = useMemo(() => suggestionCounts(all, now), [all, now]);
  const topics = useMemo(() => suggestionTopics(all), [all]);
  const rows = useMemo(() => suggestionList(all, topic ? "today" : list, now, { held, ...(topic ? { topic } : {}) }), [all, list, topic, now, held]);
  const sections = useMemo(() => (list === "today" && !topic ? suggestionSections(rows) : [{ rows }]), [rows, list, topic]);
  const opened = all.find((s) => s.id === openID);
  const title = topic ? topics.find((t) => t.key === topic)?.name ?? "Topic" : SUGGESTION_LISTS.find((l) => l.id === list)!.label;
  const wait = Math.max(0, (snap?.inboxPrefs?.refreshedAt !== undefined ? toMs(snap.inboxPrefs.refreshedAt) + REFRESH_EVERY_MS : 0) - now);

  const act = (run: () => Promise<unknown>, after?: () => void) => void run().then(() => after?.()).catch((e: unknown) => setToast({ text: message(e) }));
  const hold = (id: string) => setHeld((h) => new Set([...h, id]));
  const undo = (id: string) => act(() => client.agents({ op: "suggestionUndo", id }), () => setToast(undefined));
  const settle = (s: Rec<SuggestionData> | SuggestionView, as: "done" | "dismissed") => {
    hold(s.id);
    lastSettled.current = s.id;
    setOpenID(undefined);
    act(() => client.agents({ op: "suggestionSettle", id: s.id, as }), () => setToast({ text: as === "done" ? "Marked done" : "Dismissed", action: { label: "Undo", run: () => undo(s.id) } }));
  };
  const primary = (s: Rec<SuggestionData>) => {
    const d = s.data;
    setOpenID(undefined);
    if (d.kind === "routine") {
      hold(s.id);
      act(() => client.agents({ op: "suggestionTurnOn", id: s.id }), () => setToast({ text: "Routine turned on", action: { label: "View routines", run: () => onNavigate({ name: "team" }) } }));
    } else if (d.kind === "prompt") {
      act(() => client.agents({ op: "suggestionRun", id: s.id }), () => setToast({ text: ui.ready ? "Started. The result shows up here and in Notifications." : "Queued. It starts as soon as a model is set up." }));
    } else {
      const route = targetRoute(d.about?.[0]);
      if (d.action !== "reply") hold(s.id);
      act(() => client.agents({ op: "suggestionOpened", id: s.id }), () => { if (route) onNavigate(route); });
    }
  };
  const refresh = () => {
    setRefreshing(true);
    const askAgent = ui.ready && wait === 0;
    void (async () => {
      try {
        await inboxTicker(client).tick();
        if (askAgent) await client.agents({ op: "suggestionsRefresh" });
        setToast({ text: askAgent ? "Looking through your workspace. New suggestions show up here in a moment." : !ui.ready ? "Suggestions are up to date. Set up a model to let an agent look for more." : refreshWaitLabel(wait) });
      } catch (e) {
        setToast({ text: message(e) });
      } finally {
        setRefreshing(false);
      }
    })();
  };

  // Tasten wie in Notifications: J/K wandern (der Fokus ist die Auswahl), ↵ öffnet, E erledigt, D verwirft, U holt zurück.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (el.closest("input, textarea, [contenteditable=true], [role=dialog], [role=menu]")) return;
    const k = forYouKey(e);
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
      case "done": if (waiting && focused.data.kind !== "routine") settle(focused, "done"); else return; break;
      case "dismiss": if (waiting) settle(focused, "dismissed"); else return; break;
      case "undo": if (lastSettled.current) { undo(lastSettled.current); lastSettled.current = undefined; } else return; break;
      case "list": setTopic(undefined); setList(k.list); break;
      case "refresh": if (snap && !refreshing) refresh(); else return; break;
      case "leave": if (at >= 0) rootRef.current?.focus({ preventScroll: true }); else return; break;
    }
    e.preventDefault();
  };

  const navRow = (key: string, label: string, icon: ReactNode, count: number | undefined, current: boolean, go: () => void) => (
    <li key={key}>
      <div className="foryou-nav-row" role="button" tabIndex={0} aria-current={current ? "true" : undefined} aria-label={count ? `${label}, ${count}` : label} onClick={go} onKeyDown={press(go)}>
        {icon}
        <span className="grow">{label}</span>
        {count ? <span className="t-meta">{count}</span> : null}
      </div>
    </li>
  );

  return (
    <div className="inbox" data-testid="foryou-screen" tabIndex={-1} ref={rootRef} onKeyDown={onKeyDown}>
      <div className="inbox-panes foryou-panes">
        <nav className="foryou-nav" aria-label="For you lists">
          <section>
            <ul>
              {SUGGESTION_LISTS.map((l) => navRow(l.id, l.label, <Icon name={LIST_ICON[l.id]} filled={false} />, counts[l.id], !topic && list === l.id, () => { setTopic(undefined); setList(l.id); }))}
            </ul>
          </section>
          {topics.length ? (
            <section>
              <h2 className="t-meta">Topics</h2>
              <ul>{topics.map((t) => navRow(t.key, t.name, <Icon name="pick" />, t.count, topic === t.key, () => setTopic(t.key)))}</ul>
            </section>
          ) : null}
          <section>
            <h2 className="t-meta">Routines</h2>
            <ul>{navRow("routines", "Your routines", <Icon name="history" />, snap?.schedules.length, false, () => onNavigate({ name: "team" }))}</ul>
          </section>
        </nav>
        <div className="foryou-main" data-arrow-nav="off">
          <div className="foryou-column">
            <header className="foryou-head">
              <div>
                <h1 className="t-heading">{title}</h1>
                <p className="t-meta" data-testid="foryou-date">{snap ? forYouDateLine(now, counts.today) : ""}</p>
              </div>
              <BasedButton label="Refresh" icon={<Icon name="restore" size={16} />} onClick={refresh} busy={refreshing} disabled={!snap} />
            </header>
            {!snap ? null : rows.length === 0 ? (
              list === "today" && !topic ? (
                <div className="inbox-empty" data-testid="foryou-empty">
                  <span className="tile"><Icon name="check" /></span>
                  <strong>You're all caught up</strong>
                  <p className="t-desc">{counts.done ? `${counts.done} ${counts.done === 1 ? "thing" : "things"} done today. ` : ""}New suggestions show up here as agents finish, tasks come due and meetings approach.</p>
                  <div className="actions">
                    {counts.done ? <BasedButton label="See what's done" onClick={() => setList("done")} /> : null}
                    <BasedButton label="Browse routines" onClick={() => onNavigate({ name: "team" })} />
                  </div>
                </div>
              ) : (
                <div className="inbox-empty" data-testid="foryou-empty"><p className="t-desc">{topic ? "Nothing is waiting in this topic." : EMPTY[list as Exclude<SuggestionList, "today">]}</p></div>
              )
            ) : sections.map((sec) => (
              <section key={sec.topic?.key ?? "none"} className="foryou-section" aria-label={sec.topic?.name ?? title}>
                {sec.topic ? <h2 className="t-meta">{sec.topic.name}</h2> : null}
                <ul className="group foryou-list" data-testid="foryou-list">
                  {sec.rows.map((s) => {
                    const d = s.data;
                    const settled = d.status === "done" || d.status === "dismissed";
                    return (
                      <li key={s.id} className="row foryou-row" data-id={s.id} role="button" tabIndex={0} aria-label={d.title} data-status={d.status} data-settled={settled ? "" : undefined} data-running={d.status === "running" ? "" : undefined}
                        onClick={() => setOpenID(s.id)} onKeyDown={(e) => { if (e.target === e.currentTarget) press(() => setOpenID(s.id))(e); }}>
                        <span className="tile"><Icon name={suggestionIcon(d)} /></span>
                        <span className="grow inbox-text">
                          <strong>{d.title}</strong>
                          <span className="t-desc">{suggestionLine(d)}</span>
                        </span>
                        <span className="foryou-side" onClick={(e) => e.stopPropagation()}>
                          {s.held ? <BasedButton label="Undo" variant="ghost" ariaLabel={`Undo: ${d.title}`} onClick={() => undo(s.id)} />
                            : settled ? <span className="t-meta">{clock(toMs(d.stateChangedAt))}</span>
                              : <><span className="t-meta">{waitingAge(toMs(d.createdAt), now)}</span><BasedIconButton label={`Dismiss: ${d.title}`} tooltip="Dismiss (D)" icon={<Icon name="close" />} onClick={() => settle(s, "dismissed")} /></>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </div>
      <BasedToast open={!!toast} onClose={() => setToast(undefined)} testID="foryou-toast" {...(toast?.action ? { action: <BasedButton label={toast.action.label} variant="ghost" onClick={toast.action.run} /> } : {})}>{toast?.text}</BasedToast>
      {opened ? <Detail s={opened} modelReady={ui.ready} onClose={() => setOpenID(undefined)} onPrimary={() => primary(opened)} onSettle={(as) => settle(opened, as)}
        onStop={() => { setOpenID(undefined); act(() => client.agents({ op: "suggestionStop", id: opened.id })); }} onNavigate={(r) => { setOpenID(undefined); onNavigate(r); }} /> : null}
    </div>
  );
}

function Detail({ s, modelReady, onClose, onPrimary, onSettle, onStop, onNavigate }: { s: Rec<SuggestionData>; modelReady: boolean; onClose: () => void; onPrimary: () => void; onSettle: (as: "done" | "dismissed") => void; onStop: () => void; onNavigate: (r: Route) => void }) {
  const d = s.data;
  const waiting = d.status === "open" || d.status === "failed";
  const running = d.status === "running";
  const about = d.about ?? [];
  const subtitle = d.kind === "routine" ? "A routine you can turn on" : d.kind === "prompt" ? "An agent can do this for you" : d.action === "reply" ? "Waiting for your answer" : "Something for you to look at";
  return (
    <BasedDialog open onClose={onClose} title={d.title} subtitle={subtitle} width={560} testID="foryou-dialog"
      actions={(
        <span className="foryou-dialog-actions">
          {waiting ? <BasedButton label="Dismiss" variant="ghost" onClick={() => onSettle("dismissed")} /> : null}
          {waiting && d.kind !== "routine" ? <BasedButton label="Mark done" onClick={() => onSettle("done")} /> : null}
          {running ? <BasedButton label="Stop" onClick={onStop} /> : null}
          {running && d.runID ? <BasedButton label="Open run" variant="primary" onClick={() => onNavigate({ name: "agent", id: d.runID! })} /> : null}
          {waiting ? <BasedButton label={d.kind === "entity" ? targetLabel(about[0]) : primaryAction(d)} variant="primary" onClick={onPrimary} /> : null}
          {!waiting && !running ? <BasedButton label="Close" variant="primary" onClick={onClose} /> : null}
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
            {waiting && !modelReady ? <p className="t-desc">No model is set up yet, so the run waits in the queue.</p> : null}
          </section>
        ) : null}
        {d.kind === "routine" && d.routine ? (
          <section>
            <h3 className="t-meta">Runs {d.routine.when}</h3>
            <p className="t-desc foryou-prompt">{d.routine.prompt}</p>
          </section>
        ) : null}
        {about.length ? (
          <section>
            <h3 className="t-meta">About</h3>
            <ul className="group foryou-list">
              {about.map((a) => {
                const route = targetRoute(a);
                return (
                  <li key={a.type + a.id} className="row">
                    <span className="grow inbox-text"><strong>{a.title ?? targetLabel(a).replace(/^Open /, "")}</strong></span>
                    {route && d.kind !== "entity" ? <BasedButton label="Open" variant="ghost" ariaLabel={`Open ${a.title ?? a.type}`} onClick={() => onNavigate(route)} /> : null}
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
