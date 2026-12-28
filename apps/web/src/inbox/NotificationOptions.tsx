// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Worüber Based Bescheid sagt und wie sich dieses Gerät meldet: dieselben Bedienelemente im Eingang („Notification
// settings“) und in den Einstellungen (#prefs-notifications, seit 25.12.2026 eine eigene Seite).
import { useRef, useState, useSyncExternalStore } from "react";
import type { InboxCategory } from "@based/brain";
import { BasedCheck, BasedPicker } from "@based/ui/astryx";
import { appShellName, appShellPort, isTauri } from "../desktop.js";
import { MAIL_ALERT_OPTIONS, mailAlerts, type MailAlertMode } from "../mail/alerts.js";
import { featureVisible } from "../shell/beta.js";
import type { StoreClient } from "../worker/client.js";
import { desktopAlerts } from "./alerts.js";

const ABOUT: readonly { id: InboxCategory; label: string; description: string }[] = [
  { id: "approvals", label: "Approvals and questions", description: "An agent waits for your answer" },
  { id: "agents", label: "Agents", description: "A task finished or failed, or an agent pings you" },
  { id: "routines", label: "Routines", description: "A routine ran" },
  { id: "tasks", label: "Due tasks", description: "A row in a database is due today or overdue" },
  { id: "calendar", label: "Calendar", description: "An event starts within 15 minutes" },
  { id: "comments", label: "Comments", description: "Someone comments on a page you share" },
];

export function NotifyAbout({ client, muted, disabled = false }: { client: StoreClient; muted: readonly InboxCategory[]; disabled?: boolean }) {
  // Gespeichert wird die ganze Liste: Eine zweite Änderung baut auf der ersten auf, auch wenn die noch unterwegs ist.
  const [wish, setWish] = useState<readonly InboxCategory[]>(), [failed, setFailed] = useState(false);
  const latest = useRef<readonly InboxCategory[]>(undefined);
  const off = wish ?? muted;
  const toggle = (id: InboxCategory, on: boolean) => {
    const from = latest.current ?? muted, next = on ? from.filter((m) => m !== id) : [...from.filter((m) => m !== id), id];
    latest.current = next;
    setWish(next);
    setFailed(false);
    const settle = (ok: boolean) => { if (latest.current !== next) return; latest.current = undefined; setWish(undefined); setFailed(!ok); };
    void client.agents({ op: "inboxMute", categories: next }).then(() => settle(true), () => settle(false));
  };
  return <>
    {ABOUT.map((c) => <BasedCheck key={c.id} label={c.label} description={c.description} checked={!off.includes(c.id)} disabled={disabled} onChange={(v) => toggle(c.id, v)} />)}
    {failed ? <p role="alert" className="t-desc">Couldn’t save this. Try again.</p> : null}
  </>;
}

/** Warum es hier geht oder nicht, und wo man es freigibt. */
export function alertsHint(at: { supported: boolean; blocked: boolean; app: boolean; phone?: "iPhone" | "Android" }): string {
  if (at.phone && !at.supported) return `The ${at.phone} app can’t send notifications yet. The Mac app can.`;
  if (at.phone && at.blocked) return "Blocked. Allow notifications for Based in the Settings app, then come back.";
  if (!at.supported) return "This browser can’t show notifications. Open Based in the Mac app or in another browser.";
  if (at.blocked) return at.app ? "Blocked. Allow Based in System Settings → Notifications, then reopen this page."
    : "Blocked by your browser. Allow notifications for this site in the browser’s site settings, then reload.";
  return "While Based is in the background. Your system asks once for permission.";
}

export function NotifyDevice() {
  const alerts = useSyncExternalStore(desktopAlerts.subscribe, desktopAlerts.get);
  const mail = useSyncExternalStore(mailAlerts.subscribe, mailAlerts.get);
  const supported = desktopAlerts.supported(), blocked = desktopAlerts.blocked(), phone = !!appShellPort();
  return <>
    <BasedCheck label={phone ? "Notifications" : "Desktop notifications"} description={alertsHint({ supported, blocked, app: isTauri(), ...(phone ? { phone: appShellName() } : {}) })} checked={alerts && supported && !blocked} disabled={!supported || blocked} onChange={(v) => void desktopAlerts.set(v)} />
    {featureVisible("mail") && (supported && !blocked || !phone) ? <div className="row"><span className="grow t-desc">Also sets the unread number on the app icon</span><BasedPicker label="Mail" options={MAIL_ALERT_OPTIONS} value={mail} onChange={(id) => mailAlerts.set(id as MailAlertMode)} testID="mail-alerts" /></div> : null}
  </>;
}
