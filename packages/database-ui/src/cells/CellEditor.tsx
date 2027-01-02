// BSD-155: Zellen-Editoren für alle bearbeitbaren Property-Typen. Jede Änderung geht über eine
// Store-Transaktion (setValue/setRelation/addOption); Text wird beim Schließen übernommen (wie Notion).
import { BasedButton, BasedField } from "@based/ui/astryx";
import { DateCalendar, DateField, TimeField, type CalendarKeys } from "@based/ui/native";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import {
  addOption, insertMention, isTaskTracker, pv, startsMention, rowsOf, setRelation, setValue, titleOf, valueCase,
  personLabel, type Block, type DateValue, type PropertySchema,
} from "@based/core";
import { ShellSlots, useDB } from "../context.js";
import {
  editedTitle, editText, fromInputValue, parseTextInput, personSuggestions, storedDate, storedFiles, type StoredFile, storedIDs, storedText, toInputValue, withDate,
} from "../logic/values.js";
import { canEdit } from "../logic/appRows.js";
import { dropDraft } from "../logic/draftRow.js";
import { composing, holdPopovers, Icon, OptionPill, Popover, type Anchor } from "../ui.js";
import { PlaceEditor } from "./PlaceEditor.js";

export interface CellEditorProps {
  row: Block;
  prop: PropertySchema;
  anchor: Anchor;
  onClose: () => void;
  /** Text-Editoren: nach Enter zur nächsten Zeile (Tabelle). */
  onCommitNext?: () => void;
  /** Text-Editoren: Tab/⇧Tab übernimmt und geht zur nächsten/vorigen Zelle (Tabelle). */
  onTab?: (dir: 1 | -1) => void;
  /** Erstes getipptes Zeichen, das den Editor geöffnet hat. */
  initialText?: string | undefined;
  /** BSD-536: Zeichen, die nach dem ersten, aber vor dem Fokus des Feldes kamen (Tabelle sammelt sie, der Editor
   *  übernimmt sie beim Öffnen und leert den Puffer). Enthält `initialText` schon. */
  typeAhead?: { current: string | null } | undefined;
}

export interface CellFieldProps extends CellEditorProps {
  /** Direkt vor dem Schreiben gefragt: Datenbank noch offen, Feld noch da und vom selben Typ? */
  mayWrite: () => boolean;
}

const storeKeys = new WeakMap<object, number>();
let lastStoreKey = 0;
/** Kennung des Stores für `key`: ein zweiter Store (anderer Workspace, neu geladen) kann dieselben Zeilen führen. */
const storeKey = (store: object) => storeKeys.get(store) ?? (storeKeys.set(store, ++lastStoreKey), lastStoreKey);

export function CellEditor(props: CellEditorProps) {
  const { store, db, locked } = useDB();
  const { row, prop, onClose } = props;
  const inSchema = (of: typeof db) => prop.type === "title" || of.properties.some((p) => p.id === prop.id && p.type === prop.type);
  const open = !locked && inSchema(db) && canEdit(store, db, prop);
  // Wird die Datenbank gesperrt oder das Feld entfernt, während es offen ist, geht es zu, ohne zu schreiben.
  const allowed = useRef(open);
  allowed.current = open;
  const mayWrite = useCallback(() => {
    const live = store.databases.get(db.id);
    return allowed.current && !!live && !live.locked && inSchema(live);
  }, [store, db.id, prop.id, prop.type]);
  useEffect(() => { if (!open) onClose(); }, [open]);
  if (!open) return null;
  // Ein Entwurf gehört zu einer Zelle: andere Zeile oder anderes Feld an derselben Stelle heißt neu anfangen.
  const key = `${storeKey(store)}:${db.id}:${row.id}:${prop.id}`;
  const p = { ...props, mayWrite };
  switch (prop.type) {
    case "title": case "text": case "number": case "url": case "email": case "phone": return <TextEditor key={key} {...p} />;
    case "place": return <PlaceEditor key={key} {...p} />;
    case "select": case "status": case "multiSelect": return <OptionsEditor key={key} {...p} />;
    case "date": return <DateEditor key={key} {...p} />;
    case "person": return <ListEditor key={key} {...p} kind="person" />;
    case "files": return <FilesEditor key={key} {...p} />;
    case "relation": return <RelationEditor key={key} {...p} />;
    default: return null;
  }
}

