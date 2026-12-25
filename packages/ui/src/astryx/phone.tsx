// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bausteine fürs Telefon (docs/design/elements.md, „Telefon“; Elijá, 24.12.2026: nah an Linear, gebaut um „kurze
// Anfragen, Ideen geben, Sachen approven, kurz was nachschauen“): Feld zum Fragen, Karte für eine Freigabe, Zeile,
// Karte für zuletzt Geöffnetes, Ring und laufende Aufnahme. Aussehen in elements.css, Farben der Konsole in apps/web/src/phone/console.css.
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { BasedButton } from "./button.js";

/** Fortschritt als Ring mit „2/4“ in der Mitte. */
export function BasedRing({ done, total }: { done: number; total: number }) {
  return <span className="based-ring" role="img" aria-label={`${done} of ${total} done`}
    style={{ "--part": `${total ? (done / total) * 100 : 0}%` } as CSSProperties}><span aria-hidden="true">{total ? `${done}/${total}` : ""}</span></span>;
}

export interface BasedPhoneRowProps {
  /** Statuskreis, Kachel oder Zeichen. */
  lead?: ReactNode;
  title: string;
  /** Zweite Zeile. */
  detail?: string | undefined;
  /** Rechts: Zustand oder Zeit. */
  end?: string | undefined;
  endTone?: "muted" | "needs" | "danger" | undefined;
  /** Links ein Kreis zum Abhaken statt `lead` (Aufgaben). */
  onCheck?: (() => void) | undefined;
  onClick: () => void;
  testID?: string;
}

/** Zeile fürs Telefon: ein Daumen hoch, Titel, darunter eine Angabe, rechts Zeit oder Stand. */
export function BasedPhoneRow({ lead, title, detail, end, endTone = "muted", onCheck, onClick, testID }: BasedPhoneRowProps) {
  const row = <button type="button" className="based-phone-row" onClick={onClick} {...(testID ? { "data-testid": testID } : {})}>
    {lead && !onCheck ? <span className="based-phone-row-lead" aria-hidden="true">{lead}</span> : null}
    <span className="based-phone-row-text"><span className="based-phone-row-title">{title}</span>{detail ? <span className="based-phone-row-detail">{detail}</span> : null}</span>
    {end ? <span className="based-phone-row-end" data-tone={endTone}>{end}</span> : null}
  </button>;
  return onCheck ? <div className="based-phone-check-row">
    <button type="button" role="checkbox" aria-checked="false" className="based-phone-check" aria-label={`Complete ${title}`} onClick={onCheck}><span /></button>
    {row}
  </div> : row;
}

/** Das Feld in der Konsole: sieht aus wie ein Eingabefeld, öffnet beim Antippen das Blatt mit der Tastatur. */
export function BasedAskField({ label, note, onClick, testID }: { label: string; /** Was vor dem Tippen zu wissen ist („No model yet“). */ note?: string | undefined; onClick: () => void; testID?: string }) {
  return <button type="button" className="based-ask" onClick={onClick} {...(testID ? { "data-testid": testID } : {})}>{label}{note ? <span className="based-ask-note">{note}</span> : null}</button>;
}

/** Zuletzt Geöffnetes als Karte (Vorbild Notion, „Jump back in“): Streifen oben, Zeichen auf der Kante, Name. */
export function BasedJumpCard({ title, icon, end, tone, ariaLabel, onClick, testID }: { title: string; ariaLabel?: string | undefined; /** Farbe der Karte (`desk-*`). */ tone?: string | undefined; icon: ReactNode; end?: string | undefined; onClick: () => void; testID?: string }) {
  return <button type="button" className="based-jump" onClick={onClick} {...(tone ? { "data-tone": tone } : {})} {...(ariaLabel ? { "aria-label": ariaLabel } : {})} {...(testID ? { "data-testid": testID } : {})}>
    <span className="based-jump-icon" aria-hidden="true">{icon}</span>
    <span className="based-jump-title">{title}</span>
    {end ? <span className="based-jump-end">{end}</span> : null}
  </button>;
}

export interface BasedReviewCardProps {
  /** Wer fragt; der erste Buchstabe steht in der Kachel. */
  who: string;
  /** Was geschehen soll, in Worten („wants to send an email“). */
  action: string;
  title: string;
  /** Das Wichtigste zum Entscheiden: Empfänger, Betreff, Zeit. */
  fields?: readonly { label: string; value: string }[];
  /** Anfang des Inhalts, höchstens drei Zeilen. */
  body?: string | undefined;
  /** Alles, was der Agent übergibt; klappt an Ort und Stelle auf. */
  details?: ReactNode;
  /** Deny und Allow. Fehlt sie, steht nur `open`. */
  onAnswer?: ((allow: boolean) => void) | undefined;
  /** Statt Deny und Allow ein Knopf („Answer“). */
  open?: { label: string; onClick: () => void } | undefined;
  busy?: boolean;
  /** Steht fest, was geschieht? Solange nicht, geht nur Deny. */
  checked?: boolean;
  error?: string | undefined;
  testID?: string;
}

/**
 * Freigabe am Telefon (Elijá, 24.12.2026: „sachen approven“): lesen und entscheiden an derselben Stelle. Wer was will,
 * Empfänger und Anfang des Textes stehen offen da; „Show all“ zeigt jede Angabe. Deny links, Allow rechts.
 */
export function BasedReviewCard({ who, action, title, fields = [], body, details, onAnswer, open, busy = false, checked = true, error, testID }: BasedReviewCardProps) {
  const [all, setAll] = useState(false);
  // Nach einer Antwort rückt die nächste Karte an dieselbe Stelle: ein zweiter, zu schneller Tipp darf sie nicht treffen.
  const [armed, setArmed] = useState(false);
  // Dasselbe, wenn die geprüften Angaben erst nachkommen: Erst lesen, dann erlauben.
  const [read, setRead] = useState(false);
  useEffect(() => { const t = setTimeout(() => setArmed(true), 500); return () => clearTimeout(t); }, []);
  useEffect(() => {
    if (!checked) return;
    const t = setTimeout(() => setRead(true), 500);
    return () => { clearTimeout(t); setRead(false); };
  }, [checked]);
  return <article className="based-review" data-arming={armed && (read || !checked) ? undefined : ""} aria-label={`${who} ${action}: ${title}`} {...(testID ? { "data-testid": testID } : {})}>
    <header className="based-review-head">
      <span className="based-review-mark" aria-hidden="true">{who.slice(0, 1).toUpperCase()}</span>
      <span className="based-review-who"><b>{who}</b> {action}</span>
    </header>
    <h3 className="based-review-title">{title}</h3>
    {all ? <div className="based-review-all">{details}</div> : <>
      {fields.length ? <dl className="based-review-fields">{fields.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl> : null}
      {body ? <p className="based-review-body">{body}</p> : null}
    </>}
    {details ? <button type="button" className="based-review-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : "Show all"}</button> : null}
    {error ? <p className="based-review-error" role="alert">{error}</p> : null}
    <footer className="based-review-actions">
      {onAnswer ? <>
        <BasedButton label="Deny" variant="secondary" disabled={busy || !armed} onClick={() => onAnswer(false)} />
        <BasedButton label="Allow" variant="primary" disabled={busy || !armed || !read} onClick={() => onAnswer(true)} />
      </> : open ? <BasedButton label={open.label} variant="primary" onClick={open.onClick} /> : null}
    </footer>
  </article>;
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
