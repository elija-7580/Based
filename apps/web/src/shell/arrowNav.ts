// Tastatur überall: Pfeiltasten bewegen den Fokus zwischen Bedienelementen (Knöpfe, Reiter, Listen, Einstellungen,
// Dialoge) – zum nächstgelegenen in Pfeilrichtung (packages/ui/src/spatial.ts). Die Seitenleiste hat zwei Spalten: die Icon-Leiste (↑/↓ durch
// Create, Search, Home … Settings, → in die Leiste des Bereichs) und der Seitenbaum darunter bis zum Sync-Status; im
// Baum klappen ←/→ auf und zu bzw. springen zur Eltern-/ersten Unterseite, ganz außen führt ← in die Icon-Leiste. ⇧F10 öffnet das Kontextmenü des fokussierten Elements (WebKit kennt die Taste nicht).
//
// Greift nur, wenn sonst niemand die Taste genommen hat: Textfelder, der Editor, Tabellen (role=grid), Menüs und
// Karten behalten ihre eigenen Pfeiltasten. Abschalten für einen Bereich: `data-arrow-nav="off"`.
import { nextInDirection, type Direction } from "@based/ui";
import { focusRegion } from "./regions.js";

const DIRS: Record<string, Direction> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

/** Bereiche mit eigener Pfeilsteuerung – von dort aus bewegen wir den Fokus nicht. */
// `[data-row-id]`: Karten und Zeilen der Datenbank-Ansichten (Board, Liste, Galerie, Kalender, Zeitleiste) wandern
// mit packages/database-ui/src/cardKeys.ts untereinander und bleiben am Rand stehen.
const OWN_KEYS = "[role$=grid], [role=application], [role=slider], [role=menu], [role=listbox], [data-row-id], [data-testid=block-editor], [data-arrow-nav=off], canvas";
/** Innerhalb dieser Flächen bleibt der Fokus (kein Sprung aus dem Dialog in die Seite dahinter). */
const SCOPES = "[role=dialog], [role=menu], [role=listbox], .dbui-popover, [popover], nav.sidebar, .area-column, .topbar, .tabbar, .panel";
/** Zeilen einer Liste, deren Nachbar beim Verschwinden den Fokus übernimmt. */
const LIST_ROW = "[data-drive-row], [data-list-row], [role=listitem], [role=option], li";
const TABBABLE = "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex='-1']), [contenteditable=true], [contenteditable=plaintext-only]";

function isText(el: Element): boolean {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) return !["checkbox", "button", "submit", "reset", "file", "color"].includes(el.type);
  return (el as HTMLElement).isContentEditable;
}

function visible(el: HTMLElement): boolean {
  if (!el.getClientRects().length) return false;
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
  return cs.visibility !== "hidden" && cs.pointerEvents !== "none";
}

function focusTo(el: HTMLElement) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Nächstgelegenes Bedienelement in Pfeilrichtung, innerhalb derselben Fläche. */
function spatialTarget(active: HTMLElement, dir: Direction): HTMLElement | undefined {
  const doc = active.ownerDocument;
  // Vertical navigation stays in the rail, even when the workspace menu
  // beside Create is slightly higher. Left and right still cross columns.
  const rail = dir === "up" || dir === "down" ? active.closest<HTMLElement>(".rail") : null;
  const scope = rail ?? active.closest<HTMLElement>(SCOPES) ?? doc.body;
  // In der Seitenleiste zählt jede Zeile des Seitenbaums (auch die, die Tab überspringt): von der Fußzeile nach oben
  // landet man auf der letzten Seite, nicht irgendwo weiter oben.
  const rows = scope.matches("nav.sidebar") ? [...scope.querySelectorAll<HTMLElement>("[role=tree] [role=treeitem]")].map(rowTarget).filter((t): t is HTMLElement => !!t) : [];
  const list = [...new Set([...scope.querySelectorAll<HTMLElement>(TABBABLE), ...rows])].filter((el) => el !== active && !active.contains(el) && visible(el));
  // The bottom tools can visually cover a scrolled area's next item. Finish
  // traversing that area before moving focus to another sidebar section.
  const area = (dir === "up" || dir === "down") && active.closest(".area-sidebar");
  if (area) {
    const inside = list.filter(el => area.contains(el));
    const at = nextInDirection(active.getBoundingClientRect(), inside.map(el => el.getBoundingClientRect()), dir);
    if (at >= 0) return inside[at];
  }
  const i = nextInDirection(active.getBoundingClientRect(), list.map((el) => el.getBoundingClientRect()), dir);
  return i < 0 ? undefined : list[i];
}

