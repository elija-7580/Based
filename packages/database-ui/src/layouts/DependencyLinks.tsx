// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abhängigkeiten in der Zeitleiste (Elija 11.12.2026, Gantt wie Macro): die Pfeile zwischen den Balken als eine
// Zeichnung über der Zeitleiste. Sie nimmt keine Zeiger-Ereignisse an; die Balken darunter bleiben greifbar.

/** Ein Pfeil vom Ende der Aufgabe, auf die gewartet wird, zum Anfang der wartenden. `late`: sie endet erst danach. */
export interface DependencyLink { key: string; d: string; head: string; late: boolean }

/** `pending`: Weg einer Abhängigkeit, die gerade gezogen wird (vom Balken zum Zeiger). */
export function DependencyLinks({ links, pending, width, height }: { links: readonly DependencyLink[]; pending?: string | undefined; width: number; height: number }) {
  if (links.length === 0 && !pending) return null;
  return (
    <svg className="dbui-tl-links" width={width} height={height} aria-hidden data-testid="timeline-links">
      {links.map((l) => (
        <g key={l.key} className={"dbui-tl-link" + (l.late ? " late" : "")} data-link={l.key}>
          <path d={l.d} fill="none" />
          <path d={l.head} className="head" />
        </g>
      ))}
      {pending && <g className="dbui-tl-link pending"><path d={pending} fill="none" /></g>}
    </svg>
  );
}