function TextEditor({ row, prop, anchor, onClose, onCommitNext, onTab, initialText, typeAhead, mayWrite }: CellFieldProps) {
  const { store, db } = useDB();
  // Was beim Öffnen dastand: ein unberührtes Feld schreibt nichts, auch wenn der Wert inzwischen von woanders neu ist.
  const [opened] = useState(() => editText(row, prop));
  // So wurde die Zahl getippt: Stellt jemand die Spalte währenddessen auf Prozent um, wird aus 25 nicht 0.25.
  const [asOpened] = useState(prop), format = asOpened.numberFormat;
  const [text, setText] = useState(initialText ?? opened);
  const [invalid, setInvalid] = useState(false);
  // Anderswo geändert, während hier getippt wurde: Beide Fassungen stehen da, bis eine gewählt ist.
  const [theirs, setTheirs] = useState<string>();
  const keepMine = useRef(false);
  const refused = useRef<"unreadable" | "conflict">(undefined);
  const done = useRef(false);
  const field = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const finish = useRef<(now?: string) => void>(() => {});
  // Abnahme G-3: „@“ an einer Wortgrenze öffnet die Objekt-Auswahl der Shell. Sie liegt als Dialog über dem Feld;
  // Escape und Klicks gehören ihr (holdPopovers), das Feld bleibt offen und bekommt danach den Fokus zurück.
  const { mentions, cellDrafts } = useContext(ShellSlots);
  const [picking, setPicking] = useState<{ text: string; start: number; range: [number, number] }>();
  const isPicking = picking !== undefined;
  useEffect(() => (isPicking ? holdPopovers() : undefined), [isPicking]);
  // Sofort, nicht im nächsten Bild: sonst landet gleich Weitergetipptes in WebKit an der alten Stelle (wie in
  // apps/web useComposeMention).
  const endPicking = (cursor?: number) => {
    flushSync(() => setPicking(undefined));
    if (!picking) return;
    const el = field.current;
    if (!el?.isConnected) return;
    el.focus({ preventScroll: true });
    try { el.setSelectionRange(cursor ?? picking.start, cursor ?? picking.range[1]); } catch { /* Feldtyp ohne Auswahl */ }
  };
  const onInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (!mentions || !startsMention(el.value, el.selectionStart, e.nativeEvent as InputEvent)) return;
    setPicking({ text: el.value, start: el.selectionStart, range: [el.selectionStart - 1, el.selectionEnd] });
  };
  // Einmal beim Öffnen: Fokus ins Feld, Cursor ans Ende. Das Popover ist im ersten Bild noch unsichtbar, dann greift
  // der Fokus erst ein Bild später – bis dahin sammelt die Tabelle getippte Zeichen (BSD-536). Sie kommen in dem
  // Moment ins Feld, in dem es den Fokus wirklich hat.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const take = () => {
      const typedAhead = typeAhead?.current ?? null;
      if (typeAhead) typeAhead.current = null;
      // Ein Enter am Ende kam ebenfalls vor dem Fokus: Der Text ist fertig.
      const entered = typedAhead?.endsWith("\n") ?? false;
      const pending = entered ? typedAhead!.slice(0, -1) : typedAhead;
      if (pending !== null && initialText !== undefined && pending !== initialText) {
        el.value = pending;
        setText(pending);
      }
      // type="email" kennt keine Auswahl-API und wirft hier (InvalidStateError); der Cursor steht dort ohnehin am Ende.
      try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* Feldtyp ohne Auswahl */ }
      if (entered) { finish.current(el.value); return; }
      // Abnahme G-3: Das „@“, das die Zelle geöffnet hat, öffnet auch die Auswahl.
      if (mentions && prop.type === "text" && el.value === "@" && initialText === "@") setPicking({ text: "@", start: 1, range: [0, 1] });
    };
    if (document.activeElement === el) { take(); return; }
    // Den Fokus gibt das Popover, sobald es sichtbar ist. Ein eigener Versuch vorher ließ ihn in WebKit auf die Seite fallen.
    el.addEventListener("focus", take, { once: true });
    return () => el.removeEventListener("focus", take);
  }, []);
  const taskTitle = prop.type === "title" && !!onCommitNext && isTaskTracker(store.blocks.get(db.blockID));
  /** Was dieses Feld selbst schon geschrieben hat, als der Tab ging: keine fremde Änderung. */
  const written = useRef<string>(undefined);
  const commit = (now?: string, leaving = false) => {
    if (done.current) return true;
    // Buffered input and Enter can arrive together, before React has rendered the new title.
    const value = now !== undefined ? now : taskTitle ? field.current?.value ?? text : text;
    const live = store.blocks.get(row.id) ?? row;
    const stored = editText(live, asOpened);
    if (!mayWrite() || (value === opened && initialText === undefined) || value === stored) { done.current = true; return true; }
    const v = parseTextInput(prop.type, value, format, storedText(live, prop));
    if (v === undefined) { refused.current = "unreadable"; setInvalid(true); return false; }
    if (!leaving && !keepMine.current && stored !== opened && stored !== written.current) { refused.current = "conflict"; setTheirs(stored); return false; }
    done.current = true;
    if (prop.type === "title") store.setText(row.id, editedTitle(live, value));
    else setValue(store, row.id, prop.id, v);
    return true;
  };
  // Verschwindet das Feld, ohne geschlossen zu werden (Vor/Zurück im Peek, Ansichtswechsel), kommt der Text noch in seine Zelle.
  // Als Layout-Effekt: Tabelle und Peek räumen eine leere neue Aufgabe in einem gewöhnlichen Effekt weg (logic/draftRow.ts),
  // und beim Abbau räumt React die Eltern vor den Kindern auf. Der Text muss vorher in der Zeile stehen.
  const typed = useRef(false);
  const commitNow = useRef(commit);
  commitNow.current = commit;
  useLayoutEffect(() => {
    done.current = false;
    return () => { if (typed.current && !store.isReadOnly) commitNow.current(undefined, true); };
  }, [store]);
  useLayoutEffect(() => { if (typed.current || initialText !== undefined) cellDrafts?.keep(row.id, prop.id, opened, text); }, [text, cellDrafts]);
  useLayoutEffect(() => () => cellDrafts?.drop(row.id, prop.id), [cellDrafts]);
  // Der Tab geht zu, die Zelle steht noch offen: Getipptes gleich in die Zeile, vor dem Sichern des Rests (`capture`). Kommt
  // der Tab zurück, gilt das Feld weiter. Steht nichts darin, geht die eben angelegte Aufgabe mit (wie bei Escape).
  useEffect(() => {
    const leaving = (e: PageTransitionEvent) => {
      if (typed.current && !store.isReadOnly && !done.current) { if (commitNow.current(undefined, true)) written.current = editText(store.blocks.get(row.id) ?? row, asOpened); done.current = false; }
      if (!e.persisted && prop.type === "title" && !field.current?.value.trim()) dropDraft(store, row.id);
    };
    window.addEventListener("pagehide", leaving, true);
    return () => window.removeEventListener("pagehide", leaving, true);
  }, [store, row.id, prop.type]);
  /** Eine neue Aufgabe ohne Namen und ohne Angaben bleibt nicht stehen (logic/draftRow.ts). */
  const leave = () => { if (prop.type === "title") dropDraft(store, row.id); };
  finish.current = (now) => { if (commit(now)) { leave(); onClose(); onCommitNext?.(); } };
  const multiline = prop.type === "text";
  const choice = theirs !== undefined && <div className="dbui-conflict" role="alert">
    <p className="dbui-hint">{theirs ? `This changed to “${theirs.length > 80 ? theirs.slice(0, 80) + "…" : theirs}” while you were typing.` : "This was cleared while you were typing."}</p>
    <div className="dbui-row-actions">
      <BasedButton size="sm" label="Keep mine" onClick={() => { keepMine.current = true; finish.current(); }} />
      <BasedButton size="sm" variant="ghost" label="Use the other one" onClick={() => { done.current = true; onClose(); }} />
    </div>
  </div>;
  const common = {
    className: "dbui-input" + (invalid ? " invalid" : ""),
    value: text,
    "aria-label": prop.name,
    "aria-invalid": invalid || undefined,
    onChange: (e: { target: { value: string } }) => { typed.current = true; setText(e.target.value); setInvalid(false); },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (composing(e)) return;
      if (e.key === "Enter" && !(multiline && e.shiftKey)) {
        e.preventDefault();
        finish.current();
        return;
      }
      if (e.key === "Tab" && onTab && theirs === undefined && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (commit()) { onClose(); onTab(e.shiftKey ? -1 : 1); }
      }
    },
    ref: (el: HTMLInputElement | HTMLTextAreaElement | null) => { field.current = el; },
  };
  return (
    <Popover anchor={anchor} onClose={(by) => {
      // Ein Klick daneben mit einer Zahl, die keine ist: einmal offen bleiben und es sagen. Escape und ein zweiter Klick verwerfen.
      // Wurde die Zelle inzwischen anderswo geändert, auch: Escape und ein zweiter Klick lassen dann die andere Fassung stehen.
      if (!commit() && (refused.current === "conflict" ? theirs === undefined : !by && !invalid)) { setTimeout(() => field.current?.focus({ preventScroll: true }), 0); return false; }
      done.current = true;
      /* Tabelle: ein Klick kann noch derselben Zeile gelten */ if (by || !onTab) leave(); onClose();
    }} cover matchWidth className={"dbui-cell-editor" + (isPicking ? " picking" : "")} label={`Edit ${prop.name}`} layoutKey={theirs !== undefined}>
      {multiline
        ? <><textarea rows={3} {...common} onInput={onInput} />{invalid && <p className="dbui-hint danger">Enter a number</p>}
            {/* Am <body>, nicht im Feld: sonst nähmen die Regeln der Zelle dem Suchfeld Rahmen und Fokusring. */}
            {picking && mentions && createPortal(mentions.picker({
              onClose: () => endPicking(),
              onPick: (ref) => {
                if (field.current?.value !== picking.text) return endPicking();
                const next = insertMention(picking.text, picking.range, ref);
                flushSync(() => setText(next.text));
                endPicking(next.cursor);
              },
            }), document.body)}</>
        // BSD-375: einzeilige Zellen bearbeiten in einem BasedField (gleiches Feld wie überall in Based), Label nur für Screenreader.
        : <BasedField label={prop.name} labelHidden value={text} type={prop.type === "email" ? "email" : "text"} {...(prop.type === "number" ? { inputMode: "decimal" as const } : {})}
            {...(invalid ? { error: "Enter a number" } : {})} onChange={(v) => { typed.current = true; setText(v); setInvalid(false); }}
            inputRef={(el) => {
              field.current = el;
              if (el && taskTitle) el.dataset.taskTitleRow = row.id;
              else if (el) delete el.dataset.taskTitleRow;
            }} onKeyDown={common.onKeyDown} />}
      {choice}
    </Popover>
  );
}

