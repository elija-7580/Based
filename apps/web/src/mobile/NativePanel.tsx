// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Schirm der iPhone-App für jeden Bereich ohne eigenen (Agenten, Einstellungen, Verbindungen …) und das Blatt für
// jeden Dialog: Beide lesen, was Based gezeichnet hat (nativeMirror.ts), und schicken es an PanelScreen.swift und
// FormSheet.swift. Der Bereich und der Dialog selbst wissen davon nichts.
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Route } from "../shell/router.js";
import { formKeeper, formScope, keptFields, type KeptField } from "./formDraft.js";
import type { NativeForm } from "./nativeForm.js";
import { idOf, mirrorHandlers, nameOf, readMirror, type PanelItem, type PanelSection, type PanelView, type Pressed } from "./nativeMirror.js";
import { nativeScreens, useNativePart } from "./nativeScreens.js";

/** Bereiche, die hier entstehen. Die übrigen haben ihren eigenen Schirm oder bringen eine Seite mit Editor mit. */
const AREAS: ReadonlySet<Route["name"]> = new Set(["team", "agent", "project", "connections", "drive", "calls", "call", "customers", "customer", "foryou", "coding", "meetings", "trash", "settings", "library", "notifications", "mail", "tasks", "home"]);
/** Diese zeigen beim Laden schon ihren eigenen Schirm oder gleich danach: Ein leerer davor wäre nur ein Zucken. */
const OWN: ReadonlySet<Route["name"]> = new Set(["library", "notifications", "mail", "tasks", "home"]);
/** Home hat seinen eigenen Schirm; hier entstehen nur die Tage und was man darin öffnet. */
const HOME = ".home-agenda, .home-preview";
const SEEN = ["class", "hidden", "value", "disabled", "open", "data-state", "data-variant", "data-tone", "data-unread", "data-selected", "data-part", "data-active", "data-waiting", "placeholder", "required", "readonly", "aria-describedby", "aria-checked", "aria-selected", "aria-pressed", "aria-expanded", "aria-disabled", "aria-current", "aria-label", "aria-hidden", "min"];

/**
 * Liest nach jeder Änderung neu, kurz gesammelt: Ein Bereich zeichnet oft in mehreren Schritten hintereinander. Solange `bare`
 * gilt, steht noch kein Schirm da: Dann liest es vor dem nächsten Bild, sonst wäre bis dahin die Fassung des Webs zu sehen.
 */
function follow(root: Element, read: () => void, bare?: () => boolean) {
  let wait: ReturnType<typeof setTimeout> | undefined;
  const now = () => { clearTimeout(wait); wait = undefined; read(); };
  const soon = () => { wait ??= setTimeout(now, 60); };
  // Ein Dialog, der aufgeht, wartet nicht: Bis das Blatt da ist, stünde sonst kurz die Fassung des Webs im Bild und die Leisten verschwänden.
  const watch = new MutationObserver((seen) => { if (bare?.()) flushSync(now); else if (seen.some((x) => x.attributeName === "open" || [...x.addedNodes].some((n) => n instanceof Element && n.matches(".dbui-popover, .page-talk, .page-assignment, .based-form")))) now(); else soon(); }), events = ["input", "change", "toggle"];
  watch.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: SEEN });
  for (const name of events) root.addEventListener(name, soon, true);
  read();
  return () => { clearTimeout(wait); watch.disconnect(); for (const name of events) root.removeEventListener(name, soon, true); };
}

/** Ein Dialog ist sein eigenes Blatt, ein Hinweis mit „Undo“ schwebt über dem Schirm: Im Bereich stünden beide ein zweites Mal. */
const ABOVE = "dialog, .dialog-backdrop, .based-toast, .app-notice, .vh-toast";

/** Reiter und Filter eines Bereichs bleiben derselbe Schirm; ein anderes Ding ist ein anderer. */
export function panelPage(route: Route): string {
  if (route.name === "team" && route.tab === "projects" && !route.item) return "projects";
  const rest = route.name === "settings" ? route.page : route.name === "drive" ? JSON.stringify({ ...route, name: undefined }) : "id" in route ? route.id : route.name === "team" ? route.item : undefined;
  return route.name + (rest && rest !== "{}" ? "/" + rest : "");
}

export function NativePanel({ route }: { route: Route }) {
  return nativeScreens() && AREAS.has(route.name) ? <Mirror key={panelPage(route)} page={panelPage(route)} own={OWN.has(route.name)} /> : null;
}

