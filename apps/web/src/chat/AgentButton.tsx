// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Hauptagent unten rechts, auf jeder Seite (Elijá, 28.12.2026: „da rechts unten kann man immer überall auf Agents
// zugreifen und der hat einfach den kompletten Kontext von dem, wo du grad hinschaust“). Ein Reiter am unteren Rand, der in
// Worten sagt, worum es geht: „Ask about this project“, „Main agent is working“, „Main agent needs you“. Kein rundes Zeichen
// mit Gesicht (Elijá: „nicht so kopiert von Notion“). Er öffnet das Gespräch neben dem, was offen ist (viewContext.ts).
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ASK_SETTLE_MS, BasedAgentMark, BasedButton, BasedIconButton, type AgentShape } from "@based/ui/astryx";
import { showMenu } from "@based/ui/native";
import { isRunFinished } from "@based/brain";
import { Icon } from "../icons.js";
import { useShell } from "../shell/shellState.js";
import { keyLabel } from "../shell/keyHints.js";
import { isGuest } from "../shell/guest.js";
import { showAgentNode, showAgentReminders } from "../shell/storage.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { askAbout } from "./askAbout.js";
import { useNow } from "../home/hooks.js";
import { agentReminder, remindLater } from "./agentReminder.js";
import { homeHint, homeSlot, nodeActivity, nodeOffer, nodeRuns, nodeShape, unreadTalk } from "./agentNode.js";
import { useNearNode, useNodePosition } from "./nodeMotion.js";
import { subscribeViewContext, viewContextPrompt, viewContextState } from "./viewContext.js";
import "./agentNode.css";

interface Props {
  client: StoreClient;
  route: Route;
  onOpen: (run?: string, reminder?: string) => void;
  onTalk: () => void;
  onDock: () => void;
}

