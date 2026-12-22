// BSD-281: Graph und Meetings sind Reiter der Library (statt eigenem Eintrag in der Seitenleiste). Beide Ansichten zeigen oben
// dieselben Reiter; der Wechsel geht über die Route (#library, #graph), damit Zurück/Vor und ⌘K weiter passen.
// Beta-Gate (shell/beta.ts): Reiter, die der Kanal ausblendet, fehlen; bleibt nur „Pages“, entfallen die Reiter ganz.
import { commandVisible, featureVisible } from "../shell/beta.js";
import { BasedSwitcher } from "@based/ui/astryx";

export function LibraryTabs({ value, onNavigate }: { value: "library" | "graph" | "meetings" | "customers"; onNavigate: (to: "library" | "graph" | "meetings" | "customers") => void }) {
  // 13.12.2026: „Meetings“ steht nicht mehr hier, sondern unter Calendar → Calls (dieselben Meeting-Blöcke). Nur wo
  // Calls fehlt (Beta), bleibt der Reiter.
  const graph = featureVisible("graph"), meetings = featureVisible("meetings") && !commandVisible("calls");
  const crm = commandVisible("customers");
  if (!graph && !meetings && !crm) return null;
  return (
    <BasedSwitcher label="Library view" value={value} onChange={(v) => onNavigate(v === "customers" || v === "graph" || v === "meetings" ? v : "library")}
      items={[{ id: "library", label: "Pages" }, ...(crm ? [{ id: "customers", label: "People" }] : []), ...(graph ? [{ id: "graph", label: "Graph" }] : []), ...(meetings ? [{ id: "meetings", label: "Meetings" }] : [])]} />
  );
}