/** Ein Formular in der Fläche, das erst mit seinem Knopf gilt. Was sofort gilt, ist kein Entwurf. */
const FORM = ".based-form, form", BUTTON = "button[data-variant=primary], button[type=submit]";
const headOf = (at: Element) => at.getAttribute("aria-label") ?? at.ownerDocument.getElementById(at.getAttribute("aria-labelledby") ?? "")?.textContent?.trim() ?? at.querySelector("h1, h2, h3, h4, legend")?.textContent?.trim() ?? nameOf(at.querySelector(BUTTON)!);
function draftsIn(view: PanelView, pressed: Pressed, set: (id: string, value: string | boolean, on?: boolean) => void): KeptField[] {
  const forms = new Map<Element, PanelItem[]>();
  for (const item of view.sections.flatMap((s) => s.items)) {
    const el = pressed.get(item.id), at = el?.parentElement?.closest(FORM);
    if (at?.querySelector(BUTTON)) forms.set(at, [...forms.get(at) ?? [], item]);
  }
  return [...forms].flatMap(([at, items]) => (at.querySelector("input[type=password]") ? [] : keptFields(formScope(headOf(at)), items, set, true, at)));
}

function Mirror({ page, own }: { page: string; own: boolean }) {
  const mark = useRef<HTMLSpanElement>(null);
  const [view, setView] = useState<PanelView & { title: string }>();
  const [pressed] = useState<Pressed>(() => new Map());
  const [on] = useState(() => mirrorHandlers(pressed)), [look] = useState<{ again?: () => void }>({}), [keeper] = useState(() => formKeeper(() => look.again?.()));
  useLayoutEffect(() => {
    const panel = mark.current!.closest(".panel")!;
    let last = "";
    const stop = follow(panel, look.again = () => {
      const seen = panel.querySelector("[data-native-page]:not([data-native-mirror])") || page === "home" && !panel.querySelector(HOME) ? undefined : readMirror(panel, pressed, ABOVE);
      // „Loading…“ allein ist kein Satz zum Lesen, sondern das Rad von iOS.
      const waits = !!seen && !seen.sections.length && /^Loading/.test(seen.detail ?? "");
      if (waits) delete seen.detail;
      const loading = waits || !!panel.querySelector(".screen-loading") || seen && !seen.sections.length && !seen.empty && !seen.detail;
      const title = seen?.title ?? [...panel.querySelectorAll(".settings-leave strong, .topbar .area-title, .topbar .crumb-current")].map((x) => x.textContent?.trim() ?? "").find(Boolean) ?? "";
      // Bis ein Projekt da ist, nennt der Kopf noch die Liste, aus der es kommt.
      const name = !seen?.title && page.startsWith("project/") ? "" : title;
      // Ein Lauf ist ein Ding für sich: Die Reiter von „Agents“ gehören nicht über ihn.
      if (seen && page.startsWith("agent/")) delete seen.tabs;
      // Mail ohne Konto hat seinen eigenen leeren Schirm. Liegt das Formular darüber, soll nicht dieser hier dazwischenkommen.
      const next = !seen || own && (loading || seen.empty?.other) ? undefined : { ...seen, title: name, ...(loading ? { loading: true as const } : {}) };
      const text = JSON.stringify(next) ?? "";
      if (text !== last) { last = text; setView(next); }
      keeper.look(next ? draftsIn(next, pressed, on.set) : []);
    }, () => !last);
    return () => { stop(); keeper.end(); };
  }, [keeper, look, on, own, page, pressed]);
  useNativePart("panel", view && { page, ...view }, kept(on, keeper));
  return <span ref={mark} hidden data-native-mirror="" {...(view ? { "data-native-page": "panel:" + page } : {})} />;
}

/**
 * Dialoge und Auswahlen, die iOS als Blatt zeigen kann. Hinweise, Tipps und was ein eigenes Blatt hat, gehören nicht dazu.
 * Ein Formular, das am Mac den Platz der Liste nimmt, stünde unsichtbar hinter ihr (Astra, 26.12.2026, F011: „Workflow“ in
 * Tasks). Nur ein abgelesener Bereich zeigt es selbst.
 */
const SHEET = "dialog[open], .dialog-backdrop > [role=dialog], [data-native-screen] :is(.dbui-popover, .page-assignment:not(dialog *), [data-native-dialog] .based-form), [data-native-screen]:not([data-native-screen^='panel:']) .based-form, [popover]:popover-open";
const NOT_SHEET = "[role=tooltip], .based-toast, .vh-toast, [data-testid=phone-ask-sheet], [data-testid=phone-note], :has(.row-peek-body), :has([data-native-page])";
/** So heißen die Werkzeuge der Liste, die das Blatt öffnen. */
const TOOL: Record<string, string> = { "Assign a task": "Assign to agent", Filters: "Filter", Sorts: "Sort", Grouping: "Group" };
const LEAVE = /^(cancel|close|done|not now)$/i;
/** Womit ein Dialog aufhört, das Beste zuerst: neben einem Knopf zum Speichern „Cancel“, ohne ihn „Done“. */
const LEAVE_ORDER = { save: [/^(cancel|not now)$/i, /^close$/i, /^done$/i], done: [/^done$/i, /^close$/i, /^(cancel|not now)$/i] };
const wordOf = (x: Element) => x.getAttribute("aria-label") ?? nameOf(x);

