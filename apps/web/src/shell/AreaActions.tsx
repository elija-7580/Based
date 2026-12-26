// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Aktionen eines Bereichs in der einen Kopfzeile seiner Fläche (docs/design/elements.md, „Arbeitsfläche in
// Spalten“, 21.12.2026). Der Bereich schreibt <AreaActions> dorthin, wo er sie kennt; gezeigt werden sie rechts neben
// dem Pfad (AreaTopbar). Ohne Kopfzeile (eingebettet) bleiben sie an Ort und Stelle. Gleiches Muster wie AreaKeys.
//
// Feste Ordnung (docs/design/elements.md, „Ordnung der Knöpfe“, 22.12.2026; Elijá: „funktionen und buttons oft sehr
// random“): Anzahl · höchstens EIN Knopf mit Text (`main`, Taste N) · geteilte Ansicht · „More“ (`more`). Was selten
// gebraucht wird, steht mit Namen im Menü statt als weiteres Icon in der Zeile. Freie Kinder gibt es nur für das, was
// kein Knopf ist (Hinweis beim Leeren des Papierkorbs) oder auf eine Entscheidung wartet (Mail: „Review 3“).
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BasedButton, BasedIconButton, BasedMenu, type BasedMenuItem } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { ActivePane } from "./areaSidebar.js";
import { markElements } from "./markAncestors.js";
import { ACTION_KEYS } from "./actionKeys.js";
import { ownsPlainKeys } from "./goKeys.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";

const SLOT = "[data-area-actions]";
const MORE = "[data-area-more]";

export interface AreaMain {
  /** „New task“, „Assign task“, „Stop“: Verb und Gegenstand, nie nur „New“ oder „Add“. */
  label: string;
  onClick?: () => void;
  /** Mehrere Arten desselben Gegenstands (Meeting: Notizen, Aufnahme, Datei). */
  items?: readonly BasedMenuItem[];
  /** Plus nur beim Anlegen; sonst weglassen oder ein eigenes Icon geben. */
  icon?: ReactNode;
  /** Taste am Knopf; N gehört der Hauptaktion jedes Bereichs. */
  keys?: string;
  disabled?: boolean;
  busy?: boolean;
}

export function AreaActions({ count, main, more, children }: { count?: ReactNode; main?: AreaMain | false | null | undefined; more?: readonly BasedMenuItem[] | undefined; children?: ReactNode }) {
  const mark = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLSpanElement>(null);
  const active = useContext(ActivePane);
  const [slot, setSlot] = useState<HTMLElement | null>();
  const [end, setEnd] = useState<HTMLElement | null>();
  useLayoutEffect(() => {
    const panel = mark.current?.closest(".panel");
    setSlot(panel?.querySelector<HTMLElement>(SLOT) ?? null);
    setEnd(panel?.querySelector<HTMLElement>(MORE) ?? null);
  }, []);
  const phone = useIsPhone();
  const plainN = !!main && (main.keys ?? ACTION_KEYS.create) === ACTION_KEYS.create;
  useEffect(() => {
    if (!active || !plainN) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "n" || e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || ownsPlainKeys(e.target)) return;
      const press = button.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
      if (!press) return;
      e.preventDefault();
      press.click();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, plainN]);
  // `data-main` an der Leiste: schmal bleibt nur die Hauptaktion stehen (styles.css, phone/console.css).
  const [hold] = useState(() => (el: HTMLSpanElement) => {
    button.current = el;
    const unmark = markElements([el.parentElement!], "data-main");
    return () => { button.current = null; unmark(); };
  });
  const row = <>
    {count !== undefined && count !== null && count !== "" ? count : null}
    {children}
    {main ? <span className="area-action-main" data-key-n="" ref={hold}>
      {main.items ? <BasedMenu label={main.label} variant="secondary" align="end" keys={main.keys ?? ACTION_KEYS.create} items={main.items} />
        // Am Telefon ist die Hauptaktion das Plus oben rechts, ohne Textknopf im Kopf (elements.md, „Telefon“).
        : phone && main.icon === undefined ? <BasedIconButton label={main.label} icon={<Icon name="plus" size={24} />} {...(main.disabled ? { disabled: true } : {})} onClick={() => main.onClick?.()} />
        : <BasedButton label={main.label} variant="secondary" keys={main.keys ?? ACTION_KEYS.create} {...(main.icon === undefined ? { icon: <Icon name="plus" size={16} /> } : main.icon ? { icon: main.icon } : {})}
            {...(main.disabled ? { disabled: true } : {})} {...(main.busy ? { busy: true } : {})} onClick={() => main.onClick?.()} />}
    </span> : null}
  </>;
  const menu = more?.some((item) => item.label) ? <BasedMenu label="More" icon={<Icon name="more" size={18} />} variant="ghost" align="end" keys={ACTION_KEYS.more} items={more} /> : null;
  return (
    <>
      <span ref={mark} hidden />
      {slot === undefined ? null : slot ? createPortal(row, slot) : <span className="area-actions" data-area-actions="">{row}{menu}</span>}
      {slot && end && menu ? createPortal(menu, end) : null}
    </>
  );
}

/** Der Knopf der Hauptaktion im Kopf der Fläche, in der `el` liegt. */
export function areaAction(el: Element | null | undefined): HTMLButtonElement | undefined {
  const slot = el?.closest(".panel")?.querySelector(SLOT) ?? el?.querySelector(SLOT);
  return slot?.querySelector<HTMLButtonElement>("[data-key-n] button:not(:disabled)") ?? undefined;
}
