// BSD-155: Menü einer Property (Spaltenkopf): umbenennen, Typ ändern (mit Verlust-Warnung über
// conversionLoss), Einstellungen je Typ (Optionen, Zahlformat, Formel, Relation, Rollup, Datum, ID),
// sortieren, filtern, gruppieren, verstecken, duplizieren, löschen.
import { useContext, useEffect, useRef, useState } from "react";
import {
  ADDABLE_PROPERTY_TYPES, CALCULATION_LABELS, ENUMS, Formula, NUMBER_FORMAT_LABELS, NUMBER_FORMATS, PROPERTY_TYPE_LABELS, addOption, addProperty,
  changePropertyType, conversionLoss, deleteOption, deleteProperty, duplicateProperty, filledCellCount, makeRelationTwoWay, plainText,
  placeProperty, relationLimitViolations, renameProperty, setFilter, setGroupBy, setPropertyVisible, setRelationLimitOne, setRelationTarget, setRollup,
  setPropertyAutofill, setSorts, titleOf, updateOption, updateProperty, valueCase, visiblePropertyIDs, wouldCreateRollupCycle,
  type DatabaseView, type PropertySchema,
} from "@based/core";
import { ShellSlots, useDB } from "../context.js";
import { AUTOFILL_TYPES } from "../logic/autofill.js";
import { addItem, conditionItem, EMPTY_FILTER, newCondition } from "../logic/filters.js";
import { composing, Confirm, Icon, MenuItem, MenuLabel, MenuSeparator, OptionPill, leaveOnEnter, PROPERTY_ICONS, Popover, type Anchor } from "../ui.js";
import { useResultType } from "./FilterEditor.js";

const DATE_FORMATS: [string, string][] = [["", "Full date"], ["MMM D, YYYY", "Month day, year"], ["MM/DD/YYYY", "Month/Day/Year"], ["DD/MM/YYYY", "Day/Month/Year"], ["YYYY/MM/DD", "Year/Month/Day"], ["YYYY-MM-DD", "ISO"]];
const COLORS = ENUMS.TColor.filter((c) => !c.endsWith("Background"));

/** Schreibfehler in einer Formel, auch ohne eine Zeile, an der sie sich ausrechnen ließe. */
export function formulaSyntaxError(src: string): string | undefined {
  if (!src.trim()) return undefined;
  try { new Formula(src); return undefined; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

export function TypeMenu({ current, onPick }: { current?: string; onPick: (type: string) => void }) {
  return (
    <div className="dbui-menu-scroll" role="menu" aria-label="Property type">
      {ADDABLE_PROPERTY_TYPES.map((t) => (
        <MenuItem key={t} icon={<Icon name={PROPERTY_ICONS[t] ?? "text"} />} selected={t === current} onClick={() => onPick(t)} testID={`type-${t}`}>
          {PROPERTY_TYPE_LABELS[t] ?? t}
        </MenuItem>
      ))}
    </div>
  );
}

function OptionsConfig({ p }: { p: PropertySchema }) {
  const { store, db } = useDB();
  const [name, setName] = useState("");
  const [asked, setAsked] = useState<{ id: string; name: string; n: number; anchor: Anchor } | null>(null);
  // Wie beim Löschen einer Property: fragen, sobald Zeilen ihren Wert verlören.
  const remove = (o: { id: string; name: string }, anchor: HTMLElement) => {
    const n = store.children("d:" + db.id).filter((id) => { const v = valueCase(store.blocks.get(id)?.values?.[p.id])?.[1]; return v === o.id || (Array.isArray(v) && (v as unknown[]).includes(o.id)); }).length;
    if (n > 0) setAsked({ ...o, n, anchor }); else deleteOption(store, db.id, p.id, o.id);
  };
  const groupOf = (id: string) => p.statusGroups?.find((g) => g.optionIDs.includes(id))?.id;
  return (
    <div className="dbui-config-section">
      <MenuLabel>Options</MenuLabel>
      {(p.options ?? []).map((o) => (
        <div key={o.id} className="dbui-option-config">
          <OptionPill name={o.name} color={o.color} of={p} />
          <input className="dbui-input small" aria-label={`Rename ${o.name}`} defaultValue={o.name} onKeyDown={leaveOnEnter}
            onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== o.name) updateOption(store, db.id, p.id, o.id, (x) => { x.name = t; }); }} />
          <select className="dbui-select small" aria-label={`Color of ${o.name}`} value={o.color} onChange={(e) => updateOption(store, db.id, p.id, o.id, (x) => { x.color = e.target.value; })}>
            {COLORS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {p.type === "status" && p.statusGroups && (
            <select className="dbui-select small" aria-label={`Group of ${o.name}`} value={groupOf(o.id) ?? ""} onChange={(e) => updateProperty(store, db.id, p.id, (s) => {
              for (const g of s.statusGroups ?? []) g.optionIDs = g.optionIDs.filter((x) => x !== o.id);
              s.statusGroups?.find((g) => g.id === e.target.value)?.optionIDs.push(o.id);
            }, "Move option")}>
              {p.statusGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          )}
          <button type="button" className="dbui-icon-btn" aria-label={`Delete option ${o.name}`} onClick={(e) => remove(o, e.currentTarget)}><Icon name="trash" size={14} /></button>
        </div>
      ))}
      <input className="dbui-input" placeholder="Add an option" aria-label="Add an option" value={name} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !composing(e) && name.trim()) { addOption(store, db.id, p.id, name); setName(""); } }} />
      {asked && <Confirm anchor={asked.anchor} message={`Delete “${asked.name}”? ${asked.n} ${asked.n === 1 ? "page uses" : "pages use"} it and will lose the value.`} confirmLabel="Delete" onConfirm={() => deleteOption(store, db.id, p.id, asked.id)} onClose={() => setAsked(null)} />}
    </div>
  );
}

