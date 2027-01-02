// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Arbeit im Überblick (docs/design/elements.md, „Arbeit im Überblick“): Zeile im Projektbaum, Balken auf der
// Zeitachse, Punkt im Verlauf einer Anfrage und die eingebettete Karte. Der Zustand steht in Form und Farbe des
// Zeichens und immer auch als Wort.
import type { CSSProperties, ReactNode } from "react";
import { StatusCircle } from "../StatusCircle.js";

export type BasedStepState = "done" | "running" | "needs" | "queued" | "failed";
export const STEP_LABEL: Record<BasedStepState, string> = { done: "Done", running: "Working", needs: "Needs you", queued: "Next", failed: "Stopped" };

/** Zeichen eines Schritts: der Kreis, der sich füllt (StatusCircle). */
export const BasedStepMark = ({ state, size }: { state: BasedStepState; size?: number }) =>
  <span className="based-step-mark" data-state={state} aria-hidden="true"><StatusCircle state={state === "queued" ? "open" : state} {...(size ? { size } : {})} /></span>;

const TONES = ["sky", "mint", "peach", "lilac", "sun"] as const;
/** Farbe eines Agenten, aus seinem Namen: am Rechner und am iPhone (NativeChat) dieselbe. */
export const faceTone = (name: string) => TONES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % TONES.length]!;

/** Wer daran arbeitet: Anfangsbuchstaben, höchstens drei. */
export function BasedFaces({ names }: { names: readonly string[] }) {
  return names.length ? <span className="based-faces" role="img" aria-label={names.join(", ")} data-tip={names.join(", ")}>
    {names.slice(0, 3).map((n) => <span key={n} data-tone={faceTone(n)} data-theme="light" aria-hidden="true">{n.slice(0, 1).toUpperCase()}</span>)}
    {names.length > 3 ? <span aria-hidden="true">+{names.length - 3}</span> : null}
  </span> : <span className="based-faces" />;
}

export interface BasedPresencePeer { id: string; name: string; tone: (typeof TONES)[number]; show?: () => void }
/** So viele Personen stehen einzeln da, der Rest als „+N“. */
const PRESENCE_MAX = 4;
/** Wer eine Seite gerade offen hat, in der Farbe der Schreibmarke im Text; ein Klick rollt dorthin. */
export function BasedPresence({ peers }: { peers: readonly BasedPresencePeer[] }) {
  if (!peers.length) return null;
  const rest = peers.slice(PRESENCE_MAX), more = rest.map((p) => p.name).join(", ");
  return <span className="based-presence" role="group" aria-label="Also on this page" data-testid="page-presence">
    {peers.slice(0, PRESENCE_MAX).map((p) => {
      const face = <span className="based-presence-face" data-tone={p.tone} data-theme="light" aria-hidden="true">{[...p.name].slice(0, 1).join("").toUpperCase()}</span>;
      return p.show
        ? <button key={p.id} type="button" aria-label={`${p.name}: show where they are`} data-tip={p.name} onClick={p.show}>{face}</button>
        : <span key={p.id} role="img" aria-label={p.name} data-tip={p.name}>{face}</span>;
    })}
    {rest.length ? <span role="img" aria-label={more} data-tip={more}><span className="based-presence-face" aria-hidden="true">+{rest.length}</span></span> : null}
  </span>;
}

export interface BasedWorkRowProps {
  title: string;
  detail?: string | undefined;
  /** Kachel des Projekts bzw. Zeichen des Schritts. */
  mark: ReactNode;
  status: string;
  state?: BasedStepState | undefined;
  progress?: { done: number; total: number } | undefined;
  people: readonly string[];
  time: string;
  /** Schritt unter einem Projekt: eingerückt an der Baumlinie. */
  child?: boolean;
  selected?: boolean;
  /** Auf- und zuklappen (nur Projekte). */
  toggle?: { open: boolean; icon: ReactNode; onToggle: () => void } | undefined;
  onClick: () => void;
  /** Aktionen am Zeilenende, sichtbar bei Hover und Fokus. */
  actions?: ReactNode;
  testID?: string;
}

