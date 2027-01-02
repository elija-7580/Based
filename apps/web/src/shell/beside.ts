// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Meldungen von Teilen, die neben der Ansicht in der Hülle hängen (Dialoge, Leisten), stehen gestapelt an einem Platz,
// `.shell-cards` in App.tsx. Dieselbe Meldung in einer Ansicht bleibt dort, wo sie steht.
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

export function useBeside(): { ref: RefObject<HTMLElement | null>; place: (note: ReactNode) => ReactNode } {
  const ref = useRef<HTMLElement>(null);
  const [cards, setCards] = useState<Element | null>(null);
  useLayoutEffect(() => {
    const around = ref.current?.parentElement;
    if (around?.matches(".shell")) setCards(around.querySelector(":scope > .shell-cards"));
  }, []);
  return { ref, place: (note) => cards ? createPortal(note, cards) : note };
}
