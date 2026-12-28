// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Karte zum Auswählen mit Bild (docs/design/elements.md, „Vorlagen“, 28.12.2026): farbiger Tisch mit einer kleinen
// Zeichnung der Ansicht, darunter Name und ein Satz. Nur für Vorlagen; Arbeit steht nie auf Farbe.
import type { KeyboardEvent, ReactNode } from "react";

export type BasedShape = "board" | "table" | "list" | "calendar" | "timeline" | "gallery" | "page";
export type BasedDeskTone = "sun" | "mint" | "sky" | "peach" | "lilac";

type Box = readonly [x: number, y: number, w: number, h: number, kind?: "mark" | "card" | "line"];
const rows = (x: number, w: number, ys: readonly number[]): Box[] => ys.map((y) => [x, y, w, 3]);

/** Zeichnung auf einem Blatt von 120 × 72: `card` weiß mit Kante, `line` Text, `mark` der eine Akzent in Tinte. */
const SHAPES: Record<BasedShape, readonly Box[]> = {
  board: [0, 1, 2].flatMap((c): Box[] => {
    const x = 10 + c * 35;
    return [[x, 11, 14, 3, "mark"], ...[0, 1, 2].slice(0, 3 - c).flatMap((r): Box[] => [[x, 19 + r * 15, 30, 12, "card"], [x + 4, 23.5 + r * 15, 18 - r * 3, 3]])];
  }),
  table: [[10, 11, 24, 3, "mark"], [48, 11, 14, 3, "mark"], [76, 11, 14, 3, "mark"], ...[20, 31, 42, 53, 64].map((y): Box => [10, y - 2, 100, 0.75, "line"]), ...rows(10, 28, [24, 35, 46, 57]), ...rows(48, 16, [24, 35, 46, 57]), ...rows(76, 22, [24, 35, 46, 57])],
  list: [14, 26, 38, 50].flatMap((y, i): Box[] => [[10, y, 5, 5, "mark"], [21, y + 1, 44 - i * 6, 3], [92, y + 1, 18, 3]]),
  calendar: [0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3, 4, 5].map((c): Box => [10 + c * 17, 11 + r * 13.5, 15, 11.5, "card"])).concat([[13, 28, 9, 3, "mark"], [47, 14.5, 9, 3, "mark"], [64, 41.5, 9, 3, "mark"], [81, 28, 9, 3]]),
  timeline: [[10, 11, 100, 0.75, "line"], [10, 18, 38, 8, "mark"], [34, 31, 44, 8], [58, 44, 30, 8], [84, 57, 24, 6, "mark"]],
  gallery: [0, 1, 2].flatMap((c): Box[] => [[10 + c * 35, 11, 30, 50, "card"], [14 + c * 35, 15, 22, 22, c === 0 ? "mark" : undefined], [14 + c * 35, 44, 20, 3], [14 + c * 35, 51, 12, 3]] as Box[]),
  page: [[24, 12, 34, 5, "mark"], [24, 24, 72, 3], [24, 31, 64, 3], [24, 42, 5, 5, "card"], [34, 43, 40, 3], [24, 52, 5, 5, "card"], [34, 53, 30, 3]],
};

/** Nur Schmuck: was es ist, sagen Name und Satz daneben. */
export function BasedShapePicture({ shape, tone }: { shape: BasedShape; tone: BasedDeskTone }) {
  return (
    <span className="based-shape" data-tone={tone} data-theme="light" aria-hidden="true">
      <svg viewBox="0 0 120 72" focusable="false">
        <rect className="based-shape-sheet" x="0" y="0" width="120" height="80" rx="6" />
        {SHAPES[shape].map(([x, y, w, h, kind], i) => <rect key={i} data-kind={kind} x={x} y={y} width={w} height={h} rx={Math.min(2, h / 2)} />)}
      </svg>
    </span>
  );
}

export interface BasedOfferCardProps {
  title: string;
  description?: string | undefined;
  picture: ReactNode;
  /** Diese Karte ist rechts aufgeschlagen. */
  selected?: boolean;
  onClick: () => void;
  testID?: string;
}

export function BasedOfferCard({ title, description, picture, selected, onClick, testID }: BasedOfferCardProps) {
  return (
    <li className="based-offer-item">
      <button type="button" className="based-offer" aria-current={selected || undefined} onClick={onClick} data-testid={testID}>
        {picture}
        <strong>{title}</strong>
        {description ? <span className="t-desc">{description}</span> : null}
      </button>
    </li>
  );
}

/** Raster der Karten. Pfeiltasten gehen zur nächsten Karte in dieser Richtung, auch über Gruppen hinweg. */
export function BasedOfferGrid({ label, children }: { label: string; children: ReactNode }) {
  const move = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>(".based-offer");
    const scope = e.currentTarget.closest("[data-offers]") ?? e.currentTarget;
    const all = [...scope.querySelectorAll<HTMLElement>(".based-offer")];
    if (!from) return;
    let next: HTMLElement | undefined;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") next = all[all.indexOf(from) + (e.key === "ArrowRight" ? 1 : -1)];
    else {
      const down = e.key === "ArrowDown", here = from.getBoundingClientRect();
      const beyond = all.map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => (down ? r.top > here.top + 1 : r.top < here.top - 1));
      const line = beyond.length ? (down ? Math.min : Math.max)(...beyond.map(({ r }) => r.top)) : 0;
      next = beyond.filter(({ r }) => Math.abs(r.top - line) < 2).sort((a, b) => Math.abs(a.r.left - here.left) - Math.abs(b.r.left - here.left))[0]?.el;
    }
    if (!next) return;
    e.preventDefault();
    next.focus();
  };
  return <ul className="based-offers" aria-label={label} onKeyDown={move}>{children}</ul>;
}
