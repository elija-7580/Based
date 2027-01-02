// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export function ChangePreview({ text, title = "What would change", bare = false }: { text?: string | undefined; title?: string | undefined; /** Die Frage darüber nennt es schon: Der Titel bleibt dem Vorleseprogramm. */ bare?: boolean }) {
  return text ? <>
    {bare ? null : <h3 className="t-label">{title}</h3>}
    <pre tabIndex={0} role={bare ? "group" : undefined} aria-label={title} data-testid="request-preview">{text}</pre>
  </> : <p className="t-desc">No local change preview available. Remote effects can’t be previewed.</p>;
}
