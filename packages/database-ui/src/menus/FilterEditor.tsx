// BSD-155: Filter bearbeiten – Bedingungen und verschachtelte Gruppen mit und/oder, Operatoren nach Typ
// (Formeln/Rollups nach Ergebnistyp, BSD-9), Wertfelder je Art. Schreibt über setFilter (ein Undo-Schritt).
import { type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  FILTER_OP_LABELS, RELATIVE_DATE_LABELS, filterOps, percentShown, personLabel, propertyOf, rowsOf, setFilter, titleOf,
  type DatabaseView, type FilterCondition, type FilterGroup, type PropertySchema,
} from "@based/core";
import { ShellSlots, useDB } from "../context.js";
import {
  EMPTY_FILTER, addItem, conditionItem, countConditions, conditionOf, groupItem, groupOf, newCondition, removeItem, replaceItem, setCombinator, valueKind,
  type Path,
} from "../logic/filters.js";
import { DateField } from "@based/ui/native";
import { fromInputValue, parseTextInput, personSuggestions, toInputValue } from "../logic/values.js";
import { composing, Icon, MenuItem, MenuSeparator, OptionPill, Popover, type Anchor } from "../ui.js";
import { focusAdjacentRule, focusRule, PropertyPicker } from "./PropertyPicker.js";

type Case = [string, unknown];
const caseOf = (v: unknown): Case | undefined => {
  if (!v || typeof v !== "object") return undefined;
  const k = Object.keys(v);
  const inner = (v as Record<string, unknown>)[k[0]!];
  return k.length === 1 ? [k[0]!, inner && typeof inner === "object" && "_0" in inner ? (inner as { _0: unknown })._0 : undefined] : undefined;
};

export function useResultType() {
  const { engine, db } = useDB();
  return (p: PropertySchema | undefined) => (p && (p.type === "formula" || p.type === "rollup") ? engine.resultType(db, p) : undefined);
}

const CHOICES = 8;

/** Ein Wert zum An- und Abwählen, gleich für Optionen, Personen und Seiten. */
function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="dbui-choice" aria-pressed={on} onClick={onClick}>{children}</button>;
}

/**
 * Wert eines Filters auf Personen oder verknüpfte Seiten: aus denen wählen, die es gibt. Gespeichert wird, was auch in
 * der Zelle steht (Kennung der Seite oder des Agenten, Name der Person). Vorher war es ein Textfeld; der getippte
 * Titel einer Seite passte auf keine Kennung, und die Ansicht war leer.
 */
