// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Was eine Vorlage anlegt, zum Ansehen: Zeilen der Seite, Datenbanken mit Spalten und ersten Einträgen. Der Worker
// rechnet sie aus dem echten Inhalt (packages/core page-templates.ts), hier wird nur gezeichnet, nichts lässt sich bedienen.
import type { PreviewDatabase, TemplateLine, TemplatePreview } from "@based/core";
import { BasedToken, tokenColor } from "@based/ui/astryx";
import { Icon } from "../icons.js";

const more = (n: number) => (n > 0 ? <p className="t-meta tpl-more">{n} more</p> : null);

function Database({ db, bare }: { db: PreviewDatabase; bare: boolean }) {
  const cell = (c: { text: string; color?: string }, type: string) => type === "checkbox" ? (c.text && !/^(no|false|unchecked)$/i.test(c.text) ? <Icon name="check" size={16} /> : null)
    : c.color && c.text ? <BasedToken label={c.text} color={tokenColor(c.color)} /> : c.text;
  return (
    <section className="tpl-db" aria-label={db.title || "Database"}>
      {bare ? null : <h4 className="t-heading">{db.title}</h4>}
      {db.views.length > 1 ? <p className="t-meta tpl-views">{db.views.join(" · ")}</p> : null}
      {db.groups ? (
        <div className="tpl-board" tabIndex={0} role="group" aria-label={`${db.title || "Database"} board`}>
          {db.groups.map((g) => (
            <section key={g.name} className="tpl-column">
              <h5 className="t-label">{g.name}</h5>
              {g.rows.map((r, i) => <p key={i} className="tpl-item">{r}</p>)}
            </section>
          ))}
        </div>
      ) : (
        <div className="tpl-scroll" tabIndex={0} role="group" aria-label={`${db.title || "Database"} entries`}>
          <table className="tpl-table">
            <thead><tr><th scope="col">Name</th>{db.columns.map((c) => <th key={c.name} scope="col">{c.name}</th>)}</tr></thead>
            <tbody>{db.rows.map((r, i) => <tr key={i}><th scope="row">{r.title}</th>{r.cells.map((c, k) => <td key={k}>{cell(c, db.columns[k]!.type)}</td>)}</tr>)}</tbody>
          </table>
          {db.rows.length === 0 ? <p className="t-desc">Starts empty.</p> : null}
        </div>
      )}
      {db.groups ? null : more(db.count - db.rows.length)}
    </section>
  );
}

function Line({ line, only }: { line: TemplateLine; only: boolean }) {
  if (line.database) return <Database db={line.database} bare={only} />;
  const heading = /^heading/.test(line.type);
  if (!line.text && !["todo", "bulletedList", "numberedList", "divider", "image", "page"].includes(line.type)) return null;
  if (heading) return <h4 className="t-heading tpl-line">{line.text}</h4>;
  if (line.type === "divider") return <hr className="tpl-rule" />;
  return (
    <p className="tpl-line" data-type={line.type} style={line.depth ? { paddingInlineStart: `calc(var(--space-5) * ${Math.min(line.depth, 4)})` } : undefined}>
      {line.type === "page" || line.type === "databasePage" ? <Icon name={line.type === "page" ? "page" : "database"} size={16} /> : line.type === "image" ? <Icon name="image" size={16} /> : null}
      <span>{line.text || (line.type === "image" ? "Image" : line.type === "page" ? "Untitled" : "")}</span>
    </p>
  );
}

export function TemplatePreviewBody({ preview }: { preview: TemplatePreview }) {
  return (
    <div className="tpl-body" data-testid="template-preview-body">
      {preview.lines.map((line, i) => <Line key={i} line={line} only={preview.kind === "database"} />)}
      {preview.lines.length === 0 ? <p className="t-desc">This template is an empty page.</p> : null}
      {preview.more ? <p className="t-meta">There is more on this page.</p> : null}
    </div>
  );
}
