// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Start am Telefon (Elijá, 24.12.2026: „eher in den richtung linear … aber sehr an das angelehnt, was die iphone app sein
// soll: kurze anfragen, ideen geben, sachen approven, kurz was nachschauen“). Fragen und Ideen stehen in der Konsole
// unten (PhoneBar). Hier steht der Reihe nach: was auf eine Entscheidung wartet, das zuletzt Geöffnete als Karten zum
// Schieben (Vorbild Notion, „Jump back in“), Antworten auf kurze Fragen, was läuft, Heute und die Orte, je als weiße
// Gruppe mit Haarlinien. Leeres entfällt.
import { useMemo, type ReactNode } from "react";
import { MAIN_AGENT_ID, toMs, type AgentSnapshot } from "@based/brain";
import { homeItemTime, taskCard, type HomeItem } from "@based/brain/home";
import { StatusCircle } from "@based/ui";
import { BasedIconButton, BasedJumpCard, BasedMenu, BasedPhoneRow, type BasedMenuItem } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { useDismissed } from "../home/hooks.js";
import { ago } from "../home/WorkStage.js";
import { routeIcon } from "../components/TabBar.js";
import { nativeRows, nativeScreens, nativeTone, pageLead, symbolLead, useNativePart, type NativeRow, type NativeSection } from "../mobile/nativeScreens.js";
import { plainLine } from "../shell/format.js";
import type { Route } from "../shell/router.js";
import { openPhoneAsk, questionOnly } from "./phoneEvents.js";
import { PHONE_CREATE } from "./phoneNew.js";
import "./console.css";

export interface StartPage { id: string; title: string; kind: string; icon?: string | undefined; tile: ReactNode; at?: number | undefined }

export interface PhoneStartProps {
  /** Name des Workspace, wie in der Seitenleiste am Desktop. */
  name: string; pages: readonly StartPage[]; snap: AgentSnapshot | undefined; items: readonly HomeItem[]; now: number; ai: boolean;
  /** Heute oder überfällig ist mehr, als `items` nennt (die Liste endet bei 50 je Tag). */
  cut?: boolean | undefined;
  /** Karten der Freigaben (PhoneApprovals). */
  approvals: ReactNode;
  onOpenPage: (id: string) => void; onNavigate: (r: Route) => void; onItem: (item: HomeItem) => void; onDone: (item: HomeItem) => void;
  onAgenda: () => void; onStart?: (() => void) | undefined; onCustomize: () => void;
  /** Opens the briefing for printing. Missing when it is turned off for Home. */
  onBriefing?: (() => void) | undefined;
  /** Nach unten gezogen (nur in der iPhone-App): beim Server nachsehen. */
  onRefresh: () => Promise<unknown>;
  /** Fertige Antworten auf Mails, die nur noch jemand ansehen muss. */
  mail?: { label: string; review: () => void } | undefined;
  /** Was gerade nicht ging. */
  error?: string | undefined;
}

const DAY = 86_400_000;
const PLACES: readonly { label: string; route: Route; ai?: boolean }[] = [
  { label: "Calendar", route: { name: "calendar" } }, { label: "Mail", route: { name: "mail" } },
  { label: "Library", route: { name: "library" } }, { label: "Agents", route: { name: "team" }, ai: true },
];

/** Antworten des letzten Tages auf Fragen, die man selbst gestellt hat. Es zählt, wann die Antwort kam, nicht wann gefragt wurde. */
export function answers(snap: AgentSnapshot | undefined, now: number, dismissed: ReadonlySet<string>) {
  if (!snap) return [];
  return snap.tasks.map((t) => ({ t, id: t.id, at: toMs(t.data.updatedAt) })).filter((x) => now - x.at < DAY && !dismissed.has(x.id))
    .sort((a, b) => b.at - a.at)
    .map(({ t, ...x }) => ({ ...x, card: taskCard(t, snap.runs) }))
    .filter((x) => x.card.phase === "answered" && !!x.card.answer).slice(0, 3);
}