// MARK: Seitenbaum

function rowOf(el: Element) { return el.closest<HTMLElement>("[role=treeitem]"); }
/** Wohin der Fokus in einer Zeile geht: die Zeile selbst (Seite, Teamspace) oder ihr Knopf (Abschnittskopf). */
function rowTarget(row: HTMLElement) { return row.hasAttribute("tabindex") ? row : row.querySelector<HTMLElement>("button:not([tabindex='-1'])"); }
/** Ebene für „zur Elternseite“: Abschnittsköpfe 0, sonst aria-level. */
const levelOf = (row: HTMLElement) => (row.classList.contains("tree-header") ? 0 : Number(row.getAttribute("aria-level") ?? 1));

function treeStep(tree: HTMLElement, row: HTMLElement, delta: 1 | -1, retry = true): boolean {
  const rows = [...tree.querySelectorAll<HTMLElement>("[role=treeitem]")];
  for (let i = rows.indexOf(row) + delta; i >= 0 && i < rows.length; i += delta) {
    const t = rowTarget(rows[i]!);
    if (t) { focusTo(t); return true; }
  }
  // Die Liste zeichnet nur die sichtbaren Zeilen: weiterrollen und noch einmal versuchen.
  const more = delta > 0 ? tree.scrollTop + tree.clientHeight < tree.scrollHeight - 1 : tree.scrollTop > 0;
  if (!more || !retry) return false;
  tree.scrollTop += delta * row.offsetHeight * 4;
  tree.ownerDocument.defaultView!.requestAnimationFrame(() => { if (row.isConnected) treeStep(tree, row, delta, false); });
  return true;
}

/** Ist die äußerste gezeichnete Zeile auch die äußerste der Liste? (Koordinaten im Fenster) */
export function reachesEnd(end: "first" | "last", row: { top: number; bottom: number }, content: { top: number; bottom: number }): boolean {
  const height = row.bottom - row.top;
  return end === "first" ? row.top - content.top < height * 1.5 : content.bottom - row.bottom < height * 1.5;
}

/** Jede Taste im Baum beendet einen Sprung, der noch auf seine Zeile wartet. */
let treeMove = 0;

function treeEnd(tree: HTMLElement, end: "first" | "last", tries = 10, move = treeMove) {
  tree.scrollTop = end === "first" ? 0 : tree.scrollHeight;
  // Die Liste zeichnet erst nach dem Rollen: warten, bis die äußerste Zeile wirklich da ist – sonst blieb der Fokus
  // mitten in der Liste stehen, bei der obersten Zeile des alten Ausschnitts.
  tree.ownerDocument.defaultView!.requestAnimationFrame(() => {
    // Wer inzwischen woanders ist (Suche, Seite), bleibt dort. Verschwindet nur die alte Zeile, liegt der Fokus auf `body` (Astra, E15-026).
    const at = tree.ownerDocument.activeElement;
    if (move !== treeMove || (at && at !== tree.ownerDocument.body && !tree.contains(at))) return;
    const rows = [...tree.querySelectorAll<HTMLElement>("[role=treeitem]")];
    const edge = end === "first" ? rows[0] : rows.at(-1);
    if (!edge) return;
    const top = tree.getBoundingClientRect().top - tree.scrollTop;
    if (tries > 0 && !reachesEnd(end, edge.getBoundingClientRect(), { top, bottom: top + tree.scrollHeight })) return treeEnd(tree, end, tries - 1, move);
    const targets = rows.map(rowTarget).filter((t): t is HTMLElement => !!t);
    const t = end === "first" ? targets[0] : targets.at(-1);
    if (t) focusTo(t);
  });
}

interface Snapshot { el: Element | null; expanded: string | null }