function PickedField({ prop, kind, ids, onChange }: { prop: PropertySchema; kind: "people" | "relation"; ids: string[]; onChange: (ids: string[]) => void }) {
  const { store, db } = useDB();
  const { people, assignees, relations } = useContext(ShellSlots);
  const [query, setQuery] = useState("");
  const q = query.trim().toLocaleLowerCase();
  const target = prop.relation?.databaseID;
  const [found, setFound] = useState<{ target: string; query: string; ids: string[] | "failed" }>();
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => {
    if (kind !== "people" || !people) return;
    let live = true;
    people().then((n) => { if (live) setKnown(n); }, () => undefined);
    return () => { live = false; };
  }, [kind, people]);
  useEffect(() => {
    if (kind !== "relation" || !relations || !target) return;
    let live = true;
    relations.candidates(target, query, CHOICES, []).then((r) => { if (live) setFound({ target, query, ids: r }); }, () => { if (live) setFound({ target, query, ids: "failed" }); });
    return () => { live = false; };
  }, [kind, relations, target, query]);
  const choices = useMemo(() => {
    if (kind === "relation") {
      const all = relations ? (found && found.target === target && found.ids !== "failed" ? found.ids : []) : target ? rowsOf(store, target).filter((r) => !r.props?.isTemplate).map((r) => r.id) : [];
      return all.map((id) => ({ id, name: titleOf(store, id) || "Untitled" })).filter((c) => (relations && found?.query === query) || !q || c.name.toLocaleLowerCase().includes(q)).slice(0, CHOICES);
    }
    const agents = [{ value: "me", name: "Me" }, ...(assignees?.() ?? [])].filter((a) => !q || a.name.toLocaleLowerCase().includes(q)).map((a) => ({ id: a.value, name: a.name }));
    return [...agents, ...personSuggestions(rowsOf(store, db.id), db.properties, known, query, []).map((n) => ({ id: n, name: n }))].slice(0, CHOICES);
  }, [kind, relations, found, target, store, db, q, query, assignees, known]);
  const name = (id: string) => (kind === "relation" ? titleOf(store, id) || "Untitled" : personLabel(id));
  const toggle = (id: string) => onChange(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const ready = kind !== "relation" || !relations || (found?.target === target && found?.query === query);
  const failed = kind === "relation" && !!relations && ready && found?.ids === "failed";
  const free = choices.filter((c) => !ids.includes(c.id));
  return (
    <div className="dbui-option-choices" role="group" aria-label={prop.name}>
      {ids.map((id) => <Choice key={id} on onClick={() => toggle(id)}><OptionPill name={name(id)} color="gray" /></Choice>)}
      <input className="dbui-input" aria-label="Value" placeholder={kind === "relation" ? "Search pages" : "Search people"} value={query} onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || composing(e)) return;
          e.preventDefault();
          const hit = q && ready ? free.find((c) => c.name.toLocaleLowerCase() === q) ?? (choices.some((c) => c.name.toLocaleLowerCase() === q) ? undefined : free[0]) : undefined;
          if (hit) toggle(hit.id);
          if (ready && choices.length) setQuery("");
        }} />
      {free.map((c) => (
        <Choice key={c.id} on={false} onClick={() => { toggle(c.id); setQuery(""); }}><OptionPill name={c.name} color="gray" /></Choice>
      ))}
      {failed ? <span className="dbui-hint danger" role="alert">Couldn’t search. Change the text to try again.</span> : q && ready && !choices.length ? <span className="dbui-hint">{kind === "relation" ? "No pages" : "No people"}</span> : null}
    </div>
  );
}

/** Zahl einer Regel. Was keine Zahl ist, bleibt stehen und wird gesagt; beim Verlassen steht wieder da, was gilt. */
function NumberValue({ shown, format, onChange }: { shown: string; format: string | undefined; onChange: (value: unknown) => void }) {
  const [typed, setTyped] = useState<string>();
  const parsed = typed === undefined ? null : parseTextInput("number", typed, format);
  return (
    <span className="dbui-inline">
      <input className={"dbui-input" + (parsed === undefined ? " invalid" : "")} aria-label="Value" aria-invalid={parsed === undefined || undefined} inputMode="decimal" value={typed ?? shown}
        onChange={(e) => { setTyped(e.target.value); const n = parseTextInput("number", e.target.value, format); if (n !== undefined) onChange(n ?? undefined); }}
        onBlur={() => setTyped(undefined)} />
      {parsed === undefined && <span className="dbui-hint danger" role="alert">Enter a number</span>}
    </span>
  );
}

/** Text einer Regel: beim Tippen der eigene, danach der gespeicherte. */
function TextValue({ shown, onChange }: { shown: string; onChange: (value: unknown) => void }) {
  const [typed, setTyped] = useState<string>();
  return <input className="dbui-input" aria-label="Value" value={typed ?? shown} placeholder="Value"
    onChange={(e) => { setTyped(e.target.value); onChange(e.target.value ? { text: { _0: e.target.value } } : undefined); }} onBlur={() => setTyped(undefined)} />;
}

