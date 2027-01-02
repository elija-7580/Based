// BSD-281: Graph und Meetings sind Reiter der Library (statt eigenem Eintrag in der Seitenleiste). Alle Geschwister zeigen oben
// dieselben Reiter in der Folge der Spalte (shell/sidebarNav.ts, AREA_FAMILY); der Wechsel geht über die Route (#library, #graph), damit Zurück/Vor und ⌘K weiter passen.
// Beta-Gate (shell/beta.ts): Reiter, die der Kanal ausblendet, fehlen; bleibt nur „Pages“, entfallen die Reiter ganz.
import { useEffect, useRef } from "react";
import { commandVisible, featureVisible } from "../shell/beta.js";
import { BasedSwitcher } from "@based/ui/astryx";

export type LibraryPlace = "library" | "graph" | "meetings" | "customers" | "drive" | "templates" | "apps";

export function LibraryTabs({ value, onNavigate }: { value: LibraryPlace; onNavigate: (to: LibraryPlace) => void }) {
  const root = useRef<HTMLSpanElement>(null);
  // Am Handy rollt die Leiste seitlich: Der Reiter, auf dem man steht, ist immer zu sehen.
  useEffect(() => { root.current?.querySelector("[aria-checked=true]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [value]);
  // 13.12.2026: „Meetings“ steht nicht mehr hier, sondern unter Calendar → Calls (dieselben Meeting-Blöcke). Nur wo
  // Calls fehlt (Beta), bleibt der Reiter.
  const graph = featureVisible("graph"), meetings = featureVisible("meetings") && !commandVisible("calls");
  const crm = commandVisible("customers"), apps = commandVisible("apps");
  const templates = commandVisible("templates"), drive = commandVisible("drive");
  const items: { id: LibraryPlace; label: string }[] = [
    { id: "library", label: "Pages" }, ...(crm ? [{ id: "customers" as const, label: "People" }] : []), ...(drive ? [{ id: "drive" as const, label: "Drive" }] : []),
    ...(apps ? [{ id: "apps" as const, label: "Apps" }] : []), ...(templates ? [{ id: "templates" as const, label: "Templates" }] : []),
    ...(graph ? [{ id: "graph" as const, label: "Graph" }] : []), ...(meetings ? [{ id: "meetings" as const, label: "Meetings" }] : []),
  ];
  if (items.length === 1) return null;
  return <span ref={root} style={{ display: "contents" }}>
    <BasedSwitcher label="Library view" value={value} items={items} onChange={(v) => onNavigate(items.find((item) => item.id === v)?.id ?? "library")} />
  </span>;
}
