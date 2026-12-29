// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useSyncExternalStore } from "react";
import { StatusCircle, type CircleState } from "@based/ui";
import { BasedButton } from "@based/ui/astryx";
import { connectIntent } from "../connections/intent.js";
import { sharedAccounts } from "../connections/shared.js";
import { mailStore, type MailState } from "../mail/store.js";
import { commandVisible } from "../shell/beta.js";
import { isGuest } from "../shell/guest.js";
import type { Route } from "../shell/router.js";
import { clock } from "./hooks.js";
import { calendarNotice } from "./overview.js";
import "./sourceStatus.css";

type Mail = Pick<MailState, "availability" | "offline" | "error" | "unread" | "serverStarting"> & {
  accounts: readonly Pick<MailState["accounts"][number], "state" | "syncedAt">[];
};
type Calendar = Omit<Parameters<typeof calendarNotice>[0], "calendars"> & {
  calendars: readonly { fetchedAt?: number; paused?: boolean; error?: string }[];
};
interface Props {
  cal: Calendar;
  accounts: Parameters<typeof calendarNotice>[1];
  showCalendar: boolean;
  now: number;
  onNavigate: (route: Route) => void;
}
interface Health { label: string; state: CircleState }

// An account with a more recent sync cannot vouch for the others. Never infer a
// completed sync from a successful sign-in, a cached list or the current time.
function connected(name: string, timestamps: (number | undefined)[], now: number): Health {
  let oldest = Infinity;
  for (const ms of timestamps) {
    if (!ms || !Number.isFinite(ms) || ms < 0 || ms > now) return { state: "open", label: name + " connected" };
    oldest = Math.min(oldest, ms);
  }
  const date = new Date(oldest);
  if (date.toDateString() === new Date(now).toDateString()) return { state: "done", label: name + " synced " + clock(oldest) };
  const stamp = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return { state: "open", label: name + " last sync " + stamp };
}

export function mailHealth(mail: Mail, now: number): Health {
  if (mail.offline) return { state: "failed", label: "Mail offline" };
  if (mail.serverStarting || mail.availability === "loading") return { state: "running", label: "Checking mail…" };
  if (mail.availability === "no-server") return { state: "open", label: "Mail needs a server" };
  if (mail.availability === "server-too-old") return { state: "failed", label: "Mail needs a server update" };
  if (mail.unread || mail.error) return { state: "failed", label: "Mail unavailable" };
  if (!mail.accounts.length) return { state: "open", label: "No mail account" };
  if (mail.accounts.some(a => a.state === "reconnect")) return { state: "failed", label: "Mail needs attention" };
  if (mail.accounts.some(a => a.state === "connecting")) return { state: "running", label: "Connecting mail…" };
  if (mail.accounts.some(a => a.state === "paused")) {
    return { state: "stopped", label: mail.accounts.every(a => a.state === "paused") ? "Mail paused" : "Some mail paused" };
  }
  return connected("Mail", mail.accounts.map(a => a.syncedAt), now);
}

export function calendarHealth(cal: Calendar, accounts: Props["accounts"], now: number, unreachable = false): Health {
  // The server can retain its previous list when it cannot read the shared subscriptions.
  if (unreachable) return { state: "failed", label: "Can’t check server calendars" };
  const label = calendarNotice(cal, accounts);
  if (label === "Calendar sync incomplete") return { state: "failed", label };
  if (label === "Loading calendars…") return { state: "running", label };
  if (label === "No calendar connected") return { state: "open", label };
  if (label) return { state: "stopped", label };
  if (cal.calendars.some(c => c.paused)) return { state: "stopped", label: "Some calendars paused" };
  // CalDAV exposes loading and errors but no timestamp covering all its accounts.
  if (accounts.accounts.length) return { state: "open", label: "Calendar connected" };
  return connected("Calendar", cal.calendars.map(c => c.fetchedAt), now);
}

/** Reuse the subscriptions already active on Home. */
export function SourceStatus(props: Props) {
  if (isGuest() || !commandVisible("connections")) return null;
  return <DailySources {...props} />;
}

function DailySources({ cal, accounts, showCalendar, now, onNavigate }: Props) {
  const store = mailStore();
  const mail = useSyncExternalStore(store.subscribe, store.getState);
  const shared = sharedAccounts();
  const unreachable = useSyncExternalStore(shared.subscribe, () => shared.getState().unreachable);
  const status = mailHealth(mail, now);
  const calendar = calendarHealth(cal, accounts, now, unreachable);
  const mailTarget = mail.availability === "no-server" ? (mail.localOff ? "Mail" : "Sync & server") : "Connections";
  const open = (part: "calendar" | "mail") => {
    if (part === "mail" && mail.availability === "no-server") {
      return onNavigate(mail.localOff ? { name: "mail" } : { name: "settings", page: "sync" });
    }
    connectIntent.set("part:" + part);
    onNavigate({ name: "connections" });
  };
  return <nav className="home-source-status" aria-label="Daily sources" data-testid="home-sources">
    {commandVisible("mail") && <BasedButton label={status.label} ariaLabel={status.label + ". Open " + mailTarget} variant="ghost" icon={<StatusCircle state={status.state} size={16} />}
      testID="home-source-mail" onClick={() => open("mail")} />}
    {commandVisible("calendar") && (showCalendar || calendar.state === "failed") &&
      <BasedButton label={calendar.label} ariaLabel={calendar.label + ". Open Connections"} variant="ghost" icon={<StatusCircle state={calendar.state} size={16} />}
        testID="home-source-calendar" onClick={() => open("calendar")} />}
  </nav>;
}