function FormulaConfig({ p }: { p: PropertySchema }) {
  const { store, db, engine } = useDB();
  // Nur, was hier getippt wurde: sonst schriebe das Schließen die alte Formel über eine, die inzwischen von woanders kam.
  const [typed, setSrc] = useState<string>();
  const src = typed ?? p.formula ?? "";
  const first = engine.store.children("d:" + db.id)[0];
  // Ohne „Done“ verlassen (Klick daneben, Escape, anderes Menü): das Getippte bleibt, wie beim Namen der Property.
  const last = useRef(typed);
  last.current = typed;
  const save = useRef(() => {});
  save.current = () => {
    const now = store.databases.get(db.id)?.properties.find((x) => x.id === p.id);
    const next = last.current;
    if (next !== undefined && now?.type === "formula" && next !== (now.formula ?? "")) updateProperty(store, db.id, p.id, (x) => { x.formula = next; }, "Edit formula");
  };
  useEffect(() => () => save.current(), []);
  const err = first ? (engine.valueById(first, p.id), engine.error(first, p.id))?.message : formulaSyntaxError(p.formula ?? "");
  return (
    <div className="dbui-config-section">
      <MenuLabel>Formula</MenuLabel>
      <textarea className="dbui-input dbui-code" rows={4} aria-label="Formula" value={src} onChange={(e) => setSrc(e.target.value)} spellCheck={false} />
      <div className="dbui-row-actions">
        <span className="dbui-hint">{db.properties.filter((x) => x.id !== p.id).slice(0, 6).map((x) => `prop("${x.name}")`).join(" · ")}</span>
        <button type="button" className="dbui-btn primary" onClick={() => { save.current(); setSrc(undefined); }}>Done</button>
      </div>
      {err && src === (p.formula ?? "") && <p className="dbui-hint danger" role="alert">{err}</p>}
    </div>
  );
}

