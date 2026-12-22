// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Logo einer Verbindung oder eines Angebots. Die Menüs „Apple“ und „Google“, die hier standen, gibt es nicht mehr
// (Abnahme K2, 22.12.2026): sie boten dieselben Verbindungen ein zweites Mal an. Die Anbieter stehen jetzt als Gruppen
// im Marktplatz (./providers.ts).

import { IconView } from "@based/editor";
import { Icon, type IconName } from "../icons.js";

// Only local icons and exact built-in identifiers. Never infer a brand from a user's connection name.
const logos: Record<string, string> = {
  "account:icloud": "apple", "calendar:icloud": "apple", "contacts:icloud": "apple", icloud: "apple",
  "mail:google": "google", "caldav:google": "google", "calendar:google": "google", "contacts:google": "google", "tool:google-drive": "google-drive", google: "google",
  "tool:google-workspace": "google", "tool:google-docs": "google", "tool:google-sheets": "google", "tool:google-slides": "google",
  "tool:google-gmail": "google", "tool:google-calendar": "google", "tool:google-tasks": "google",
  "tool:github": "github", "github:issues": "github", "tool:notion": "notion", "tool:slack": "slack", "tool:figma": "figma",
  "tool:stripe": "stripe", "tool:dropbox": "dropbox", "model:openai": "open-ai", "model:chatgpt": "open-ai",
};

/** `offer`: Kennung eines Angebots oder eines Anbieters (`google`, `icloud`). */
export function ConnectionIcon({ offer, fallback }: { offer: string | undefined; fallback: IconName }) {
  const logo = offer && logos[offer];
  if (!logo) return <Icon name={fallback} />;
  return <span className="conn-logo" aria-hidden="true">
    <IconView icon={`phosphor:${logo}-logo:gray`} fallback={<Icon name={fallback} />} />
  </span>;
}
