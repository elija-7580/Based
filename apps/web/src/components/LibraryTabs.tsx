// BSD-281: Graph und Meetings sind Reiter der Library (statt eigenem Eintrag in der Seitenleiste). Beide Ansichten zeigen oben
// dieselben Reiter; der Wechsel geht über die Route (#library, #graph), damit Zurück/Vor und ⌘K weiter passen.
// Beta-Gate (shell/beta.ts): Reiter, die der Kanal ausblendet, fehlen; bleibt nur „Pages“, entfallen die Reiter ganz.
import { commandVisible, featureVisible } from "../shell/beta.js";
import { BasedSwitcher } from "@based/ui/astryx";

export type LibraryPlace = "library" | "graph" | "meetings" | "customers" | "templates" | "apps";

export function LibraryTabs({ value, onNavigate }: { value: LibraryPlace; onNavigate: (to: LibraryPlace) => void }) {
  // 13.12.2026: „Meetings“ steht nicht mehr hier, sondern unter Calendar → Calls (dieselben Meeting-Blöcke). Nur wo
  // Calls fehlt (Beta), bleibt der Reiter.
  const graph = featureVisible("graph"), meetings = featureVisible("meetings") && !commandVisible("calls");
  const crm = commandVisible("customers"), apps = commandVisible("apps");
  const templates = commandVisible("templates");
  if (!graph && !meetings && !crm && !templates && !apps) return null;
  return (
    <BasedSwitcher label="Library view" value={value} onChange={(v) => onNavigate(v === "customers" || v === "graph" || v === "meetings" || v === "templates" || v === "apps" ? v : "library")}
      items={[{ id: "library", label: "Pages" }, ...(crm ? [{ id: "customers", label: "People" }] : []), ...(apps ? [{ id: "apps", label: "Apps" }] : []), ...(templates ? [{ id: "templates", label: "Templates" }] : []), ...(graph ? [{ id: "graph", label: "Graph" }] : []), ...(meetings ? [{ id: "meetings", label: "Meetings" }] : [])]} />
  );
}
