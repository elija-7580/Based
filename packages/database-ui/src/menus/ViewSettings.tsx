// BSD-155: Einstellungen einer Ansicht (Swift ViewSettingsView): Name, Layout, Properties, Gruppierung,
// Karten, Diagramm, Dashboard-Widgets, Sperre, Duplizieren/Löschen. Alles über Store-Transaktionen.
import { useContext, useRef, useState } from "react";
import { CHART_THEMES } from "../layouts/Chart.js";
import {
  CALENDAR_PROPERTY_TYPES, DASHBOARD_COLUMNS, PROPERTY_TYPE_LABELS, TIMELINE_SCALES, calendarDateProperty, addDashboardWidget, deleteView, duplicateView, placeProperty, removeDashboardWidget,
  renameView, setAllPropertiesVisible, setDashboardWidgetWidth, setDatabaseLocked, setGroupBy, setSubItems, setSwimlanes, setPropertyVisible, subItemsOf,
  setViewType, updateChart, updateView, visiblePropertyIDs, valueCase, WIDGET_TYPES,
  type DatabaseView,
} from "@based/core";
import { InlineView, ShellSlots, useDB } from "../context.js";
import { hasAppRows } from "../logic/appRows.js";
import { openModeOf } from "../logic/peek.js";
import { MAP_HEIGHTS } from "../map/geo.js";
import { mapProperty } from "../layouts/Map.js";
import { groupable, groupProperty } from "../layouts/shared.js";
import { AddPropertyMenu, PropertyMenu } from "./PropertyMenu.js";
import { PropertyPicker } from "./PropertyPicker.js";
import { composing, Icon, leaveOnEnter, MenuItem, MenuLabel, MenuSeparator, Popover, VIEW_ICONS, type Anchor } from "../ui.js";

export const LAYOUTS = ["table", "board", "list", "gallery", "chart", "calendar", "timeline", "form", "map"];
const LAYOUT_LABELS: Record<string, string> = { table: "Table", board: "Board", list: "List", gallery: "Gallery", chart: "Chart", calendar: "Calendar", timeline: "Timeline", dashboard: "Dashboard", form: "Form", map: "Map" };

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return <label className="dbui-toggle"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
}

/** Ein Zeichen am Ende der Zeile einer Eigenschaft. */
function LineButton({ label, icon, size = 12, pressed, disabled = false, opens, onClick }: { label: string; icon: string; size?: number; pressed?: boolean; disabled?: boolean; /** Öffnet ein Menü an sich. */ opens?: boolean; onClick: (at: HTMLButtonElement) => void }) {
  return <button type="button" className="dbui-icon-btn" aria-label={label} aria-pressed={pressed} aria-haspopup={opens ? "dialog" : undefined} disabled={disabled} onClick={(e) => onClick(e.currentTarget)}><Icon name={icon} size={size} /></button>;
}