function RelationConfig({ p }: { p: PropertySchema }) {
  const { store, db } = useDB();
  const rel = p.relation;
  const target = rel ? store.databases.get(rel.databaseID) : undefined;
  const violations = rel?.limitOne ? relationLimitViolations(store, db.id, p.id).length : 0;
  // Alle Datenbanken des Workspaces, nicht nur die dieser Seite: die Shell liefert die Liste und holt die gewählte
  // in den Store der Seite (wie bei der Dashboard-Quelle, BSD-216).
  const { databases, relations } = useContext(ShellSlots);
  const [listed, setListed] = useState<{ id: string; title: string; path?: string }[]>([]);
  useEffect(() => {
    if (!databases) return;
    let live = true;
    databases.list().then((l) => { if (live) setListed(l); }, () => undefined);
    return () => { live = false; };
  }, [databases]);
  const local = [...store.databases.values()].map((d) => ({ id: d.id, title: plainText(d.title) || titleOf(store, d.blockID) }));
  const choices = [...local, ...listed.filter((d) => !store.databases.has(d.id)).map((d) => ({ id: d.id, title: d.path ? `${d.title} — ${d.path}` : d.title }))];
  // Es gilt die letzte Wahl, auch wenn die Datenbank einer früheren erst danach geladen ist.
  const latest = useRef(0);
  const [pending, setPending] = useState<string>();
  const [failed, setFailed] = useState(false);
  const choose = async (id: string) => {
    const mine = ++latest.current;
    setFailed(false);
    // BSD-666: als Relationsziel nur den Datenbank-Record holen, nicht alle Zeilen (verknüpfte kommen beim Verknüpfen).
    if (id && !store.databases.has(id) && (relations || databases)) {
      setPending(id);
      const got = await (relations ? relations.includeTarget(id) : databases!.include(id)).catch(() => false);
      if (mine !== latest.current) return;
      setPending(undefined);
      if (!got) { setFailed(true); return; }
    } else setPending(undefined);
    setRelationTarget(store, db.id, p.id, id || undefined);
  };
  return (
    <div className="dbui-config-section">
      <MenuLabel>Related database</MenuLabel>
      <select className="dbui-select" aria-label="Related database" value={pending ?? rel?.databaseID ?? ""} onChange={(e) => void choose(e.target.value)}>
        <option value="">Choose…</option>
        {choices.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
      </select>
      {failed && <p className="dbui-hint danger" role="alert">Couldn’t load that database. Choose it again.</p>}
      {rel && (
        <>
          <label className="dbui-toggle"><input type="checkbox" checked={rel.limitOne === true} onChange={(e) => setRelationLimitOne(store, db.id, p.id, e.target.checked)} />Limit to 1 page</label>
          {violations > 0 && <p className="dbui-hint">{violations} pages link more than one</p>}
          {rel.rowMatch ? <p className="dbui-hint">One-way matching is on. Manage it in Library → Manage types.</p> : rel.syncedPropertyID
            ? <p className="dbui-hint">Shown on {target ? plainText(target.title) || "Untitled" : "?"} as “{target?.properties.find((x) => x.id === rel.syncedPropertyID)?.name}”</p>
            : <button type="button" className="dbui-btn" onClick={() => makeRelationTwoWay(store, db.id, p.id)}>Show on {target ? plainText(target.title) || "Untitled" : "other database"}</button>}
        </>
      )}
    </div>
  );
}

function RollupConfig({ p }: { p: PropertySchema }) {
  const { store, db } = useDB();
  const relations = db.properties.filter((x) => x.type === "relation" && x.relation);
  const cfg = p.rollup;
  const rel = relations.find((x) => x.id === cfg?.relationPropertyID) ?? relations[0];
  const target = rel?.relation ? store.databases.get(rel.relation.databaseID) : undefined;
  const fn = cfg?.function ?? "showOriginal";
  const targetProp = cfg?.targetPropertyID ?? target?.properties[0]?.id ?? "title";
  // Eine Wahl, mit der die Property von sich selbst abhinge, wird nicht übernommen; der Hinweis nennt den Grund.
  const [refused, setRefused] = useState(false);
  const save = (relationPropertyID: string, targetPropertyID: string, f: string) => {
    const bad = wouldCreateRollupCycle(store, db.id, p.id, relationPropertyID, targetPropertyID);
    setRefused(bad);
    if (!bad) setRollup(store, db.id, p.id, { relationPropertyID, targetPropertyID, function: f });
  };
  if (!rel) return <p className="dbui-hint">Add a relation first.</p>;
  const cycle = wouldCreateRollupCycle(store, db.id, p.id, rel.id, targetProp);
  return (
    <div className="dbui-config-section">
      <label className="dbui-field"><span className="dbui-field-label">Relation</span>
        <select className="dbui-select" aria-label="Rollup relation" value={rel.id} onChange={(e) => save(e.target.value, "title", fn)}>
          {relations.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>
      <label className="dbui-field"><span className="dbui-field-label">Property</span>
        <select className="dbui-select" aria-label="Rollup property" value={targetProp} onChange={(e) => save(rel.id, e.target.value, fn)}>
          {(target?.properties ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      <label className="dbui-field"><span className="dbui-field-label">Calculate</span>
        <select className="dbui-select" aria-label="Rollup function" value={fn} onChange={(e) => save(rel.id, targetProp, e.target.value)}>
          {Object.entries(CALCULATION_LABELS).filter(([k]) => k !== "none").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {(cycle || refused) && <p className="dbui-hint danger" role="alert">This rollup would depend on itself.</p>}
      {!cfg && <button type="button" className="dbui-btn" onClick={() => save(rel.id, targetProp, fn)}>Apply</button>}
    </div>
  );
}

/** Einstellungen je Typ (ohne Umbenennen/Typ). */
export function PropertyConfig({ p }: { p: PropertySchema }) {
  const { store, db } = useDB();
  switch (p.type) {
    case "select": case "multiSelect": case "status": return <OptionsConfig p={p} />;
    case "formula": return <FormulaConfig p={p} />;
    case "relation": return <RelationConfig p={p} />;
    case "rollup": return <RollupConfig p={p} />;
    case "number":
      return (
        <label className="dbui-field"><span className="dbui-field-label">Number format</span>
          <select className="dbui-select" aria-label="Number format" value={p.numberFormat ?? "number"} onChange={(e) => updateProperty(store, db.id, p.id, (x) => { if (e.target.value === "number") delete x.numberFormat; else x.numberFormat = e.target.value; }, "Number format")}>
            {NUMBER_FORMATS.map((f) => <option key={f} value={f}>{NUMBER_FORMAT_LABELS[f]}</option>)}
          </select>
        </label>
      );
    case "date": case "createdTime": case "lastEditedTime":
      return (
        <label className="dbui-field"><span className="dbui-field-label">Date format</span>
          <select className="dbui-select" aria-label="Date format" value={p.dateFormat ?? ""} onChange={(e) => updateProperty(store, db.id, p.id, (x) => { if (e.target.value) x.dateFormat = e.target.value; else delete x.dateFormat; }, "Date format")}>
            {DATE_FORMATS.map(([f, l]) => <option key={f} value={f}>{l}</option>)}
          </select>
        </label>
      );
    case "uniqueID":
      return (
        <label className="dbui-field"><span className="dbui-field-label">Prefix</span>
          <input className="dbui-input" aria-label="ID prefix" defaultValue={p.idPrefix ?? ""} onKeyDown={leaveOnEnter} onBlur={(e) => { const t = e.target.value.trim(); if (t !== (p.idPrefix ?? "")) updateProperty(store, db.id, p.id, (x) => { if (t) x.idPrefix = t; else delete x.idPrefix; }, "ID prefix"); }} />
        </label>
      );
    default: return null;
  }
}

/** Menü am Spaltenkopf bzw. in den Ansichts-Einstellungen. */
export function PropertyMenu({ p, view, anchor, onClose, onAutofill }: { p: PropertySchema; view: DatabaseView; anchor: Anchor; onClose: () => void; onAutofill?: (() => void) | undefined }) {
  const { store, db, locked, readOnly } = useDB();
  const rt = useResultType();
  const [page, setPage] = useState<"main" | "type" | "config">("main");
  const [confirm, setConfirm] = useState<{ message: string; label: string; run: () => void } | null>(null);
  // Nur, was hier getippt wurde: sonst schriebe das Schließen den alten Namen über einen, der inzwischen von einem
  // anderen Gerät oder durch ⌘Z kam.
  const [typed, setName] = useState<string>();
  const name = typed ?? p.name;
  const isTitle = p.type === "title";
  const order = view.type === "table" && !isTitle ? visiblePropertyIDs(view, db) : [];
  const at = order.indexOf(p.id);
  const left = at > 0 && !(at === 1 && db.properties.find((x) => x.id === order[0])?.type === "title") ? order[at - 1] : undefined;
  const right = at >= 0 ? order[at + 1] : undefined;
  const { ai } = useContext(ShellSlots);
  const pickType = (type: string) => {
    if (type === p.type) return setPage("main");
    const loss = conversionLoss(store, db.id, p.id, type);
    const run = () => { changePropertyType(store, db.id, p.id, type); setPage("config"); };
    if (loss > 0) setConfirm({ message: `${loss} ${loss === 1 ? "cell" : "cells"} will lose ${loss === 1 ? "its value" : "their values"}. Change the type to ${PROPERTY_TYPE_LABELS[type] ?? type}?`, label: "Change type", run });
    else run();
  };
  const remove = () => {
    const n = filledCellCount(store, db.id, p.id);
    const run = () => { deleteProperty(store, db.id, p.id); onClose(); };
    if (n > 0) setConfirm({ message: `Delete “${p.name}”? ${n} ${n === 1 ? "page has" : "pages have"} a value.`, label: "Delete", run });
    else run();
  };
  // Der getippte Name gilt auch ohne Enter, egal womit das Menü zugeht (außer beim Löschen, C11-13).
  const rename = () => { if (typed !== undefined) { renameProperty(store, db.id, p.id, typed); setName(undefined); } };
  const act = (run: () => void) => () => { rename(); run(); onClose(); };
  return (
    <Popover anchor={anchor} onClose={act(() => undefined)} className="dbui-property-menu" label={`Property ${p.name}`}>
      {page === "main" && (
        <>
          <div className="dbui-option-field">
            <span className="dbui-menu-icon" aria-hidden><Icon name={PROPERTY_ICONS[p.type] ?? "text"} /></span>
            <input className="dbui-input bare" aria-label="Property name" value={name} disabled={locked} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) { e.preventDefault(); act(() => undefined)(); } }} />
          </div>
          {!locked && !isTitle && <MenuItem icon={<Icon name="settings" />} onClick={() => setPage("type")} hint={PROPERTY_TYPE_LABELS[p.type] ?? p.type} testID="property-type">Type</MenuItem>}
          {!locked && ["select", "multiSelect", "status", "formula", "relation", "rollup", "number", "date", "createdTime", "lastEditedTime", "uniqueID"].includes(p.type) &&
            <MenuItem icon={<Icon name="settings" />} onClick={() => setPage("config")} testID="property-edit">Edit property</MenuItem>}
          {!readOnly && <><MenuSeparator />
          <MenuItem icon={<Icon name="arrowUp" />} onClick={act(() => { setSorts(store, view.id, [{ propertyID: p.id, ascending: true }]); })}>Sort ascending</MenuItem>
          <MenuItem icon={<Icon name="arrowDown" />} onClick={act(() => { setSorts(store, view.id, [{ propertyID: p.id, ascending: false }]); })}>Sort descending</MenuItem>
          <MenuItem icon={<Icon name="filter" />} onClick={() => { rename(); setFilter(store, view.id, addItem(view.filter ?? EMPTY_FILTER, [], conditionItem(newCondition(p, rt(p))))); onClose(); if (anchor instanceof Element) anchor.closest(".dbui-root")?.dispatchEvent(new Event("dbui:filter")); }}>Filter</MenuItem>
          {p.type !== "button" && <MenuItem icon={<Icon name="group" />} onClick={act(() => { setGroupBy(store, view.id, { propertyID: p.id }); })}>Group</MenuItem>}
          {!isTitle && <MenuItem icon={<Icon name="eyeOff" />} onClick={act(() => { setPropertyVisible(store, view.id, p.id, false); })}>Hide in view</MenuItem>}</>}
          {!locked && (
            <>
              <MenuSeparator />
              {/* Dasselbe wie Ziehen im Kopf, für die Tastatur (22.12.2026). Der Name bleibt vorn. */}
              {left && <MenuItem icon={<Icon name="arrowLeft" />} testID="property-left" onClick={act(() => { placeProperty(store, view, p.id, { before: left }); })}>Move left</MenuItem>}
              {right && <MenuItem icon={<Icon name="arrowRight" />} testID="property-right" onClick={act(() => { placeProperty(store, view, p.id, { after: right }); })}>Move right</MenuItem>}
              <MenuItem icon={<Icon name="plus" />} onClick={act(() => { addProperty(store, db.id, "Property", "text", { after: p.id, showIn: view.id }); })}>Insert right</MenuItem>
              {AUTOFILL_TYPES.has(p.type) && ai?.available() && onAutofill ? (
                <MenuItem icon={<Icon name="sparkle" />} testID="property-autofill" onClick={act(() => { onAutofill(); })}>Autofill with AI…</MenuItem>
              ) : null}
              {/* 14.12.2026: KI-Spalte füllt neue Zeilen selbst. Text ohne Anweisung: erst der Dialog (dort steht die Anweisung). */}
              {AUTOFILL_TYPES.has(p.type) && ai?.available() ? (
                <MenuItem icon={<Icon name="sparkle" />} selected={p.autofill?.auto === true} testID="property-autofill-new" onClick={act(() => {
                  if (p.autofill?.auto) setPropertyAutofill(store, db.id, p.id, { auto: false });
                  else if (p.type === "text" && !p.autofill?.instruction?.trim()) onAutofill?.();
                  else setPropertyAutofill(store, db.id, p.id, { auto: true });
                })}>Fill new rows with AI</MenuItem>
              ) : null}
              {!isTitle && <MenuItem icon={<Icon name="copy" />} onClick={act(() => { duplicateProperty(store, db.id, p.id); })}>Duplicate property</MenuItem>}
              {!isTitle && <MenuItem icon={<Icon name="trash" />} danger onClick={remove} testID="property-delete">Delete property</MenuItem>}
            </>
          )}
        </>
      )}
      {page === "type" && (
        <>
          <button type="button" className="dbui-back" onClick={() => setPage("main")}><Icon name="chevronRight" size={12} /> Type</button>
          <TypeMenu current={p.type} onPick={pickType} />
        </>
      )}
      {page === "config" && (
        <>
          <button type="button" className="dbui-back" onClick={() => setPage("main")}><Icon name="chevronRight" size={12} /> {p.name}</button>
          <LiveConfig id={p.id} />
        </>
      )}
      {confirm && <Confirm anchor={anchor} message={confirm.message} confirmLabel={confirm.label} onConfirm={confirm.run} onClose={() => setConfirm(null)} />}
    </Popover>
  );
}

/** Einstellungen der aktuellen Fassung der Property (nach Typwechsel neu gelesen). */
function LiveConfig({ id }: { id: string }) {
  const { db } = useDB();
  const p = db.properties.find((x) => x.id === id);
  return p ? <><PropertyConfig p={p} /><DescriptionField p={p} /></> : null;
}

function DescriptionField({ p }: { p: PropertySchema }) {
  const { store, db } = useDB();
  return (
    <label className="dbui-field"><span className="dbui-field-label">Description</span>
      <input className="dbui-input" aria-label="Description" defaultValue={p.description ?? ""} onKeyDown={leaveOnEnter}
        onBlur={(e) => { const t = e.target.value.trim(); if (t !== (p.description ?? "")) updateProperty(store, db.id, p.id, (x) => { if (t) x.description = t; else delete x.description; }, "Description"); }} />
    </label>
  );
}

/** „+“ im Tabellenkopf: Typ wählen → Property anlegen (sichtbar in dieser Ansicht) → Name (und Einstellungen) der neuen. */
const NEEDS_SETUP = new Set(["relation", "rollup", "formula"]);

/** Name der gerade angelegten Property, ganz markiert: Tippen ersetzt „Number“, Enter schließt. */
function NewName({ id, onDone }: { id: string; onDone: () => void }) {
  const { store, db } = useDB();
  const p = db.properties.find((x) => x.id === id);
  const [typed, setTyped] = useState<string>();
  // Übernommen wird beim Verlassen des Popovers, auch durch Klick daneben oder Escape (wie im Menü der Property).
  const last = useRef<string>(undefined);
  last.current = typed;
  useEffect(() => () => { const t = last.current; if (t?.trim() && store.databases.get(db.id)?.properties.some((x) => x.id === id)) renameProperty(store, db.id, id, t); }, [store, db.id, id]);
  return p ? (
    <div className="dbui-option-field">
      <span className="dbui-menu-icon" aria-hidden><Icon name={PROPERTY_ICONS[p.type] ?? "text"} /></span>
      <input className="dbui-input bare" aria-label="Property name" value={typed ?? p.name} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) { e.preventDefault(); onDone(); } }} />
    </div>
  ) : null;
}

