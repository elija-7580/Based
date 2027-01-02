// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorschau vor einem Notion-Import (#898). Bis zur Bestätigung ist nichts geschrieben.
import type { NotionPreview as Preview } from "@based/core";
import { BasedButton } from "@based/ui/astryx";

const MAX_LIMITS = 50;
const count = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : one + "s"}`;

export function NotionPreview({ preview: p, source, onAnswer }: { preview: Preview; source: string; onAnswer: (ok: boolean) => void }) {
  const more = p.rootCount - p.roots.length, amount = [count(p.pages, "page"), count(p.rows, "row"), count(p.databases, "database")].join(", ");
  const facts = [
    { name: "From", value: source },
    { name: "Found", value: p.atLeast ? `At least ${amount}` : amount },
    ...(p.roots.length > 0 ? [{ name: "Top level", value: p.roots.join(", ") + (more > 0 ? ` and ${more.toLocaleString("en-US")} more` : "") }] : []),
    { name: "To", value: "Private, at the top level of this workspace" },
  ];
  return (
    <div className="hybrid-run" data-testid="notion-preview">
      <p role="status"><strong>Ready to import.</strong> Nothing has been imported yet.</p>
      <dl className="import-facts t-desc">
        {facts.map((f) => <div key={f.name}><dt>{f.name}</dt><dd>{f.value}</dd></div>)}
      </dl>
      {p.subpages ? <p className="t-desc">There can be more: sub-pages and databases inside a page are only found while importing.</p> : null}
      {p.capped ? <p className="t-desc">Notion stopped listing at its limit. {p.source === "export" ? "Pages it didn’t list are only imported if they’re in your export, without views and relations." : "Pages it didn’t list are only imported if they’re inside a page that was found."}</p> : null}
      {p.files ? <p className="t-desc">Files haven’t been checked yet. The report will list any that can’t be copied.</p> : null}
      <p className="t-desc">Pages that are already in Based are updated. What you changed in Based stays.</p>
      {p.limits.length > 0 ? (
        <div className="dialog-report">
          <div className="t-meta">What will differ from Notion</div>
          <ul className="t-desc">
            {p.limits.slice(0, MAX_LIMITS).map((l) => <li key={l}>{l}</li>)}
            {p.limits.length > MAX_LIMITS ? <li>and {p.limits.length - MAX_LIMITS} more</li> : null}
          </ul>
        </div>
      ) : null}
      <div className="dialog-actions">
        <BasedButton label="Cancel" variant="ghost" onClick={() => onAnswer(false)} />
        <BasedButton label="Start import" variant="primary" onClick={() => onAnswer(true)} />
      </div>
    </div>
  );
}
