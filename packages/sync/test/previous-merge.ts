// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type * as Core from "@based/core";

/** Der Kern; solange `previous` gilt, führt er zusammen wie die Vorversion: von einer Zelle und einem Termin gilt die spätere Seite ganz. */
export function withPrevious(core: typeof Core, previous: () => boolean): typeof Core {
  const same = (x: unknown, y: unknown) => (x === undefined || y === undefined ? x === y : core.canonicalStringify(x) === core.canonicalStringify(y));
  const mergeConcurrentRecord: typeof core.mergeConcurrentRecord = (base, ours, theirs, single) => {
    if (!previous() || ours.kind !== "block" || theirs.kind !== "block") return core.mergeConcurrentRecord(base, ours, theirs, single);
    const mine = core.compareStamps(ours.data.stamp!, theirs.data.stamp!) > 0, o = structuredClone(ours), t = structuredClone(theirs);
    type Fields = Record<string, Record<string, unknown> | undefined>;
    const last = (mine ? o : t).data as unknown as Fields, first = (mine ? t : o).data as unknown as Fields, b = base?.data as unknown as Fields | undefined;
    for (const field of ["props", "values"]) for (const key of new Set([...Object.keys(last[field] ?? {}), ...Object.keys(first[field] ?? {})])) {
      const x = b?.[field]?.[key], y = last[field]?.[key], z = first[field]?.[key];
      if (same(y, z) || same(y, x) || same(z, x)) continue;
      const { [key]: _, ...rest } = first[field] ?? {};
      first[field] = y === undefined ? rest : { ...rest, [key]: y };
    }
    return core.mergeConcurrentRecord(base, o, t, single);
  };
  return { ...core, mergeConcurrentRecord };
}