export function BasedWorkRow({ title, detail, mark, status, state, progress, people, time, child, selected, toggle, onClick, actions, testID }: BasedWorkRowProps) {
  return <div className="based-work-row" data-child={child ? "" : undefined} data-selected={selected ? "" : undefined} data-state={state} {...(testID ? { "data-testid": testID } : {})}>
    {toggle ? <button type="button" className="based-work-toggle" aria-expanded={toggle.open} aria-label={`${toggle.open ? "Hide" : "Show"} steps of ${title}`} onClick={toggle.onToggle}>{toggle.icon}</button> : null}
    <button type="button" className="based-work-main" onClick={onClick} {...(selected === undefined ? {} : { "aria-pressed": selected })}
      aria-label={[title, status, progress?.total ? `${progress.done} of ${progress.total} steps done` : "", people.join(", ")].filter(Boolean).join(", ")}>
      <span className="based-work-name">{mark}<span className="based-fit"><span className="based-work-title" data-tip={title}>{title}</span>{detail ? <span className="t-desc">{detail}</span> : null}</span></span>
      <span className="based-work-status">{status}</span>
      <span className="based-work-progress">{progress?.total ? <><span>{progress.done} of {progress.total}</span></> : null}</span>
      <BasedFaces names={people} />
      <span className="t-meta based-work-time">{time}</span>
    </button>
    {actions ? <span className="based-work-actions">{actions}</span> : null}
  </div>;
}

/** Balken auf der Zeitachse; `from` und `to` in Prozent der Achse. Der Name darf über das Ende hinausstehen. */
export function BasedWorkBar({ title, state, who, from, to, mark, onClick, testID }: {
  title: string; state: BasedStepState; who: string; from: number; to: number; mark: ReactNode; onClick: () => void; testID?: string;
}) {
  return <button type="button" className="based-work-bar" data-state={state} data-end={from > 60 ? "" : undefined} aria-label={`${STEP_LABEL[state]}: ${title}${who ? `, ${who}` : ""}`} onClick={onClick}
    style={{ "--from": `${from}%`, "--span": `${Math.max(0, to - from)}%` } as CSSProperties} {...(testID ? { "data-testid": testID } : {})}>
    {mark}<span className="based-work-title" data-tip={title}>{title}</span><BasedFaces names={who ? [who] : []} />
  </button>;
}

/** Ein Punkt im Verlauf: Satz links, Zeit rechts, Linie durch die Punkte. */
export function BasedMoment({ state, title, who, time, onClick, testID }: {
  state: BasedStepState; title: string; who?: string | undefined; time: string; onClick?: (() => void) | undefined; testID?: string;
}) {
  const body = <><BasedStepMark state={state} /><span className="based-moment-title">{title}</span>{who ? <span className="t-meta">{who}</span> : null}<span className="t-meta based-work-time">{time}</span></>;
  return <li className="based-moment" data-state={state} {...(testID ? { "data-testid": testID } : {})}>
    {onClick ? <button type="button" aria-label={`${STEP_LABEL[state]}: ${title}${who ? `, ${who}` : ""}`} onClick={onClick}>{body}</button> : <span>{body}</span>}
  </li>;
}

/** Eingebettete Karte: das Ding (Frage, Plan, Mail, Ergebnis) liegt mitten im Verlauf und lässt sich dort erledigen. */
export function BasedEmbed({ icon, title, aside, tone, children, testID }: { icon: ReactNode; title: ReactNode; aside?: ReactNode; tone?: "needs" | "danger" | undefined; children: ReactNode; testID?: string }) {
  return <section className="based-embed" data-tone={tone} {...(testID ? { "data-testid": testID } : {})}>
    <header><span className="based-embed-icon" aria-hidden="true">{icon}</span><strong>{title}</strong>{aside ? <span className="based-embed-aside">{aside}</span> : null}</header>
    <div className="based-embed-body">{children}</div>
  </section>;
}
