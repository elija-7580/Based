// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Startseite „Good morning“ (Elija 11.12.2026): eine Zeile mit dem, was aus den eigenen Datenbanken ansteht –
// überfällig, heute, die nächsten Tage (je eine Auswahl, die die Zeilen auflistet und öffnet) – und rechts eine
// kleine Grafik „fällig je Tag“ für sieben Tage. Kommt ohne Modell aus: gerechnet wird in @based/brain/home (brief.ts).
// Ohne fällige Zeilen entfällt die Zeile ganz, damit ein frischer Workspace seinen Leerzustand behält.
import { briefChartLabel, briefLabel, type DueItem, type MorningBrief as Brief } from "@based/brain/home";
import { BasedMenu, type BasedMenuItem } from "@based/ui/astryx";
import { clock } from "./hooks.js";

/** So viele Zeilen listet eine Auswahl höchstens (das Menü rollt ab zehn). */
const LIST_MAX = 20;

const day = (ms: number, weekday: boolean) => new Date(ms).toLocaleDateString("en-GB", { ...(weekday ? { weekday: "short" as const } : {}), day: "numeric", month: "short" });

function rows(items: readonly DueItem[], kind: "overdue" | "today" | "upcoming", onOpen: (id: string) => void): BasedMenuItem[] {
  return items.slice(0, LIST_MAX).map((it) => {
    const at = kind === "today" ? (it.allDay ? "" : clock(it.dueMs)) : day(it.dueMs, kind === "upcoming");
    return { label: it.title, description: at ? `${it.databaseTitle} · ${at}` : it.databaseTitle, onSelect: () => onOpen(it.rowID) };
  });
}

export function MorningBrief({ brief, capped, onOpenPage }: { brief: Brief; capped: boolean; onOpenPage: (id: string) => void }) {
  if (brief.empty) return null;
  return (
    <section className="home-brief" aria-label="What is due" data-testid="home-brief">
      <div className="home-brief-lists">
        {brief.overdue.length ? (
          <span className="home-brief-overdue" data-testid="brief-overdue"><BasedMenu label={briefLabel("overdue", brief.overdue.length, capped)} items={rows(brief.overdue, "overdue", onOpenPage)} /></span>
        ) : null}
        {brief.today.length ? (
          <span data-testid="brief-today"><BasedMenu label={briefLabel("today", brief.today.length)} items={rows(brief.today, "today", onOpenPage)} /></span>
        ) : null}
        {brief.upcoming.length ? (
          <span data-testid="brief-upcoming"><BasedMenu label={briefLabel("upcoming", brief.upcoming.length, capped)} variant="ghost" items={rows(brief.upcoming, "upcoming", onOpenPage)} /></span>
        ) : null}
      </div>
      <div className="home-brief-week" role="img" aria-label={briefChartLabel(brief)} data-testid="brief-week">
        {brief.days.map((d) => (
          <span key={d.startMs} className="home-brief-day" data-today={d.today ? "" : undefined} data-empty={d.count ? undefined : ""} title={`${d.today ? "Today" : d.label}: ${d.count} due`}>
            <span className="home-brief-track"><span className="home-brief-bar" style={{ height: `${Math.round((d.count / brief.peak) * 100)}%` }} /></span>
            <span className="t-meta">{d.label}</span>
          </span>
        ))}
      </div>
    </section>
  );
}
