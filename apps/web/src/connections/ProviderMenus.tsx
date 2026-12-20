// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { IconView } from "@based/editor";
import { BasedMenu, type BasedMenuItem } from "@based/ui/astryx";
import { AI_OPTION } from "../shell/ai.js";
import { AddMailConnection } from "../mail/AddMailConnection.js";
import { Icon, type IconName } from "../icons.js";
import type { Route } from "../shell/router.js";
import type { ConnectionOffer } from "./sources.js";

// Only local icons and exact built-in identifiers. Never infer a brand from a user's connection name.
const logos: Record<string, string> = {
  "account:icloud": "apple", "calendar:icloud": "apple", "contacts:icloud": "apple",
  "mail:google": "google", "calendar:google": "google", "contacts:google": "google", "tool:google-drive": "google-drive",
  "tool:google-docs": "google", "tool:google-sheets": "google", "tool:google-slides": "google",
  "tool:google-gmail": "google", "tool:google-calendar": "google", "tool:google-tasks": "google",
  "tool:github": "github", "tool:notion": "notion", "tool:slack": "slack", "tool:figma": "figma",
  "tool:stripe": "stripe", "tool:dropbox": "dropbox", "model:openai": "open-ai", "model:chatgpt": "open-ai",
};

export function ConnectionIcon({ offer, fallback }: { offer: string | undefined; fallback: IconName }) {
  const logo = offer && logos[offer];
  if (!logo) return <Icon name={fallback} />;
  return <span className="conn-logo" aria-hidden="true">
    <IconView icon={`phosphor:${logo}-logo:gray`} fallback={<Icon name={fallback} />} />
  </span>;
}

export function ProviderMenus({ offers, ai, onAdd, navigate }: {
  offers: ConnectionOffer[];
  ai: boolean;
  onAdd(offer: ConnectionOffer): void;
  navigate(route: Route): void;
}) {
  const item = (id: string, label: string, description: string): BasedMenuItem[] => {
    const offer = offers.find(o => o.id === id);
    if (!offer) return [];
    const action: ConnectionOffer = id === "tool:google-drive" ? { ...offer, name: "Google Workspace" }
      : id === "mail" ? { ...offer, name: "Gmail", Form: p => <AddMailConnection google {...p} /> }
      : offer;
    return [{ label, description, onSelect: () => onAdd(action) }];
  };
  const apple = [
    ...item("account:icloud", "iCloud account", "Mail, calendars and optional contact sync"),
    { label: "iCloud Drive", description: "Choose shared Mac folders in Sync & server", onSelect: () => navigate({ name: "settings", page: "sync" }) },
    {},
    ...item("contacts:icloud", "Contacts only", "Connect an address book without mail"),
    ...item("calendar:icloud", "Calendar subscription", "Read-only link"),
  ];
  const google = [
    ...(!AI_OPTION ? [] : ai ? item("tool:google-drive", "Google Workspace", "Choose Drive, Gmail, Calendar and more for chat")
      : [{ label: "Google Workspace", description: "Enable AI to connect tools for chat", onSelect: () => navigate({ name: "settings", page: "agents" }) }]),
    { label: "Drive access", description: "Manage folders and agent permissions", onSelect: () => navigate({ name: "drive" }) },
    {},
    ...item("mail", "Gmail in Based Mail", "Full mailbox access on your server"),
    ...item("contacts:google", "Google Contacts", "Separate permission to sync with People"),
    ...item("calendar:google", "Calendar subscription", "Read-only link"),
  ];
  return <div className="conn-provider-menus" role="group" aria-label="Connect by provider">
    <span><BasedMenu label="Apple services" title={<><ConnectionIcon offer="account:icloud" fallback="mail" />Apple</>} items={apple} /></span>
    <span><BasedMenu label="Google services" title={<><ConnectionIcon offer="contacts:google" fallback="mail" />Google</>} items={google} /></span>
  </div>;
}
