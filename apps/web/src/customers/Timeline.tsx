// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verlauf einer Person oder Firma (Etappe 5, 12.12.2026): was im Workspace steht (Calls, Deals, Beziehungen, Kontakt)
// und was die Gesprächsschicht aus Mail und Kalender holt, in einer Liste, neueste zuerst, mit Kanal je Zeile.
import { parseObjectLink } from "@based/core";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "../icons.js";
import type { Route } from "../shell/router.js";
import type { TimelineEvent } from "../worker/customers.js";
import { conversationsWith, type Conversation } from "./conversations.js";
import { dateLabel, fullDate, relativeTime } from "./model.js";
import { RowLink } from "./parts.js";

const EVENT_ICON: Record<TimelineEvent["kind"], IconName> = { call: "phone", deal: "board", relation: "teamspace", contact: "chat", added: "plus" };
const CHANNEL_ICON: Record<string, IconName> = { mail: "mail", calendar: "calendar" };
const CHANNEL_LABEL: Record<string, string> = { mail: "Mail", calendar: "Calendar" };

export interface TimelineRow {
  key: string;
  atMs: number;
  icon: IconName;
  title: string;
  detail?: string | undefined;
  to?: Route | undefined;
}

const eventRoute = (e: TimelineEvent): Route | undefined =>
  e.target?.kind === "call" ? { name: "call", id: e.target.id } : e.target?.kind === "page" ? { name: "page", id: e.target.id } : e.target?.kind === "customer" ? { name: "customer", id: e.target.id } : undefined;

function talkRoute(c: Conversation): Route | undefined {
  if (c.channel === "calendar") return { name: "calendar" };
  const ref = c.link ? parseObjectLink(c.link) : undefined;
  return ref?.type === "mail" ? { name: "mail", thread: ref.id } : undefined;
}

/** Workspace-Ereignisse und Gespräche zu einer Liste; Termine in der Zukunft gehören nicht in den Verlauf. */
export function timelineRows(events: readonly TimelineEvent[], talks: readonly Conversation[], now: number): TimelineRow[] {
  // Das Datum des letzten Kontakts kommt oft von genau der Mail, die darunter steht: dann ist „In contact“ dieselbe Zeile noch einmal.
  const said = (e: TimelineEvent) => e.kind === "contact" && talks.some((c) => c.channel === "mail" && Math.abs(c.atMs - e.atMs) < 60_000);
  const rows: TimelineRow[] = events.filter((e) => !said(e)).map((e, i) => ({ key: `e${i}`, atMs: e.atMs, icon: EVENT_ICON[e.kind], title: e.title, detail: [e.who, e.detail].filter(Boolean).join(" · ") || undefined, to: eventRoute(e) }));
  talks.forEach((c, i) => {
    if (c.atMs > now) return; // nicht `upcoming`: das galt beim Laden, inzwischen kann der Termin gewesen sein (E8-024)
    rows.push({ key: `c${i}`, atMs: c.atMs, icon: CHANNEL_ICON[c.channel] ?? "chat", title: c.title, detail: [CHANNEL_LABEL[c.channel] ?? c.channel, c.detail].filter(Boolean).join(" · "), to: talkRoute(c) });
  });
  return rows.sort((a, b) => b.atMs - a.atMs);
}

/**
 * „Last contacted …“ im Kopf eines Records. Der Server vermerkt nur Mails, die nach dem Anlegen der Person kommen; bei einer
 * neu angelegten stand „Not contacted yet“ über einem Verlauf voller Mails. Ohne Datum wird deshalb einmal nachgesehen.
 */
export function LastContact({ lastMs, company, emails, now }: { lastMs: number | undefined; company: boolean; emails: readonly string[]; now: number }) {
  const [seen, setSeen] = useState<{ key: string; atMs: number | undefined; gap: boolean }>();
  const key = emails.join(",");
  const unknown = lastMs === undefined && key !== "";
  useEffect(() => {
    if (!unknown) return;
    let live = true;
    void conversationsWith({ emails: key.split(","), names: [] }).then((r) => { if (live) setSeen({ key, atMs: r.items.find((c) => c.atMs <= Date.now())?.atMs, gap: r.failed.length + r.partial.length > 0 }); });
    return () => { live = false; };
  }, [key, unknown]);
  const found = seen?.key === key ? seen : undefined;
  const at = lastMs ?? found?.atMs;
  // „Nie“ steht erst da, wenn alle Quellen geantwortet haben (E8-023)
  if (at === undefined && unknown && !found) return "Checking last contact…";
  if (at === undefined && found?.gap) return "Last contact unknown: mail or calendar could not be reached";
  if (at === undefined) return company ? "No interaction yet" : "Not contacted yet";
  return <span title={fullDate(at)}>{company ? "Last interacted" : "Last contacted"} {relativeTime(at, now).replace(/^Just now$/, "just now").replace(/^Yesterday$/, "yesterday")}</span>;
}

export function Timeline({ events, emails, name, now, onNavigate }: { events: readonly TimelineEvent[] | undefined; emails: readonly string[]; name: string; now: number; onNavigate: (r: Route) => void }) {
  const [loaded, setLoaded] = useState<{ of: string; items: Conversation[]; failed: string[]; partial: string[] }>();
  const key = emails.join(",");
  // Was zu den Adressen von eben gehört, gilt für die neuen nicht (E8-021)
  const of = key + "\n" + name;
  const talks = loaded?.of === of ? loaded : undefined;
  useEffect(() => {
    let live = true;
    void conversationsWith({ emails: [...emails], names: name ? [name] : [] }).then((r) => { if (live) setLoaded({ of, ...r }); });
    return () => { live = false; };
    // `key` steht für die Adressen (neues Array bei jedem Render)
  }, [of]);
  if (!events) return <p className="t-desc" aria-busy="true">Loading…</p>;
  // Nicht `now`: das rückt nur jede Minute vor, eine eben verschickte Mail stünde so lange noch in der Zukunft.
  const rows = timelineRows(events, talks?.items ?? [], Math.max(now, Date.now()));
  return (
    <>
      <ul className="group" data-testid="customer-timeline-list">
        {rows.map((r) => {
          const body = (
            <>
              <span className="tile"><Icon name={r.icon} /></span>
              <span className="grow cust-text">
                <strong>{r.title}</strong>
                {r.detail ? <span className="t-desc">{r.detail}</span> : null}
              </span>
              <time className="t-meta cust-col-time" dateTime={new Date(r.atMs).toISOString()} title={fullDate(r.atMs)}>{dateLabel(r.atMs, now)}</time>
            </>
          );
          return <li key={r.key}>{r.to ? <RowLink to={r.to} onNavigate={onNavigate} label={r.title}>{body}</RowLink> : <span className="row cust-static">{body}</span>}</li>;
        })}
      </ul>
      <p className="t-desc">
        Calls, deals, relationships, logged contact, mail and calendar, newest first. Nothing is copied: mail and events are looked up by email address when you open this.
        {talks === undefined ? " Looking up mail and calendar…" : [talks.failed.length ? ` ${talks.failed.join(" and ")} could not be reached.` : "", talks.partial.length ? ` ${talks.partial.join(" and ")} answered only in part, so entries may be missing.` : ""].join("")}
      </p>
    </>
  );
}
