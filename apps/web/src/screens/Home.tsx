// BSD-162/197 (Mockup v10, HomeV10): die Startseite. Kopf (Zeitrahmen, Kosten in Mono, Server-Status), Begrüßung mit
// einem Satz aus echten Ereignissen, Zeitbogen (erledigt · Needs you · geplant · innerer Ring = läuft) und die
// Auftragskarte direkt über dem Composer. Alles kommt aus den Agenten-Records (ShellState.agents) und der Laufzeit
// des Hauptagenten (tasks/runtime.ts); Lage und Zustände rechnen die reinen Funktionen in @based/brain/home.
// Ablauf beim Senden: Eingabe wird zur Karte → „versteht“ (Skelett) → Plan → die Karte fliegt in den inneren Ring
// bzw. ins Ziel auf dem Bogen (FLIP, nur Position und Deckkraft, 180 ms; bei „reduzierter Bewegung“ ohne Flug).
import {
  arcStageHeight, briefWindow, composerTask, costLine, FRAME_SPAN_MS, frameStart, greetingSentence, greetingWord, homeModel, morningBrief, showCost, taskCard, type DueItem, type Frame, type NeedsYou,
} from "@based/brain/home";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { chatController, openChatPanel } from "../chat/runtime.js";
import { Composer } from "../components/Composer.js";
import { SYNC_LABEL } from "../components/Sidebar.js";
import { dismissedCards, reducedMotion, useDismissed, useNow } from "../home/hooks.js";
import { MOTION } from "../shell/motion.js";
import { MorningBrief } from "../home/MorningBrief.js";
import { Agenda } from "../calendar/Agenda.js";
import { TaskCard } from "../home/TaskCard.js";
import { ARC_EMPTY_MIN_WIDTH, SIZES, TimeArc } from "../home/TimeArc.js";
import "../home/home.css";
import { Icon } from "../icons.js";
import { IconView } from "@based/editor";
import { PageTile } from "../components/PageTile.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { BasedButton, BasedKeys, BasedSwitcher } from "@based/ui/astryx";
import { recentPages } from "../shell/storage.js";

interface Props {
  client: StoreClient;
  state: ShellState;
  showDetails: boolean;
  onOpenPage: (id: string) => void;
  onNavigate: (r: Route) => void;
  onNewPage: () => void;
  onNewDatabase?: () => void;
  onImport?: () => void;
  onQuickFind?: () => void;
}

/** Wie viele zuletzt geöffnete Seiten Home zeigt (eine bis zwei Zeilen Pillen). */
const RECENT_SHOWN = 6;
/** Darunter passt der leere Bogen nicht mehr (sein Hinweistext liefe über die Zeilen darüber): im kleinen Fenster
 *  entfällt er dann, damit der Composer ohne Scrollen sichtbar bleibt (BSD-301). Mit Karten bleibt er und Home rollt. */
const ARC_MIN_HEIGHT = arcStageHeight(ARC_EMPTY_MIN_WIDTH, SIZES.done, SIZES.apex, SIZES.ring);
const shortTitle = (t: string) => (t.length > 28 ? t.slice(0, 27).trimEnd() + "…" : t);

const FRAME_KEY = "based.home.frame";
const readFrame = (): Frame => {
  try {
    const v = globalThis.localStorage?.getItem(FRAME_KEY);
    return v === "week" || v === "month" ? v : "today";
  } catch {
    return "today";
  }
};