/** Tasten im Seitenbaum. `before` ist der Zustand vor der Taste (die Zeile klappt bei ←/→ selbst auf und zu). */
function treeKey(e: KeyboardEvent, active: HTMLElement, tree: HTMLElement, before: Snapshot): boolean {
  const row = rowOf(active);
  if (!row) return false;
  treeMove++;
  const rows = [...tree.querySelectorAll<HTMLElement>("[role=treeitem]")];
  const isPage = row.hasAttribute("data-row");
  switch (e.key) {
    case "ArrowDown": return treeStep(tree, row, 1);
    case "ArrowUp": return treeStep(tree, row, -1);
    case "Home": treeEnd(tree, "first"); return true;
    case "End": treeEnd(tree, "last"); return true;
    case "ArrowRight": {
      if (before.expanded === "false") { if (!isPage) (row.querySelector<HTMLElement>(".tree-header-label") ?? row).click(); return true; }
      if (before.expanded === "true") {
        const next = rows[rows.indexOf(row) + 1];
        const t = next && levelOf(next) > levelOf(row) ? rowTarget(next) : undefined;
        if (t) focusTo(t);
      }
      return true;
    }
    case "ArrowLeft": {
      if (before.expanded === "true") { if (!isPage) (row.querySelector<HTMLElement>(".tree-header-label") ?? row).click(); return true; }
      for (let i = rows.indexOf(row) - 1; i >= 0; i--) {
        if (levelOf(rows[i]!) < levelOf(row)) { const t = rowTarget(rows[i]!); if (t) focusTo(t); return true; }
      }
      // Ganz außen (zugeklappter Abschnitt): ← geht in die Icon-Leiste, zum offenen Bereich.
      const rail = tree.closest("nav.sidebar")?.querySelector<HTMLElement>(".rail, .workspace-nav");
      const t = rail?.querySelector<HTMLElement>("button[aria-current=page]") ?? rail?.querySelector<HTMLElement>("button");
      if (t) focusTo(t);
      return true;
    }
    case "Enter": case " ":
      // Teamspace-Zeile (kein Knopf): wie ein Klick
      if (active === row && !isPage && !e.shiftKey) { row.click(); return true; }
      return false;
    default: return false;
  }
}

/** ⇧F10: Kontextmenü am fokussierten Element (linke Hälfte, damit es an Zeilen neben dem Text aufgeht). */
function openContextMenu(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const x = Math.round(r.left + Math.min(r.width / 2, 120)), y = Math.round(r.top + r.height / 2);
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
}

const boardSurface = ".page-board > .wb-root[role=application][tabindex='0']";

/** Focus the destination once its content is ready. Preserve explicit focus, including search and dialogs. */
export function focusRenderedRoute(doc: Document) {
  const panel = doc.querySelector<HTMLElement>("main .panel[data-active], main .panel:not([data-pane])");
  if (!panel || (doc.activeElement !== doc.body && doc.activeElement !== panel)) return;
  if (doc.querySelector('dialog[open],[aria-modal="true"]:not(dialog):not([hidden]):not([aria-hidden="true"])')) return;
  // A nested Suspense boundary (chat, tasks) can resolve without remounting RouteFocus.
  // The pane survives its placeholders, even if the new composer cannot take focus.
  const destination = panel.querySelector(".screen-loading") ? null : panel.querySelector<HTMLElement>(`[data-route-focus], ${boardSurface}`);
  if (destination && !destination.closest('[hidden], [inert], [aria-hidden="true"]')) {
    if (!destination.matches(boardSurface)) destination.tabIndex = -1;
    destination.focus({ preventScroll: true });
  }
  if (doc.activeElement === doc.body) {
    panel.tabIndex = -1;
    panel.focus({ preventScroll: true });
  }
}