function OptionsEditor({ row, prop, anchor, onClose }: CellEditorProps) {
  const { store, db } = useDB();
  const [query, setQuery] = useState("");
  const multi = prop.type === "multiSelect";
  const live = db.properties.find((p) => p.id === prop.id) ?? prop;
  const current = useMemo(() => {
    if (multi) return storedIDs(row, live, "multiSelect");
    const c = valueCase(row.values?.[live.id]);
    return c && (c[0] === "select" || c[0] === "status") ? [c[1] as string] : [];
  }, [row, live, multi]);
  const options = live.options ?? [];
  const q = query.trim().toLocaleLowerCase();
  const matches = q ? options.filter((o) => o.name.toLocaleLowerCase().includes(q)) : options;
  const exact = options.some((o) => o.name.toLocaleLowerCase() === q);
  const write = (ids: string[]) => setValue(store, row.id, live.id, ids.length === 0 ? null : multi ? pv("multiSelect", ids) : pv(live.type, ids[0]));
  const choose = (id: string) => {
    if (multi) write(current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
    else { write(current[0] === id ? [] : [id]); onClose(); }
    setQuery("");
  };
  /** Enter wählt, nimmt aber nichts weg: abwählen geht mit der Rücktaste, dem Kreuz oder einem Klick. */
  const take = (id: string) => {
    if (!current.includes(id)) return choose(id);
    setQuery("");
    if (!multi) onClose();
  };
  const create = () => {
    const id = addOption(store, db.id, live.id, query);
    if (id) choose(id);
  };
  const groups = live.type === "status" && live.statusGroups?.length
    ? live.statusGroups.map((g) => ({ name: g.name, options: matches.filter((o) => g.optionIDs.includes(o.id)) })).filter((g) => g.options.length)
    : [{ name: "", options: matches }];
  return (
    <Popover anchor={anchor} onClose={onClose} matchWidth className="dbui-options-editor" label={`Edit ${live.name}`}>
      <div className="dbui-option-field">
        {current.map((id) => { const o = options.find((x) => x.id === id); return o ? <OptionPill key={id} name={o.name} color={o.color} of={live} onRemove={() => write(current.filter((x) => x !== id))} /> : null; })}
        <input className="dbui-input bare" placeholder={current.length ? "" : "Search or create an option"} value={query} aria-label="Search options"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              if (composing(e)) return;
              e.preventDefault();
              // Ohne Eingabe ist man fertig. Sonst die Option dieses Namens, dann die, die so anfängt, erst dann eine neue.
              const hit = matches.find((o) => o.name.toLocaleLowerCase() === q) ?? matches.find((o) => o.name.toLocaleLowerCase().startsWith(q));
              if (!q) onClose();
              else if (hit) take(hit.id);
              else create();
            } else if (e.key === "Backspace" && !query && current.length) write(current.slice(0, -1));
          }} />
      </div>
      <div className="dbui-menu-scroll" role="listbox" aria-label="Options" aria-multiselectable={multi}>
        {groups.map((g) => (
          <div key={g.name}>
            {g.name && <div className="dbui-menu-heading">{g.name}</div>}
            {g.options.map((o) => (
              <button key={o.id} type="button" role="option" aria-selected={current.includes(o.id)} className="dbui-menu-item" onClick={() => choose(o.id)}>
                <OptionPill name={o.name} color={o.color} of={live} />
                {current.includes(o.id) && <span className="dbui-menu-check"><Icon name="check" /></span>}
              </button>
            ))}
          </div>
        ))}
        {q && !exact && (
          <button type="button" className="dbui-menu-item" onClick={create}>
            <span className="dbui-menu-label">Create</span><OptionPill name={query.trim()} color="gray" />
          </button>
        )}
        {!q && options.length === 0 && <p className="dbui-hint">Type to create an option</p>}
      </div>
    </Popover>
  );
}

