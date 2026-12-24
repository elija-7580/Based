// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Start am Telefon. Zweite Fassung (Elija, 24.12.2026: Desktop-Vorschau „voll aufgeräumt“, Telefon „prinzipiell“
// nicht): eine Fläche wie am Rechner, Zeilen statt Karten, die Entscheidung steht selbst da (Deny links, Allow
// rechts), der Kreis zeigt den Stand. Ein Kopf mit Datum, Suche und Plus; kein Umschalter, keine Kacheln.
import { useMemo, type ReactNode } from "react";
import type { AgentSnapshot } from "@based/brain";
import { homeItemTime, type HomeItem } from "@based/brain/home";
import { ProgressCircle, StatusCircle } from "@based/ui";
import { BasedButton, BasedIconButton, BasedPhoneRow } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { ago } from "../home/WorkStage.js";
import { projectMap, type MapProject } from "../home/mapSteps.js";
import type { Route } from "../shell/router.js";
import "./today.css";

/** Suche und Anlegen gehören der Hülle; der Kopf einer Wurzelseite ruft sie über diese Ereignisse. */
export const PHONE_SEARCH = "based:phone-search";
export const PHONE_CREATE = "based:phone-create";

const STATUS: Record<MapProject["status"], string> = { needs: "Needs you", running: "Working", queued: "Queued", ready: "On track", paused: "Paused", done: "Done" };
const ORDER: Partial<Record<MapProject["status"], number>> = { needs: 0, running: 1 };
const NEEDS = 2, RECENT = 4, TODAY = 3, PROJECTS = 3;

export interface StartPage { id: string; title: string; kind: string; tile: ReactNode; at?: number }

/** Der Schritt, der ein Projekt gerade ausmacht: was auf dich wartet, sonst was läuft, sonst das Letzte. */
function nextStep(p: MapProject) {
  return p.steps.find((s) => s.state === "needs") ?? p.steps.find((s) => s.state === "running") ?? p.steps.find((s) => s.state === "queued") ?? p.steps.at(-1);
}

const slot = (node: ReactNode) => <span className="phone-slot">{node}</span>;