/** Eine Angabe nur, wenn es sie gibt. */
const given = <K extends string>(key: K, value: string | undefined) => (value ? { [key]: value } : {}) as Partial<Record<K, string>>;

// The keyboard can reach a card that is cut off at the edge: bring it in whole. A tap moves nothing.
const showFocused = (e: { target: Element }) => {
  if (e.target.matches(":focus-visible")) e.target.scrollIntoView({ block: "nearest", inline: "nearest" });
};

export function PhoneStart({ name, pages, snap, items, cut, now, ai, approvals, onOpenPage, onNavigate, onItem, onDone, onAgenda, onStart, onCustomize, onBriefing, onRefresh, mail, error }: PhoneStartProps) {
  const minute = Math.floor(now / 60_000);
  const dismissed = useDismissed();
  const answered = useMemo(() => answers(snap, now, dismissed), [snap, minute, dismissed]);
  const running = items.filter((it) => it.group === "running");
  const today = items.filter((it) => it.group === "overdue" || it.group === "today");
  // Wer arbeitet, steht nur da, wenn es nicht der Hauptagent ist.
  const agentName = (it: HomeItem) => {
    const id = snap?.runs.find((r) => r.id === it.runID)?.data.agentID;
    return id && id !== MAIN_AGENT_ID ? snap?.agents?.find((a) => a.id === id)?.name : undefined;
  };
  const when = (it: HomeItem) => { const t = homeItemTime(it, now); return /^today$/i.test(t) ? undefined : t; };
  const seen = (at?: number) => at ? ago(at, now).replace(/^now$/, "Now") : undefined;
  const menu: BasedMenuItem[] = [
    { label: "Agenda", onSelect: onAgenda },
    ...(onBriefing ? [{ label: "Print briefing…", onSelect: onBriefing }] : []),
    { label: "Customize Home…", onSelect: onCustomize },
    { label: "Settings", onSelect: () => onNavigate({ name: "settings" }) },
  ];
  const date = new Date(now).toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "short" });
  const native = nativeScreens(), rows = nativeRows();
  const section = (id: string, title: string, list: NativeRow[], look?: "cards" | "tiles"): NativeSection[] => list.length ? [{ id, rows: list, ...(title ? { title } : {}), ...(look ? { [look]: true as const } : {}) }] : [];
  // Überfälliges ist nicht „today“.
  const over = today.length - 4, rest = `${over}${cut ? "+" : ""} more${today.slice(4).every((it) => it.group === "today") ? " today" : ""}`;
  useNativePart("home", native ? { title: name, date, ...(error ? { note: error } : {}), sections: [
    ...section("mail", "", mail ? [rows.row({ id: "mail", title: mail.label, lead: symbolLead("mail") }, mail.review)] : []),
    ...section("recent", "Jump back in", [
      ...pages.slice(0, 6).map((p) => rows.row({ id: "page:" + p.id, title: p.title, cover: { color: nativeTone(p.id) }, lead: pageLead(p.icon, p.kind === "database"), ...given("end", seen(p.at)) }, () => onOpenPage(p.id))),
      ...(onStart ? [rows.row({ id: "write", title: "Start writing", lead: symbolLead("edit") }, onStart)] : []),
    ], "cards"),
    // Was gerade läuft und was fertig ist, gehört zusammen: beides hat man einem Agenten gesagt.
    ...section("answers", running.length ? "With your agents" : "Answers", [
      ...running.slice(0, 3).map((it) => rows.row({ id: it.key, title: questionOnly(it.title), ...given("detail", agentName(it)), end: homeItemTime(it, now), lead: { state: "running" } }, () => onItem(it))),
      ...answered.map((a) => rows.row({ id: "answer:" + a.id, title: questionOnly(a.card.input), detail: plainLine(a.card.answer!), lead: symbolLead("chat"), ...given("end", seen(a.at)) }, () => openPhoneAsk(a.id))),
    ]),
    ...section("today", "Today", [
      ...today.slice(0, 4).map((it) => rows.row({ id: it.key, title: it.title, ...given("end", when(it)), ...(it.group === "overdue" ? { tone: "danger" as const } : {}),
        lead: it.kind === "event" ? symbolLead("calendar") : it.canDone ? { check: true } : { state: "open" } }, () => onItem(it),
      it.canDone ? [{ id: "done", label: "Complete", symbol: "checkmark", edge: "trailing", leaves: true, run: () => onDone(it) }] : [])),
      ...(over > 0 ? [rows.row({ id: "agenda", title: rest }, onAgenda)] : []),
    ]),
    ...section("places", "Places", PLACES.filter((p) => ai || !p.ai).map((p) => rows.row({ id: "place:" + p.label, title: p.label, lead: symbolLead(routeIcon(p.route)) }, () => onNavigate(p.route))), "tiles"),
  ] } : undefined, { ...rows.on, refresh: onRefresh });
  return <div className="phone-home" data-testid="phone-today" {...(native ? { "data-native-page": "home" } : {})}>
    <header className="phone-home-head">
      <span className="phone-home-mark" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
      <h1>{name}<small>{date}</small></h1>
      <div className="phone-home-tools">
        <BasedIconButton label="Create" testID="phone-head-create" icon={<Icon name="plus" size={24} />}
          onClick={() => window.dispatchEvent(new CustomEvent(PHONE_CREATE, { detail: document.querySelector("[data-testid=phone-head-create]") }))} />
        <BasedMenu label="More" icon={<Icon name="more" size={22} />} variant="ghost" align="end" items={menu} />
      </div>
    </header>
    {approvals}
    {native ? null : <>
    {pages.length || onStart ? <section data-testid="home-recent"><h2>Jump back in</h2><div className="phone-jump" onFocus={showFocused}>
      {pages.slice(0, 6).map((p) => <BasedJumpCard key={p.id} icon={p.tile} title={p.title} end={seen(p.at)} onClick={() => onOpenPage(p.id)} />)}
      {onStart ? <BasedJumpCard icon={<Icon name="edit" size={20} />} title="Start writing" onClick={onStart} /> : null}</div></section> : null}
    {answered.length ? <section data-testid="phone-answers"><h2>Answers</h2><div className="phone-group">{answered.map((a) =>
      <BasedPhoneRow key={a.id} lead={<Icon name="chat" size={20} />} title={questionOnly(a.card.input)} detail={plainLine(a.card.answer!)}
        end={seen(a.at)} onClick={() => openPhoneAsk(a.id)} />)}</div></section> : null}
    {running.length ? <section data-testid="phone-running"><h2>Running</h2><div className="phone-group">{running.slice(0, 3).map((it) =>
      <BasedPhoneRow key={it.key} lead={<StatusCircle state="running" size={24} />} title={questionOnly(it.title)} detail={agentName(it)} end={homeItemTime(it, now)} onClick={() => onItem(it)} />)}</div></section> : null}
    {today.length ? <section data-testid="phone-agenda"><h2>Today</h2><div className="phone-group">{today.slice(0, 4).map((it) =>
      <BasedPhoneRow key={it.key} title={it.title} end={when(it)} endTone={it.group === "overdue" ? "danger" : "muted"} onClick={() => onItem(it)}
        {...(it.kind === "event" ? { lead: <Icon name="calendar" size={22} /> } : it.canDone ? { onCheck: () => onDone(it) } : { lead: <StatusCircle state="open" size={24} /> })} />)}
      {today.length > 4 ? <BasedPhoneRow title={rest} testID="phone-all-agenda" onClick={onAgenda} /> : null}</div></section> : null}
    <section aria-label="Places"><h2>Places</h2><div className="phone-group">{PLACES.filter((p) => ai || !p.ai).map((p) =>
      <BasedPhoneRow key={p.label} lead={<Icon name={routeIcon(p.route)} size={20} />} title={p.label} onClick={() => onNavigate(p.route)} />)}</div></section>
    </>}
  </div>;
}