function DateEditor({ row, prop, anchor, onClose }: CellEditorProps) {
  const { store } = useDB();
  const d = storedDate(row, prop);
  const save = (next: DateValue | null) => setValue(store, row.id, prop.id, next ? pv("date", next) : null);
  // BSD-621 (Elija 20.11.): Datum und Uhrzeit als Based-Felder (Textfeld + Based-Kalender bzw. Zeitliste,
  // @based/ui/native) statt <input type="date|datetime-local"> – kein System-Blau, keine Systemauswahl. Den Rahmen
  // zeigt allein das Feld mit dem Fokus; die Zelle darunter nimmt ihren zurück (styles.css).
  const time = d?.includeTime ?? false;
  // 22.12.2026: Das Monatsblatt steht sofort da (vorher ein leeres Feld „YYYY-MM-DD“ und ein Klick mehr). Es setzt das
  // Feld, in dem man zuletzt war; Enter nimmt den markierten Tag und schließt.
  const [side, setSide] = useState<"start" | "end">("start");
  const calendar = useRef<CalendarKeys>(null);
  const editing = side === "end" && d?.end !== undefined ? "end" : "start";
  const shown = d?.[editing] !== undefined ? toInputValue(d[editing]!, true) : "";
  // Das andere Ende rückt mit, wenn der Zeitraum sonst rückwärts liefe (withDate). Beim Tippen ist „2026-12-1“ schon ein
  // Datum: gerechnet wird deshalb immer vom Ende, wie es war, bevor man diese Seite anfasste.
  const other = useRef<{ of: "start" | "end"; at: number | undefined; wrote?: DateValue }>(undefined);
  const move = (which: "start" | "end", s: number) => {
    const opposite = which === "start" ? "end" : "start";
    const now = storedDate(store.blocks.get(row.id) ?? row, prop), last = other.current;
    // Steht inzwischen etwas anderes da, als hier zuletzt geschrieben wurde, gilt das andere Ende von dort.
    const foreign = !!last?.wrote && (last.wrote.start !== now?.start || last.wrote.end !== now?.end);
    if (last?.of !== which || foreign) other.current = { of: which, at: now?.[opposite] };
    const at = other.current!.at;
    const next = withDate(now && at !== undefined ? { ...now, [opposite]: at } : now, which === "start" ? { start: s } : { end: s });
    other.current!.wrote = next;
    save(next);
  };
  const toggle = (patch: Parameters<typeof withDate>[1]) => { other.current = undefined; save(withDate(d, patch)); };
  const pick = (day: string) => {
    const s = fromInputValue(time ? `${day}T${shown.slice(11, 16) || "00:00"}` : day);
    if (s !== undefined) {
      move(editing, s);
      if (!time && d?.end === undefined) onClose();
    }
  };
  const field = (which: "start" | "end", seconds: number | undefined, label: string) => {
    const full = seconds !== undefined ? toInputValue(seconds, true) : "";
    const day = full.slice(0, 10), clock = full.slice(11, 16);
    const put = (nextDay: string, nextClock: string) => {
      const s = fromInputValue(time && nextClock ? `${nextDay}T${nextClock}` : nextDay);
      if (s !== undefined) move(which, s);
    };
    return (
      <div className="dbui-field" onFocus={() => setSide(which)}>
        <span className="dbui-field-label">{label}</span>
        <span className="dbui-date-fields">
          <DateField bare className="dbui-input" aria-label={`${prop.name} ${which}`} value={day} onChange={(v) => { if (v) put(v, clock || "00:00"); }} />
          {time ? <TimeField className="dbui-input" aria-label={`${prop.name} ${which} time`} value={clock} onChange={(v) => { if (v) put(day || toInputValue(Date.now() / 1000 - 978_307_200, false), v); }} /> : null}
        </span>
      </div>
    );
  };
  return (
    <Popover anchor={anchor} onClose={onClose} className="dbui-date-editor" layoutKey={`${d?.end !== undefined}${time}`} label={`Edit ${prop.name}`}>
      <div className="dbui-date-form" onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.target as Element).matches('[data-field="time"]')) { e.preventDefault(); onClose(); return; }
        if (!(e.target as Element).matches('[data-field="date"]') || e.nativeEvent.isComposing || !calendar.current?.key(e)) return;
        e.preventDefault();
        if (e.key === "Enter") onClose();
      }}>
      {field("start", d?.start, d?.end !== undefined ? "Start" : "Date")}
      {d?.end !== undefined ? field("end", d.end, "End") : null}
      <DateCalendar value={shown.slice(0, 10)} onPick={pick} keys={calendar} />
      <div className="dbui-toggles">
        <label className="dbui-toggle"><input type="checkbox" checked={d?.end !== undefined} onChange={(e) => toggle(e.target.checked ? { end: d?.start ?? withDate(undefined, {}).start } : { end: undefined })} />End date</label>
        <label className="dbui-toggle"><input type="checkbox" checked={d?.includeTime ?? false} onChange={(e) => toggle({ includeTime: e.target.checked })} />Include time</label>
        <button type="button" className="dbui-btn ghost" style={{ marginLeft: "auto" }} disabled={!d} onClick={() => { save(null); onClose(); }}>Clear</button>
      </div>
      </div>
    </Popover>
  );
}

