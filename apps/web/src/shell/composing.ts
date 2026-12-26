// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
/**
 * Gehört die Taste der Eingabehilfe (Japanisch, Chinesisch, Koreanisch)? WebKit beendet die Eingabe schon vor dem Enter,
 * das die Zeichen bestätigt: dann verrät es nur noch `keyCode` 229.
 */
export const composing = (e: { keyCode: number; isComposing?: boolean; nativeEvent?: { isComposing?: boolean } }): boolean =>
  (e.nativeEvent ?? e).isComposing === true || e.keyCode === 229;