export function PhoneStart({ date, pages, snap, items, now, onOpenPage, onNavigate, onItem, onDecide, onAgenda, onStart, onCustomize }: {
  date: string; pages: readonly StartPage[]; snap: AgentSnapshot | undefined; items: readonly HomeItem[]; now: number;
  onOpenPage: (id: string) => void; onNavigate: (r: Route) => void; onItem: (item: HomeItem) => void;
  /** Freigabe direkt in der Zeile; fehlt sie, führt die Zeile zur Frage. */
  onDecide?: ((item: HomeItem, allow: boolean) => void) | undefined;
  onAgenda: () => void; onStart?: (() => void) | undefined; onCustomize: () => void;
}) {
  const minute = Math.floor(now / 60_000);
  const projects = useMemo(() => snap ? projectMap(snap, now).filter((p) => p.id)
    .map((p, i) => ({ p, i })).sort((a, b) => (ORDER[a.p.status] ?? 2) - (ORDER[b.p.status] ?? 2) || a.i - b.i).map((x) => x.p) : [], [snap, minute]);
  const needs = items.filter((it) => it.group === "needs");
  const running = items.filter((it) => it.group === "running").slice(0, 2);
  const today = items.filter((it) => it.group === "overdue" || it.group === "today");
  // Kurz genug für eine Zeile neben Suche und Plus: „Thursday 24 Dec“.
  const short = useMemo(() => new Date(now).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" }).replace(",", ""), [minute]);
  const fire = (name: string) => window.dispatchEvent(new CustomEvent(name));
  return <div className="phone-home" data-testid="phone-today">
    <header className="phone-head">
      <h1 aria-label={"Home, " + date}>{short}</h1>
      <BasedIconButton label="Search" testID="phone-head-search" icon={<Icon name="search" size={22} />} onClick={() => fire(PHONE_SEARCH)} />
      <BasedIconButton label="Create" testID="phone-head-create" icon={<Icon name="plus" size={24} />} onClick={() => window.dispatchEvent(new CustomEvent(PHONE_CREATE, { detail: document.querySelector('[data-testid="phone-head-create"]') }))} />
    </header>
    {needs.length || running.length ? <section className="phone-start" aria-labelledby="start-needs" data-testid="phone-now">
      <h2 id="start-needs">{needs.length ? "Needs you" : "Working"}</h2>
      <div className="phone-rows">
        {needs.slice(0, NEEDS).map((it) => <div className="phone-decision" key={it.key}>
          <BasedPhoneRow lead={slot(<StatusCircle state="needs" size={22} />)} title={it.title} detail={it.context} onClick={() => onItem(it)} />
          <div className="phone-decide">
            {it.kind === "approval" && onDecide ? <>
              <BasedButton label="Deny" variant="secondary" onClick={() => onDecide(it, false)} />
              <BasedButton label="Allow" variant="primary" onClick={() => onDecide(it, true)} />
            </> : <BasedButton label={it.kind === "question" ? "Answer" : "Review"} variant="secondary" onClick={() => onItem(it)} />}
          </div>
        </div>)}
        {needs.length > NEEDS ? <BasedPhoneRow lead={slot(null)} title={`${needs.length - NEEDS} more`} chevron onClick={() => onNavigate({ name: "notifications" })} /> : null}
        {running.map((it) => <BasedPhoneRow key={it.key} lead={slot(<StatusCircle state="running" size={22} />)} title={it.title}
          detail={"Working · " + homeItemTime(it, now)} onClick={() => onItem(it)} />)}
      </div>
    </section> : null}
    {pages.length ? <section className="phone-start" aria-labelledby="start-jump" data-testid="home-recent">
      <h2 id="start-jump">Recent</h2>
      <div className="phone-rows" data-compact="">
        {pages.slice(0, RECENT).map((p) => <BasedPhoneRow key={p.id} lead={slot(p.tile)} title={p.title} onClick={() => onOpenPage(p.id)}
          end={p.kind === "database" ? "Database" : p.at ? ago(p.at, now) === "now" ? "Just now" : ago(p.at, now) : undefined} />)}
      </div>
    </section> : null}
    {onStart ? <section className="phone-start" aria-label="Get started">
      <div className="phone-rows" data-compact="">
        <BasedPhoneRow lead={slot(<Icon name="edit" size={22} />)} title="Start writing" end="First page" onClick={onStart} />
      </div>
    </section> : null}
    {today.length ? <section className="phone-start" aria-labelledby="start-today" data-testid="phone-agenda">
      <h2 id="start-today">Today</h2>
      <div className="phone-rows" data-compact="">
        {today.slice(0, TODAY).map((it) => <BasedPhoneRow key={it.key} title={it.title} onClick={() => onItem(it)}
          lead={slot(it.kind === "event" ? <Icon name="calendar" size={22} /> : <StatusCircle state="open" size={22} />)}
          end={homeItemTime(it, now)} endTone={it.group === "overdue" ? "danger" : "muted"} />)}
        <BasedPhoneRow lead={slot(null)} title="All agenda" end={today.length > TODAY ? String(today.length) : undefined} chevron testID="phone-all-agenda" onClick={onAgenda} />
      </div>
    </section> : null}
    {projects.length ? <section className="phone-start" aria-labelledby="start-projects" data-testid="phone-projects">
      <h2 id="start-projects">Projects</h2>
      <div className="phone-rows">
        {projects.slice(0, PROJECTS).map((p) => {
          const step = nextStep(p);
          return <BasedPhoneRow key={p.id || "none"} lead={slot(<ProgressCircle part={p.total ? p.done / p.total : 0} size={22} />)} title={p.name || "No project"}
            detail={step ? step.title : p.goal} end={p.status === "needs" || p.status === "running" ? STATUS[p.status] : undefined}
            endTone={p.status === "needs" ? "needs" : "muted"}
            onClick={() => onNavigate(p.id ? { name: "project", id: p.id } : { name: "team", tab: "runs" })} />;
        })}
        <BasedPhoneRow lead={slot(null)} title="All projects" chevron onClick={() => onNavigate({ name: "team", tab: "projects" })} />
      </div>
    </section> : null}
    <section className="phone-start" aria-label="This page">
      <div className="phone-rows" data-compact="" data-quiet="">
        <BasedPhoneRow lead={slot(<Icon name="more" size={22} />)} title="Customize overview" testID="customize-overview" onClick={onCustomize} />
      </div>
    </section>
  </div>;
}
