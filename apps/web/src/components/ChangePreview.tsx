// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export function ChangePreview({ text }: { text?: string | undefined }) {
  return text ? <>
    <h3 className="t-label">What would change</h3>
    <pre tabIndex={0} aria-label="What would change" data-testid="request-preview">{text}</pre>
  </> : <p className="t-desc">No local change preview available. Remote effects can’t be previewed.</p>;
}
