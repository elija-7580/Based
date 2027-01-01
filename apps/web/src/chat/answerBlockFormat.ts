// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// A based_v1 fence is also its own plain-text fallback. No URLs, markup or actions are interpreted.
// Table | Projects       Metric | Cost | EUR      Form | Plan
// Source | Project list  Source | Ledger          Source | Projects
// Name | Days            Total | 30               single | Priority | High | Low
// North | 12                                      date | Due
export type Field = { kind: "text" | "number" | "date" | "single" | "multiple"; label: string; options: string[] };
type Block = { title: string; source: string } & (
  | { kind: "table"; columns: string[]; rows: string[][] }
  | { kind: "metric" | "bars"; unit: string; values: { label: string; value: number }[] }
  | { kind: "form"; fields: Field[] }
);
const unique = (items: string[]) => new Set(items).size === items.length;
const decimal = (s: string) => /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s) && Number.isFinite(Number(s));

export function parseAnswerBlock(code: string): Block | undefined {
  if (code.length > 12000) return;
  const [head, ref, ...rows] = code.trim().split(/\r?\n/).map(line => line.split("|").map(cell => cell.trim()));
  if (!head || !ref || ref.length !== 2 || ref[0] !== "Source" || !rows.length || rows.length > 41
    || [head, ref, ...rows].some(row => row.some(cell => !cell || cell.length > 160 || /[\u202a-\u202e\u2066-\u2069]/u.test(cell)))) return;
  const base = { title: head[1]!, source: ref[1]! };
  if (head.length === 2 && head[0] === "Table") {
    const [columns, ...data] = rows;
    if (!columns || !data.length || columns.length < 2 || columns.length > 6 || !unique(columns)
      || data.some(row => row.length !== columns.length)) return;
    return { ...base, kind: "table", columns, rows: data };
  }
  if (head.length === 3 && (head[0] === "Metric" || head[0] === "Bars")) {
    if (rows.length > 12 || rows.some(row => row.length !== 2 || !decimal(row[1]!) || (head[0] === "Bars" && Number(row[1]) < 0))) return;
    return { ...base, kind: head[0] === "Metric" ? "metric" : "bars", unit: head[2]!,
      values: rows.map(row => ({ label: row[0]!, value: Number(row[1]) })) };
  }
  if (head.length !== 2 || head[0] !== "Form" || rows.length > 6) return;
  const fields: Field[] = [];
  for (const [kind, label, ...options] of rows) {
    if (!label || fields.some(field => field.label === label)) return;
    if (kind === "single" || kind === "multiple") {
      if (options.length < 2 || options.length > 8 || !unique(options)) return;
    } else if (options.length || (kind !== "text" && kind !== "number" && kind !== "date")) return;
    fields.push({ kind, label, options });
  }
  return { ...base, kind: "form", fields };
}

export function fieldError(field: Field, values: string[]) {
  const value = values[0]?.trim();
  if (!value) return "A response is required.";
  if ((field.kind !== "multiple" && values.length !== 1) || !unique(values)
    || (field.options.length && values.some(item => !field.options.includes(item)))) return "Choose from the listed options.";
  if (value.length > 500) return "Use 500 characters or fewer.";
  if (field.kind === "number" && !decimal(value)) return "Enter a number, such as 12.5.";
  if (field.kind === "date" && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))
    || new Date(value).toISOString().slice(0, 10) !== value)) return "Enter a valid date in YYYY-MM-DD format.";
}

export function sortedRows(rows: string[][], column: number, descending: boolean) {
  const numeric = rows.every(row => decimal(row[column]!));
  return rows.map((cells, index) => ({ cells, index })).sort((a, b) => {
    const x = a.cells[column]!, y = b.cells[column]!;
    return (descending ? -1 : 1) * (numeric ? Number(x) - Number(y) : x.localeCompare(y, "en-US", { numeric: true }));
  });
}
