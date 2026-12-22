// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { IconView } from "@based/editor";
import { BasedMenu, type BasedMenuItem } from "@based/ui/astryx";
import { AI_OPTION } from "../shell/ai.js";
import { AddMailConnection } from "../mail/AddMailConnection.js";
import { Icon, type IconName } from "../icons.js";
import type { Route } from "../shell/router.js";
import { googleServices } from "./googleWorkspace.js";
import type { ConnectionAction, ConnectionItem, ConnectionOffer } from "./sources.js";

// Only local icons and exact built-in identifiers. Never infer a brand from a user's connection name.
const logos: Record<string, string> = {
  "account:icloud": "apple", "calendar:icloud": "apple", "contacts:icloud": "apple",
  "mail:google": "google", "calendar:google": "google", "contacts:google": "google", "tool:google-drive": "google-drive",
  "tool:google-workspace": "google", "tool:google-docs": "google", "tool:google-sheets": "google", "tool:google-slides": "google",
  "tool:google-gmail": "google", "tool:google-calendar": "google", "tool:google-tasks": "google",
  "tool:github": "github", "github:issues": "github", "tool:notion": "notion", "tool:slack": "slack", "tool:figma": "figma",
  "tool:stripe": "stripe", "tool:dropbox": "dropbox", "model:openai": "open-ai", "model:chatgpt": "open-ai",
};

export function ConnectionIcon({ offer, fallback }: { offer: string | undefined; fallback: IconName }) {
  const logo = offer && logos[offer];
  if (!logo) return <Icon name={fallback} />;
  return <span className="conn-logo" aria-hidden="true">
    <IconView icon={`phosphor:${logo}-logo:gray`} fallback={<Icon name={fallback} />} />
  </span>;
}

/** Keep the individual tools discoverable by search, category and deep links. */
export function workspaceOffer(offers: ConnectionOffer[]): ConnectionOffer | undefined {
  const drive = offers.find(o => o.id === "tool:google-drive");
  return drive && { ...drive, id: "tool:google-workspace", name: "Google Workspace",
    purpose: "Choose Drive, Docs, Sheets, Slides, Gmail, Calendar or Tasks together.",
    how: "1 sign-in for the selection" };
}

export function providerCatalog(offers: ConnectionOffer[]): ConnectionOffer[] {
  const bundle = workspaceOffer(offers);
  if (!bundle) return offers;
  return offers.flatMap(offer => offer.id === "tool:google-drive" ? [bundle]
    : googleServices.some(s => "tool:" + s.id === offer.id) ? [] : [offer]);
}

export function ProviderMenus({ offers, connections, ai, onAdd, onAction, navigate }: {
  offers: ConnectionOffer[];
  connections: ConnectionItem[];
  ai: boolean;
  onAdd(offer: ConnectionOffer): void;
  onAction(item: ConnectionItem, action: ConnectionAction): void;
  navigate(route: Route): void;
}) {
  const item = (id: string, label: string, description: string): BasedMenuItem[] => {
    const offer = offers.find(o => o.id === id);
    if (!offer) return [];
    const action: ConnectionOffer = id === "mail" ? { ...offer, name: "Gmail", Form: p => <AddMailConnection google {...p} /> } : offer;
    return [{ label, description, onSelect: () => onAdd(action) }];
  };
  const contactActions = (prefix: string) => connections.flatMap(c => {
    const action = c.actions.find(a => a.id === prefix + "enable" || a.id === prefix + "pause");
    return action ? [{ label: action.id === prefix + "enable" ? "Enable contact sync" : "Pause contact sync",
      description: c.account + " · No sign-in", onSelect: () => onAction(c, action) }] : [];
  });
  const shared = contactActions("contacts-");
  const googleContacts = contactActions("contacts-google-");
  const apple = [
    ...item("account:icloud", shared.length ? "Add another iCloud account" : "iCloud account", "1 app password · Mail and calendars"),
    ...shared,
    { label: "iCloud Drive", description: "No sign-in · Allow Mac folders", onSelect: () => navigate({ name: "settings", page: "sync" }) },
    {},
    ...(!shared.length ? item("contacts:icloud", "Contacts only", "Alternative · 1 app password without Mail") : []),
    ...item("calendar:icloud", "Calendar subscription", "No sign-in · Read-only link"),
  ];
  const workspace = workspaceOffer(offers);
  const active = new Set(connections.filter(c => c.state === "connected" && googleServices.some(g => "tool:" + g.id === c.offerID)).map(c => c.offerID));
  const google = [
    ...(!AI_OPTION || !workspace ? [] : ai ? [{ label: "Google Workspace",
      description: "1 sign-in · " + (active.size ? active.size + " of " + googleServices.length + " tools ready" : "Choose up to " + googleServices.length + " tools for chat"),
      onSelect: () => onAdd(workspace) }]
      : [{ label: "Google Workspace", description: "Enable AI to connect chat tools", onSelect: () => navigate({ name: "settings", page: "agents" }) }]),
    { label: "Drive folder access", description: "No new sign-in · Set agent permissions", onSelect: () => navigate({ name: "drive" }) },
    {},
    ...item("mail", "Gmail in Based Mail", "1 sign-in · Mail and optional Contacts"),
    ...googleContacts,
    ...item("contacts:google", "Contacts only", "Alternative · 1 sign-in without Gmail"),
    ...item("calendar:google", "Calendar subscription", "No sign-in · Read-only link"),
  ];
  return <section className="conn-provider-menus" aria-label="Sign-ins per account">
    <div className="conn-provider">
      <div className="conn-provider-head">
        <span><BasedMenu label="Apple services" title={<><ConnectionIcon offer="account:icloud" fallback="mail" />Apple</>} items={apple} /></span>
        <strong>1 app password</strong>
      </div>
      <span className="t-desc">Mail and calendars share one login. Contacts and Mac folders need permission only.</span>
    </div>
    <div className="conn-provider">
      <div className="conn-provider-head">
        <span><BasedMenu label="Google services" title={<><ConnectionIcon offer="contacts:google" fallback="mail" />Google</>} items={google} /></span>
        <strong>{AI_OPTION && workspace ? "1–2 sign-ins" : "1 sign-in"}</strong>
      </div>
      <span className="t-desc">Gmail and Contacts can share a sign-in.{AI_OPTION && workspace && ai ? " Add chat tools during Gmail setup on updated servers. Drive signs in separately." : ""}</span>
    </div>
  </section>;
}
