// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einstellungen → Notifications: worüber Based Bescheid sagt, wie sich dieses Gerät meldet, und die Wege dorthin, wo
// der Rest eingestellt wird.
import { NotifyAbout, NotifyDevice } from "../../inbox/NotificationOptions.js";
import { Group, LinkRows } from "./parts.js";
import type { SettingsSectionProps } from "./registry.js";

export function NotifyAboutSection({ client, state }: SettingsSectionProps) {
  return <Group><NotifyAbout client={client} muted={state.agents?.inboxPrefs?.muted ?? []} disabled={!state.agents || state.status.state === "readonly"} /></Group>;
}

export function NotifyDeviceSection() {
  return <Group><NotifyDevice /></Group>;
}

export function NotifyMoreSection({ navigate }: SettingsSectionProps) {
  return <LinkRows label="Related settings" links={[
    { id: "inbox", label: "Open Inbox", hint: "Everything Based has told you so far.", icon: "inbox", onOpen: () => navigate({ name: "notifications" }) },
    { id: "agent-work", label: "What agents may do alone", hint: "Decides how often an approval reaches you.", icon: "agent", onOpen: () => navigate({ name: "settings", page: "agent-work" }) },
  ]} />;
}
