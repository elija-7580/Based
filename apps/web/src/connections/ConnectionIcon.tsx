// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Logo einer Verbindung oder eines Angebots. Die Menüs „Apple“ und „Google“, die hier standen, gibt es nicht mehr
// (Abnahme K2, 22.12.2026): sie boten dieselben Verbindungen ein zweites Mal an. Die Anbieter stehen jetzt als Gruppen
// im Marktplatz (./providers.ts).

import type { ReactNode } from "react";
import { Icon, type IconName } from "../icons.js";
import { CLOUD, GOOGLE_G, logoFor, MARKS, modelMark } from "./logoMarks.js";

/**
 * `offer`: Kennung eines Angebots oder eines Anbieters (`google`, `icloud`). Nur feste Kennungen eingebauter Angebote
 * (./logoMarks.ts, dort auch Herkunft und Regeln der Zeichen); nie ein Zeichen aus einem Namen raten, den ein Nutzer vergab.
 */
export function ConnectionIcon({ offer, fallback }: { offer: string | undefined; fallback: IconName }) {
  const logo = logoFor(offer);
  if (!logo) return <Icon name={fallback} />;
  if (logo.kind === "letter") return <span className="conn-logo conn-letter" aria-hidden="true">{logo.letter}</span>;
  return <span className="conn-logo" aria-hidden="true">
    {logo.kind === "google" ? <svg viewBox="0 0 48 48" data-logo="google">{GOOGLE_G.map((g) => <path key={g.color} d={g.d} fill={g.color} />)}</svg>
      : logo.kind === "colors" ? <svg viewBox={logo.mark.viewBox} data-service={logo.id}>{logo.mark.shapes.map((x) => <path key={x.d} d={x.d} fill={x.color ?? "currentColor"} />)}</svg>
      : logo.kind === "cloud" ? <svg viewBox="0 0 24 24" data-logo="cloud" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d={CLOUD} /></svg>
      : <svg viewBox="0 0 24 24" data-logo={Object.keys(MARKS).find((id) => MARKS[id] === logo.mark)}><path d={logo.mark.d} fill={logo.mark.color ?? "currentColor"} fillRule={logo.mark.evenodd ? "evenodd" : undefined} /></svg>}
  </span>;
}

/**
 * Logo des KI-Anbieters neben einem Modell, einer Laufzeit oder einer KI-App (`modelMark` in ./logoMarks.ts); ohne
 * bekanntes Zeichen steht `fallback` da. Schmückt nur: der Name steht immer daneben. Ein nacktes `<svg>`, damit es
 * überall sitzt, wo sonst ein `Icon` steht.
 */
export function ModelLogo({ model, size = 16, fallback = null }: { model: string | undefined; size?: number; fallback?: ReactNode }) {
  const id = modelMark(model), mark = id ? MARKS[id] : undefined;
  if (!mark) return fallback;
  return <svg className="model-logo" data-logo={id} aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"><path d={mark.d} fill={mark.color ?? "var(--ink)"} fillRule={mark.evenodd ? "evenodd" : undefined} /></svg>;
}

/** Modellname im laufenden Text mit Logo davor. */
export function ModelName({ model, children }: { model: string; children?: ReactNode }) {
  return <span className="model-name"><ModelLogo model={model} />{children ?? model}</span>;
}
