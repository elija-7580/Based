// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Reiter des Bereichs Agents über dem Inhalt, wo die Spalte des Bereichs fehlt (schmales Fenster, Leiste eingeklappt;
// elements.md, Punkt 12). Mit Spalte stehen sie dort (shell/areaPlaces.tsx). Auch auf der Seite eines Laufs (12.12.2026).
import { BasedTabs } from "@based/ui/astryx";
import { useAreaSidebarShown } from "../shell/areaSidebar.js";
import { TABS, type Tab } from "./tabs.js";

export function TeamSidebar({ current, onTab }: { current: Tab | undefined; onTab: (t: Tab) => void }) {
  const sideShown = useAreaSidebarShown();
  return sideShown ? null : (
    <span className="area-strip" data-testid="team-tabs">
      <BasedTabs label="Agents" tabs={TABS.map((t) => ({ id: t.id, label: t.label }))} value={current ?? ""} onChange={(id) => onTab(id as Tab)} />
    </span>
  );
}
