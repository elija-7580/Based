// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { HomeList } from "@based/brain/home";
import { BasedButton } from "@based/ui/astryx";
import { workCounts } from "./overview.js";

export function WorkProgress({ list, onSelect }: { list: HomeList; onSelect: (key: string) => void }) {
  const counts = workCounts(list).filter(c => c.first);
  const max = Math.max(1, ...counts.map(c => c.value));
  if (!counts.length) return null;
  return <section className="work-progress" aria-label="Work progress" data-testid="work-progress">
    {counts.map(c => <div key={c.label} data-tone={c.tone}>
      <BasedButton variant="ghost" label={c.label} icon={<strong>{c.value}{c.more ? "+" : ""}</strong>}
        ariaLabel={`Preview first of ${c.value}${c.more ? "+" : ""} · ${c.label}`}
        onClick={() => { if (c.first) onSelect(c.first); }} />
      <span className="work-track" aria-hidden="true"><i style={{ width: c.value / max * 100 + "%" }} /></span>
    </div>)}
  </section>;
}
