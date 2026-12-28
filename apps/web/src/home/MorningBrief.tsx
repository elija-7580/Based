// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Startseite „Good morning“ (Elija 11.12.2026): die Woche auf einen Blick – ein Satz mit dem, was aus den eigenen
// Datenbanken ansteht (überfällig, heute, die nächsten Tage), und die kleine Grafik „fällig je Tag“ für sieben Tage.
// Die Zeilen selbst stehen seit dem Umbau zur einen Liste links (HomeList). Kommt ohne Modell aus: gerechnet wird
// in @based/brain/home (brief.ts). Ohne fällige Zeilen entfällt der Abschnitt.
import { briefChartLabel, briefLabel, type MorningBrief as Brief } from "@based/brain/home";

export function MorningBrief({ brief, cutDays, chart = true }: { brief: Brief; /** Tage, von denen nur die ersten geladen sind (`HomeListInput.cutDays`). */ cutDays: readonly number[]; /** Aus, wenn die Agenda links dieselbe Woche schon zeigt. */ chart?: boolean }) {
  if (brief.empty) return null;
  const today = brief.days[0]!.startMs;
  const parts = [
    brief.overdue.length ? briefLabel("overdue", brief.overdue.length, cutDays.some((at) => at < today)) : undefined,
    brief.today.length ? briefLabel("today", brief.today.length, cutDays.includes(today)) : undefined,
    brief.upcoming.length ? briefLabel("upcoming", brief.upcoming.length, cutDays.some((at) => at > today)) : undefined,
  ].filter(Boolean);
  return (
    <section className="home-brief" aria-label="What is due" data-testid="home-brief">
      <div className="home-brief-text">
        <span className="t-label">This week</span>
        <span className="t-desc" data-testid="brief-summary">{parts.join(" · ")}</span>
      </div>
      {chart ? <div className="home-brief-week" role="img" aria-label={briefChartLabel(brief)} data-testid="brief-week">
        {brief.days.map((d) => (
          <span key={d.startMs} className="home-brief-day" data-today={d.today ? "" : undefined} data-empty={d.count ? undefined : ""} title={`${d.today ? "Today" : d.label}: ${d.count} due`}>
            <span className="home-brief-track"><span className="home-brief-bar" style={{ height: `${Math.round((d.count / brief.peak) * 100)}%` }} /></span>
            <span className="t-meta">{d.label}</span>
          </span>
        ))}
      </div> : null}
    </section>
  );
}