// A closing popover can lose focus while its menu is still mounted (WebKit).
// Remember the exact controller before Escape, even after a long menu traversal.
// The widget gets first choice. Only repair a lost focus after it has collapsed.
/** So lange kann der Fokus nach dem Zuklappen noch verloren gehen: Ausblenden und ein verspätetes „erste Zeile fokussieren“. */
const MENU_RETURN_MS = 600;
function installMenuReturn(win: Window) {
  const doc = win.document;
  let pending: { trigger: HTMLElement; popup: Element | null; hash: string; until: number } | undefined;
  let frame = 0;
  const clear = () => {
    pending = undefined;
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
  };
  const check = () => {
    if (!pending || frame) return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      if (!pending) return;
      const { trigger, hash, until } = pending;
      if (trigger.getAttribute("aria-expanded") === "true") return;
      if (hash !== win.location.hash || !trigger.isConnected || !visible(trigger) || trigger.matches(":disabled,[aria-disabled=true]") ||
          trigger.closest('[inert],[aria-hidden="true"]')) return clear();
      if (doc.activeElement === doc.body) {
        const modal = [...doc.querySelectorAll<HTMLElement>('dialog[open],[aria-modal="true"]')].filter(visible).at(-1);
        if (modal && !modal.contains(trigger)) return clear();
        trigger.focus({ preventScroll: true });
      }
      // Beim ersten Bild kann der Fokus noch im ausblendenden Menü oder schon am Knopf stehen und danach verloren gehen,
      // in WebKit auch ohne `focusout`. Deshalb bis zum Ende der Frist weiter hinsehen.
      if (performance.now() < until) check();
      else clear();
    });
  };
  const key = (event: KeyboardEvent) => {
    clear();
    if (event.key !== "Escape" || event.isComposing || !(event.target instanceof Element)) return;
    // Schnell getippt steht der Fokus noch am Knopf: das Menü nimmt ihn erst ein Bild nach dem Öffnen.
    const opener = event.target.closest<HTMLElement>('[aria-expanded="true"][aria-haspopup][aria-controls]');
    const popup = opener ? doc.getElementById(opener.getAttribute("aria-controls")!) : event.target.closest('[role="menu"],[role="dialog"],[role="listbox"]');
    const trigger = opener ?? (popup?.id ? [...doc.querySelectorAll<HTMLElement>('[aria-expanded="true"][aria-controls]')]
      .find(el => el.getAttribute("aria-controls")?.split(/\s+/).includes(popup.id)) : undefined);
    if (!trigger) return;
    pending = { trigger, popup, hash: win.location.hash, until: performance.now() + MENU_RETURN_MS };
    check();
  };
  const onFocus = (event: FocusEvent) => {
    if (pending && event.target instanceof Node && event.target !== pending.trigger && !pending.popup?.contains(event.target)) clear();
  };
  win.addEventListener("focusin", onFocus, true);
  win.addEventListener("keydown", key, true);
  win.addEventListener("focusout", check, true);
  win.addEventListener("pointerdown", clear, true);
  win.addEventListener("hashchange", clear);
  return () => {
    clear();
    win.removeEventListener("focusin", onFocus, true);
    win.removeEventListener("keydown", key, true);
    win.removeEventListener("focusout", check, true);
    win.removeEventListener("pointerdown", clear, true);
    win.removeEventListener("hashchange", clear);
  };
}

