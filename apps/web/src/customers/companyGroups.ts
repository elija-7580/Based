// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { CompanyItem, PipelineInfo } from "../worker/customers.js";

/** Partition the already filtered list, retaining its sort order inside each stage. */
export function companyGroups(companies: CompanyItem[], pipeline: PipelineInfo, assignments: readonly (readonly [string, readonly string[]])[]) {
  const stages = new Map(assignments);
  const groups = pipeline.stages.map(s => ({ label: s.name, rows: [] as CompanyItem[] }));
  const byID = new Map(pipeline.stages.map((s, i) => [s.id, groups[i]!]));
  const multiple = { label: "Multiple stages", rows: [] as CompanyItem[] };
  const missing = { label: "Unassigned", rows: [] as CompanyItem[] };
  for (const company of companies) {
    const ids = stages.get(company.id) ?? [];
    const group = ids.length > 1 ? multiple : byID.get(ids[0] ?? "") ?? missing;
    group.rows.push(company);
  }
  let offset = 0;
  return [...groups, multiple, missing].filter(g => g.rows.length).map(g => {
    const start = offset;
    offset += g.rows.length;
    return { ...g, start };
  });
}
