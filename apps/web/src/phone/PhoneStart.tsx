// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Start am Telefon (Elija, 22.12.2026): eigen, „ähnlich wie Notion, aber sehr an die Startseite vom Desktop
// angelehnt“. Zuletzt Geöffnetes als Karten, die Projekte mit Ring und nächstem Schritt, darunter was heute ansteht.
import { useMemo, type ReactNode } from "react";
import type { AgentSnapshot } from "@based/brain";
import { homeItemTime, type HomeItem } from "@based/brain/home";
import { BasedButton, BasedJumpCard, BasedPhoneRow, BasedRing } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { ago } from "../home/WorkStage.js";
import { projectMap, type MapProject } from "../home/mapSteps.js";
import type { Route } from "../shell/router.js";
import "./today.css";

const STATUS: Record<MapProject["status"], string> = { needs: "Needs you", running: "Working", queued: "Queued", ready: "On track", paused: "Paused", done: "Done" };
const TONE: Partial<Record<MapProject["status"], "needs" | "accent">> = { needs: "needs", running: "accent" };
const ORDER: Partial<Record<MapProject["status"], number>> = { needs: 0, running: 1 };
const PROJECTS = 3, TODAY = 4;
const ICON: Partial<Record<HomeItem["kind"], string>> = { event: "calendar", due: "check", approval: "lock", question: "chat", running: "agent", finished: "agent", notification: "inbox" };

export interface StartPage { id: string; title: string; kind: string; tile: ReactNode; at?: number }

/** Der Schritt, der ein Projekt gerade ausmacht: was auf dich wartet, sonst was läuft, sonst das Letzte. */
function nextStep(p: MapProject) {
  return p.steps.find((s) => s.state === "needs") ?? p.steps.find((s) => s.state === "running") ?? p.steps.find((s) => s.state === "queued") ?? p.steps.at(-1);
}

export function PhoneStart({ pages, snap, items, now, onOpenPage, onNavigate, onItem, onAgenda, onStart }: {
  pages: readonly StartPage[]; snap: AgentSnapshot | undefined; items: readonly HomeItem[]; now: number;
  onOpenPage: (id: string) => void; onNavigate: (r: Route) => void; onItem: (item: HomeItem) => void; onAgenda: () => void; onStart?: (() => void) | undefined;
}) {
  const minute = Math.floor(now / 60_000);
  const projects = useMemo(() => snap ? projectMap(snap, now).filter((p) => p.id || p.total)
    .map((p, i) => ({ p, i })).sort((a, b) => (ORDER[a.p.status] ?? 2) - (ORDER[b.p.status] ?? 2) || a.i - b.i).map((x) => x.p) : [], [snap, minute]);
  // Was gerade zählt, steht als Karte ganz oben statt als Satz unter der Begrüßung (Elija, 22.12., 15:50: „nicht so integrated“).
  const nowRows = [...items.filter((it) => it.group === "needs").slice(0, 2), ...items.filter((it) => it.group === "running").slice(0, 2)];
  const today = items.filter((it) => it.group === "overdue" || it.group === "today").slice(0, TODAY);
  const lead = (it: HomeItem) => <span className="phone-lead" data-tone={it.group === "needs" ? "needs" : it.group === "running" ? "accent" : undefined}>
    <Icon name={(ICON[it.kind] ?? "check") as never} size={20} /></span>;
  return <div className="phone-home" data-testid="phone-today">
    {nowRows.length ? <section className="phone-start" aria-label="Right now" data-testid="phone-now">
      <div className="phone-rows">
        {nowRows.map((it) => <BasedPhoneRow key={it.key} lead={lead(it)} title={it.title} chevron
          detail={it.group === "needs" ? "Needs you" + (it.context ? " · " + it.context : "") : "Working · " + homeItemTime(it, now)}
          onClick={() => onItem(it)} />)}
      </div>
    </section> : null}
    {pages.length ? <section className="phone-start" aria-labelledby="start-jump" data-testid="home-recent">
      <h2 id="start-jump" className="t-meta">Jump back in</h2>
      <div className="phone-jump">
        {pages.map((p) => <BasedJumpCard key={p.id} title={p.title} tile={p.tile} onClick={() => onOpenPage(p.id)}
          meta={p.kind === "database" ? "Database" : p.at ? ago(p.at, now) === "now" ? "Just now" : ago(p.at, now) + " ago" : "Page"} />)}
      </div>
    </section> : null}
    {onStart ? <section className="phone-start" aria-label="Get started">
      <div className="phone-rows">
        <BasedPhoneRow lead={<span className="phone-lead"><Icon name="edit" size={20} /></span>} title="Start writing" detail="Create your first page" chevron onClick={onStart} />
      </div>
    </section> : null}
    {projects.length ? <section className="phone-start" aria-labelledby="start-projects" data-testid="phone-projects">
      <header><h2 id="start-projects" className="t-meta">Projects</h2>
        <BasedButton label="All" ariaLabel="All projects" variant="ghost" onClick={() => onNavigate({ name: "team", tab: "projects" })} /></header>
      <div className="phone-rows">
        {projects.slice(0, PROJECTS).map((p) => {
          const step = nextStep(p);
          return <BasedPhoneRow key={p.id || "none"} lead={<BasedRing done={p.done} total={p.total} />} title={p.name || "No project"}
            detail={step ? step.title : p.goal} end={STATUS[p.status]} endTone={TONE[p.status]} chevron
            onClick={() => onNavigate(p.id ? { name: "project", id: p.id } : { name: "team", tab: "runs" })} />;
        })}
      </div>
    </section> : null}
    {today.length ? <section className="phone-start" aria-labelledby="start-today" data-testid="phone-agenda">
      <header><h2 id="start-today" className="t-meta">Today</h2>
        <BasedButton label="All" ariaLabel="Open the agenda" variant="ghost" onClick={onAgenda} /></header>
      <div className="phone-rows">
        {today.map((it) => <BasedPhoneRow key={it.key} lead={lead(it)} title={it.title} detail={it.context}
          end={homeItemTime(it, now)} endTone={it.group === "overdue" ? "danger" : "muted"}
          onClick={() => onItem(it)} />)}
      </div>
    </section> : null}
  </div>;
}