export function AddPropertyMenu({ view, anchor, onClose, onAdded }: { view: DatabaseView; anchor: Anchor; onClose: () => void; onAdded?: (id: string) => void }) {
  const { store, db } = useDB();
  // 26. 12.: Nach dem Anlegen steht der Name zum Tippen bereit. Vorher ging der Fokus in die Tabelle, und wer den Namen
  // der Spalte gleich tippte, überschrieb damit den Namen der ersten Zeile.
  // Relation, Rollup und Formel sind ohne Einstellung leer: dort stehen darunter gleich die Einstellungen.
  const [added, setAdded] = useState<{ id: string; type: string } | null>(null);
  if (added) {
    return (
      <Popover key="setup" anchor={anchor} onClose={onClose} className="dbui-property-menu" label={`New ${PROPERTY_TYPE_LABELS[added.type] ?? "property"}`}>
        <NewName id={added.id} onDone={onClose} />
        {NEEDS_SETUP.has(added.type) && <LiveConfig id={added.id} />}
      </Popover>
    );
  }
  return (
    <Popover key="type" anchor={anchor} onClose={onClose} className="dbui-property-menu" label="New property">
      <MenuLabel>New property</MenuLabel>
      <TypeMenu onPick={(type) => {
        const id = addProperty(store, db.id, PROPERTY_TYPE_LABELS[type] ?? "Property", type, { showIn: view.id });
        if (id) onAdded?.(id);
        if (id) setAdded({ id, type });
        else onClose();
      }} />
    </Popover>
  );
}