function ListEditor({ row, prop, anchor, onClose, kind }: CellEditorProps & { kind: "person" }) {
  const { store, db } = useDB();
  const ids = storedIDs(row, prop, kind);
  const [text, setText] = useState("");
  // BSD-216: Auswahl aus bekannten Personen statt frei getippter Kennung (Eingabe bleibt für neue Namen)
  const { people, assignees } = useContext(ShellSlots);
  const q = text.trim().toLowerCase();
  const agents = (assignees?.() ?? []).filter((a) => !ids.includes(a.value) && (!q || a.name.toLowerCase().includes(q)));
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => {
    if (!people) return;
    let live = true;
    people().then((n) => { if (live) setKnown(n); }, () => undefined);
    return () => { live = false; };
  }, [people]);
  const suggestions = useMemo(() => personSuggestions(rowsOf(store, db.id), db.properties, known, text, ids), [store, db, known, text, ids]);
  const save = (next: string[]) => setValue(store, row.id, prop.id, next.length ? pv(kind, next) : null);
  const add = (id: string) => { const t = id.trim(); if (t && !ids.includes(t)) save([...ids, t]); setText(""); };
  /** Steht schon da, auch wenn die Kennung anders lautet als der Name. */
  const named = (id: string) => (assignees?.().find((a) => a.value === id)?.name ?? personLabel(id)).toLowerCase() === q;
  const chosen = !!q && ids.some(named);
  /** Enter: wer genau so heißt wie ein Vorschlag, ist dieser Vorschlag (Agent, „Me“, bekannte Person), kein neuer Name. */
  const enter = () => {
    if (!q) return onClose();
    if (chosen) return setText("");
    if (q === "me") return add("me");
    add(agents.find((a) => a.name.toLowerCase() === q)?.value ?? suggestions.find((n) => n.toLowerCase() === q) ?? text);
  };
  return (
    <Popover anchor={anchor} onClose={onClose} matchWidth label={`Edit ${prop.name}`}>
      <div className="dbui-option-field">
        {ids.map((id) => <OptionPill key={id} name={personLabel(id)} color="gray" onRemove={() => save(ids.filter((x) => x !== id))} />)}
        <input className="dbui-input bare" value={text} placeholder="Add a person" aria-label="Add a person" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) { e.preventDefault(); enter(); } }} />
      </div>
      {!ids.includes("me") && <button type="button" className="dbui-menu-item" onClick={() => add("me")}><Icon name="person" />Me</button>}
      {[...agents.map((a) => ({ value: a.value, label: a.name, testID: "person-agent" })), ...suggestions.map((n) => ({ value: n, label: n, testID: "person-suggestion" }))].map((o) => (
        <button key={o.value} type="button" className="dbui-menu-item" data-testid={o.testID} onClick={() => add(o.value)}><Icon name="person" />{o.label}</button>
      ))}
      {text.trim() && !chosen && !suggestions.some((n) => n.toLowerCase() === text.trim().toLowerCase()) ? (
        <button type="button" className="dbui-menu-item" onClick={() => add(text)}><Icon name="plus" />{`Add “${text.trim()}”`}</button>
      ) : null}
    </Popover>
  );
}

