// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** A mail attribution starts a quoted tail even when the pasted lines have no ">" prefix. */
const attribution = /^[ \t]*(?:[- ]*(?:begin forwarded message|forwarded message|original message|weitergeleitete nachricht|ursprüngliche nachricht)|(?:fwd?|wg):|on .+ wrote:|am .+ schrieb .+:)/im;

export const containsForward = (text: string) => attribution.test(text) || /^\s*>/m.test(text);
export function beforeForward(text: string): string {
  const at = text.search(attribution);
  return at < 0 ? text : text.slice(0, at);
}
