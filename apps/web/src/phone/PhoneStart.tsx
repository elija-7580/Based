// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Start am Telefon (Elijá, 24.12.2026: „eher in den richtung linear … aber sehr an das angelehnt, was die iphone app sein
// soll: kurze anfragen, ideen geben, sachen approven, kurz was nachschauen“). Fragen und Ideen stehen in der Konsole
// unten (PhoneBar). Hier steht der Reihe nach: was auf eine Entscheidung wartet, Antworten auf kurze Fragen, was läuft,
// Heute, und zum Nachschauen die Orte und das zuletzt Geöffnete. Leeres entfällt.
import { useMemo, type ReactNode } from "react";
import { toMs, type AgentSnapshot } from "@based/brain";
import { homeItemTime, taskCard, type HomeItem } from "@based/brain/home";
import { StatusCircle } from "@based/ui";
import { BasedIconButton, BasedMenu, BasedPhoneRow, BasedPlace, type BasedMenuItem } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { useDismissed } from "../home/hooks.js";
import { ago } from "../home/WorkStage.js";
import { routeIcon } from "../components/TabBar.js";
import type { Route } from "../shell/router.js";
import { openPhoneAsk, questionOnly } from "./phoneEvents.js";
import { PHONE_CREATE } from "./phoneNew.js";
import "./console.css";

export interface StartPage { id: string; title: string; kind: string; tile: ReactNode; at?: number | undefined }

export interface PhoneStartProps {
  pages: readonly StartPage[]; snap: AgentSnapshot | undefined; items: readonly HomeItem[]; now: number; ai: boolean;
  /** Karten der Freigaben (PhoneApprovals). */
  approvals: ReactNode;
  onOpenPage: (id: string) => void; onNavigate: (r: Route) => void; onItem: (item: HomeItem) => void; onDone: (item: HomeItem) => void;
  onAgenda: () => void; onStart?: (() => void) | undefined; onCustomize: () => void;
}

const DAY = 86_400_000;
const PLACES: readonly { label: string; route: Route; ai?: boolean }[] = [
  { label: "Calendar", route: { name: "calendar" } }, { label: "Mail", route: { name: "mail" } },
  { label: "Library", route: { name: "library" } }, { label: "Agents", route: { name: "team" }, ai: true },
];

/** Antworten des letzten Tages auf Fragen, die man selbst gestellt hat. */
export function answers(snap: AgentSnapshot | undefined, now: number, dismissed: ReadonlySet<string>) {
  if (!snap) return [];
  return snap.tasks.map((t) => ({ t, id: t.id, at: toMs(t.data.createdAt) })).filter((x) => now - x.at < DAY && !dismissed.has(x.id))
    .sort((a, b) => b.at - a.at)
    .map(({ t, ...x }) => ({ ...x, card: taskCard(t, snap.runs) }))
    .filter((x) => x.card.phase === "answered" && !!x.card.answer).slice(0, 3);
}

const plain = (markdown: string) => markdown.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();

export function PhoneStart({ pages, snap, items, now, ai, approvals, onOpenPage, onNavigate, onItem, onDone, onAgenda, onStart, onCustomize }: PhoneStartProps) {
  const minute = Math.floor(now / 60_000);
  const dismissed = useDismissed();
  const answered = useMemo(() => answers(snap, now, dismissed), [snap, minute, dismissed]);
  const running = items.filter((it) => it.group === "running");
  const today = items.filter((it) => it.group === "overdue" || it.group === "today");
  const agentName = (it: HomeItem) => snap?.agents?.find((a) => a.id === snap.runs.find((r) => r.id === it.runID)?.data.agentID)?.name ?? "Based";
  const when = (it: HomeItem) => { const t = homeItemTime(it, now); return /^today$/i.test(t) ? undefined : t; };
  const seen = (at?: number) => at ? ago(at, now).replace(/^now$/, "Now") : undefined;
  const menu: BasedMenuItem[] = [
    { label: "Agenda", description: "The week with every task and event", onSelect: onAgenda },
    { label: "Customize Home…", onSelect: onCustomize },
    { label: "Settings", onSelect: () => onNavigate({ name: "settings" }) },
  ];
  return <div className="phone-home" data-testid="phone-today">
    <header className="phone-home-head">
      <h1>{new Date(now).toLocaleDateString("en-GB", { weekday: "long" })}<small>{new Date(now).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}</small></h1>
      <div className="phone-home-tools">
        <BasedIconButton label="Create" testID="phone-head-create" icon={<Icon name="plus" size={24} />}
          onClick={() => window.dispatchEvent(new CustomEvent(PHONE_CREATE, { detail: document.querySelector("[data-testid=phone-head-create]") }))} />
        <BasedMenu label="More" icon={<Icon name="more" size={22} />} variant="ghost" align="end" items={menu} />
      </div>
    </header>
    {approvals}
    {answered.length ? <section data-testid="phone-answers"><h2>Answers</h2>{answered.map((a) =>
      <BasedPhoneRow key={a.id} lead={<span className="phone-tile" data-tone="answer"><Icon name="chat" size={20} /></span>} title={questionOnly(a.card.input)} detail={plain(a.card.answer!)}
        end={seen(a.at)} onClick={() => openPhoneAsk(a.id)} />)}</section> : null}
    {running.length ? <section data-testid="phone-running"><h2>Running</h2>{running.slice(0, 3).map((it) =>
      <BasedPhoneRow key={it.key} lead={<StatusCircle state="running" size={24} />} title={questionOnly(it.title)} detail={agentName(it)} end={homeItemTime(it, now)} onClick={() => onItem(it)} />)}</section> : null}
    {today.length ? <section data-testid="phone-agenda"><h2>Today</h2>{today.slice(0, 4).map((it) =>
      <BasedPhoneRow key={it.key} title={it.title} end={when(it)} endTone={it.group === "overdue" ? "danger" : "muted"} onClick={() => onItem(it)}
        {...(it.kind === "event" ? { lead: <Icon name="calendar" size={22} /> } : it.canDone ? { onCheck: () => onDone(it) } : { lead: <StatusCircle state="open" size={24} /> })} />)}
      {today.length > 4 ? <BasedPhoneRow title={`${today.length - 4} more today`} testID="phone-all-agenda" onClick={onAgenda} /> : null}</section> : null}
    <section data-testid="home-recent"><h2>Look up</h2>
      <nav className="phone-places" aria-label="Places">{PLACES.filter((p) => ai || !p.ai).map((p) =>
        <BasedPlace key={p.label} label={p.label} icon={<Icon name={routeIcon(p.route)} size={22} />} onClick={() => onNavigate(p.route)} />)}</nav>
      {pages.slice(0, 5).map((p) => <BasedPhoneRow key={p.id} lead={<span className="phone-tile">{p.tile}</span>} title={p.title} end={seen(p.at)} onClick={() => onOpenPage(p.id)} />)}
      {onStart ? <BasedPhoneRow lead={<span className="phone-tile"><Icon name="edit" size={20} /></span>} title="Start writing" onClick={onStart} /> : null}
    </section>
  </div>;
}