function FilesEditor({ row, prop, anchor, onClose, mayWrite }: CellFieldProps) {
  const { store } = useDB();
  const host = useContext(ShellSlots).files;
  const files = storedFiles(row, prop);
  const [url, setURL] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const input = useRef<HTMLInputElement>(null);
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const save = (next: StoredFile[]) => setValue(store, row.id, prop.id, next.length ? pv("files", next) : null);
  // BSD-208: hochladen → Asset-Speicher der Shell; im Wert wie Swift `{name, asset: {id, name, size, mime}}`.
  const upload = async (list: File[]) => {
    if (!host || !list.length) return;
    setBusy(true);
    setError(undefined);
    const added: StoredFile[] = [];
    try {
      for (const f of list) {
        const id = await host.upload(f);
        added.push({ name: f.name, asset: { id, name: f.name, size: f.size, ...(f.type ? { mime: f.type } : {}) } });
      }
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e), left = list.slice(added.length).map((f) => f.name);
      setError(reason);
      if (!open.current) host.failed?.(`Couldn’t upload ${left.length === 1 ? `“${left[0]}”` : `${left.length} files`}. ${reason}`);
    } finally {
      // Auch nach einem Fehler: was schon oben ist, bleibt. Inzwischen kann gesperrt oder das Feld weg sein.
      if (added.length && mayWrite()) save([...storedFiles(store.blocks.get(row.id) ?? row, prop), ...added]);
      setBusy(false);
    }
  };
  const add = () => {
    const u = url.trim();
    if (!u) return;
    save([...files, { name: name.trim() || u.split("/").filter(Boolean).pop() || u, url: u }]);
    setURL(""); setName("");
  };
  return (
    <Popover anchor={anchor} onClose={onClose} label={`Edit ${prop.name}`} className="dbui-files-editor">
      {files.map((f, i) => (
        <div key={i} className="dbui-menu-item static">
          <Icon name="file" /><span className="dbui-menu-label">{f.name}</span>
          <button type="button" className="dbui-icon-btn" aria-label={`Remove ${f.name}`} onClick={() => save(files.filter((_, j) => j !== i))}><Icon name="trash" size={14} /></button>
        </div>
      ))}
      <input className="dbui-input" placeholder="Paste a link" aria-label="File link" value={url} onChange={(e) => setURL(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) add(); }} />
      <input className="dbui-input" placeholder="Name (optional)" aria-label="File name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) add(); }} />
      <button type="button" className="dbui-btn" onClick={add} disabled={!url.trim()}>Add link</button>
      {host ? (
        <>
          <button type="button" className="dbui-btn" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Uploading…" : "Upload file"}</button>
          <input ref={input} type="file" multiple hidden aria-label="Upload file" onChange={(e) => {
            const picked = [...(e.target.files ?? [])];
            // Sonst meldet der Browser dieselbe Datei nach einem Fehler nicht noch einmal.
            e.target.value = "";
            void upload(picked);
          }} />
        </>
      ) : null}
      {error ? <p role="alert" className="dbui-error">{error}</p> : null}
    </Popover>
  );
}

