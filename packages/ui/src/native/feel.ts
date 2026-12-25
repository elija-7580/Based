// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was man am Finger spürt (Elijá, 25.12.2026: „die spielt sich nicht nativ an. Kein Feedback, keine Vibrationen“).
// Based sagt nur, was geschieht; die Hülle des Telefons macht daraus ihre Haptik (apps/web/src/mobile/nativeFeel.ts,
// apps/mobile/ios/App/Haptics.swift). Ohne Hülle geschieht nichts. Bedeutung der Arten wie in Apples Richtlinien:
// docs/design/elements.md, „Telefon“.
export type Feel =
  /** Ein Wert wechselt: Reiter, Filter, Eintrag unter dem ziehenden Finger. */
  | "selection"
  /** Etwas öffnet sich. */
  | "soft"
  /** Kleines geschieht: senden, ablehnen, Haken entfernen, eine Antwort ist da. */
  | "light"
  /** Greifbares geschieht: abhaken, anheben, die Schwelle beim Wischen, Aufnahme beginnt. */
  | "medium"
  /** Ausgang einer Handlung. */
  | "success" | "warning" | "error";

export const FEEL = "based:feel";
export const feel = (kind: Feel) => { window.dispatchEvent(new CustomEvent<Feel>(FEEL, { detail: kind })); };

const PRESSABLE = "[data-feel], button, a[href], summary, label, input, [role=button], [role=tab], [role=radio], [role=switch], [role=checkbox], [role=option], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox]";

/** Was ein Tipp auf diese Stelle fühlen lässt; `undefined`: nichts (Text, Eingabefelder, gesperrte Knöpfe). */
export function feelOf(hit: Element): Feel | undefined {
  const el = hit.closest<HTMLElement>(PRESSABLE);
  if (!el) return;
  const own = el.dataset.feel;
  if (own) return own === "none" ? undefined : own as Feel;
  if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") return;
  const role = el.getAttribute("role"), input = el instanceof HTMLInputElement ? el : undefined;
  if (el.tagName === "LABEL" || (input && !["checkbox", "radio"].includes(input.type))) return;
  if (role === "checkbox" || role === "switch" || input?.type === "checkbox") {
    // `click` kommt beim Ankreuzfeld nach dem Wechsel, bei den gezeichneten davor.
    const on = input ? input.checked : el.getAttribute("aria-checked") !== "true";
    return role !== "switch" && on ? "medium" : "light";
  }
  if (role && role !== "button" || input || el.hasAttribute("aria-pressed")) return "selection";
  return "soft";
}