/**
 * Der Knopf, der diesen Dialog verlässt. Nie der hervorgehobene: „Done“ mit „Cancel“ daneben speichert, und „Cancel“ im
 * Blatt hätte es ausgelöst (Astra Pro P2-001).
 */
function leaverOf(at: Element): HTMLElement | undefined {
  const all = [...at.querySelectorAll<HTMLElement>("button")].filter((x) => x.getClientRects().length > 0), saves = all.some((x) => x.dataset["variant"] === "primary");
  // Ein gesperrtes „Cancel“ führt nirgends hin, das „Close“ daneben schon.
  const ways = all.filter((x) => x.dataset["variant"] !== "primary" && !(x as HTMLButtonElement).disabled && x.getAttribute("aria-disabled") !== "true");
  for (const word of LEAVE_ORDER[saves ? "save" : "done"]) { const found = ways.filter((x) => word.test(wordOf(x))).at(-1); if (found) return found; }
  return undefined;
}

/** Wie weit vorn ein Dialog liegt: über allem, was der Browser obenauf legt, darunter die eigenen Hintergründe, dann der Schirm. */
const levelOf = (x: Element) => (x.closest("dialog:modal, [popover]:popover-open") ? 2 : x.closest(".dialog-backdrop") ? 1 : 0);
/** Der vorderste: der zuletzt geöffnete, nicht der letzte im Dokument. `opened` merkt sich die Reihenfolge (Astra Pro P2-010). */
function frontOf(shown: HTMLElement[], opened: HTMLElement[]): HTMLElement | undefined {
  const kept = opened.filter((x) => shown.includes(x));
  opened.splice(0, opened.length, ...kept, ...shown.filter((x) => !kept.includes(x)));
  return [...opened].sort((a, b) => levelOf(a) - levelOf(b)).at(-1);
}

/** Eine Auswahl ohne Überschrift heißt wie der Knopf, der sie öffnete („Planner model: Task default“ → „Planner model“). */
function openerOf(at: Element): string {
  const by = at.id ? at.ownerDocument.querySelector(`[aria-controls="${CSS.escape(at.id)}"], [popovertarget="${CSS.escape(at.id)}"]`) : null;
  const opener = by ?? [...at.ownerDocument.querySelectorAll("[aria-haspopup][aria-expanded=true]")].filter((x) => !at.contains(x)).at(-1);
  return opener ? (opener.getAttribute("aria-label") ?? nameOf(opener)).split(/: | · /)[0]! : "";
}

function readSheet(at: Element, pressed: Pressed): NativeForm | undefined {
  const view = readMirror(at, pressed);
  // Ein Dialog, der noch sucht oder lädt, ist schon das Blatt: Sonst stünde bis zum ersten Treffer die Fassung des Webs da.
  if (!view || !view.sections.length && !view.empty && !view.search && !view.tabs && !view.tools && !/^Loading/.test(view.detail ?? "")) return undefined;
  // Schließen und Speichern stehen oben im Blatt, wie überall in iOS.
  const main: PanelItem[] = [];
  const sections = [...(view.tools ? [{ id: "tools", items: view.tools }] : []), ...view.sections].map((s: PanelSection) => ({ ...s, items: s.items.filter((x) => {
    if (x.kind !== "button") return true;
    if (x.role === "primary") main.push(x);
    return x.role !== "primary" && !LEAVE.test(x.label);
  }) }));
  const save = main.at(-1);
  const heading = at.getAttribute("aria-label") ?? at.ownerDocument.getElementById(at.getAttribute("aria-labelledby") ?? "")?.textContent?.trim();
  const title = view.title ?? (TOOL[heading ?? ""] ?? (heading || view.sections[0]?.title || openerOf(at)));
  if (sections[0]?.title === title) delete sections[0].title;
  const items = sections.flatMap((s) => s.items);
  return {
    id: idOf(at), title, ...(view.back ? { back: view.back } : {}), ...(items.length <= 6 && !items.some((x) => x.kind === "text" || x.kind === "blocks" || x.kind === "qr") ? { half: true as const } : {}), ...(view.detail ? { lead: { title, lines: [view.detail] } } : {}),
    sections: [...sections.filter((s) => s.items.length || s.note || s.fold), ...(main.length > 1 ? [{ id: "main", items: main.slice(0, -1) }] : []),
      ...(view.empty ? [{ id: "empty", items: [{ kind: "words" as const, id: "empty", label: [view.empty.title, view.empty.text].filter(Boolean).join(". "), tone: "quiet" as const }, ...(view.empty.press ? [{ kind: "button" as const, id: view.empty.press, label: view.empty.button! }] : []), ...(view.empty.pressOther ? [{ kind: "button" as const, id: view.empty.pressOther, label: view.empty.other! }] : [])] }] : [])],
    ...(save && "label" in save ? { save: { id: save.id, label: save.label, ...("disabled" in save && save.disabled ? { disabled: true as const } : {}) } } : {}),
    ...(view.search ? { search: view.search } : {}), ...(view.tabs ? { tabs: view.tabs } : {}),
  };
}

