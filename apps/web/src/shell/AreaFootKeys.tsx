// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tastenleiste eines Bereichs, fest am Fuß der Fläche (Elija 15.12.2026, „Bedienung“): vorher stand sie je Bereich
// woanders – unter der Liste, über der Liste, mitten im Screen. Ein Bereich schreibt <AreaKeys> dorthin, wo er die
// Tasten kennt; gezeigt wird sie im Fuß seiner Fläche (`.area-keys` in App.tsx), in jeder Hälfte der eigenen.
// Ohne Fläche (eingebettet, z. B. Connections in den Einstellungen) bleibt sie an Ort und Stelle.
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BasedHints, type BasedHintsProps } from "@based/ui/astryx";

export function AreaKeys(props: BasedHintsProps) {
  const mark = useRef<HTMLSpanElement>(null);
  // undefined: noch nicht gesucht (nichts zeichnen, damit die Leiste nicht erst oben aufblitzt)
  const [foot, setFoot] = useState<HTMLElement | null>();
  useLayoutEffect(() => {
    setFoot(mark.current?.closest(".panel")?.querySelector<HTMLElement>(":scope > .area-keys") ?? null);
  }, []);
  return (
    <>
      <span ref={mark} hidden />
      {foot === undefined ? null : foot ? createPortal(<BasedHints {...props} />, foot) : <BasedHints {...props} />}
    </>
  );
}
