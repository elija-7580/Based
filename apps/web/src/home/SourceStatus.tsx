// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useSyncExternalStore } from "react";
import { StatusCircle } from "@based/ui";
import { BasedButton } from "@based/ui/astryx";
import { dayText } from "@based/brain/home";
import { connectIntent } from "../connections/intent.js";
import { sharedAccounts } from "../connections/shared.js";
import { mailStore, type MailState } from "../mail/store.js";
import { commandVisible } from "../shell/beta.js";
import { isGuest } from "../shell/guest.js";
import type { Route } from "../shell/router.js";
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
  now: number;
  onNavigate: (route: Route) => void;
}
/** `quiet`: no fault. It only explains a day without entries. */
interface Trouble { label: string; action?: string; quiet?: boolean }

const DAY = 86_400_000;
// An account with a more recent sync cannot vouch for the others. Never infer a
// completed sync from a successful sign-in, a cached list or the current time.
function stale(name: string, timestamps: (number | undefined)[], now: number): Trouble | undefined {
  const known = timestamps.filter((ms): ms is number => !!ms && Number.isFinite(ms) && ms > 0 && ms <= now);
  const oldest = Math.min(...known);
  if (!known.length || now - oldest < DAY) return undefined;
  const date = dayText(oldest, "dayYear");
  return { label: name + " last synced " + date, action: "Check connection" };
}

/** A working, missing or paused mailbox says nothing here. */
export function mailTrouble(mail: Mail, now: number): Trouble | undefined {
  const check = "Check connection";
  if (mail.offline) return { label: "Mail offline", action: check };
  if (mail.serverStarting || mail.availability === "loading" || mail.availability === "no-server") return undefined;
  if (mail.availability === "server-too-old") return { label: "Mail needs a server update", action: check };
  if (mail.unread || mail.error) return { label: "Mail unavailable", action: check };
  if (mail.accounts.some(a => a.state === "reconnect")) return { label: "Mail disconnected", action: "Reconnect" };
  return stale("Mail", mail.accounts.filter(a => a.state === "connected").map(a => a.syncedAt), now);
}

/** Free, loading, not connected, paused and failed stay distinct (#707). `undefined`: an empty day is a free day. */
export function calendarTrouble(cal: Calendar, accounts: Props["accounts"], now: number, unreachable = false): Trouble | undefined {
  // The server can retain its previous list when it cannot read the shared subscriptions.
  if (unreachable) return { label: "Can’t check server calendars", action: "Check connection" };
  const label = calendarNotice(cal, accounts);
  if (label === "Calendar sync incomplete") return { label, action: "Check connection" };
  if (label === "Loading calendars…") return { label, quiet: true };
  if (label) return { label, action: label === "No calendar connected" ? "Connect calendar" : "Open connections", quiet: true };
  return stale("Calendar", cal.calendars.filter(c => !c.paused).map(c => c.fetchedAt), now);
}

const go = (part: "calendar" | "mail", onNavigate: Props["onNavigate"]) => {
  connectIntent.set("part:" + part);
  onNavigate({ name: "connections" });
};
const canConnect = () => !isGuest() && commandVisible("connections");

/** Only a fault, with the button that fixes it. Reuses the subscription already active on Home. */
export function MailStatus({ now, onNavigate }: Pick<Props, "now" | "onNavigate">) {
  return canConnect() && commandVisible("mail") ? <MailFault now={now} onNavigate={onNavigate} /> : null;
}

function MailFault({ now, onNavigate }: Pick<Props, "now" | "onNavigate">) {
  const store = mailStore();
  const fault = mailTrouble(useSyncExternalStore(store.subscribe, store.getState), now);
  return fault ? <Fault part="mail" fault={fault} onNavigate={onNavigate} /> : null;
}

/** Below the week: a fault always, everything else only when the day has nothing to show. */
export function CalendarStatus({ cal, accounts, now, onNavigate, empty }: Props & { empty: boolean }) {
  const shared = sharedAccounts();
  const unreachable = useSyncExternalStore(shared.subscribe, () => !isGuest() && shared.getState().unreachable);
  const fault = calendarTrouble(cal, accounts, now, unreachable);
  if (fault && (empty || !fault.quiet)) return <Fault part="calendar" fault={fault} onNavigate={onNavigate} />;
  return empty ? <p className="t-desc home-source" data-testid="home-free">Nothing scheduled</p> : null;
}

function Fault({ part, fault, onNavigate }: { part: "mail" | "calendar"; fault: Trouble; onNavigate: Props["onNavigate"] }) {
  return <div className="home-source" data-testid={"home-source-" + part} data-quiet={fault.quiet ? "" : undefined}>
    {!fault.quiet && <StatusCircle state="failed" size={16} />}
    <span className="t-desc" role="status">{fault.label}</span>
    {fault.action && canConnect() && <BasedButton label={fault.action} ariaLabel={fault.label + ". " + fault.action}
      variant={fault.quiet ? "ghost" : "secondary"} onClick={() => go(part, onNavigate)} />}
  </div>;
}