export function installArrowNav(win: Window = window): () => void {
  const doc = win.document;
  const stopMenuReturn = installMenuReturn(win);
  let before: Snapshot = { el: null, expanded: null };
  // Fokus nie verlieren: schließt ein Menü oder verschwindet das fokussierte Element, fällt der Fokus auf die Seite
  // selbst – die nächste Pfeil- oder Tab-Taste holt ihn dorthin zurück, wo er zuletzt war. Ein Mausklick ins Leere
  // gilt als Absicht und löscht das Gedächtnis.
  let trail: HTMLElement[] = [];
  // Audit A-R7: Verschwindet die fokussierte Zeile einer Liste (verschoben, gelöscht, erledigt), geht der Fokus auf die
  // Zeile, die an ihre Stelle rückt – nicht auf irgendein früher fokussiertes Element weiter oben.
  let place: { el: HTMLElement; next: Element | null; prev: Element | null } | undefined;
  const onFocus = (e: FocusEvent) => {
    const t = e.target;
    if (t instanceof HTMLElement && t !== doc.body) {
      trail = [t, ...trail.filter((x) => x !== t)].slice(0, 6);
      const row = t.closest<HTMLElement>(LIST_ROW);
      place = row ? { el: t, next: row.nextElementSibling, prev: row.previousElementSibling } : undefined;
    }
  };
  const inPlace = (): HTMLElement | undefined => {
    if (!place || place.el.isConnected || place.el !== trail[0]) return undefined;
    for (const r of [place.next, place.prev]) {
      if (!(r instanceof HTMLElement) || !r.isConnected || !r.matches(LIST_ROW)) continue;
      const t = r.matches(TABBABLE) ? r : [...r.querySelectorAll<HTMLElement>(TABBABLE)].find(visible);
      if (t && visible(t)) return t;
    }
    return undefined;
  };
  const onPointer = (e: PointerEvent) => {
    const trigger = e.target instanceof Element ? e.target.closest<HTMLElement>(TABBABLE) : null;
    // Keep the opener behind a nested picker, even on WebKit where clicks do not focus buttons.
    if (!trigger) {
      if (!(e.target instanceof Element && e.target.closest("[role=dialog],[role=menu],[role=listbox]"))) trail = [];
      return;
    }
    trail = [trigger, ...trail.filter(x => x !== trigger)].slice(0, 6);
  };
  // Run after the dialog's own cleanup and restoration. Only a detached target
  // or a route change needs a fallback. Never steal focus from an editor.
  let route = win.location.hash;
  let frame = 0;
  const recover = (navigation = false) => {
    // A hash jump can blur a still-mounted control after React's commit. Check
    // focus at paint, even when no nodes were removed during the transition.
    const moved = navigation || route !== win.location.hash;
    route = win.location.hash;
    if (!moved && (frame || doc.activeElement !== doc.body || !trail[0] || trail[0].isConnected)) return;
    if (frame) win.cancelAnimationFrame(frame);
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      if (doc.activeElement !== doc.body) return;
      const modal = [...doc.querySelectorAll<HTMLElement>('[role="dialog"],dialog[open]')].filter(visible).at(-1);
      const neighbour = modal ? undefined : inPlace();
      const back = neighbour ?? trail.find(el => el.isConnected && (!modal || modal.contains(el)) && visible(el) && !el.matches(":disabled") && !el.closest("[inert]"));
      if (back && !moved) back.focus({ preventScroll: true });
      if (doc.activeElement !== doc.body) return;
      if (modal) {
        const first = [...modal.querySelectorAll<HTMLElement>(TABBABLE)].find(visible);
        first?.focus({ preventScroll: true });
      } else {
        focusRenderedRoute(doc);
      }
    });
  };
  const onHashChange = () => recover(true);
  win.addEventListener("hashchange", onHashChange);
  const recovery = new MutationObserver(records => {
    // The full-page board replaces an inert placeholder after RouteFocus has
    // already focused the panel. Hand off only that fallback focus.
    const active = doc.activeElement;
    if (active?.classList.contains("panel") && records.some(r =>
      r.target instanceof Element && r.target.classList.contains("page-board") &&
      active.contains(r.target) && [...r.addedNodes].some(node => node instanceof Element && node.matches(boardSurface))
    )) focusRenderedRoute(doc);
    recover();
  });
  recovery.observe(doc.body, { childList: true, subtree: true });
  const capture = (e: KeyboardEvent) => {
    // Eine Liste mit gewählter Zeile ohne Fokus (Fläche statt Rahmen, z. B. Connections: `data-row` + aria-current)
    // wandert selbst mit den Pfeilen – dann holt die Auffangstelle keinen alten Fokus zurück.
    // Die Suche danach geht durch das ganze Dokument: nur, wenn die Taste hier überhaupt etwas täte (nicht beim Tippen).
    if ((doc.activeElement === doc.body || !doc.activeElement) && (DIRS[e.key] || e.key === "Tab") && !e.metaKey && !e.ctrlKey && !e.altKey
      && !doc.querySelector('[data-row][aria-current="true"]')) {
      const back = inPlace() ?? trail.find((el) => el.isConnected && visible(el));
      if (back) {
        back.focus({ preventScroll: true });
        // Pfeil: erst zeigen, wo man ist. Tab: geht von dort normal weiter.
        if (DIRS[e.key]) { e.preventDefault(); before = { el: null, expanded: null }; return; }
      }
    }
    const a = doc.activeElement;
    // The closed dropdown must not consume the sidebar's arrow traversal.
    // Enter/Space open it. Once open, the menu owns its arrow keys.
    if (a instanceof HTMLElement && a.matches(".sidebar .based-menu-host button:not([aria-expanded=true])")
        && (e.key === "ArrowUp" || e.key === "ArrowDown")
        && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      const next = spatialTarget(a, e.key === "ArrowUp" ? "up" : "down");
      if (next) focusTo(next);
      return;
    }
    before = { el: a, expanded: a ? (rowOf(a)?.getAttribute("aria-expanded") ?? null) : null };
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const active = doc.activeElement;
    if (!(active instanceof HTMLElement) || active === doc.body) return;
    // jemand anderes hat den Fokus mit dieser Taste schon bewegt
    if (active !== before.el) return;
    if (e.key === "F10" && e.shiftKey) { e.preventDefault(); openContextMenu(active); return; }
    if (isText(active) || active.closest("[data-arrow-nav=off]")) return;
    const sidebar = active.closest<HTMLElement>("nav.sidebar");
    // Spalte eines Bereichs (shell/areaSidebar.tsx, seit 24.12.2026 neben der Leiste): Esc geht wie aus der Leiste in die
    // Seite, → aus der Leiste führt auf die gewählte Zeile, ← zurück.
    const column = active.closest<HTMLElement>(".area-column");
    if ((sidebar || column) && e.key === "Escape") { if (focusRegion(doc, "page")) e.preventDefault(); return; }
    const tree = active.closest<HTMLElement>("[role=tree]");
    if (sidebar && tree && treeKey(e, active, tree, before)) { e.preventDefault(); return; }
    const dir = DIRS[e.key];
    if (!dir || e.shiftKey) return;
    if (!sidebar && active.closest(OWN_KEYS)) return;
    if ((sidebar || column) && (dir === "right" || dir === "left")) {
      // Keep the horizontal axis available inside a two-column row.
      const nav = sidebar ?? doc.querySelector<HTMLElement>("nav.sidebar");
      const grid = active.closest(".workspace-nav,.workspace-tools");
      if (grid) {
        const next = spatialTarget(active, dir);
        // „More“ neben einem dort offenen Bereich ist kein Halt auf dem Weg nach rechts: → führt in die Spalte des Bereichs.
        const beyond = dir === "right" && !!next?.closest(".rail-more-open") && !!doc.querySelector(".area-column:not([hidden]) .nav-row");
        // Ein Bereich im Fuß (Trash und Settings stehen daneben): → führt in seine Spalte, wie oben.
        const own = dir === "right" && active.matches(".workspace-tools button[aria-current=page]") && !!doc.querySelector(".area-column:not([hidden]) .nav-row");
        if (next && !beyond && !own && grid.contains(next) && Math.abs(next.getBoundingClientRect().top - active.getBoundingClientRect().top) < 1) {
          e.preventDefault(); focusTo(next); return;
        }
      }
      const shown = doc.querySelector<HTMLElement>(".area-column:not([hidden])");
      const area = shown && visible(shown) ? shown : undefined;
      const to = !area ? undefined
        : dir === "right" && active.closest(".rail, .workspace-nav, .workspace-tools button[aria-current=page]") ? area.querySelector<HTMLElement>(".nav-row[aria-current=page]") ?? area.querySelector<HTMLElement>(".nav-row")
        : dir === "left" && area.contains(active) ? nav?.querySelector<HTMLElement>(":is(.rail,.workspace-nav,.workspace-tools) button[aria-current=page]") ?? nav?.querySelector<HTMLElement>(":is(.rail,.workspace-nav) button")
        : undefined;
      if (to) { e.preventDefault(); focusTo(to); return; }
      // → am rechten Rand der Bereichsleiste geht in den Inhalt (erstes Bedienelement unter dem Kopf), wie in Linear;
      // seit 15.12.2026 stehen auch die Einstellungsseiten in dieser Leiste.
      const beside = area?.contains(active) && dir === "right" ? spatialTarget(active, dir) : undefined;
      if (area?.contains(active) && dir === "right" && (!beside || !area.contains(beside))) {
        const panel = doc.querySelector<HTMLElement>("main .panel[data-active], main .panel:not([data-pane])");
        const first = panel && [...panel.querySelectorAll<HTMLElement>(TABBABLE)].find((el) => !el.closest(".area-topbar") && visible(el));
        if (first) { e.preventDefault(); focusTo(first); return; }
      }
    }
    // Im Baum sind ←/→ schon vergeben (oben); ↑/↓ am Rand des Baums gehen weiter zu Search/Home bzw. zur Fußzeile.
    const t = spatialTarget(active, dir);
    if (!t) return;
    e.preventDefault();
    focusTo(t);
  };
  win.addEventListener("keydown", capture, true);
  win.addEventListener("keydown", onKey);
  win.addEventListener("focusin", onFocus, true);
  win.addEventListener("pointerdown", onPointer, true);
  return () => {
    stopMenuReturn();
    recovery.disconnect();
    win.removeEventListener("hashchange", onHashChange);
    if (frame) win.cancelAnimationFrame(frame);
    win.removeEventListener("keydown", capture, true);
    win.removeEventListener("keydown", onKey);
    win.removeEventListener("focusin", onFocus, true);
    win.removeEventListener("pointerdown", onPointer, true);
  };
}
