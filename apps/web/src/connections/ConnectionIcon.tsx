// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Logo einer Verbindung oder eines Angebots. Die Menüs „Apple“ und „Google“, die hier standen, gibt es nicht mehr
// (Abnahme K2, 22.12.2026): sie boten dieselben Verbindungen ein zweites Mal an. Die Anbieter stehen jetzt als Gruppen
// im Marktplatz (./providers.ts).

import { Icon, type IconName } from "../icons.js";
import { CLOUD, GOOGLE_G, logoFor } from "./logoMarks.js";

/**
 * `offer`: Kennung eines Angebots oder eines Anbieters (`google`, `icloud`). Nur feste Kennungen eingebauter Angebote
 * (./logoMarks.ts, dort auch Herkunft und Regeln der Zeichen); nie ein Zeichen aus einem Namen raten, den ein Nutzer vergab.
 */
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