function PropertiesSection({ view }: { view: DatabaseView }) {
  const { store, db, locked } = useDB();
  // 28. 12. 2026: Am Telefon gibt es keinen Tabellenkopf, dort ließ sich keine Eigenschaft anlegen oder umbenennen
  // (Fund der KI-Tester). Hier stehen beide Menüs des Kopfs, in jedem Layout.
  const [menu, setMenu] = useState<{ id?: string; anchor: Anchor }>();
  const chosen = menu?.id === undefined ? undefined : db.properties.find((p) => p.id === menu.id);
  const visible = visiblePropertyIDs(view, db);
  // The task table can present the default assignee column earlier. Save that order only
  // when the user actually changes columns, together with the change in a single undo step.
  const columns = view.properties;
  const adapted = columns && store.views.get(view.id)?.properties?.some((p, i) => columns[i]?.id !== p.id);
  const move = (id: string, to: number) => {
    const next = visible[to];
    if (next) placeProperty(store, view, id, to < visible.indexOf(id) ? { before: next } : { after: next });
  };
  const toggle = (id: string, on: boolean) => {
    if (!adapted) return setPropertyVisible(store, view.id, id, on);
    updateView(store, view.id, next => {
      // Eine neue Spalte steht noch nicht in der gespeicherten Liste und kommt dann hinten dazu.
      next.properties = columns.some(p => p.id === id) ? columns.map(p => p.id === id ? { ...p, visible: on } : p) : [...columns, { id, visible: on }];
    }, on ? "Show property" : "Hide property");
  };
  const titleID = db.properties.find((p) => p.type === "title")?.id;
  const ordered = [...visible.flatMap((id) => db.properties.find((p) => p.id === id) ?? []), ...db.properties.filter((p) => !visible.includes(p.id))];
  return (
    <section className="dbui-config-section" aria-label="Properties">
      <div className="dbui-row-actions">
        <button type="button" className="dbui-btn ghost small" onClick={() => setAllPropertiesVisible(store, view.id, true)}>Show all</button>
        <button type="button" className="dbui-btn ghost small" onClick={() => setAllPropertiesVisible(store, view.id, false)}>Hide all</button>
      </div>
      {ordered.map((p) => {
        const on = visible.includes(p.id);
        const i = visible.indexOf(p.id);
        // Der Name bleibt vorn, wie beim Ziehen im Kopf und bei „Move left/right“ (PropertyMenu).
        return (
          <div key={p.id} className="dbui-prop-line">
            <span className="dbui-menu-label">{p.name}</span>
            <span className="dbui-hint">{PROPERTY_TYPE_LABELS[p.type] ?? p.type}</span>
            <LineButton label={`Edit ${p.name}`} icon="more" size={14} opens onClick={(anchor) => setMenu({ id: p.id, anchor })} />
            {on && <LineButton label={`Move ${p.name} up`} icon="arrowUp" disabled={i <= 0 || (i === 1 && visible[0] === titleID)} onClick={() => move(p.id, Math.max(0, i - 1))} />}
            {on && <LineButton label={`Move ${p.name} down`} icon="arrowDown" disabled={i >= visible.length - 1 || p.id === titleID} onClick={() => move(p.id, i + 1)} />}
            <LineButton label={`${on ? "Hide" : "Show"} ${p.name}`} icon={on ? "eye" : "eyeOff"} size={14} pressed={on} disabled={p.type === "title"} onClick={() => toggle(p.id, !on)} />
          </div>
        );
      })}
      {!locked && (
        <div className="dbui-settings-pages" role="menu" aria-label="Add">
          <MenuItem icon={<Icon name="plus" />} testID="settings-new-property" onClick={(e) => setMenu({ anchor: e.currentTarget })}>New property</MenuItem>
        </div>
      )}
      {menu && menu.id === undefined && <AddPropertyMenu view={view} anchor={menu.anchor} onClose={() => setMenu(undefined)} />}
      {menu && chosen && <PropertyMenu p={chosen} view={view} anchor={menu.anchor} onClose={() => setMenu(undefined)} />}
    </section>
  );
}

export const supportsGrouping = (type: string) => ["table", "board", "list", "gallery", "timeline"].includes(type);

