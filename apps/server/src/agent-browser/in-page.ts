// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Läuft in der fremden Seite, nicht im Server: Playwright schickt den Quelltext dieser Funktionen hinüber. Deshalb nichts
// von außerhalb benutzen und innen keine Hilfsfunktionen benennen. Was zurückkommt, bestimmt die Seite: nur Daten.

/** Nur was hier gebraucht wird; der Server kennt die Typen des Browsers nicht. */
interface El {
  tagName: string; id: string; type?: string; value?: string; checked?: boolean; disabled?: boolean; name?: string; placeholder?: string; title?: string; alt?: string;
  innerText?: string; href?: string; labels?: ArrayLike<El>; form?: Form | null; formMethod?: string; formAction?: string; options?: ArrayLike<{ label: string }>;
  getAttribute(name: string): string | null; hasAttribute(name: string): boolean; closest(q: string): Form | null; querySelector(q: string): El | null;
  getBoundingClientRect(): { width: number; height: number };
}
type Form = El & { method: string; action: string; elements: ArrayLike<El> };
declare const document: { body?: { innerText: string }; querySelectorAll(q: string): Iterable<El> };
declare const getComputedStyle: (el: El) => { visibility: string };

export interface Control { tag: string; type: string; role: string; label: string; value: string; href: string; options: string[]; autocomplete: string; /** Gehört zu einem Formular, das etwas abschickt. */ posts: boolean; formSite: string }

export const bodyText = () => document.body?.innerText ?? "";

/** Sichtbare Bedienelemente. */
export const findControls = (max: number): El[] => {
  const out: El[] = [];
  for (const el of document.querySelectorAll("a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[contenteditable=true],[contenteditable='']")) {
    if (out.length >= max) break;
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || getComputedStyle(el).visibility === "hidden" || el.type === "hidden" || el.disabled) continue;
    out.push(el);
  }
  return out;
};

export const describeControl = (node: unknown): Control => {
  const el = node as El, tag = el.tagName.toLowerCase(), type = String(el.type ?? "").toLowerCase();
  const input = tag === "input" || tag === "textarea" || tag === "select", button = type === "submit" || type === "button" || type === "reset";
  const label = el.getAttribute("aria-label") || el.labels?.[0]?.innerText || (input ? "" : el.innerText) || el.placeholder || el.title || (button ? el.value : "") || el.name || el.querySelector("img")?.alt || "";
  const form = el.form ?? null, submits = !!form && (type === "submit" || type === "image");
  const method = form ? (submits && el.hasAttribute("formmethod") ? el.formMethod : form.getAttribute("method")) : "";
  const target = form ? (submits && el.hasAttribute("formaction") ? el.formAction : form.getAttribute("action")) : "";
  let formSite = "";
  try { formSite = form ? new URL(String(target || ""), (globalThis as unknown as { location: { href: string } }).location.href).origin : ""; } catch { /* keine Adresse */ }
  return {
    tag, type, role: el.getAttribute("role") ?? "", label: String(label).replace(/\s+/g, " ").trim().slice(0, 120),
    value: !input || type === "password" || button ? "" : type === "checkbox" || type === "radio" ? (el.checked ? "checked" : "") : String(el.value ?? "").slice(0, 200),
    href: tag === "a" ? String(el.href) : "",
    options: tag === "select" ? Array.from(el.options ?? []).slice(0, 40).map((o) => o.label.slice(0, 80)) : [],
    autocomplete: String(el.getAttribute("autocomplete") ?? "").toLowerCase(),
    posts: String(method ?? "").toLowerCase() === "post", formSite,
  };
};

/** Was das Formular um dieses Element abschicken würde, auch die versteckten Felder. Passwörter nur als Punkte. */
export const describeForm = (node: unknown): string => {
  const form = (node as El).form ?? (node as El).closest("form");
  if (!form) return "";
  return Array.from(form.elements).slice(0, 80).map((f) => {
    const type = String(f.type ?? "").toLowerCase(), value = String(f.value ?? "");
    if (!value || ["submit", "button", "image", "reset", "fieldset"].includes(type) || ((type === "checkbox" || type === "radio") && !f.checked)) return "";
    const name = type === "hidden" ? `${f.name} (hidden)` : f.labels?.[0]?.innerText || f.getAttribute("aria-label") || f.placeholder || f.name || f.tagName.toLowerCase();
    return `${name.replace(/\s+/g, " ").trim().slice(0, 80)}: ${type === "password" ? "••••" : type === "hidden" ? value.slice(0, 60) : value.slice(0, 2000)}`;
  }).filter(Boolean).join("\n").slice(0, 6000);
};