function ValueField({ cond, prop, onChange }: { cond: FilterCondition; prop: PropertySchema | undefined; onChange: (value: unknown) => void }) {
  const resultType = useResultType()(prop);
  const kind = valueKind(prop, cond.op, resultType);
  const v = caseOf(cond.value);
  switch (kind) {
    case "none": return null;
    case "checkbox":
      return (
        <select className="dbui-select" aria-label="Value" value={v?.[1] === false ? "false" : "true"} onChange={(e) => onChange({ bool: { _0: e.target.value === "true" } })}>
          <option value="true">Checked</option><option value="false">Unchecked</option>
        </select>
      );
    case "number":
      // Dieselbe Schreibweise wie in der Zelle: „2,5“ ist 2.5, und bei Prozent meint 25 die 25 %.
      return <NumberValue shown={v?.[0] === "number" ? String(prop?.numberFormat === "percent" ? percentShown(v[1] as number) : v[1]) : ""} format={prop?.numberFormat} onChange={onChange} />;
    case "date": {
      const rel = v?.[0] === "relative" ? (v[1] as string) : v?.[0] === "date" ? "exact" : "";
      return (
        <span className="dbui-inline">
          <select className="dbui-select" aria-label="Date" value={rel} onChange={(e) => {
            const x = e.target.value;
            if (x === "exact") onChange({ date: { _0: fromInputValue(toInputValue(Date.now() / 1000 - 978_307_200, false))! } });
            else if (x) onChange({ relative: { _0: x } });
            else onChange(undefined);
          }}>
            <option value="">Choose…</option>
            {Object.entries(RELATIVE_DATE_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            <option value="exact">Exact date</option>
          </select>
          {v?.[0] === "date" && <DateField className="dbui-input" aria-label="Exact date" value={toInputValue(v[1] as number, false)}
            onChange={(day) => { const s = fromInputValue(day); if (s !== undefined) onChange({ date: { _0: s } }); }} />}
        </span>
      );
    }
    case "options": {
      const ids = v?.[0] === "options" ? (v[1] as string[]) : [];
      const toggle = (id: string) => { const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]; onChange(next.length ? { options: { _0: next } } : undefined); };
      return (
        <div className="dbui-option-choices" role="group" aria-label="Options">
          {(prop?.options ?? []).map((o) => (
            <Choice key={o.id} on={ids.includes(o.id)} onClick={() => toggle(o.id)}><OptionPill name={o.name} color={o.color} of={prop} /></Choice>
          ))}
        </div>
      );
    }
    case "people": case "relation":
      return <PickedField prop={prop!} kind={kind} ids={v?.[0] === "options" ? (v[1] as string[]) : []} onChange={(ids) => onChange(ids.length ? { options: { _0: ids } } : undefined)} />;
    default: {
      const text = v?.[0] === "text" ? String(v[1]) : v?.[0] === "options" ? (v[1] as string[]).join(", ") : "";
      return <TextValue shown={text} onChange={onChange} />;
    }
  }
}

function ConditionRow({ cond, path, root, onSave }: { cond: FilterCondition; path: Path; root: FilterGroup; onSave: (g: FilterGroup) => void }) {
  const { db } = useDB();
  const rt = useResultType();
  const prop = propertyOf(db, cond.propertyID);
  const ops = prop ? filterOps(prop.type, rt(prop)) : ["isEmpty", "isNotEmpty"];
  const put = (c: FilterCondition) => onSave(replaceItem(root, path, conditionItem(c)));
  return (
    <div className="dbui-filter-row" data-testid="filter-condition">
      <select className="dbui-select" aria-label="Property" data-tip={prop?.name} value={cond.propertyID} onChange={(e) => {
        const p = propertyOf(db, e.target.value);
        if (p) put({ ...newCondition(p, rt(p)), id: cond.id });
      }}>
        {!prop && <option value={cond.propertyID}>Deleted property</option>}
        {db.properties.filter((p) => p.type !== "button").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <select className="dbui-select" aria-label="Operator" value={cond.op} onChange={(e) => {
        const next: FilterCondition = { ...cond, op: e.target.value };
        const before = valueKind(prop, cond.op, rt(prop)), after = valueKind(prop, next.op, rt(prop));
        if (after === "none" || before !== after) delete next.value;
        if (after === "checkbox" && next.value === undefined) next.value = { bool: { _0: true } };
        put(next);
      }}>
        {ops.map((op) => <option key={op} value={op}>{FILTER_OP_LABELS[op] ?? op}</option>)}
      </select>
      <ValueField key={cond.propertyID + ":" + cond.op} cond={cond} prop={prop} onChange={(value) => { const next = { ...cond } as FilterCondition; if (value === undefined) delete next.value; else next.value = value as FilterCondition["value"]; put(next); }} />
      <button type="button" className="dbui-icon-btn" aria-label="Remove filter" onClick={(e) => { focusAdjacentRule(e.currentTarget); onSave(removeItem(root, path)); }}><Icon name="trash" size={14} /></button>
    </div>
  );
}

function GroupEditor({ group, path, root, onSave, depth, onAdd }: {
  group: FilterGroup; path: Path; root: FilterGroup; onSave: (g: FilterGroup) => void; depth: number;
  /** Oberste Ebene: „Add filter rule“ führt zur Liste der Felder. */
  onAdd?: () => void;
}) {
  const { db } = useDB();
  const rt = useResultType();
  const first = db.properties.find((p) => p.type !== "button")!;
  return (
    <div className={"dbui-filter-group" + (depth > 0 ? " nested" : "")}>
      {group.items.map((item, i) => {
        const c = conditionOf(item), g = groupOf(item);
        return (
          <div key={c?.id ?? i} className="dbui-filter-line">
            <span className="dbui-filter-join">
              {i === 0 ? "Where" : i === 1 ? (
                <select className="dbui-select small" aria-label="Combine" value={group.combinator} onChange={(e) => onSave(setCombinator(root, path, e.target.value as "and" | "or"))}>
                  <option value="and">and</option><option value="or">or</option>
                </select>
              ) : group.combinator}
            </span>
            {c ? <ConditionRow cond={c} path={[...path, i]} root={root} onSave={onSave} />
              : g ? <GroupEditor group={g} path={[...path, i]} root={root} onSave={onSave} depth={depth + 1} />
              : <span className="dbui-hint">Filter from a newer version</span>}
          </div>
        );
      })}
      <div className="dbui-row-actions">
        <button type="button" className="dbui-btn ghost" onClick={() => (onAdd ? onAdd() : onSave(addItem(root, path, conditionItem(newCondition(first, rt(first))))))}><Icon name="plus" size={14} />Add filter rule</button>
        {depth === 0 && (
          <button type="button" className="dbui-btn ghost" onClick={() => onSave(addItem(root, path, groupItem({ combinator: "and", items: [conditionItem(newCondition(first, rt(first)))] })))}>
            <Icon name="plus" size={14} />Add filter group
          </button>
        )}
      </div>
    </div>
  );
}

/** Popover mit allen Filtern einer Ansicht. */
export function FilterEditor({ view, anchor, onClose }: { view: DatabaseView; anchor: Anchor; onClose: () => void }) {
  const { store } = useDB();
  // Jede Eingabe wird sofort gespeichert (Undo-Schritt je Änderung) und ändert den Filter, wie er gerade dasteht: Eine
  // eigene Kopie nähme Regeln, die inzwischen in einem anderen Fenster dazukamen, wieder weg.
  const draft = (store.views.get(view.id) ?? view).filter ?? EMPTY_FILTER;
  const save = (g: FilterGroup) => {
    const hadItems = draft.items.length > 0;
    setFilter(store, view.id, g);
    if (hadItems && g.items.length === 0) onClose();
  };
  const { db } = useDB();
  const rt = useResultType();
  const [adding, setAdding] = useState(false);
  const picking = adding || draft.items.length === 0;
  const added = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const add = (item: FilterGroup["items"][number]) => { added.current = true; save(addItem(draft, [], item)); setAdding(false); };
  useLayoutEffect(() => {
    if (picking || !added.current) return;
    added.current = false;
    focusRule(body.current, "[data-testid=filter-condition] :is([aria-label=Operator], [aria-label=Value], [aria-label=Date], .dbui-choice:first-child)");
  }, [picking]);
  const fields = db.properties.filter((p) => p.type !== "button");
  if (picking) return (
    <Popover anchor={anchor} onClose={onClose} label="Filters" layoutKey="pick">
      <PropertyPicker title="Filter by" properties={fields} onPick={(p) => add(conditionItem(newCondition(p, rt(p))))}>
        <MenuSeparator />
        <MenuItem icon={<Icon name="plus" />} onClick={() => add(groupItem({ combinator: "and", items: [conditionItem(newCondition(fields[0]!, rt(fields[0])))] }))}>Add filter group</MenuItem>
      </PropertyPicker>
    </Popover>
  );
  return (
    <Popover anchor={anchor} onClose={onClose} className="dbui-filter-editor" label="Filters" layoutKey={countConditions(draft)}>
      <div ref={body}><GroupEditor group={draft} path={[]} root={draft} onSave={save} depth={0} onAdd={() => setAdding(true)} /></div>
      <button type="button" className="dbui-btn ghost danger" onClick={() => { save(EMPTY_FILTER); onClose(); }}>Delete all filters</button>
    </Popover>
  );
}
