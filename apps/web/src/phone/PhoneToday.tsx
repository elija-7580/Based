// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { homeItemTime, type HomeItem } from "@based/brain/home";
import { BasedButton } from "@based/ui/astryx";
import { DayLandscape, Icon } from "../icons.js";
import "./today.css";

// Use the actual list (including its date filter and local dismissals). An appointment
// already in progress is more useful than one that ended earlier today.
function nextStep(items: readonly HomeItem[], now: number) {
  return items.find(i => i.kind === "approval")
    ?? items.find(i => i.kind === "question" || i.kind === "stale")
    ?? items.find(i => i.kind === "event" && i.atMs <= now && (i.endMs ?? i.event?.endMs ?? 0) > now)
    ?? items.find(i => i.group === "overdue")
    ?? items.find(i => i.group === "today" && (i.kind === "due" || (i.kind === "event" && i.atMs > now)))
    ?? items.find(i => i.kind === "notification" && i.unseen)
    ?? items.find(i => i.kind === "running");
}

function caption(item: HomeItem, now: number) {
  switch (item.kind) {
    case "approval": return "Waiting for your approval";
    case "question": return "Based has a question";
    case "stale": return "A run needs your help";
    case "event": return item.atMs <= now ? "Happening now" : "Up next · " + homeItemTime(item, now);
    case "due": return item.group === "overdue" ? "Past due" : "Due today";
    case "running": return "In progress";
    default: return "New in your inbox";
  }
}

export function PhoneToday({ now, items, recent, onReview, onResume, onStart, writable }: {
  now: number; items: readonly HomeItem[]; recent?: string; writable: boolean;
  onReview: (item: HomeItem) => void; onResume: () => void; onStart: () => void;
}) {
  const item = nextStep(items, now);
  const label = item ? (item.kind === "approval" ? "Review request" : "View details") : (recent ? "Continue" : "Start writing");
  if (!item && !recent && !writable) return null;
  return <section className="phone-today" data-testid="phone-today" aria-labelledby="today-head">
    <DayLandscape hour={new Date(now).getHours()} />
    <span className="t-label">{item ? caption(item, now) : recent ? "Where you left off" : "A little space to write"}</span>
    <h2 className="t-heading" id="today-head">{item?.title ?? recent ?? "What’s on your mind?"}</h2>
    <BasedButton label={label}
      icon={<Icon name={item ? "forward" : "edit"} size={16} />} variant="primary"
      onClick={item ? () => onReview(item) : recent ? onResume : onStart} />
  </section>;
}
