// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export function ChangePreview({ text, title = "What would change" }: { text?: string | undefined; title?: string | undefined }) {
  return text ? <>
    <h3 className="t-label">{title}</h3>
    <pre tabIndex={0} aria-label={title} data-testid="request-preview">{text}</pre>
  </> : <p className="t-desc">No local change preview available. Remote effects can’t be previewed.</p>;
}
