// Datums- und Uhrzeitfeld ohne Systemauswahl: Textfeld (ISO-Tag bzw. HH:MM, direkt tippbar) plus Based-Kalender
// bzw. Zeitliste. Gemeldet wird wie bei <input type="date|time">: nur gültige Werte oder "" (geleert).
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type Ref } from "react";
import { calendarBody, openCalendar, openTimeList, type CalendarBody } from "./calendar.js";
import type { Layer } from "./layer.js";
import { parseDay, parseTime } from "./logic.js";

interface FieldProps {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  "aria-label"?: string;
  disabled?: boolean;
  /** Leeren erlaubt (meldet ""); sonst springt ein geleertes Feld beim Verlassen auf den alten Wert zurück. */
  clearable?: boolean;
  /** Der Kalender steht schon offen daneben (<DateCalendar>): Klick und ↓ öffnen keinen zweiten. */
  bare?: boolean;
  onFocus?: () => void;
}

function useField(p: FieldProps, parse: (t: string) => string | undefined, open: (el: HTMLInputElement, value: string, pick: (v: string) => void, closed: () => void) => Layer) {
  const [draft, setDraft] = useState(p.value);
  const ref = useRef<HTMLInputElement>(null);
  const layer = useRef<Layer | undefined>(undefined);
  const latest = useRef(p);
  latest.current = p;
  // Ein neuer Wert von außen ersetzt den Entwurf – außer er ist das Echo dessen, was gerade getippt wird. Sonst wurde
  // aus „2026-12-2“ sofort „2026-12-02“, die nächste Ziffer hing hinten an („2026-12-021“, ungültig): Tage ab dem 10.
  // und Uhrzeiten wie „9:30“ ließen sich nicht tippen (Abnahme 22.12.2026). Beim Verlassen steht der gültige Wert da.
  useEffect(() => {
    setDraft((d) => (document.activeElement === ref.current && parse(d) === p.value ? d : p.value));
  }, [p.value]);
  useEffect(() => () => layer.current?.close(), []);
  const show = () => {
    const el = ref.current;
    if (!el || p.disabled || p.bare || layer.current?.open) return;
    layer.current = open(el, parse(el.value) ?? latest.current.value, (v) => { setDraft(v); latest.current.onChange(v); }, () => { layer.current = undefined; });
  };
  return {
    ref, value: draft, type: "text" as const, autoComplete: "off", spellCheck: false, disabled: p.disabled,
    className: "nf-field" + (p.className ? " " + p.className : ""), "aria-label": p["aria-label"], ...(p.bare ? {} : { "aria-haspopup": "dialog" as const }), onFocus: p.onFocus,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const text = e.target.value;
      setDraft(text);
      // Wer tippt, hat sich gegen die Liste entschieden: Sonst nahm Enter deren halbe Stunde statt der getippten Zeit.
      if (e.target.dataset.field === "time") layer.current?.close();
      const parsed = parse(text);
      if (parsed !== undefined) { if (parsed !== p.value) p.onChange(parsed); } else if (text.trim() === "" && p.clearable && p.value !== "") p.onChange("");
    },
    // Nicht schon beim Fokus: wer per Tab kommt oder tippt, soll die Felder darunter weiter sehen. Klick oder ↓ öffnet.
    onClick: show,
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === "ArrowDown" && !p.bare && !layer.current?.open) { e.preventDefault(); show(); } },
    onBlur: () => { layer.current?.close(); setDraft(latest.current.value); },
  };
}

export function DateField(p: FieldProps) {
  const field = useField(p, parseDay, (el, value, onPick, onClose) => openCalendar(el, { value, onPick, onClose }));
  return <input {...field} inputMode="numeric" placeholder="YYYY-MM-DD" data-field="date" />;
}

export type CalendarKeys = Pick<CalendarBody, "key">;

/** Monatsblatt fest in einem Popover (Datumszelle der Datenbank): man sieht die Tage sofort. Der Fokus bleibt im Feld,
 *  dessen Tasten reicht `keys` weiter (↑/↓ Woche, ⌥←/→ Tag, Bild↑/↓ Monat, Enter nimmt den markierten Tag). */
export function DateCalendar({ value, onPick, keys }: { value: string; onPick: (iso: string) => void; keys?: Ref<CalendarKeys> }) {
  const host = useRef<HTMLDivElement>(null);
  const body = useRef<CalendarBody | undefined>(undefined);
  const latest = useRef(onPick);
  latest.current = onPick;
  useLayoutEffect(() => {
    const b = calendarBody({ value, onPick: (iso) => latest.current(iso) });
    b.el.classList.add("nf-cal-inline");
    b.el.setAttribute("role", "group");
    body.current = b;
    host.current?.replaceChildren(b.el);
  }, [value]);
  useImperativeHandle(keys, () => ({ key: (e) => body.current?.key(e) ?? false }), []);
  return <div ref={host} onMouseDown={(e) => e.preventDefault()} onClick={(e) => {
    const act = (e.target as Element).closest<HTMLElement>("[data-nf-act]")?.dataset.nfAct;
    if (act) body.current?.act(act);
  }} />;
}

export function TimeField(p: FieldProps) {
  const field = useField(p, parseTime, (el, value, onPick, onClose) => openTimeList(el, { value, onPick, onClose }));
  return <input {...field} inputMode="numeric" placeholder="HH:MM" data-field="time" />;
}
