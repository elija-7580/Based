// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useState } from "react";
import { BasedButton, type BasedMenuItem } from "@based/ui/astryx";
import { AI_OPTION } from "../shell/ai.js";
import { AddMailConnection } from "../mail/AddMailConnection.js";
import { Icon, type IconName } from "../icons.js";
import type { Route } from "../shell/router.js";
import { googleServices } from "./googleWorkspace.js";
import { CLOUD, GOOGLE_G, logoFor } from "./logoMarks.js";
import type { ConnectionAction, ConnectionItem, ConnectionOffer } from "./sources.js";

// Only local marks and exact built-in identifiers (./logoMarks.ts). Never infer a brand from a user's connection name.
export function ConnectionIcon({ offer, fallback }: { offer: string | undefined; fallback: IconName }) {
  const logo = logoFor(offer);
  if (!logo) return <Icon name={fallback} />;
  if (logo.kind === "letter") return <span className="conn-logo conn-letter" aria-hidden="true">{logo.letter}</span>;
  return <span className="conn-logo" aria-hidden="true">
    {logo.kind === "google" ? <svg viewBox="0 0 48 48">{GOOGLE_G.map((g) => <path key={g.color} d={g.d} fill={g.color} />)}</svg>
      : logo.kind === "cloud" ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d={CLOUD} /></svg>
      : <svg viewBox="0 0 24 24"><path d={logo.mark.d} fill={logo.mark.color ?? "currentColor"} /></svg>}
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

/** What the Google and iCloud cards already offer: not listed a second time below them (search still finds each). */
const IN_ACCOUNT_CARDS = new Set(["account:icloud", "contacts:icloud", "calendar:icloud", "contacts:google", "calendar:google", "tool:google-workspace"]);
export function withoutAccountCards(offers: ConnectionOffer[]): ConnectionOffer[] {
  return offers.filter(o => !IN_ACCOUNT_CARDS.has(o.id));
}

export function ProviderMenus({ offers, connections, ai, onAdd, onAction, navigate }: {
  offers: ConnectionOffer[];
  connections: ConnectionItem[];
  ai: boolean;
  onAdd(offer: ConnectionOffer): void;
  onAction(item: ConnectionItem, action: ConnectionAction): void;
  navigate(route: Route): void;
}) {
  const [open, setOpen] = useState<"google" | "icloud">();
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
  // Elijá, 22.12.2026 („popups reduzieren … eher so einzelne Felder“): die Auswahl klappt in der Karte auf, kein Menü.
  const card = (id: "google" | "icloud", name: string, label: string, text: string, how: string, items: BasedMenuItem[]) => {
    const on = open === id;
    return <li className="conn-card" aria-label={name} data-open={on || undefined} data-testid={"connection-account-" + id}
      onClick={(e) => { if (!on && !(e.target as Element).closest("button")) setOpen(id); }}>
      <span className="conn-card-head"><span className="tile"><ConnectionIcon offer={id} fallback="mail" /></span><strong>{name}</strong>
        <BasedButton label={on ? "Close" : "Connect"} ariaLabel={on ? `Close ${name}` : label} variant={on ? "ghost" : "secondary"} onClick={() => setOpen(on ? undefined : id)} /></span>
      <span className="t-desc">{text}</span>
      {on ? <ul className="conn-choices" aria-label={label}>
        {items.filter((i) => i.label).map((i) => <li key={String(i.label)} className="conn-choice">
          <span className="conn-text"><strong>{i.label}</strong>{i.description ? <span className="t-desc">{i.description}</span> : null}</span>
          <BasedButton label="Choose" ariaLabel={String(i.label)} onClick={() => { setOpen(undefined); i.onSelect?.(); }} />
        </li>)}
      </ul> : <span className="t-meta conn-how">{how}</span>}
    </li>;
  };
  return <>
    {card("google", "Google", "Google services", `Gmail, Contacts, Calendar${AI_OPTION && workspace ? " and Workspace tools" : ""}.`, "Sign in with Google", google)}
    {card("icloud", "iCloud", "Apple services", "Mail, calendars and contacts.", "1 app password", apple)}
  </>;
}