/** Gruppieren: ohne Gruppierung gleich die Liste der Felder, danach das gewählte Feld und seine Einzelheiten. */
export function GroupSection({ view, groups }: { view: DatabaseView; groups: { id: string; title: string }[] }) {
  const { store, db } = useDB();
  const drawnBySystem = useContext(ShellSlots).renderSystemList !== undefined;
  const g = view.groupBy;
  const p = groupProperty(db, view);
  const [picking, setPicking] = useState(!p);
  const chosen = useRef(false);
  const lanes = view.type === "board" ? "Swimlanes" : "Sub-group by";
  if (picking || !p) return (
    <PropertyPicker title="Group by" selected={p?.id} properties={groupable(db)}
      onPick={(x) => { chosen.current = true; if (x.id !== g?.propertyID) setGroupBy(store, view.id, { propertyID: x.id }); setPicking(false); }}
      none={view.type === "board" ? undefined : () => { setGroupBy(store, view.id, undefined); setPicking(true); }} />
  );
  return (
    <section className="dbui-config-section" aria-label="Group">
      <div className="dbui-settings-pages" role="menu" aria-label="Grouping">
        <MenuItem icon={<Icon name="group" />} hint={p.name} more autoFocus={chosen.current} onClick={() => setPicking(true)}>Group by</MenuItem>
      </div>
      {g && ["date", "createdTime", "lastEditedTime"].includes(p.type) && (
        <label className="dbui-field"><span className="dbui-field-label">Date by</span>
          <select className="dbui-select" aria-label="Date grouping" value={g.dateGrouping ?? "relative"} onChange={(e) => setGroupBy(store, view.id, { ...g, dateGrouping: e.target.value as never })}>
            {["relative", "day", "week", "month", "year"].map((x) => <option key={x} value={x}>{x[0]!.toUpperCase() + x.slice(1)}</option>)}
          </select>
        </label>
      )}
      {(view.type === "board" || (view.type === "table" && g && !drawnBySystem)) && (
        <label className="dbui-field"><span className="dbui-field-label">{lanes}</span>
          <select className="dbui-select" aria-label={lanes} value={view.swimlanePropertyID ?? ""} onChange={(e) => setSwimlanes(store, view.id, e.target.value || undefined)}>
            <option value="">None</option>
            {db.properties.filter((x) => ["select", "status", "multiSelect", "person", "checkbox"].includes(x.type) && x.id !== p.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
      )}
      {g && <Toggle label="Hide empty groups" checked={g.hideEmptyGroups === true} onChange={(on) => setGroupBy(store, view.id, { ...g, hideEmptyGroups: on })} />}
      {g && groups.length > 0 && (
        <div className="dbui-hidden-groups">
          {groups.map((x) => {
            const hidden = g.hiddenGroups?.includes(x.id) ?? false;
            return (
              <div key={x.id} className="dbui-prop-line">
                <span className="dbui-menu-label">{x.title}</span>
                <button type="button" className="dbui-icon-btn" aria-label={`${hidden ? "Show" : "Hide"} group ${x.title}`} aria-pressed={!hidden} onClick={() => setGroupBy(store, view.id, { ...g, hiddenGroups: [...(g.hiddenGroups ?? []).filter((id) => id !== x.id), ...(hidden ? [] : [x.id])] })}>
                  <Icon name={hidden ? "eyeOff" : "eye"} size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function CardSection({ view }: { view: DatabaseView }) {
  const { store, db } = useDB();
  const cover = valueCase(view.cardCover as never);
  const coverValue = !cover ? (view.type === "gallery" ? "pageContent" : "none") : cover[0] === "property" ? "p:" + String(cover[1]) : cover[0];
  return (
    <section className="dbui-config-section" aria-label="Cards">
      <label className="dbui-field"><span className="dbui-field-label">Card preview</span>
        <select className="dbui-select" aria-label="Card preview" value={coverValue} onChange={(e) => updateView(store, view.id, (v) => {
          const x = e.target.value;
          v.cardCover = (x.startsWith("p:") ? { property: { _0: x.slice(2) } } : { [x]: {} }) as never;
        }, "Card preview")}>
          <option value="none">None</option><option value="pageCover">Page cover</option><option value="pageContent">Page content</option><option value="pageIcon">Page icon</option>
          {db.properties.filter((p) => p.type === "files").map((p) => <option key={p.id} value={"p:" + p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="dbui-field"><span className="dbui-field-label">Card size</span>
        <select className="dbui-select" aria-label="Card size" value={view.cardSize ?? "medium"} onChange={(e) => updateView(store, view.id, (v) => { v.cardSize = e.target.value as never; }, "Card size")}>
          <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
        </select>
      </label>
    </section>
  );
}

function ChartSection({ view }: { view: DatabaseView }) {
  const { store, db } = useDB();
  const c = view.chart;
  const set = (f: (x: NonNullable<DatabaseView["chart"]>) => void) => updateChart(store, view.id, f);
  const numeric = db.properties.filter((p) => ["number", "formula", "rollup", "uniqueID"].includes(p.type));
  return (
    <section className="dbui-config-section" aria-label="Chart">
      <label className="dbui-field"><span className="dbui-field-label">Chart</span>
        <select className="dbui-select" aria-label="Chart type" value={c?.kind ?? "bar"} onChange={(e) => set((x) => { x.kind = e.target.value; })}>
          {[["bar", "Vertical bar"], ["horizontalBar", "Horizontal bar"], ["line", "Line"], ["area", "Area"], ["donut", "Donut"], ["pie", "Pie"], ["number", "Number"]].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {c?.kind !== "number" && (
        <label className="dbui-field"><span className="dbui-field-label">X axis</span>
          <select className="dbui-select" aria-label="X axis" value={c?.xPropertyID ?? ""} onChange={(e) => set((x) => { if (e.target.value) x.xPropertyID = e.target.value; else delete x.xPropertyID; })}>
            <option value="">None</option>
            {db.properties.filter((p) => p.type !== "button").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      <label className="dbui-field"><span className="dbui-field-label">Y axis</span>
        <select className="dbui-select" aria-label="Y axis" value={c?.yPropertyID ?? ""} onChange={(e) => set((x) => { if (e.target.value) x.yPropertyID = e.target.value; else delete x.yPropertyID; })}>
          <option value="">Count</option>
          {numeric.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {c?.yPropertyID && (
        <label className="dbui-field"><span className="dbui-field-label">Aggregate</span>
          <select className="dbui-select" aria-label="Aggregate" value={c.aggregate} onChange={(e) => set((x) => { x.aggregate = e.target.value; })}>
            {["sum", "average", "median", "min", "max", "count"].map((a) => <option key={a} value={a}>{a[0]!.toUpperCase() + a.slice(1)}</option>)}
          </select>
        </label>
      )}
      <label className="dbui-field"><span className="dbui-field-label">Dates by</span>
        <select className="dbui-select" aria-label="Date bucket" value={c?.dateBucket ?? "month"} onChange={(e) => set((x) => { x.dateBucket = e.target.value; })}>
          {["day", "week", "month", "quarter", "year"].map((a) => <option key={a} value={a}>{a[0]!.toUpperCase() + a.slice(1)}</option>)}
        </select>
      </label>
      <label className="dbui-field"><span className="dbui-field-label">Colors</span>
        <select className="dbui-select" aria-label="Chart colors" value={c?.colorTheme ?? "auto"} onChange={(e) => set((x) => { if (e.target.value === "auto") delete x.colorTheme; else x.colorTheme = e.target.value; })}>
          {CHART_THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </label>
      <label className="dbui-field"><span className="dbui-field-label">Height</span>
        <select className="dbui-select" aria-label="Chart height" value={c?.height === "xlarge" ? "extra_large" : c?.height ?? "medium"} onChange={(e) => set((x) => { if (e.target.value === "medium") delete x.height; else x.height = e.target.value; })}>
          {[["small", "Small"], ["medium", "Medium"], ["large", "Large"], ["extra_large", "Extra large"]].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <Toggle label="Show values" checked={c?.showValues ?? true} onChange={(on) => set((x) => { x.showValues = on; })} />
      <Toggle label="Show legend" checked={c?.showLegend ?? true} onChange={(on) => set((x) => { x.showLegend = on; })} />
      <Toggle label="Sort by value" checked={c?.sortByValue ?? false} onChange={(on) => set((x) => { x.sortByValue = on; })} />
      <label className="dbui-field"><span className="dbui-field-label">Show top</span>
        <input className="dbui-input small" type="number" min={0} aria-label="Limit" defaultValue={c?.limit ?? ""} onKeyDown={leaveOnEnter} onBlur={(e) => { const n = Math.max(0, Math.floor(Number(e.target.value) || 0)); if (n !== (c?.limit ?? 0)) set((x) => { if (n > 0) x.limit = n; else delete x.limit; }); }} />
      </label>
      <label className="dbui-field"><span className="dbui-field-label">Caption</span>
        <input className="dbui-input" aria-label="Caption" defaultValue={c?.caption ?? ""} onKeyDown={leaveOnEnter} onBlur={(e) => { const t = e.target.value.trim(); if (t !== (c?.caption ?? "")) set((x) => { if (t) x.caption = t; else delete x.caption; }); }} />
      </label>
    </section>
  );
}

/** BSD-8: Kalender/Timeline – Datums-Property, Ende, Bereich (Monat/Woche) bzw. Zoom und Tabelle. */
function DatesSection({ view }: { view: DatabaseView }) {
  const { store, db } = useDB();
  const current = calendarDateProperty(db, view);
  const dateProps = db.properties.filter((p) => CALENDAR_PROPERTY_TYPES.includes(p.type));
  const endProps = db.properties.filter((p) => p.type === "date" && p.id !== current?.id);
  const set = (f: (v: DatabaseView) => void, name: string) => updateView(store, view.id, f, name);
  const what = view.type === "calendar" ? "calendar" : "timeline";
  return (
    <section className="dbui-config-section" aria-label="Dates">
      <label className="dbui-field"><span className="dbui-field-label">Show {what} by</span>
        <select className="dbui-select" aria-label="Date property" value={current?.id ?? ""} onChange={(e) => set((v) => {
          v.datePropertyID = e.target.value;
          if (v.endDatePropertyID === e.target.value) delete v.endDatePropertyID;
        }, "Date property")}>
          {!current && <option value="">None</option>}
          {dateProps.map((p) => <option key={p.id} value={p.id}>{p.name} ({PROPERTY_TYPE_LABELS[p.type] ?? p.type})</option>)}
        </select>
      </label>
      <label className="dbui-field"><span className="dbui-field-label">End date</span>
        <select className="dbui-select" aria-label="End date property" value={view.endDatePropertyID ?? ""} onChange={(e) => set((v) => {
          if (e.target.value) v.endDatePropertyID = e.target.value; else delete v.endDatePropertyID;
        }, "End date property")}>
          <option value="">Date range of {current?.name ?? "the date"}</option>
          {endProps.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {current && current.type !== "date" && <p className="dbui-hint">{current.name} is computed – entries can’t be moved.</p>}
      {view.type === "calendar" && (
        <label className="dbui-field"><span className="dbui-field-label">Show</span>
          <select className="dbui-select" aria-label="Calendar range" value={view.calendarMode === "week" ? "week" : "month"} onChange={(e) => set((v) => { v.calendarMode = e.target.value; }, "Calendar range")}>
            <option value="month">Month</option><option value="week">Week</option>
          </select>
        </label>
      )}
      {view.type === "timeline" && (
        <>
          <label className="dbui-field"><span className="dbui-field-label">Zoom</span>
            <select className="dbui-select" aria-label="Timeline zoom" value={typeof view.timelineScale === "string" ? view.timelineScale : "week"} onChange={(e) => set((v) => { v.timelineScale = e.target.value; }, "Timeline zoom")}>
              {TIMELINE_SCALES.map((t) => <option key={t} value={t}>{t[0]!.toUpperCase() + t.slice(1)}</option>)}
            </select>
          </label>
          <Toggle label="Show table" checked={view.timelineShowTable === true} onChange={(on) => set((v) => { if (on) v.timelineShowTable = true; else delete v.timelineShowTable; }, "Timeline table")} />
        </>
      )}
    </section>
  );
}

/** Karte: nach welcher Place-Property, wie hoch (Swift/Notion `mapPropertyID`, `mapHeight`). */
function MapSection({ view }: { view: DatabaseView }) {
  const { store, db } = useDB();
  const places = db.properties.filter((p) => p.type === "place");
  const current = mapProperty(db, view);
  return (
    <section className="dbui-config-section" aria-label="Map">
      <label className="dbui-field"><span className="dbui-field-label">Show map by</span>
        <select className="dbui-select" aria-label="Map property" value={current?.id ?? ""} onChange={(e) => updateView(store, view.id, (v) => { v.mapPropertyID = e.target.value; }, "Map property")}>
          {!current && <option value="">None</option>}
          {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="dbui-field"><span className="dbui-field-label">Map height</span>
        <select className="dbui-select" aria-label="Map height" value={view.mapHeight && MAP_HEIGHTS[view.mapHeight] ? view.mapHeight : "medium"} onChange={(e) => updateView(store, view.id, (v) => { v.mapHeight = e.target.value; }, "Map height")}>
          <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option><option value="extraLarge">Extra large</option>
        </select>
      </label>
      {places.length === 0 && <p className="dbui-hint">Add a Place property to put pages on the map.</p>}
    </section>
  );
}

function DashboardSection({ view }: { view: DatabaseView }) {
  const { store } = useDB();
  const rows = view.dashboard?.rows ?? [];
  return (
    <section className="dbui-config-section" aria-label="Widgets">
      <MenuLabel>Widgets</MenuLabel>
      {rows.flatMap((r) => r.widgets).map((w) => {
        const v = store.views.get(w.viewID);
        return (
          <div key={w.id} className="dbui-prop-line">
            <span className="dbui-menu-label">{v?.name ?? "Missing view"}</span>
            <select className="dbui-select small" aria-label={`Width of ${v?.name}`} value={w.width} onChange={(e) => setDashboardWidgetWidth(store, view.id, w.viewID, Number(e.target.value))}>
              {Array.from({ length: DASHBOARD_COLUMNS }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}/12</option>)}
            </select>
            <button type="button" className="dbui-icon-btn" aria-label={`Remove ${v?.name}`} onClick={() => removeDashboardWidget(store, view.id, w.viewID)}><Icon name="trash" size={14} /></button>
          </div>
        );
      })}
      <select className="dbui-select" aria-label="Add widget" value="" onChange={(e) => e.target.value && addDashboardWidget(store, view.id, e.target.value)}>
        <option value="">+ Add widget</option>
        {WIDGET_TYPES.filter((t) => t !== "map").map((t) => <option key={t} value={t}>{LAYOUT_LABELS[t] ?? t}</option>)}
      </select>
    </section>
  );
}

/** Unterseiten der Ansichts-Einstellungen; „main“ ist die kurze Übersicht. */
type SettingsPage = "main" | "layout" | "properties" | "group" | "cards" | "dates" | "map" | "chart";

const CHART_KIND_LABELS: Record<string, string> = { bar: "Vertical bar", horizontalBar: "Horizontal bar", line: "Line", area: "Area", donut: "Donut", pie: "Pie", number: "Number" };
const CARD_SIZE_LABELS: Record<string, string> = { small: "Small", medium: "Medium", large: "Large" };

/**
 * 22. 11. 2026 (Elija): die Einstellungen einer Ansicht sind eine kurze Übersicht (Name, je eine Zeile für Layout,
 * Properties, Gruppierung …, Sperre, Duplizieren/Löschen); die Einzelheiten stehen auf Unterseiten mit „Zurück“.
 * Vorher stand alles untereinander – das Popover war höher als das Fenster.
 */
export function ViewSettings({ view, anchor, onClose, groups, onDeleted, onSelect, canDelete = true }: {
  view: DatabaseView; anchor: Anchor; onClose: () => void; groups: { id: string; title: string }[]; onDeleted?: () => void;
  /** Eine duplizierte Ansicht gleich zeigen. */
  onSelect?: ((id: string) => void) | undefined;
  /** Die letzte Ansicht bleibt stehen. */
  canDelete?: boolean | undefined;
}) {
  const { store, db, locked } = useDB();
  // Nur, was hier getippt wurde (wie beim Namen einer Property): sonst käme ein inzwischen geänderter Name wieder zurück.
  const [typed, setName] = useState<string>();
  const name = typed ?? view.name;
  const commit = () => { const n = typed?.trim(); if (n && n !== view.name) renameView(store, view.id, n); setName(undefined); };
  const close = () => { commit(); onClose(); };
  // Die iPhone-App zeichnet Tabellen selbst und kennt dort weder Unterzeilen noch Untergruppen: Ein Schalter ohne Wirkung fehlt.
  const drawnBySystem = useContext(ShellSlots).renderSystemList !== undefined;
  const isWidget = view.widgetOf !== undefined;
  const inline = useContext(InlineView) !== null && !isWidget;
  // `from` merkt sich die Zeile, aus der man kam: zurück auf der Übersicht bekommt sie den Fokus wieder.
  const [nav, setNav] = useState<{ page: SettingsPage; from?: SettingsPage }>({ page: "main" });
  const t = view.type;
  const rows: { id: SettingsPage; icon: string; label: string; value: string }[] = [];
  if (t !== "dashboard") rows.push({ id: "layout", icon: VIEW_ICONS[t] ?? "table", label: "Layout", value: LAYOUT_LABELS[t] ?? t });
  if (t === "chart") rows.push({ id: "chart", icon: "chart", label: "Chart options", value: CHART_KIND_LABELS[view.chart?.kind ?? "bar"] ?? "" });
  if (t === "calendar" || t === "timeline") rows.push({ id: "dates", icon: "calendar", label: "Dates", value: calendarDateProperty(db, view)?.name ?? "None" });
  if (t === "map") rows.push({ id: "map", icon: "pin", label: "Map", value: mapProperty(db, view)?.name ?? "None" });
  if (!["dashboard", "chart", "calendar"].includes(t)) rows.push({ id: "properties", icon: "eye", label: "Properties", value: `${visiblePropertyIDs(view, db).length} shown` });
  if (supportsGrouping(t)) rows.push({ id: "group", icon: "group", label: "Group", value: groupProperty(db, view)?.name ?? "None" });
  if (t === "board" || t === "gallery") rows.push({ id: "cards", icon: "gallery", label: "Cards", value: CARD_SIZE_LABELS[view.cardSize ?? "medium"] ?? "Medium" });
  // Wechselt das Layout, gibt es die offene Unterseite vielleicht nicht mehr (z. B. „Cards“ in der Tabelle).
  const page = nav.page === "main" || rows.some((r) => r.id === nav.page) ? nav.page : "main";
  const current = rows.find((r) => r.id === page);
  return (
    <Popover anchor={anchor} onClose={close} className="dbui-view-settings" label="View settings" layoutKey={page}>
      {page === "main" ? (
        <>
          <div className="dbui-option-field">
            <span className="dbui-menu-icon" aria-hidden><Icon name={VIEW_ICONS[t] ?? "table"} /></span>
            <input className="dbui-input bare" aria-label="View name" value={name} disabled={locked} onChange={(e) => setName(e.target.value)} onBlur={commit}
              onKeyDown={(e) => { if (e.key === "Enter" && !composing(e)) close(); }} />
          </div>
          {rows.length > 0 && (
            <div className="dbui-settings-pages" role="menu" aria-label="View options">
              {rows.map((r) => <MenuItem key={r.id} icon={<Icon name={r.icon} />} hint={r.value} more autoFocus={nav.from === r.id} onClick={() => setNav({ page: r.id })}>{r.label}</MenuItem>)}
            </div>
          )}
          {t === "dashboard" && <DashboardSection view={view} />}
          <MenuSeparator />
          <div className="dbui-settings-pages" role="menu" aria-label="View actions">
            {!isWidget && <MenuItem icon={<Icon name="copy" />} disabled={locked} testID="view-menu-duplicate" onClick={() => { const id = duplicateView(store, view.id); close(); if (id) onSelect?.(id); }}>Duplicate view</MenuItem>}
            {!isWidget && <MenuItem icon={<Icon name="lock" />} selected={db.locked === true} onClick={() => setDatabaseLocked(store, db.id, db.locked !== true)}>Lock database</MenuItem>}
            <MenuItem icon={<Icon name="trash" />} danger disabled={locked || !canDelete} testID="view-menu-delete" onClick={() => { deleteView(store, view.id); onClose(); onDeleted?.(); }}>{isWidget ? "Remove widget" : "Delete view"}</MenuItem>
          </div>
        </>
      ) : (
        <>
          <div className="dbui-settings-pages" role="menu" aria-label="Back">
            <MenuItem icon={<Icon name="chevronLeft" />} label={`Back from ${current?.label ?? ""}`} autoFocus onClick={() => setNav({ page: "main", from: page })}>{current?.label}</MenuItem>
          </div>
          {page === "layout" && (
            <>
              <div className="dbui-layouts" role="radiogroup" aria-label="Layout">
                {LAYOUTS.map((x) => (
                  <button key={x} type="button" role="radio" aria-checked={t === x} className="dbui-layout" onClick={() => setViewType(store, view.id, x)}>
                    <Icon name={VIEW_ICONS[x] ?? "table"} />{LAYOUT_LABELS[x]}
                  </button>
                ))}
              </div>
              {t !== "chart" && (
                <section className="dbui-config-section" aria-label="Display">
                  {t === "table" && <Toggle label="Wrap all content" checked={view.wrapCells === true} onChange={(on) => updateView(store, view.id, (v) => { if (on) v.wrapCells = true; else delete v.wrapCells; }, "Wrap cells")} />}
                  {t === "table" && !drawnBySystem && !hasAppRows(store, db) && <Toggle label="Show sub-items" checked={subItemsOf(db, view) !== undefined} onChange={(on) => setSubItems(store, view.id, on)} />}
                  {inline && <Toggle label="Show database title" checked={view.showTitle !== false} onChange={(on) => updateView(store, view.id, (v) => { if (on) delete v.showTitle; else v.showTitle = false; }, "Database title")} />}
                  <Toggle label="Show page icon" checked={view.showIcons !== false} onChange={(on) => updateView(store, view.id, (v) => { if (on) delete v.showIcons; else v.showIcons = false; }, "Icons")} />
                  <label className="dbui-field"><span className="dbui-field-label">Open pages in</span>
                    <select className="dbui-select" aria-label="Open pages in" value={openModeOf(view)} onChange={(e) => updateView(store, view.id, (v) => { v.openIn = e.target.value; }, "Open pages in")}>
                      <option value="sidePeek">Side peek</option><option value="centerPeek">Center peek</option><option value="fullPage">Full page</option>
                    </select>
                  </label>
                </section>
              )}
            </>
          )}
          {page === "chart" && <ChartSection view={view} />}
          {page === "dates" && <DatesSection view={view} />}
          {page === "map" && <MapSection view={view} />}
          {page === "properties" && <PropertiesSection view={view} />}
          {page === "group" && <GroupSection view={view} groups={groups} />}
          {page === "cards" && <CardSection view={view} />}
        </>
      )}
    </Popover>
  );
}