/** Der oberste offene Dialog als Blatt von iOS. */
export function NativeDialogs() {
  return nativeScreens() ? <Sheets /> : null;
}

/** Dieselben Tipps, und was die Hand in ein Feld schreibt, merkt sich das Gerät. */
const kept = (on: ReturnType<typeof mirrorHandlers>, keeper: ReturnType<typeof formKeeper>) => ({
  ...on,
  set: (...v: Parameters<typeof on.set>) => { keeper.hand(v[0]); on.set(...v); }, submit: (...v: Parameters<typeof on.submit>) => { if (v[1] !== undefined) keeper.hand(v[0]); on.submit(...v); },
});

function Sheets() {
  const [form, setForm] = useState<NativeForm>();
  const [pressed] = useState<Pressed>(() => new Map());
  const open = useRef<HTMLElement>(undefined), stays = useRef(0), [opened] = useState<HTMLElement[]>(() => []);
  const [look] = useState<{ again?: () => void }>({}), [on] = useState(() => mirrorHandlers(pressed)), [keeper] = useState(() => formKeeper(() => look.again?.()));
  useLayoutEffect(() => {
    let last = "";
    const stop = follow(document.body, look.again = () => {
      // Ein geöffneter Dialog liegt über den früheren; was in ihm noch aufgeht, über ihm. Die leere Fläche für Meldungen zählt nicht, ein Feld ohne ein Wort daneben schon (Name einer neuen Eigenschaft).
      const at = frontOf([...document.querySelectorAll<HTMLElement>(SHEET)].filter((x) => !x.matches(NOT_SHEET) && x.getClientRects().length > 0 && (x instanceof HTMLDialogElement || !!x.textContent?.trim() || !!x.querySelector("input, textarea"))), opened);
      const seen = at && readSheet(at, pressed), next = seen && { ...seen, id: seen.id + ":" + stays.current };
      if (open.current && open.current !== at) open.current.removeAttribute("data-native-sheet");
      if (at) at.toggleAttribute("data-native-sheet", !!next);
      open.current = next ? at : undefined;
      const text = JSON.stringify(next) ?? "";
      if (text !== last) { last = text; setForm(next); }
      // Ohne Knopf zum Speichern gilt jede Wahl sofort.
      keeper.look(at && next?.save && !at.querySelector("input[type=password]") ? keptFields(formScope(next.title), next.sections.flatMap((s) => s.items), on.set, true, at) : []);
    });
    return () => { stop(); keeper.end(); };
  }, [keeper, look, on, opened, pressed]);
  useNativePart("form", form, {
    ...kept(on, keeper),
    // Der Knopf, dessen Name oben stand. Einen anderen gleich hervorgehobenen drückt das Blatt nie.
    save: (id?: string) => { const said = id ?? form?.save?.id; if (said) on.press(said); },
    close: () => {
      const at = open.current, leave = at && leaverOf(at);
      if (leave) leave.click();
      // Wer Escape selbst abfängt, will noch etwas fragen oder schließt selbst: Dann ist hier nichts mehr zu tun.
      else if (at?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))) {
        if (at.matches("[popover]:popover-open")) at.hidePopover();
        else if (at instanceof HTMLDialogElement && at.open && at.dispatchEvent(new Event("cancel", { cancelable: true }))) at.close();
      }
      // Der Dialog kann bleiben („Save or discard?“). Das weggezogene Blatt kommt dann wieder.
      setTimeout(() => { if (at && open.current === at) { stays.current++; look.again?.(); } }, 600);
    },
  });
  return null;
}
