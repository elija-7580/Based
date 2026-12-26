// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Der Tisch im Einstieg (Elija, 25. 12. 2026: „diesen Charakter auch ein bisschen in das Onboarding“): farbige Fläche mit
// Titel und einer Figur der Website, die auf der Kante steht. Groß nur beim ersten Start und in der Tour, klein (`EmptyDesk`)
// in leeren Bereichen (docs/design/README.md, „Einstieg“ und „Figuren in leeren Bereichen“). Der Tisch bleibt auch in Dunkel hell, deshalb `data-theme="light"`.
import type { CSSProperties, ReactNode } from "react";
import "./welcome.css";
import build from "./figures/build.svg";
import calendar from "./figures/calendar.svg";
import call from "./figures/call.svg";
import crew from "./figures/crew-wait.svg";
import move from "./figures/move.svg";
import notes from "./figures/notes.svg";
import plug from "./figures/plug.svg";
import run from "./figures/run.svg";
import safe from "./figures/safe.svg";
import tasks from "./figures/tasks.svg";
import thisDevice from "./figures/this-device.svg";
import thisMac from "./figures/this-mac.svg";
import wait from "./figures/wait.svg";
import aBeta from "./figures/a-beta.svg";
import noSmallPrint from "./figures/no-small-print.svg";

export type Tone = "sun" | "mint" | "sky" | "peach" | "lilac";

/** Zeichnung und ihre Breite in Zeichnungseinheiten: alle Figuren haben denselben Maßstab. */
const FIGURES = { build: [build, 300], call: [call, 304], crew: [crew, 498], move: [move, 280], plug: [plug, 355], run: [run, 300], safe: [safe, 228],
  tasks: [tasks, 206], wait: [wait, 203], calendar: [calendar, 284], notes: [notes, 194] } as const;
export type FigureName = keyof typeof FIGURES;

/** Nur Schmuck: was sie zeigt, steht daneben in Worten. */
export function Figure({ name }: { name: FigureName }) {
  const [src, width] = FIGURES[name];
  return <img className="desk-figure" src={src} alt="" draggable={false} style={{ "--figure": width } as CSSProperties} />;
}

export function Desk({ tone, figure, children }: { tone: Tone; figure: FigureName; children: ReactNode }) {
  return (
    <header className="welcome-head desk" data-tone={tone} data-theme="light">
      <div className="desk-text">{children}</div>
      <Figure name={figure} />
    </header>
  );
}

/** Farbe und Figur je Bereich, an einer Stelle: derselbe Bereich zeigt immer dieselbe. */
const EMPTY = {
  chat: ["sky", "call"], meetings: ["sky", "call"], inbox: ["mint", "run"], mail: ["sun", "plug"], people: ["peach", "crew"],
  library: ["lilac", "move"], drive: ["mint", "safe"], projects: ["peach", "build"], agents: ["sun", "build"], squads: ["sun", "crew"], memory: ["mint", "safe"], skills: ["lilac", "build"],
} as const satisfies Record<string, readonly [Tone, FigureName]>;

/** Der Tisch klein im Leerzustand eines Bereichs (`BasedEmpty figure`): nur, wo wirklich noch nichts ist. Nie bei einer Suche ohne
    Treffer, bei einem Fehler oder neben Arbeit (docs/design/README.md, „Figuren in leeren Bereichen“). */
export function EmptyDesk({ area }: { area: keyof typeof EMPTY }) {
  const [tone, figure] = EMPTY[area];
  return <span className="based-empty-desk" data-tone={tone} data-theme="light" aria-hidden="true"><Figure name={figure} /></span>;
}

const PEN = { "this device": thisDevice, "this Mac": thisMac, "a beta": aBeta, "no small print": noSmallPrint } as const;
export type PenText = keyof typeof PEN;

/** In blauem Kugelschreiber: das ist immer ein Mensch, der entscheidet oder anmerkt. */
export function Pen({ text }: { text: PenText }) {
  return <img className="pen-text" data-low={text === "this Mac" ? "" : undefined} src={PEN[text]} alt={text} draggable={false} />;
}

/** Gedrucktes durchgestrichen, daneben von Hand, was stimmt. Vorgelesen wird nur, was stimmt. */
export function Fix({ before, wrong, right }: { before: string; wrong: string; right: PenText }) {
  return <>{before} <span className="pen-struck" aria-hidden="true">{wrong}</span> <Pen text={right} /></>;
}