export const AgentButton = memo(function AgentButton({ client, route, onOpen, onTalk, onDock }: Props) {
  const snap = useShell(client, s => s.agents);
  const runs = snap?.runs;
  const now = useNow(30_000);
  const [delayed, setDelayed] = useState(0);
  const reminders = useSyncExternalStore(showAgentReminders.subscribe, showAgentReminders.get);
  const unread = unreadTalk(snap)[0];
  const message = snap?.notifications?.find(n => n.id === unread)?.data.runID;
  const writable = useShell(client, s => s.ready && s.status?.state !== "readonly") && !isGuest();
  const view = useSyncExternalStore(subscribeViewContext, viewContextState);
  const slot = useSyncExternalStore(homeSlot.subscribe, homeSlot.get);
  const hint = useSyncExternalStore(homeHint.subscribe, homeHint.get);
  const home = route.name === "home" ? slot : null;
  const key = view.dismissed ? undefined : view.context?.key;
  const jobs = useMemo(() => nodeRuns(runs ?? []), [runs]);
  const active = nodeActivity(jobs, !!unread);
  const [pending, setPending] = useState<readonly string[]>([]);
  // Notice every handoff, even if a different task was occupying the button when this one finished.
  useEffect(() => {
    setPending(previous => {
      const next = jobs.filter(j => !isRunFinished(j.status) || previous.includes(j.id)).map(j => j.id);
      return next.length === previous.length && next.every((id, i) => previous[i] === id) ? previous : next;
    });
  }, [jobs]);
  const needs = active?.state === "needs" || active?.state === "new";
  const completed = !needs ? jobs.find(j => pending.includes(j.id) && isRunFinished(j.status)) : undefined;
  const reminder = useMemo(() => reminders && writable && !needs && route.name !== "notifications"
    ? agentReminder(client, snap, Math.max(now, delayed)) : undefined, [reminders, writable, needs, route.name, client, snap, now, delayed]);
  const [hover, setHover] = useState<AgentShape>();
  const [quiet, setQuiet] = useState(false);
  const [inside, setInside] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const ref = useNodePosition(route.name !== "home", route);
  useNearNode(ref, route.name !== "home", setQuiet);
  const offer = writable ? nodeOffer(key) : undefined;
  const show = !active && !sending && !completed && !reminder && !error && !home;
  const readyAt = useRef(0);
  const guarded = useRef(false);
  useLayoutEffect(() => { setQuiet(false); setHover(undefined); setError(""); }, [key, route]);
  useLayoutEffect(() => { readyAt.current = performance.now() + ASK_SETTLE_MS; }, [show, view, quiet]);
  const id = completed?.id ?? active?.job?.id ?? message;
  const returning = reminder?.note.id ?? completed?.id ?? (needs ? id ?? unread : undefined);
  const [resting, setResting] = useState<string>();
  useEffect(() => {
    if (!returning || inside) return;
    const timer = setTimeout(() => {
      if (completed?.status === "cancelled") setPending(old => old.filter(key => key !== completed.id));
      else setResting(returning);
    }, 8000);
    return () => clearTimeout(timer);
  }, [returning, inside, completed?.id, completed?.status]);
  // Give the user a fresh interval to cross from the mark to the separate Home hint.
  const wake = () => { setResting(undefined); setInside(true); };
  const brief = !inside && !!returning && (resting === returning || quiet);
  const open = () => reminder ? onOpen(undefined, reminder.note.id) : onOpen(id);
  const state = reminder ? "reminder" : completed?.status ?? active?.state ?? (sending ? "running" : undefined);
  const shape = reminder ? reminder.rank === 0 ? "ask" : reminder.note.data.kind === "event" ? "calendar" : "tasks"
    : state === "needs" ? "ask" : state === "running" ? "think" : state === "done" ? "done" : hover ?? nodeShape(key);
  const label = reminder ? "Main agent · " + reminder.label : state === "needs" ? "Main agent needs you" : state === "new" ? "Main agent wrote to you"
    : state === "running" ? "Main agent is working" : state === "done" ? "Main agent has an answer" : askAbout(key).ask;
  const status = error || reminder?.label || (state === "needs" ? "Needs you" : state === "new" ? "New message" : state === "running"
    ? active?.job?.status === "queued" ? "Queued" : active?.job?.background ? "Working in background" : "Working"
    : state === "done" ? "Answer ready" : state === "failed" ? "Couldn’t finish" : state === "cancelled" ? "Stopped" : "");
  const run = async (stop?: string) => {
    if (busy.current || !writable || (!stop && (!show || !offer || guarded.current))) return;
    const seen = viewContextPrompt();
    if (!stop && (!seen || view !== viewContextState())) return;
    busy.current = true;
    setSending(true);
    setError("");
    try {
      const { tasksRuntime } = await import("../tasks/runtime.js");
      const rt = tasksRuntime(client);
      if (client.getState().status.state === "readonly" || isGuest()) return;
      if (stop) {
        await rt.stopRun(stop);
      } else if (offer) {
        if (!rt.canConverse()) { if (ref.current?.isConnected && view === viewContextState()) open(); return; }
        const { sendMainTurn } = await import("./sendMainTurn.js");
        if (view !== viewContextState() || !ref.current?.isConnected || document.hidden || client.getState().status.state === "readonly" || isGuest()) return;
        const next = await sendMainTurn(client, offer.text, seen);
        setPending(old => old.includes(next.id) ? old : [...old, next.id]);
      }
    } catch { setError(stop ? "Couldn’t stop" : "Check delivery"); }
    finally { busy.current = false; setSending(false); }
  };
  const stop = state === "running" && active?.state === "running" && writable ? active.job.stop : undefined;
  if (route.name === "home" && !home) return null;
  const postpone = () => {
    if (!reminder) return;
    const at = Date.now();
    remindLater(client, reminder.note, at);
    setDelayed(at);
  };
  const later = reminder && <BasedButton label="Later" variant="ghost" onClick={postpone} />;
  const detail = <BasedButton label={status} variant="ghost" onClick={open} />;
  const node = <div ref={ref} className="agent-tab" data-state={state} data-home={home ? "" : undefined}
    data-quiet={brief || (show && quiet) ? "" : undefined} onPointerEnter={wake}
    onPointerLeave={() => { setInside(false); setHover(undefined); }}
    onFocus={() => { setQuiet(false); wake(); }} onBlur={() => setInside(false)}
    onContextMenu={e => {
      e.preventDefault();
      const menu = showMenu([
        { label: "Open main conversation", run: open },
        ...(show && offer ? [{ label: offer.label, icon: offer.icon, run: () => { guarded.current = false; void run(); } }] : []),
        ...(reminder ? [{ label: "Later", run: postpone }] : []),
        ...(stop && !error ? [{ label: "Stop", icon: "stop", run: () => void run(stop) }] : []),
        ...(writable ? [{ label: "Talk to the main agent", icon: "mic", hint: keyLabel("Space", true), run: onTalk }] : []),
        { label: "Open as side panel", run: onDock },
        { label: "Hide main agent", run: () => showAgentNode.set(false) },
      ], e.currentTarget, { label: "Main agent" });
      menu.el.dataset.agentMenu = "";
    }}>
    {!home && <span className="agent-plate" />}
    <BasedIconButton label={label} tooltip={status || label} testID="agent-button" onClick={open}
      icon={<BasedAgentMark shape={shape} working={state === "running"} beat={id} />} />
    {!home && status && <div className="agent-actions">
      {detail}
      {later ?? (stop && !error ? <BasedIconButton label="Stop" disabled={sending} icon={<Icon name="stop" size={16} />} onClick={() => void run(stop)} />
        : <BasedButton label={state === "needs" ? "Review" : "Open"} variant="ghost" onClick={open} />)}
    </div>}
    {show && <div className="agent-actions agent-options">
      <span onPointerEnter={() => setHover("home")} onPointerLeave={() => setHover(undefined)}>
        <BasedButton label={key?.startsWith("text:") ? "Ask about this" : "Ask"} variant="ghost" icon={<Icon name="chat" size={16} />} onClick={open} />
      </span>
      {offer && <span key={offer.label} onPointerDown={() => { guarded.current = performance.now() < readyAt.current; }}
        onKeyDown={() => { guarded.current = false; }} onPointerEnter={() => setHover(offer.shape)} onPointerLeave={() => setHover(undefined)}>
        <BasedButton label={offer.label} variant="ghost" icon={<Icon name={offer.icon} size={16} />} onClick={() => void run()} />
      </span>}
    </div>}
    <span role="status" className="sr-only">{status}</span>
  </div>;
  if (!home) return node;
  return <>
    {createPortal(node, home)}
    {hint && status && returning && !brief && createPortal(<span onPointerEnter={wake}
      onPointerLeave={() => setInside(false)} onFocus={wake} onBlur={() => setInside(false)}>
      {detail}{later}
    </span>, hint)}
  </>;
});
