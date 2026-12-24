// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bausteine für den Start am Telefon (docs/design/elements.md, „Telefon: Start“; Elija, 22.12.2026: „ähnlich wie
// Notion, aber sehr an die Startseite vom Desktop angelehnt“, Aufgaben wie Things). Karte für zuletzt Geöffnetes,
// zweizeilige Zeile mit Zeichen links und Angabe rechts, Ring für den Fortschritt eines Projekts.
// Aussehen in elements.css (.based-jump, .based-phone-row, .based-ring), nur Tokens.
import type { CSSProperties, ReactNode } from "react";
import { Glyph, RIGHT } from "./mediaIcons.js";

/** Fortschritt als Ring mit „2/4“ in der Mitte. */
export function BasedRing({ done, total }: { done: number; total: number }) {
  return <span className="based-ring" role="img" aria-label={`${done} of ${total} done`}
    style={{ "--part": `${total ? (done / total) * 100 : 0}%` } as CSSProperties}><span aria-hidden="true">{total ? `${done}/${total}` : ""}</span></span>;
}

/** Karte in einer waagrechten Reihe: Kachel oben, Name, darunter eine Angabe. */
export function BasedJumpCard({ title, meta, tile, onClick, testID }: { title: string; meta?: string; tile: ReactNode; onClick: () => void; testID?: string }) {
  return <button type="button" className="based-jump" aria-label={`Open ${title}`} onClick={onClick}
    onFocus={(e) => e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })} {...(testID ? { "data-testid": testID } : {})}>
    <span className="based-jump-tile" aria-hidden="true">{tile}</span>
    <span className="based-jump-title">{title}</span>
    {meta ? <span className="based-jump-meta t-meta">{meta}</span> : null}
  </button>;
}

export interface BasedPhoneRowProps {
  /** Ring, Kästchen oder Icon. */
  lead?: ReactNode;
  title: string;
  /** Zweite Zeile in `description`. */
  detail?: string | undefined;
  /** Rechts: Zustand oder Zeit. */
  end?: string | undefined;
  endTone?: "muted" | "accent" | "danger" | "needs" | undefined;
  /** Pfeil rechts: die Zeile führt weiter (wie in iOS-Listen). */
  chevron?: boolean;
  onClick: () => void;
  testID?: string;
}

/** Zeile fürs Telefon: mindestens ein Daumen hoch, Titel und darunter eine Angabe. */
export function BasedPhoneRow({ lead, title, detail, end, endTone = "muted", chevron, onClick, testID }: BasedPhoneRowProps) {
  return <button type="button" className="based-phone-row" onClick={onClick} {...(testID ? { "data-testid": testID } : {})}>
    {lead ? <span className="based-phone-row-lead" aria-hidden="true">{lead}</span> : null}
    <span className="based-phone-row-text"><span className="based-phone-row-title">{title}</span>{detail ? <span className="t-desc">{detail}</span> : null}</span>
    {end ? <span className="based-phone-row-end" data-tone={endTone}>{end}</span> : null}
    {chevron ? <span className="based-phone-row-go" aria-hidden="true"><Glyph d={RIGHT} size={16} /></span> : null}
  </button>;
}

/**
 * Laufende Aufnahme am Telefon (Elija, 24.12.2026: „das Recording blockt alles“): eine dunkle Kapsel über der Leiste
 * statt eines Dialogs. Roter Punkt, ein Wort für den Stand, die Zeit und genau eine Aktion; der Rest der App bleibt
 * bedienbar. Die Zeit tickt stumm, nur das Wort ist die Live-Region.
 */
export function BasedRecordingBar({ label, time, tone = "live", action, testID }: {
  label: string; time?: string | undefined; tone?: "live" | "quiet" | "failed"; action?: ReactNode; testID?: string;
}) {
  return <section className="based-recording" aria-label="Voice note" data-tone={tone} {...(testID ? { "data-testid": testID } : {})}>
    <span className="based-recording-dot" aria-hidden="true" />
    <span className="based-recording-label" role="status">{label}</span>
    {time ? <strong className="based-recording-time" aria-hidden="true">{time}</strong> : null}
    {action}
  </section>;
}
