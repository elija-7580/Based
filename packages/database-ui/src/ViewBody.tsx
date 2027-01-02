// BSD-155: Inhalt einer Ansicht je Layout. Die Abfrage (Filter, Suche, Sortierung, Gruppen) läuft im Kern
// und nur neu, wenn sich die Datenbank (Version), die Ansicht oder die Suche ändert.
import { memo, useContext, useMemo } from "react";
import type { DatabaseView, QueryResult } from "@based/core";
import { scoped } from "./logic/filters.js";
import { OwnFilters, ShellSlots, useDB } from "./context.js";
import { BoardLayout } from "./layouts/Board.js";
import { CalendarLayout } from "./layouts/Calendar.js";
import { ChartLayout } from "./layouts/Chart.js";
import { DashboardLayout } from "./layouts/Dashboard.js";
import { GalleryLayout, ListLayout } from "./layouts/List.js";
import { EmptyState, NoRows } from "./layouts/shared.js";
import { TableLayout } from "./layouts/Table.js";
import { MapLayout } from "./layouts/Map.js";
import { TimelineLayout } from "./layouts/Timeline.js";

/** Abfrageergebnis einer Ansicht (memoisiert auf Version/Ansicht/Suche). */
export function useQuery(view: DatabaseView, search: string): QueryResult {
  const { engine, version, scope } = useDB();
  return useMemo(() => engine.run(scoped(view, scope), search), [engine, version, view, search, scope]);
}


export const ViewBody = memo(function ViewBody({ view, search, compact, requestEdit }: { view: DatabaseView; search: string; compact?: boolean; requestEdit?: { rowID: string } | undefined }) {
  const result = useQuery(view, search);
  const { renderForm } = useContext(ShellSlots), own = useContext(OwnFilters);
  const { store, db, locked } = useDB();
  // Board und Kalender bleiben bei der Suche stehen. Das erhält auch den gewählten Monat.
  const filtered = own && !!view.filter?.items.length;
  const noMatches = !result.rows.length && (search.trim() || filtered) ? <NoRows search={search} filtered={filtered} /> : null;
  switch (view.type) {
    case "form": return renderForm ? <>{renderForm({ store, db, view, locked, responses: result.rows.length })}</> : <EmptyState>Forms open in the Based app ({result.rows.length} pages).</EmptyState>;
    case "table": return <TableLayout view={view} search={search} result={result} requestEdit={requestEdit} />;
    case "board": return <>{noMatches}<BoardLayout view={view} result={result} /></>;
    case "list": return <ListLayout view={view} search={search} result={result} />;
    case "gallery": return <GalleryLayout view={view} search={search} result={result} />;
    case "chart": return <ChartLayout view={view} result={result} {...(compact ? { height: 240 } : {})} />;
    case "dashboard": return <DashboardLayout view={view} Body={ViewBody} />;
    case "calendar": return <>{noMatches}<CalendarLayout view={view} result={result} /></>;
    case "timeline": return <TimelineLayout view={view} result={result} />;
    case "map": return <MapLayout view={view} result={result} />;
    default:
      return <EmptyState>This layout (“{view.type}”) isn’t available here yet ({result.rows.length} pages).</EmptyState>;
  }
});
