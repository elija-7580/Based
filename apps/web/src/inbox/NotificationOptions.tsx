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
import { Row } from "../screens/settings/parts.js";
import { featureVisible } from "../shell/beta.js";
import type { StoreClient } from "../worker/client.js";
import { desktopAlerts } from "./alerts.js";

const ABOUT: readonly { id: InboxCategory; label: string; hint?: string }[] = [
  { id: "approvals", label: "Approvals and questions" },
  { id: "agents", label: "Agents", hint: "When a task finishes or fails" },
  { id: "routines", label: "Routines" },
  { id: "tasks", label: "Due tasks" },
  { id: "calendar", label: "Calendar", hint: "15 minutes before an event" },
  { id: "comments", label: "Comments", hint: "On pages you share" },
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
    {ABOUT.map((c) => <BasedCheck key={c.id} label={c.label} {...(c.hint ? { description: c.hint } : {})} checked={!off.includes(c.id)} disabled={disabled} onChange={(v) => toggle(c.id, v)} />)}
    {failed ? <p role="alert" className="t-desc">Couldn’t save this. Try again.</p> : null}
  </>;
}

/** Warum es hier nicht geht, und wo man es freigibt; geht es, steht nichts da. */
export function alertsHint(at: { supported: boolean; blocked: boolean; app: boolean; phone?: "iPhone" | "Android" }): string | undefined {
  if (at.phone && !at.supported) return `The ${at.phone} app can’t send notifications yet. The Mac app can.`;
  if (at.phone && at.blocked) return "Blocked. Allow notifications for Based in the Settings app, then come back.";
  if (!at.supported) return "This browser can’t show notifications. Open Based in the Mac app or in another browser.";
  if (at.blocked) return at.app ? "Blocked. Allow Based in System Settings → Notifications, then reopen this page."
    : "Blocked by your browser. Allow notifications for this site in the browser’s site settings, then reload.";
  return undefined;
}

export function NotifyDevice() {
  const alerts = useSyncExternalStore(desktopAlerts.subscribe, desktopAlerts.get);
  const mail = useSyncExternalStore(mailAlerts.subscribe, mailAlerts.get);
  const supported = desktopAlerts.supported(), blocked = desktopAlerts.blocked(), phone = !!appShellPort();
  const hint = alertsHint({ supported, blocked, app: isTauri(), ...(phone ? { phone: appShellName() } : {}) });
  return <>
    <BasedCheck label={phone ? "Notifications" : "Desktop notifications"} {...(hint ? { description: hint } : {})} checked={alerts && supported && !blocked} disabled={!supported || blocked} onChange={(v) => void desktopAlerts.set(v)} />
    {featureVisible("mail") && (supported && !blocked || !phone) ? <Row label="Mail" hint="Also sets the number on the app icon."><BasedPicker label="Mail" brief options={MAIL_ALERT_OPTIONS} value={mail} onChange={(id) => mailAlerts.set(id as MailAlertMode)} testID="mail-alerts" /></Row> : null}
  </>;
}
