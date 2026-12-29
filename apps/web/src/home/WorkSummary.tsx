// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { HomeList } from "@based/brain/home";
import { BasedButton } from "@based/ui/astryx";
import { workCounts } from "./overview.js";

export function WorkProgress({ list, onSelect }: { list: HomeList; onSelect: (key: string) => void }) {
  const counts = workCounts(list);
  const max = Math.max(1, ...counts.map(c => c.value));
  return <section className="work-progress" data-empty={counts.some(c => c.value) ? undefined : ""} aria-label="Work progress" data-testid="work-progress">
    {counts.map(c => <div key={c.label} data-tone={c.tone}>
      {c.first ? <BasedButton variant="ghost" label={c.label} icon={<strong>{c.value}{c.more ? "+" : ""}</strong>}
        ariaLabel={`Preview first of ${c.value}${c.more ? "+" : ""} · ${c.label}`}
        onClick={() => { if (c.first) onSelect(c.first); }} />
        : <span className="work-zero"><strong>0</strong>{c.label}</span>}
      <span className="work-track" aria-hidden="true"><i style={{ width: c.value / max * 100 + "%" }} /></span>
    </div>)}
  </section>;
}