const RELATION_LIMIT = 50;

function RelationEditor({ row, prop, anchor, onClose }: CellEditorProps) {
  const { store, db, engine } = useDB();
  const live = db.properties.find((p) => p.id === prop.id) ?? prop;
  const target = live.relation ? store.databases.get(live.relation.databaseID) : undefined;
  const ids = storedIDs(row, live, "relation");
  const automatic = live.relation?.rowMatch && !ids.length ? engine.value(row, live, db) : undefined;
  const match = automatic?.t === "list" ? automatic.v[0] : undefined;
  const [query, setQuery] = useState("");
  // BSD-666: Der Store der Seite führt von der Ziel-Datenbank nur die verknüpften Zeilen; die Shell sucht die übrigen
  // (im Worker) und holt die Treffer vorher in den Store. Ohne Shell: der Store selbst.
  const { relations } = useContext(ShellSlots);
  const [remote, setRemote] = useState<{ target: string; query: string; ids: string[] | "failed" }>();
  // Enter gilt der getippten Suche. Sind ihre Treffer noch unterwegs, wird der erste verknüpft, sobald sie da sind;
  // vorher verknüpfte Enter den ersten Treffer der vorigen Suche.
  const waiting = useRef<string | null>(null);
  const answered = remote?.target === target?.id && remote?.query === query;
  const link = (id: string) => { waiting.current = null; setRelation(store, row.id, live.id, [...ids, id]); setQuery(""); };
  const linkNow = useRef(link);
  linkNow.current = link;
  const idsKey = ids.join(",");
  useEffect(() => {
    if (!relations || !target) return;
    let live = true;
    relations.candidates(target.id, query, RELATION_LIMIT, idsKey ? idsKey.split(",") : []).then((r) => {
      if (!live) return;
      setRemote({ target: target.id, query, ids: r });
      if (waiting.current === query && r[0]) linkNow.current(r[0]);
      waiting.current = null;
    }, () => {
      if (!live) return;
      waiting.current = null;
      setRemote({ target: target.id, query, ids: "failed" });
    });
    return () => { live = false; };
  }, [relations, target, query, idsKey]);
  const candidates = useMemo(() => {
    if (!target) return [];
    const q = query.trim().toLocaleLowerCase();
    if (relations) {
      // Bis die Antwort da ist, bleiben von der vorigen Suche nur Treffer stehen, die auch zur neuen passen.
      const found = remote?.target === target.id && remote.ids !== "failed" ? remote.ids : [];
      return found.flatMap((id) => { const b = store.blocks.get(id); return b && !ids.includes(id) && (remote!.query === query || titleOf(store, id).toLocaleLowerCase().includes(q)) ? [b] : []; });
    }
    const out: Block[] = [];
    for (const r of rowsOf(store, target.id)) {
      if (r.props?.isTemplate || ids.includes(r.id)) continue;
      if (q && !titleOf(store, r.id).toLocaleLowerCase().includes(q)) continue;
      out.push(r);
      if (out.length >= RELATION_LIMIT) break;
    }
    return out;
  }, [store, target, query, ids, relations, remote]);
  if (!target) {
    return (
      <Popover anchor={anchor} onClose={onClose} label={`Edit ${live.name}`}>
        <p className="dbui-hint">Choose a database for this relation in the property settings.</p>
      </Popover>
    );
  }
  return (
    <Popover anchor={anchor} onClose={onClose} matchWidth className="dbui-relation-editor" label={`Edit ${live.name}`}>
      <input className="dbui-input" placeholder={`Link a page in ${titleOf(store, target.blockID)}`} aria-label="Search pages" value={query}
        onChange={(e) => { waiting.current = null; setQuery(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || composing(e)) return;
          e.preventDefault();
          if (!query.trim()) onClose();
          else if (relations && !answered) waiting.current = query;
          else if (candidates[0]) link(candidates[0].id);
        }} />
      {live.relation?.rowMatch ? <p className="dbui-hint">{ids.length
        ? "Manual links take priority. Remove them to resume matching."
        : match?.t === "page" ? "Matched automatically to " + titleOf(store, match.v) + ". Pick a page to override." : "No unique match. Pick a page to link manually."}</p> : null}
      {ids.length > 0 && <div className="dbui-menu-heading">Linked</div>}
      {ids.map((id) => (
        <div key={id} className="dbui-menu-item static">
          <Icon name="open" /><span className="dbui-menu-label">{titleOf(store, id)}</span>
          <button type="button" className="dbui-icon-btn" aria-label={`Unlink ${titleOf(store, id)}`} onClick={() => { waiting.current = null; setRelation(store, row.id, live.id, ids.filter((x) => x !== id)); }}><Icon name="close" size={14} /></button>
        </div>
      ))}
      <div className="dbui-menu-heading">{live.relation?.limitOne ? "Pick one page" : "Pages"}</div>
      <div className="dbui-menu-scroll" role="listbox" aria-label="Pages">
        {candidates.map((r) => (
          <button key={r.id} type="button" role="option" aria-selected={false} className="dbui-menu-item" onClick={() => { waiting.current = null; setRelation(store, row.id, live.id, [...ids, r.id]); }}>
            <Icon name="plus" /><span className="dbui-menu-label">{titleOf(store, r.id)}</span>
          </button>
        ))}
        {relations && answered && remote?.ids === "failed" ? <p className="dbui-hint danger" role="alert">Couldn’t search. Change the text to try again.</p>
          : candidates.length === 0 && (!relations || answered) && <p className="dbui-hint">No pages</p>}
      </div>
    </Popover>
  );
}
