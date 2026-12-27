// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/**
 * Was in einem gezeichneten QR-Code steht, nach seiner Bildadresse. Die iPhone-App liest ein Bild nicht ab, sie zeichnet den
 * Code selbst (mobile/nativeMirror.ts). Nur im Arbeitsspeicher und nur die letzten: Darin stehen Einladungen und Schlüssel.
 */
const texts = new Map<string, string>(), KEPT = 4;

export function rememberQR(source: string, text: string): string {
  texts.delete(source);
  if (texts.size >= KEPT) texts.delete(texts.keys().next().value!);
  texts.set(source, text);
  return source;
}
export const qrTextOf = (el: Element): string | undefined => (el.tagName === "IMG" ? texts.get(el.getAttribute("src") ?? "") : undefined);
