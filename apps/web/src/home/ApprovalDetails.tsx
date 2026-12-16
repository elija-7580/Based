// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import "./approval.css";

/** Keep every input inspectable. Even a mail body or Markdown snippet is plain text here. */
export function ApprovalDetails({ input }: { input: unknown }) {
  if (input == null) return null;
  const fields = typeof input === "object" && !Array.isArray(input)
    ? Object.entries(input) : [["Request", input] as const];
  if (!fields.length) return null;
  return <dl aria-label="Request details" data-testid="approval-details" className="approval-details">
    {fields.map(([key, value]) => (
      <div key={key}>
        <dt className="t-meta">{key.replace(/_/g, " ")}</dt>
        <dd className="t-ui">{typeof value === "string" && value.trim() ? value : JSON.stringify(value, null, 2)}</dd>
      </div>
    ))}
  </dl>;
}