export function Home({ client, state, showDetails, onOpenPage, onNavigate, onNewPage, onNewDatabase, onImport, onQuickFind }: Props) {
  // Elija 22.11.2026: Home zeigt zuerst die eigenen Notizen (neu anlegen, zuletzt geöffnet), der Agenten-Bogen steht darunter.
  const [recentList, setRecentList] = useState(recentPages.get);
  useEffect(() => recentPages.subscribe(setRecentList), []);
  const recent = useMemo(() => {
    const o = state.outline;
    if (!o) return [];
    const trashed = new Set(o.trash.map((t) => t.id));
    return recentList.filter((r) => o.nodes[r.id] && !trashed.has(r.id)).slice(0, RECENT_SHOWN)
      .map((r) => ({ id: r.id, kind: o.nodes[r.id]!.kind, icon: o.nodes[r.id]!.icon, title: state.titles.get(r.id)?.trim() || "Untitled" }));
  }, [recentList, state.outline, state.titles]);
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const snap = state.agents;
  const [frame, setFrame] = useState<Frame>(readFrame);
  const [error, setError] = useState<string>();
  const dismissed = useDismissed();

  useEffect(() => {
    if (state.ready && !snap) void client.agentSnapshot().catch(() => undefined);
  }, [state.ready, snap, client]);

  const busy = (snap?.runs ?? []).some((r) => r.data.status === "running" || r.data.status === "queued");
  const now = useNow(busy ? 1000 : 5000);
  const projectName = (id: string) => snap?.projects.find((p) => p.id === id)?.name;
  const titleOf = (id: string) => state.titles.get(id);

  // BSD-278: fällige Aufgaben aus den Datenbanken (rechter Bogen); neu bei Zeitrahmen, Minute und Änderungen an Titeln/Outline
  const [due, setDue] = useState<readonly DueItem[]>([]);
  const minute = Math.floor(now / 60_000);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    const at = minute * 60_000;
    client.dueItems(frameStart("today", at), at + 60_000 + FRAME_SPAN_MS[frame]).then((d) => { if (live) setDue(d); }, () => undefined);
    return () => { live = false; };
  }, [state.ready, client, frame, minute, state.titles, state.outline]);

  // „Good morning“ (Elija 11.12.2026): Überblick über Fälliges – überfällig (90 Tage zurück), heute, sieben Tage voraus.
  // Zwei Abfragen, weil jede höchstens 50 Zeilen liefert: viel Überfälliges soll die kommende Woche nicht verdrängen.
  const DUE_LIMIT = 50;
  const [briefDue, setBriefDue] = useState<{ items: readonly DueItem[]; capped: boolean }>({ items: [], capped: false });
  const hour = Math.floor(now / 3_600_000);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    const w = briefWindow(Date.now());
    Promise.all([client.dueItems(w.fromMs, w.todayMs - 1), client.dueItems(w.todayMs, w.toMs)]).then(([a, b]) => {
      if (live) setBriefDue({ items: [...a, ...b], capped: a.length >= DUE_LIMIT || b.length >= DUE_LIMIT });
    }, () => undefined);
    return () => { live = false; };
  }, [state.ready, client, hour, state.titles, state.outline]);
  const brief = useMemo(() => morningBrief(briefDue.items, now), [briefDue, hour]); // `now` tickt sekündlich; der Überblick ändert sich höchstens stündlich

  const composer = useMemo(() => (snap ? composerTask(snap.tasks, snap.runs, now, dismissed) : {}), [snap, now, dismissed]);
  const composerView = composer.id && snap ? taskCard(snap.tasks.find((t) => t.id === composer.id)!, snap.runs, projectName) : undefined;
  const model = useMemo(
    () => (snap ? homeModel({ snapshot: snap, approvals: ui.approvals, active: ui.active, nowMs: now, frame, due, ...(composer.id ? { composerID: composer.id } : {}) }) : undefined),
    [snap, ui, now, frame, composer.id, due],
  );

  // Erledigte Karte nach der Haltezeit pünktlich wegschicken
  const [, tick] = useState(0);
  useEffect(() => {
    if (!composer.until) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, composer.until - Date.now()) + 30);
    return () => clearTimeout(t);
  }, [composer.until]);

  // MARK: Flug ins Ziel (FLIP)
  const cardRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const homeRef = useRef<HTMLDivElement>(null);
  // Der Bogen darf nur so hoch sein, dass der Composer ohne Scrollen sichtbar bleibt (Fenster 1280 × 820 und kleiner).
  // Platz = heutige Bühnenhöhe + was unter dem Dock noch frei ist (negativ, wenn das Dock unten herausragt).
  const [arcMax, setArcMax] = useState<number | undefined>();
  useLayoutEffect(() => {
    const home = homeRef.current;
    const stage = stageRef.current;
    const inner = home?.firstElementChild as HTMLElement | null;
    const last = inner?.lastElementChild as HTMLElement | null;
    const scroller = (home?.closest(".panel") as HTMLElement | null) ?? home?.parentElement ?? null;
    if (!home || !stage || !last || !scroller) return;
    const measure = () => {
      const free = scroller.getBoundingClientRect().bottom + scroller.scrollTop - parseFloat(getComputedStyle(home).paddingBottom || "0") - last.getBoundingClientRect().bottom;
      const next = Math.round(stage.offsetHeight + free);
      setArcMax((prev) => (prev !== undefined && Math.abs(prev - next) <= 1 ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [scroller, stage, last]) ro.observe(el);
    for (const el of Array.from(inner?.children ?? [])) ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const last = useRef<{ id: string; rect: DOMRect; flight: string; runID?: string } | undefined>(undefined);
  useLayoutEffect(() => {
    const prev = last.current;
    const el = cardRef.current?.firstElementChild as HTMLElement | null;
    if (composerView && el) {
      last.current = { id: composerView.id, rect: el.getBoundingClientRect(), flight: composerView.flight, ...(composerView.runID ? { runID: composerView.runID } : {}) };
    } else last.current = undefined;
    if (!prev || prev.id === composerView?.id || prev.flight === "none" || reducedMotion()) return;
    const sel = prev.flight === "ring" && prev.runID ? `[data-run-id="${prev.runID}"]` : `[data-task-id="${prev.id}"]`;
    const target = stageRef.current?.querySelector<HTMLElement>(sel);
    if (!target || typeof target.animate !== "function") return;
    const to = target.getBoundingClientRect();
    const dx = prev.rect.left + prev.rect.width / 2 - (to.left + to.width / 2);
    const dy = prev.rect.top + prev.rect.height / 2 - (to.top + to.height / 2);
    target.animate([{ transform: `translate(${dx}px, ${dy}px)`, opacity: 0.2 }, { transform: "translate(0, 0)", opacity: 1 }], { duration: MOTION.base, easing: MOTION.ease });
  });

  const act = (f: () => Promise<unknown> | unknown) => {
    setError(undefined);
    Promise.resolve()
      .then(f)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };

  const submit = (text: string) => {
    if (!state.ready) return false;
    act(() => rt.submit(text));
    return true;
  };

  const approve = (n: Extract<NeedsYou, { kind: "approval" }>, how: "allow" | "always" | "no") =>
    act(async () => {
      if (how === "always" && snap) {
        const rules = snap.main.permissions.rules.trim();
        await client.agents({ op: "saveMain", patch: { rules: `${rules ? rules + "\n" : ""}allow based.${n.tool}` } });
      }
      rt.agents.approve(n.runID, n.callID, how !== "no");
    });

  const stopRun = (runID: string) =>
    act(async () => {
      rt.agents.cancel(runID);
      await client.agents({ op: "updateRun", id: runID, patch: { status: "cancelled", lease: null } });
    });

  const saveAsPage = () =>
    act(async () => {
      if (!composerView?.answer) return;
      const res = await client.chatTool("create_page", { title: composerView.input.slice(0, 120), markdown: composerView.answer });
      const id = /\(id: ([^)]+)\)/.exec(res.text)?.[1];
      if (res.isError || !id) throw new Error(res.text);
      dismissedCards.add(composerView.id);
      onOpenPage(id);
    });

  const continueInChat = () =>
    act(async () => {
      if (!composerView) return;
      const chat = await client.chatCreate(composerView.input.slice(0, 80));
      const at = Date.now();
      await client.chatSave(chat.id, 0, [
        { type: "userMessage", text: composerView.input, at },
        ...(composerView.answer !== undefined ? [{ type: "text" as const, text: composerView.answer }, { type: "result" as const, text: composerView.answer, isError: false }] : []),
      ]);
      dismissedCards.add(composerView.id);
      await chatController(client).open(chat.id);
      openChatPanel();
    });

  const segments = model ? greetingSentence(model, now, titleOf) : [];
  const synced = state.status.state === "synced" || state.status.state === "syncing";

  return (
    <div className="home" data-testid="home" ref={homeRef}>
      <div className="home-inner">
        <section className="home-greet" aria-label="Greeting">
          <h1 className="t-greeting">{greetingWord(now)}.</h1>
          <span className="t-meta home-date" data-testid="home-date">{brief.date}</span>
        </section>
        <section className="home-notes" aria-label="Your notes" data-testid="home-notes">
          <div className="home-notes-row">
            <BasedButton label="New page" icon={<Icon name="plus" size={16} />} onClick={onNewPage} />
            {onNewDatabase ? <BasedButton label="New database" icon={<Icon name="database" size={16} />} onClick={onNewDatabase} /> : null}
            {onImport ? <BasedButton label="Import from Notion" variant="ghost" icon={<Icon name="library" size={16} />} onClick={onImport} /> : null}
            {onQuickFind ? (
              <span className="home-search">
                <BasedButton label="Search" variant="ghost" icon={<Icon name="search" size={16} />} onClick={onQuickFind} />
                <BasedKeys keys="Mod+K" />
              </span>
            ) : null}
          </div>
          {recent.length ? (
            <div className="home-notes-row home-recent" data-testid="home-recent">
              <span className="t-meta home-notes-label">Recent</span>
              {recent.map((r) => (
                <BasedButton key={r.id} label={shortTitle(r.title)} ariaLabel={`Open ${r.title}`} variant="ghost"
                  icon={<IconView icon={r.icon} fallback={<PageTile id={r.id} database={r.kind === "database"} />} />} onClick={() => onOpenPage(r.id)} />
              ))}
            </div>
          ) : null}
        </section>

        <MorningBrief brief={brief} capped={briefDue.capped} onOpenPage={onOpenPage} />
        <Agenda />

        <header className="home-head">
          <BasedSwitcher label="Time frame" value={frame} onChange={(v) => {
            const f: Frame = v === "week" || v === "month" ? v : "today";
            setFrame(f);
            try { localStorage.setItem(FRAME_KEY, f); } catch { /* nur diese Sitzung */ }
          }} items={[{ id: "today", label: "Today" }, { id: "week", label: "Week" }, { id: "month", label: "Month" }]} />
          {model && showCost(model, showDetails) ? <span className="home-mono" data-testid="home-cost">{costLine(model, frame)}</span> : null}
          <span className="grow" />
          <span className="home-status t-meta" data-testid="home-server" title={synced ? "Server connected" : SYNC_LABEL[state.status.state]}>
            <span className={`dot ${synced ? "synced-dot" : state.status.state === "error" ? "error-dot" : ""}`} aria-hidden="true" />
            <span className="home-status-label">{synced ? "Server connected" : SYNC_LABEL[state.status.state]}</span>
          </span>
          <BasedButton label="Team" variant="ghost" ariaLabel="Team: agents and squads" icon={<Icon name="teamspace" size={16} />} onClick={() => onNavigate({ name: "team" })} />
          <button type="button" className="btn ghost" onClick={() => onNavigate({ name: "tasks" })} data-testid="home-all-tasks" aria-label="All tasks" title="All tasks"><Icon name="agent" size={16} /><span className="home-btn-label">All tasks</span></button>
        </header>

        <section className="home-greet" aria-label="What Based is doing">
          <p data-testid="home-sentence">
            {segments.map((s, i) => (s.pageID ? <button key={i} type="button" className="home-mark" onClick={() => onOpenPage(s.pageID!)}>{s.text}</button> : s.marker ? <mark key={i}>{s.text}</mark> : <span key={i}>{s.text}</span>))}
            {!snap ? <span>{state.ready ? "Loading what Based is doing…" : "Opening your workspace…"}</span> : null}
          </p>
        </section>

        <div ref={stageRef} className="home-arc">
          {model && model.empty && arcMax !== undefined && arcMax < ARC_MIN_HEIGHT ? null : model ? (
            <TimeArc model={model} frame={frame} nowMs={now} showDetails={showDetails} titleOf={titleOf} maxHeight={arcMax}
              onOpenRun={(id) => onNavigate({ name: "agent", id })} onOpenPage={onOpenPage} onOpenProject={(id) => onNavigate({ name: "project", id })}
              onUndo={(id) => act(() => rt.runner.undo(id))} onApprove={approve} onAnswer={(id, o) => act(() => rt.runner.answer(id, o))}
              onConfirm={(id) => act(() => rt.runner.confirm(id))} onFile={(id) => act(() => rt.runner.dismiss(id))} onStopRun={stopRun} />
          ) : <div className="arc-stage" style={{ height: "var(--space-8)" }} />}
        </div>

        <div className="home-dock">
          <div className="home-cardslot" ref={cardRef}>
            {composerView ? (
              <TaskCard card={composerView} projectName={projectName}
                onAnswer={(o) => act(() => rt.runner.answer(composerView.id, o))} onConfirm={() => act(() => rt.runner.confirm(composerView.id))}
                onFile={() => act(() => rt.runner.dismiss(composerView.id))} onUndo={() => act(() => rt.runner.undo(composerView.id))}
                onRetry={() => act(() => rt.runner.retry(composerView.id))} onClose={() => dismissedCards.add(composerView.id)}
                onOpenPage={onOpenPage} onSaveAsPage={saveAsPage} onContinueInChat={continueInChat}
                onRaiseBudget={() => onNavigate({ name: "settings", page: "agents" })} onSetUpModel={() => onNavigate({ name: "settings", page: "agents" })}
                onOpenRun={(id) => onNavigate({ name: "agent", id })} onOpenProject={(id) => onNavigate({ name: "project", id })} />
            ) : null}
          </div>
          {error ? <p className="t-desc" role="alert" style={{ color: "var(--danger)", margin: 0 }}>{error}</p> : null}
          <Composer showDetails={showDetails} onSubmit={submit} disabled={!state.ready} label="Tell Based" inputID="home-ask"
            placeholder="Tell Based what to do — it becomes a card"
            details={`planner ${snap?.main.model ?? "auto"} · ${ui.ready ? "ready" : "no model set up"}`} />
          <p className="t-meta home-dock-hint">Everything you send becomes a card. It stays here until Based knows where it belongs.</p>
        </div>
      </div>
    </div>
  );
}
