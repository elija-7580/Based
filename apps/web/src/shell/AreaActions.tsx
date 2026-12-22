// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Aktionen eines Bereichs in der einen Kopfzeile seiner Fläche (docs/design/elements.md, „Arbeitsfläche in
// Spalten“, 21.12.2026). Der Bereich schreibt <AreaActions> dorthin, wo er sie kennt; gezeigt werden sie rechts neben
// dem Pfad (AreaTopbar). Ohne Kopfzeile (eingebettet) bleiben sie an Ort und Stelle. Gleiches Muster wie AreaKeys.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const SLOT = "[data-area-actions]";

export function AreaActions({ children }: { children: ReactNode }) {
  const mark = useRef<HTMLSpanElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>();
  useLayoutEffect(() => { setSlot(mark.current?.closest(".panel")?.querySelector<HTMLElement>(SLOT) ?? null); }, []);
  return (
    <>
      <span ref={mark} hidden />
      {slot === undefined ? null : slot ? createPortal(children, slot) : <span className="area-actions" data-area-actions="">{children}</span>}
    </>
  );
}

/** Der Knopf für „N“ steht in dieser Hülle, wenn er nicht der erste im Kopf ist. */
export function PrimaryAction({ children }: { children: ReactNode }) {
  return <span className="area-action-main" data-key-n="">{children}</span>;
}

/** Erster Knopf im Kopf der Fläche, in der `el` liegt; mit `primary` der Knopf für „N“. */
export function areaAction(el: Element | null | undefined, primary = false): HTMLButtonElement | undefined {
  const slot = el?.closest(".panel")?.querySelector(SLOT) ?? el?.querySelector(SLOT);
  const main = primary ? slot?.querySelector<HTMLButtonElement>("[data-key-n] button:not(:disabled)") : undefined;
  return main ?? slot?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? undefined;
}
