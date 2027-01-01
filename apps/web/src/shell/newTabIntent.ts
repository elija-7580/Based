// ⌘-Klick / Strg-Klick / Mittelklick öffnet eine Seite in einem neuen Tab – ohne dass jede Komponente (Seitenleiste,
// Breadcrumb, Home, Editor-Links, Datenbank-Zeilen) Modifikatoren durchreichen muss: Ein Listener in der Capture-Phase
// merkt sich für die Dauer des Klicks, dass ein neuer Tab gewünscht ist; `openPage` in der Shell fragt das ab.
// Mittelklick löst im Browser kein `click` aus, nur `auxclick`: Auf Seiten-Verweisen (Liste unten) wird daraus ein
// Klick mit gedrückter Strg-Taste – nie auf beliebigen Knöpfen, damit ein Mittelklick nichts löscht oder anlegt.

const PAGE_LINKS = [
  '[role="treeitem"]',
  ".crumb-link",
  "button.row",
  ".link-button",
  ".qf-item",
  '[role="option"]',
  ".bx-pagelink",
  ".bx-mention",
  ".dbui-card-open",
  ".dbui-open-btn",
  ".dbui-list-title",
  ".dbui-relation",
  "[data-page-link]",
].join(",");

/** Ziele für ⌥-Klick: Seiten-Verweise und die Knöpfe der Icon-Leiste. */
const SPLIT_LINKS = PAGE_LINKS + ", .rail-btn:not(.rail-create)";

let intent = false;
let beside = false;
let installed = false;

/** Wurde die laufende Aktion mit ⌥ (Alt) ausgelöst? Dann öffnet das Ziel daneben, in der geteilten Ansicht. */
export function wantsSplit(): boolean {
  return beside;
}

/** `fn` so ausführen, als käme es per ⌥-Klick (öffnet in der geteilten Ansicht). */
export function asSplit(fn: () => void) {
  const before = beside;
  beside = true;
  try {
    fn();
  } finally {
    beside = before;
  }
}

/** Wurde die laufende Aktion mit ⌘/Strg oder der mittleren Taste ausgelöst? */
export function wantsNewTab(): boolean {
  return intent;
}

function mark() {
  intent = true;
  // bis die Handler dieses Ereignisses gelaufen sind
  setTimeout(() => (intent = false), 0);
}

export function installNewTabIntent(win: Window = window): () => void {
  if (installed) return () => undefined;
  installed = true;
  const markBeside = () => {
    beside = true;
    setTimeout(() => (beside = false), 0);
  };
  const onClick = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey) mark();
    // ⌥-Klick auf einen Verweis oder einen Bereich: daneben öffnen. Nicht im Editor (dort setzt ⌥ die Schreibmarke).
    else if (e.altKey && !e.shiftKey && e.target instanceof Element && e.target.closest(SPLIT_LINKS) && !e.target.closest("[data-testid=block-editor] [contenteditable]:not(.bx-pagelink):not(.bx-mention)")) markBeside();
  };
  // Der Wunsch gilt nur für die Eingabe, die ihn ausgelöst hat. Der Timer oben kommt auf einem ausgelasteten Rechner erst
  // nach den nächsten Tasten dran: „⌥Enter, s s, g d“ öffnete den Kalender dann in der falschen Hälfte.
  const forget = () => { intent = beside = false; };
  const onKey = (e: KeyboardEvent) => {
    forget();
    // In einem Textfeld sendet Mod+Enter z. B. eine Nachfrage. Kommt die Antwort vor dem Timer,
    // darf die Navigation zum neuen Lauf nicht versehentlich in einem Hintergrund-Tab landen.
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !(e.target instanceof HTMLTextAreaElement)) mark();
    // ⌥Enter auf einem fokussierten Verweis oder Bereich: daneben öffnen (wie ⌥-Klick)
    else if (e.key === "Enter" && e.altKey && !e.shiftKey && e.target instanceof Element && e.target.closest(SPLIT_LINKS) && !(e.target as HTMLElement).isContentEditable) markBeside();
  };
  const onDown = (e: MouseEvent) => {
    forget();
    // Linux: Mittelklick fügt sonst ein / scrollt automatisch
    if (e.button === 1 && e.target instanceof Element && e.target.closest(PAGE_LINKS)) e.preventDefault();
  };
  const onAux = (e: MouseEvent) => {
    if (e.button !== 1 || !(e.target instanceof Element)) return;
    const link = e.target.closest(PAGE_LINKS);
    if (!link || link.closest('[role="tablist"]')) return;
    // Knöpfe in einer Zeile (Aktionen, Aufklappen) nicht auslösen: nur die Zeile selbst bzw. den Verweis
    const button = e.target.closest("button");
    if (button && button !== link && link.contains(button)) return;
    e.preventDefault();
    (e.target as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true, clientX: e.clientX, clientY: e.clientY }));
  };
  win.addEventListener("click", onClick, true);
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("mousedown", onDown, true);
  win.addEventListener("auxclick", onAux, true);
  return () => {
    installed = false;
    win.removeEventListener("click", onClick, true);
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("mousedown", onDown, true);
    win.removeEventListener("auxclick", onAux, true);
  };
}

/** BSD-213: `fn` so ausführen, als käme es per ⌘-Klick (Seiten öffnen sich in Hintergrund-Tabs). */
export function asNewTabs(fn: () => void) {
  const before = intent;
  intent = true;
  try {
    fn();
  } finally {
    intent = before;
  }
}
