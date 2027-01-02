// Das Tastatur-Register: jede Taste der App an einer Stelle – Quelle für die Übersicht (⇧⌘/), die Anzeige beim
// Halten von ⌘ (passend zur Stelle, an der man gerade ist), die Kürzel in Menüs und das Mac-Menü oben
// (apps/desktop/src-tauri/src/lib.rs; keymap.test.ts prüft, dass beide übereinstimmen). Rein, ohne DOM.
//
// Schreibweise der Tasten: packages/ui/src/keys.ts („Mod“ = ⌘ auf Apple, Strg sonst; mehrere mit „ / “;
// „Arrows“ = alle vier Pfeiltasten, „0–9“ = Ziffernbereich – nur für die Anzeige).
// Gemeinsame Handlungen (`action`) nehmen ihre Taste aus packages/ui/src/actionKeys.ts, der einen Stelle dafür.
// Die Tasten selbst verarbeiten weiterhin die Stellen, an denen sie gelten (shortcuts.ts für die App, der
// Block-Editor, die Datenbank-Tabelle, die Seitenleiste). Wer dort eine Taste ändert, ändert sie auch hier.

import { ACTION_KEYS, type ActionID } from "@based/ui";
import { TABS as TEAM_TABS } from "../team/tabs.js";

export type KeyScope = "global" | "sidebar" | "editor" | "blocks" | "database" | "cards" | "dates" | "table" | "menu" | "list" | "graph" | "area" | "chatSearch" | "squadApproval";

export interface KeyEntry {
  /** Stabile Kennung; für Einträge mit `command` zugleich die Kennung im Mac-Menü. */
  id: string;
  label: string;
  keys: string;
  scope: KeyScope;
  /** Gemeinsame Handlung (packages/ui/src/actionKeys.ts): dann kommt die Taste von dort und heißt überall dasselbe. */
  action?: ActionID;
  /** Überschrift in der Übersicht. */
  group: string;
  /** Nur mit `scope: "area"`: der Bereich, in dem die Taste gilt (z. B. „Mail“). Tasten dürfen sich zwischen Bereichen
   *  wiederholen; `group` ist dann der Name des Bereichs. Gemeinsame Listen-Tasten stehen unter „list“, nicht hier. */
  area?: string;
  /** Steht im Mac-Menü unter diesem Menü (in Register-Reihenfolge). */
  menu?: "App" | "File" | "Edit" | "View" | "Go" | "Help";
  /** Trennlinie davor im Mac-Menü. */
  menuSeparator?: boolean;
  /** Anderer Text im Mac-Menü (dort mit „…“ und in Titelschreibweise). */
  menuLabel?: string;
  /** Nur mit eingeschalteter AI: was es ohne sie nicht gibt, nicht der ganze Bereich (Astra, E15-029). */
  ai?: boolean;
  /** Erscheint in der Kurzanzeige beim Halten von ⌘ (die wichtigsten je Stelle). */
  hud?: boolean;
}

const G = "General", ACT = "Same everywhere", NAV = "Navigation", TABS = "Tabs", GO = "Go to", SPLIT = "Split view", LISTS = "Lists";

/** Freigabe: Y, mit Umschalt für immer. */
const ALLOW = `${ACTION_KEYS.allow} / ${ACTION_KEYS.allowAlways}`;

/** Eine gemeinsame Handlung in einem Bereich: die Taste kommt aus der gemeinsamen Belegung, nur der Text ist seiner. */
const on = (id: string, action: ActionID, label: string, area: string, more?: Pick<KeyEntry, "ai" | "hud">): KeyEntry =>
  ({ id, action, label, keys: action === "search" ? `${ACTION_KEYS.search} / Mod+F` : ACTION_KEYS[action], scope: "area", area, group: area, ...more });

export const KEYMAP: readonly KeyEntry[] = [
  // MARK: überall
  { id: "quickFind", label: "Search", keys: "Mod+K", scope: "global", group: G, menu: "Go", menuLabel: "Search…", hud: true },
  { id: "palette", label: "New… (page, database, import)", keys: "Mod+N", scope: "global", group: G, menu: "File", menuLabel: "New…", hud: true },
  { id: "newPage", label: "New page", keys: "Mod+Alt+N", scope: "global", group: G, menu: "File", menuLabel: "New Page" },
  { id: "talk", label: "Talk to the main agent", keys: "Mod+Shift+Space", scope: "global", group: G, ai: true },
  { id: "chat", label: "Chat", keys: "Mod+J", scope: "global", group: G, ai: true },
  { id: "settings", label: "Settings", keys: "Mod+,", scope: "global", group: G, menu: "App", menuLabel: "Settings…" },
  { id: "shortcuts", label: "Keyboard shortcuts", keys: "Mod+Shift+/", scope: "global", group: G, menu: "Help", menuLabel: "Keyboard Shortcuts", hud: true },
  { id: "toggleTheme", label: "Switch between light and dark", keys: "Mod+Shift+L", scope: "global", group: G, menu: "View", menuLabel: "Switch Light / Dark" },
  { id: "reportProblem", label: "Report a problem", keys: "Mod+Shift+B", scope: "global", group: G },
  // Share-Panel (components/Share.tsx): Seite teilen; im Panel ⌘↩ = Link kopieren, ↩ im Feld = einladen.
  { id: "copyLink", label: "Copy a link to what is open, for you and connected AI apps (Mac app)", keys: "Mod+L", scope: "global", group: G },
  { id: "linkObject", label: "Link the open row, person, file or call to something (Connected)", keys: "Mod+Alt+L", scope: "global", group: G },
  { id: "share", label: "Share this page (invite, copy link, publish)", keys: "Mod+Alt+S", scope: "global", group: G },

  // Dieselbe Handlung, überall dieselbe Taste (24.12.2026). Was davon ein Bereich kann, steht dort mit eigenem Text.
  { id: "action.undo", action: "undo", label: "Take back the last action, in every area", keys: "Mod+Z", scope: "global", group: ACT },
  { id: "action.redo", label: "Do it again", keys: "Mod+Shift+Z", scope: "global", group: ACT },
  { id: "action.undoHint", action: "undo", label: "Press “Undo” in the message at the bottom", keys: ACTION_KEYS.undo, scope: "global", group: ACT },
  { id: "action.create", action: "create", label: "New task, person, event, message … (the main button of the area)", keys: ACTION_KEYS.create, scope: "global", group: ACT },
  { id: "action.done", action: "done", label: "Mark done or archive", keys: ACTION_KEYS.done, scope: "global", group: ACT },
  { id: "action.assign", action: "assign", label: "Assign to an agent, squad or person", keys: ACTION_KEYS.assign, scope: "global", group: ACT, ai: true },
  { id: "action.edit", action: "edit", label: "Rename or edit", keys: ACTION_KEYS.edit, scope: "global", group: ACT },
  { id: "action.remove", action: "remove", label: "Delete or move to Trash", keys: ACTION_KEYS.remove, scope: "global", group: ACT },
  { id: "action.more", action: "more", label: "More actions", keys: ACTION_KEYS.more, scope: "global", group: ACT },
  { id: "action.ask", action: "ask", label: "Ask Based", keys: ACTION_KEYS.ask, scope: "global", group: ACT, ai: true },

  { id: "back", label: "Back", keys: "Mod+[", scope: "global", group: NAV, menu: "Go", menuSeparator: true },
  { id: "forward", label: "Forward", keys: "Mod+]", scope: "global", group: NAV, menu: "Go" },
  { id: "openParent", label: "Open the parent page", keys: "Mod+Shift+U", scope: "global", group: NAV, menu: "Go", menuLabel: "Parent Page" },
  { id: "home", label: "Home", keys: "Mod+Shift+H", scope: "global", group: NAV, menu: "Go", menuSeparator: true },
  { id: "toggleSidebar", label: "Show or hide the sidebar", keys: "Mod+\\", scope: "global", group: NAV, menu: "View", menuLabel: "Show / Hide Sidebar" },
  { id: "focusSidebar", label: "Jump to the sidebar and back", keys: "Mod+Shift+E", scope: "global", group: NAV, menu: "View", menuLabel: "Focus Sidebar", hud: true },
  { id: "region", label: "Next area: sidebar, header, page, note beside the text", keys: "F6 / Shift+F6", scope: "global", group: NAV },
  { id: "arrows", label: "Move between buttons and lists", keys: "Arrows", scope: "global", group: NAV, hud: true },
  { id: "activate", label: "Press the focused button", keys: "Enter / Space", scope: "global", group: NAV },
  { id: "tabStop", label: "Next or previous field", keys: "Tab / Shift+Tab", scope: "global", group: NAV },
  { id: "contextMenu", label: "Open the menu of the focused item", keys: "Shift+F10", scope: "global", group: NAV },
  { id: "find", label: "Find on this page, or search this area", keys: "Mod+F", scope: "global", group: NAV, menu: "Edit", menuSeparator: true, menuLabel: "Find…" },
  { id: "findNext", label: "Next match", keys: "Mod+G", scope: "global", group: NAV, menu: "Edit", menuLabel: "Find Next" },
  { id: "findPrevious", label: "Previous match", keys: "Mod+Shift+G", scope: "global", group: NAV, menu: "Edit", menuLabel: "Find Previous" },

  { id: "newTab", label: "New tab", keys: "Mod+T", scope: "global", group: TABS, menu: "File", menuSeparator: true, menuLabel: "New Tab" },
  { id: "closeTab", label: "Close tab", keys: "Mod+W", scope: "global", group: TABS },
  { id: "nextTab", label: "Next tab", keys: "Mod+Shift+]", scope: "global", group: TABS, menu: "View", menuSeparator: true, menuLabel: "Next Tab" },
  { id: "previousTab", label: "Previous tab", keys: "Mod+Shift+[", scope: "global", group: TABS, menu: "View", menuLabel: "Previous Tab" },
  { id: "tabNumber", label: "Tab 1 to 8, last tab", keys: "Mod+1–9", scope: "global", group: TABS },

  // MARK: Hülle ohne Maus (shell/goKeys.ts) – einfache Tasten, wenn kein Textfeld den Fokus hat. „G H“ = erst G, dann H.
  { id: "go.create", label: "Create", keys: "C", scope: "global", group: GO },
  { id: "go.search", action: "search", label: "Search this area (without a search field: everything)", keys: ACTION_KEYS.search, scope: "global", group: GO },
  { id: "go.shortcuts", label: "Keyboard shortcuts", keys: "?", scope: "global", group: GO },
  { id: "go.home", label: "Home", keys: "G H", scope: "global", group: GO },
  { id: "go.chat", label: "Chat", keys: "G C", scope: "global", group: GO, ai: true },
  { id: "go.library", label: "Library", keys: "G L", scope: "global", group: GO },
  { id: "go.tasks", label: "Tasks", keys: "G T", scope: "global", group: GO, ai: true },
  { id: "go.projects", label: "Projects", keys: "G R", scope: "global", group: GO, ai: true },
  { id: "go.calendar", label: "Calendar", keys: "G D", scope: "global", group: GO },
  { id: "go.team", label: "Agents", keys: "G A", scope: "global", group: GO, ai: true },
  { id: "go.foryou", label: "For you", keys: "G F", scope: "global", group: GO, ai: true },
  { id: "go.notifications", label: "Inbox", keys: "G I", scope: "global", group: GO },
  { id: "go.drive", label: "Drive", keys: "G V", scope: "global", group: GO },
  { id: "go.trash", label: "Trash", keys: "G X", scope: "global", group: GO },
  { id: "go.mail", label: "Mail", keys: "G M", scope: "global", group: GO },
  { id: "go.connections", label: "Connections", keys: "G O", scope: "global", group: GO },
  { id: "go.settings", label: "Settings", keys: "G ,", scope: "global", group: GO },
  { id: "go.customers", label: "People", keys: "G U", scope: "global", group: GO },
  // MARK: geteilte Ansicht
  { id: "split.open", label: "Open the focused item beside", keys: "Alt+Enter", scope: "global", group: SPLIT },
  { id: "split.other", label: "Switch to the other half", keys: "S S", scope: "global", group: SPLIT },
  { id: "split.close", label: "Close the split view", keys: "S C", scope: "global", group: SPLIT },
  // MARK: Listen in allen Bereichen (shell/listKeys.ts)
  { id: "list.move", label: "Next or previous row", keys: "J / K", scope: "list", group: LISTS, hud: true },
  { id: "list.arrows", label: "Next or previous row", keys: "ArrowDown / ArrowUp", scope: "list", group: LISTS },
  { id: "list.ends", label: "First or last row", keys: "Home / End", scope: "list", group: LISTS },
  { id: "list.open", label: "Open", keys: "Enter", scope: "list", group: LISTS, hud: true },
  { id: "list.beside", label: "Open beside", keys: "Alt+Enter", scope: "list", group: LISTS, hud: true },
  { id: "list.done", action: "done", label: "Mark done or archive", keys: ACTION_KEYS.done, scope: "list", group: LISTS, hud: true },
  { id: "list.select", action: "select", label: "Select", keys: ACTION_KEYS.select, scope: "list", group: LISTS, hud: true },
  { id: "list.clear", label: "Clear the selection", keys: "Escape", scope: "list", group: LISTS, hud: true },
  // Bereich Calendar (calendar/CalendarScreen.tsx): Termine in Kalendern mit Schreibrecht (iCloud, CalDAV)
  on("calendar.new", "create", "New event", "Calendar"),
  { id: "calendar.move", label: "Next or previous event", keys: "J / K / ArrowDown / ArrowUp", scope: "area", area: "Calendar", group: "Calendar" },
  { id: "calendar.edit", label: "Open the selected event", keys: "Enter", scope: "area", area: "Calendar", group: "Calendar", hud: true },
  { id: "calendar.ends", label: "First or last visible event", keys: "Home / End", scope: "area", area: "Calendar", group: "Calendar" },
  { id: "calendar.notes", label: "Open meeting notes for the selected event", keys: "Shift+Enter", scope: "area", area: "Calendar", group: "Calendar", hud: true },
  { id: "calendar.nudge", label: "Move the selected event by 15 minutes or one day, then Enter to save or Escape to cancel", keys: "Shift+ArrowUp / Shift+ArrowDown / Shift+ArrowLeft / Shift+ArrowRight", scope: "area", area: "Calendar", group: "Calendar" },
  { id: "calendar.week", label: "Previous or next period", keys: "[ / ] / ArrowLeft / ArrowRight / PageUp / PageDown", scope: "area", area: "Calendar", group: "Calendar", hud: true },
  { id: "calendar.views", label: "Day, week, month, year or list", keys: "D / W / M / Y / L / 1 / 2 / 3 / 4 / 5", scope: "area", area: "Calendar", group: "Calendar" },
  { id: "calendar.size", label: "Week: more or fewer days. Month: more or fewer weeks", keys: "+ / -", scope: "area", area: "Calendar", group: "Calendar" },
  { id: "calendar.zoom", label: "Day and week: taller or shorter hours (also pinch, or drag the hour labels)", keys: "Alt++ / Alt+-", scope: "area", area: "Calendar", group: "Calendar" },
  on("calendar.select", "select", "Add or remove the current event (in the list: task) from the selection", "Calendar"),
  on("calendar.selectRange", "selectRange", "Select all events (in the list: tasks) up to the current one", "Calendar"),
  on("calendar.selectAll", "selectAll", "Select all visible events, then move, copy or delete them together. In the list: all tasks, then mark them done", "Calendar"),
  on("calendar.done", "done", "List: mark the task or the selected tasks done", "Calendar"),
  { id: "calendar.weekends", label: "Show or hide weekends in the week", keys: "H", scope: "area", area: "Calendar", group: "Calendar" },
  on("calendar.find", "search", "Search these dates", "Calendar", { hud: true }),
  on("calendar.quick", "idea", "Quick entry: type an event as a sentence, or a date to go there", "Calendar", { hud: true }),
  { id: "calendar.duplicate", label: "Duplicate the selected event", keys: "Mod+D", scope: "area", area: "Calendar", group: "Calendar" },
  { id: "calendar.step", label: "Week: one day back or forward. Month: one week", keys: "Mod+Alt+ArrowLeft / Mod+Alt+ArrowRight", scope: "area", area: "Calendar", group: "Calendar" },
  { id: "calendar.sets", label: "Switch to a saved calendar set, 0 shows all calendars", keys: "Alt+1–9 / Alt+0", scope: "area", area: "Calendar", group: "Calendar" },
  { ...on("calendar.delete", "remove", "Delete the selected event (Based: with undo; connected calendars: opens it to confirm)", "Calendar"), keys: "Backspace / Delete" },
  { id: "calendar.today", label: "Go to today", keys: "T", scope: "area", area: "Calendar", group: "Calendar", hud: true },
  // Bereich Tasks (tasks/TaskTracker.tsx): gilt im Tracker, solange kein Feld bearbeitet wird
  { id: "tasks.move", label: "Next or previous task", keys: "J / K", scope: "area", area: "Tasks", group: "Tasks" },
  on("tasks.new", "create", "New task", "Tasks", { hud: true }),
  { id: "tasks.open", label: "Open the task (on its name), or change the cell", keys: "Enter", scope: "area", area: "Tasks", group: "Tasks" },
  on("tasks.rename", "edit", "Rename the task, or change the cell", "Tasks", { hud: true }),
  on("tasks.assign", "assign", "Assign the task (or GitHub issue) to an agent, squad or person", "Tasks", { ai: true, hud: true }),
  on("tasks.search", "search", "Search the tasks", "Tasks"),
  { id: "tasks.status", label: "Change the status", keys: "S", scope: "area", area: "Tasks", group: "Tasks", hud: true },
  on("tasks.done", "done", "Mark the task or the selected tasks as completed", "Tasks", { hud: true }),
  on("tasks.select", "select", "Select the task (Shift: up to the last selected)", "Tasks"),
  on("tasks.selectAll", "selectAll", "Select all tasks in this view", "Tasks"),
  { id: "tasks.cells", label: "Move between cells or cards", keys: "Arrows", scope: "area", area: "Tasks", group: "Tasks" },
  { id: "tasks.views", label: "Switch view: list, board, Gantt …", keys: "1–9", scope: "area", area: "Tasks", group: "Tasks" },
  { id: "tasks.workflow", label: "Workflow: who works on a task in which status", keys: "W", scope: "area", area: "Tasks", group: "Tasks", ai: true },
  { id: "tasks.issues.move", label: "GitHub issues: next column", keys: "H / L", scope: "area", area: "Tasks", group: "Tasks", ai: true },
  { id: "tasks.issues.github", label: "GitHub issues: open on GitHub", keys: "O", scope: "area", area: "Tasks", group: "Tasks", ai: true },
  { id: "tasks.close", label: "Close the task", keys: "Escape", scope: "area", area: "Tasks", group: "Tasks" },

  // MARK: Bereich Connections (apps/web/src/connections) – j/k, Enter und Esc stehen unter „Lists“
  { id: "connections.pause", label: "Pause or resume the selected connection", keys: "P", scope: "area", area: "Connections", group: "Connections" },
  { id: "connections.reconnect", label: "Reconnect or update the selected connection", keys: "R", scope: "area", area: "Connections", group: "Connections" },
  on("connections.remove", "remove", "Remove the selected connection", "Connections"),

  // MARK: Seitenleiste
  { id: "sidebar.move", label: "Up and down through everything", keys: "ArrowUp / ArrowDown", scope: "sidebar", group: "Sidebar", hud: true },
  { id: "sidebar.open", label: "Open", keys: "Enter", scope: "sidebar", group: "Sidebar", hud: true },
  { id: "sidebar.expand", label: "Expand, or go to the first subpage", keys: "ArrowRight", scope: "sidebar", group: "Sidebar", hud: true },
  { id: "sidebar.collapse", label: "Collapse, or go to the parent", keys: "ArrowLeft", scope: "sidebar", group: "Sidebar", hud: true },
  { id: "sidebar.ends", label: "First or last entry", keys: "Home / End", scope: "sidebar", group: "Sidebar" },
  { id: "sidebar.menu", label: "Page menu (rename, move, delete)", keys: "Shift+F10", scope: "sidebar", group: "Sidebar", hud: true },
  { id: "sidebar.pick", label: "Select several pages", keys: "Shift+Space", scope: "sidebar", group: "Sidebar" },
  { id: "sidebar.leave", label: "Back to the page", keys: "Escape", scope: "sidebar", group: "Sidebar", hud: true },

  // MARK: Text in einem Block
  { id: "editor.slash", label: "Insert a block", keys: "/", scope: "editor", group: "Writing", hud: true },
  { id: "editor.mention", label: "Link a page or a date", keys: "@", scope: "editor", group: "Writing" },
  { id: "editor.blockMenu", label: "Block menu (turn into, colour, delete)", keys: "Mod+/", scope: "editor", group: "Writing", hud: true },
  { id: "editor.bold", label: "Bold", keys: "Mod+B", scope: "editor", group: "Writing", hud: true },
  { id: "editor.italic", label: "Italic", keys: "Mod+I", scope: "editor", group: "Writing" },
  { id: "editor.underline", label: "Underline", keys: "Mod+U", scope: "editor", group: "Writing" },
  { id: "editor.strike", label: "Strikethrough", keys: "Mod+Shift+S", scope: "editor", group: "Writing" },
  { id: "editor.code", label: "Inline code", keys: "Mod+E", scope: "editor", group: "Writing" },
  { id: "editor.link", label: "Link the selected text", keys: "Mod+K", scope: "editor", group: "Writing", hud: true },
  { id: "editor.turnInto", label: "Text, heading 1–3, to-do, list, numbers, toggle, code, page", keys: "Mod+Alt+0–9", scope: "editor", group: "Writing", hud: true },
  { id: "editor.indent", label: "Indent, outdent", keys: "Tab / Shift+Tab", scope: "editor", group: "Writing", hud: true },
  { id: "editor.move", label: "Move the block up or down", keys: "Mod+Shift+ArrowUp / Mod+Shift+ArrowDown", scope: "editor", group: "Writing", hud: true },
  { id: "editor.duplicate", label: "Duplicate the block", keys: "Mod+D", scope: "editor", group: "Writing" },
  { id: "editor.check", label: "Check a to-do, open a toggle", keys: "Mod+Enter", scope: "editor", group: "Writing" },
  { id: "editor.toggles", label: "Open or close all toggles", keys: "Mod+Alt+T", scope: "editor", group: "Writing" },
  { id: "editor.undo", label: "Undo, redo", keys: "Mod+Z / Mod+Shift+Z", scope: "editor", group: "Writing" },
  { id: "editor.selectBlock", label: "Select the block", keys: "Escape", scope: "editor", group: "Writing", hud: true },

  // MARK: ausgewählte Blöcke
  { id: "blocks.move", label: "Previous or next block", keys: "ArrowUp / ArrowDown", scope: "blocks", group: "Selected blocks", hud: true },
  { id: "blocks.extend", label: "Select more blocks", keys: "Shift+ArrowUp / Shift+ArrowDown", scope: "blocks", group: "Selected blocks", hud: true },
  { id: "blocks.edit", label: "Edit the text", keys: "Enter", scope: "blocks", group: "Selected blocks", hud: true },
  { id: "blocks.menu", label: "Block menu (turn into, colour, delete)", keys: "Mod+/", scope: "blocks", group: "Selected blocks", hud: true },
  { id: "blocks.delete", label: "Delete", keys: "Backspace", scope: "blocks", group: "Selected blocks", hud: true },
  { id: "blocks.duplicate", label: "Duplicate", keys: "Mod+D", scope: "blocks", group: "Selected blocks", hud: true },
  { id: "blocks.reorder", label: "Move up or down", keys: "Mod+Shift+ArrowUp / Mod+Shift+ArrowDown", scope: "blocks", group: "Selected blocks", hud: true },
  { id: "blocks.moveTo", label: "Move to another page", keys: "Mod+Shift+P", scope: "blocks", group: "Selected blocks" },
  { id: "blocks.indent", label: "Indent, outdent", keys: "Tab / Shift+Tab", scope: "blocks", group: "Selected blocks" },
  { id: "blocks.all", label: "Select all blocks", keys: "Mod+A", scope: "blocks", group: "Selected blocks" },
  { id: "blocks.clear", label: "Clear the selection", keys: "Escape", scope: "blocks", group: "Selected blocks" },

  // MARK: Datenbank-Tabelle
  { id: "db.move", label: "Move between cells", keys: "Arrows", scope: "database", group: "Database table", hud: true },
  { id: "db.tab", label: "Next or previous cell", keys: "Tab / Shift+Tab", scope: "database", group: "Database table", hud: true },
  { id: "db.edit", label: "Edit the cell (or just start typing)", keys: "Enter", scope: "database", group: "Database table", hud: true },
  { id: "db.open", label: "Open the row", keys: "Space", scope: "database", group: "Database table", hud: true },
  { id: "db.range", label: "Select several cells", keys: "Shift+Arrows", scope: "database", group: "Database table", hud: true },
  { id: "db.copy", label: "Copy, cut, paste", keys: "Mod+C / Mod+X / Mod+V", scope: "database", group: "Database table", hud: true },
  { id: "db.clear", label: "Clear the cells", keys: "Backspace", scope: "database", group: "Database table", hud: true },
  { id: "db.edges", label: "First or last row or column", keys: "Mod+Arrows", scope: "database", group: "Database table" },
  { id: "db.all", action: "selectAll", label: "Select all rows", keys: ACTION_KEYS.selectAll, scope: "database", group: "Database table" },
  { id: "db.done", action: "done", label: "Mark the selected rows done", keys: ACTION_KEYS.done, scope: "database", group: "Database table" },
  { id: "db.duplicate", label: "Duplicate the row (or the selected rows), or fill down the selected cells", keys: "Mod+D", scope: "database", group: "Database table" },
  { id: "db.delete", label: "Delete the row (or the selected rows)", keys: "Mod+Backspace", scope: "database", group: "Database table" },
  { id: "db.subItems", label: "Show or hide sub-items, then go to the parent item", keys: "Alt+ArrowRight / Alt+ArrowLeft", scope: "database", group: "Database table" },
  { id: "db.menu", label: "Row menu", keys: "Shift+F10", scope: "database", group: "Database table", hud: true },
  { id: "db.leave", label: "Clear the selection", keys: "Escape", scope: "database", group: "Database table" },

  // MARK: Karten und Balken der Datenbank (Board, Liste, Galerie; Audit A07: keine Tabellenbefehle dort)
  { id: "cards.move", label: "Move between cards", keys: "Arrows", scope: "cards", group: "Database cards", hud: true },
  { id: "cards.open", label: "Open the row", keys: "Enter", scope: "cards", group: "Database cards", hud: true },
  { id: "cards.select", action: "select", label: "Select the card or row (Shift: up to here)", keys: ACTION_KEYS.select, scope: "cards", group: "Database cards", hud: true },
  { id: "cards.all", action: "selectAll", label: "Select all rows", keys: ACTION_KEYS.selectAll, scope: "cards", group: "Database cards" },
  { id: "cards.done", action: "done", label: "Mark the selected rows done", keys: ACTION_KEYS.done, scope: "cards", group: "Database cards" },
  { id: "cards.menu", label: "Row menu", keys: "Shift+F10", scope: "cards", group: "Database cards", hud: true },
  // Kalender und Zeitleiste der Datenbank (packages/database-ui/src/layouts/Calendar.tsx, Timeline.tsx)
  { id: "dates.open", label: "Open the row", keys: "Enter", scope: "dates", group: "Database calendar and timeline", hud: true },
  { id: "dates.move", label: "Move the dates (a page without a date: put it on today)", keys: "Alt+ArrowLeft / Alt+ArrowRight", scope: "dates", group: "Database calendar and timeline", hud: true },
  { id: "dates.start", label: "Timeline: change the start", keys: "Alt+ArrowUp / Alt+ArrowDown", scope: "dates", group: "Database calendar and timeline", hud: true },
  { id: "dates.end", label: "Timeline: change the end", keys: "Alt+Shift+ArrowLeft / Alt+Shift+ArrowRight", scope: "dates", group: "Database calendar and timeline", hud: true },
  { id: "dates.rows", label: "Next or previous row, also outside the visible dates", keys: "ArrowDown / ArrowUp", scope: "dates", group: "Database calendar and timeline" },
  { id: "dates.step", label: "Earlier or later dates", keys: "Shift+ArrowLeft / Shift+ArrowRight / [ / ]", scope: "dates", group: "Database calendar and timeline", hud: true },
  { id: "dates.zoom", label: "Zoom in or out (calendar: week or month)", keys: "+ / -", scope: "dates", group: "Database calendar and timeline", hud: true },
  { id: "dates.today", label: "Go to today", keys: "T", scope: "dates", group: "Database calendar and timeline", hud: true },
  { id: "dates.undated", label: "Pages without a date", keys: "U", scope: "dates", group: "Database calendar and timeline" },
  { id: "dates.link", label: "Timeline: choose the row that waits for this one (Enter links, Esc cancels)", keys: "L", scope: "dates", group: "Database calendar and timeline" },
  { id: "dates.menu", label: "Row menu", keys: "Shift+F10", scope: "dates", group: "Database calendar and timeline", hud: true },

  // MARK: Home (die gemeinsamen Listentasten stehen unter „Lists“)
  on("home.undo", "undo", "Take back mark done", "Home"),
  { ...on("home.allow", "allow", "Allow what an agent asks (Shift: always)", "Home", { ai: true }), keys: ALLOW },
  on("home.deny", "deny", "Deny what an agent asks", "Home", { ai: true }),
  on("home.assign", "assign", "Assign the selected task to an agent or squad", "Home", { ai: true }),
  { id: "approval.allow", action: "allow", label: "Allow the oldest request on screen (Shift: always)", keys: ALLOW, scope: "global", group: ACT, ai: true },
  { id: "approval.deny", action: "deny", label: "Deny the oldest request on screen", keys: ACTION_KEYS.deny, scope: "global", group: ACT, ai: true },
  on("home.ask", "ask", "Tell Based what to do (Esc: back to the list)", "Home", { ai: true }),

  // MARK: einfache Tabelle im Text
  { id: "table.tab", label: "Next or previous cell (adds a row at the end)", keys: "Tab / Shift+Tab", scope: "table", group: "Simple table", hud: true },
  { id: "table.rows", label: "Row above or below", keys: "ArrowUp / ArrowDown", scope: "table", group: "Simple table", hud: true },
  { id: "table.down", label: "Cell below", keys: "Enter", scope: "table", group: "Simple table", hud: true },
  { id: "table.range", label: "Select several cells", keys: "Shift+Arrows", scope: "table", group: "Simple table", hud: true },
  { id: "table.menu", label: "Row and column options", keys: "Mod+/", scope: "table", group: "Simple table", hud: true },
  { id: "table.duplicate", label: "Duplicate the selected rows or columns", keys: "Mod+D", scope: "table", group: "Simple table" },
  { id: "table.move", label: "Move the selected rows or columns", keys: "Mod+Shift+Arrows", scope: "table", group: "Simple table" },
  { id: "table.clear", label: "Clear the selected cells", keys: "Backspace", scope: "table", group: "Simple table" },
  { id: "table.delete", label: "Delete the selected rows or columns", keys: "Mod+Backspace", scope: "table", group: "Simple table" },
  { id: "table.leave", label: "Select the table", keys: "Escape", scope: "table", group: "Simple table", hud: true },

  // MARK: Bereich Mail (apps/web/src/mail/MailScreen.tsx) – j/k, Pfeile, Enter, e (archivieren) und Esc stehen unter „Lists“.
  // In Mail heißen c und / „neue Nachricht“ und „Mail durchsuchen“ (statt Create und Suche der Hülle).
  { id: "mail.openKey", label: "Open the conversation", keys: "O", scope: "area", area: "Mail", group: "Mail" },
  { ...on("mail.trash", "remove", "Move to Trash", "Mail", { hud: true }), keys: "Backspace / #" },
  { id: "mail.unread", label: "Mark as read or unread", keys: "U", scope: "area", area: "Mail", group: "Mail", hud: true },
  { id: "mail.flag", label: "Flag", keys: "L", scope: "area", area: "Mail", group: "Mail" },
  { id: "mail.flagColor", label: "Choose a flag color", keys: "Shift+L", scope: "area", area: "Mail", group: "Mail" },
  { id: "mail.print", label: "Print the conversation", keys: "P", scope: "area", area: "Mail", group: "Mail" },
  { id: "mail.remind", label: "Remind me later", keys: "H", scope: "area", area: "Mail", group: "Mail", hud: true },
  { id: "mail.mute", label: "Mute or unmute the conversation", keys: "M", scope: "area", area: "Mail", group: "Mail" },
  { id: "mail.junk", label: "Move to Junk or back", keys: "!", scope: "area", area: "Mail", group: "Mail" },
  { id: "mail.preview", label: "Look at an attachment and back", keys: "Space", scope: "area", area: "Mail", group: "Mail" },
  { id: "mail.reply", label: "Reply, reply all, forward", keys: "R / Shift+R / F", scope: "area", area: "Mail", group: "Mail", hud: true },
  on("mail.assign", "assign", "Assign the conversation as a task", "Mail", { ai: true, hud: true }),
  { id: "mail.task", label: "New task from the conversation", keys: "T", scope: "area", area: "Mail", group: "Mail" },
  { ...on("mail.compose", "create", "New message", "Mail"), keys: "N / C" },
  { id: "mail.send", label: "Send", keys: "Mod+Enter", scope: "area", area: "Mail", group: "Mail" },
  on("mail.search", "search", "Search mail", "Mail", { hud: true }),
  on("mail.undo", "undo", "Take back the last action (archive, trash, move, send)", "Mail"),
  on("mail.selectAll", "selectAll", "Select all loaded conversations (then E, Backspace, U, L act on all)", "Mail"),

  // MARK: Graph (screens/Graph.tsx, Fläche mit Fokus; Codex-Review F24)
  { id: "graph.move", label: "Move to the nearest page", keys: "Arrows", scope: "graph", group: "Graph", hud: true },
  { id: "graph.open", label: "Open the selected page", keys: "Enter", scope: "graph", group: "Graph", hud: true },
  { id: "graph.zoom", label: "Zoom in or out", keys: "+ / -", scope: "graph", group: "Graph", hud: true },
  { id: "graph.fit", label: "Fit the whole graph", keys: "0", scope: "graph", group: "Graph", hud: true },
  { id: "graph.clear", label: "Clear the selection", keys: "Escape", scope: "graph", group: "Graph", hud: true },

  // MARK: Menüs und Dialoge
  { id: "menu.move", label: "Up and down", keys: "ArrowUp / ArrowDown", scope: "menu", group: "Menus and dialogs", hud: true },
  { id: "menu.choose", label: "Choose", keys: "Enter", scope: "menu", group: "Menus and dialogs", hud: true },
  { id: "menu.sub", label: "Open or leave a submenu", keys: "ArrowRight / ArrowLeft", scope: "menu", group: "Menus and dialogs", hud: true },
  { id: "menu.close", label: "Close", keys: "Escape", scope: "menu", group: "Menus and dialogs", hud: true },
  { id: "chat.searchOpen", label: "Chat search: open first result", keys: "Enter", scope: "area", area: "Chat search", group: "Chat search", ai: true, hud: true },
  { id: "chat.searchMove", label: "Chat search: focus results", keys: "ArrowDown", scope: "area", area: "Chat search", group: "Chat search", ai: true, hud: true },
  on("squad.approve", "allow", "Allow focused squad request", "Squad approval", { ai: true, hud: true }),
  on("squad.deny", "deny", "Deny focused squad request", "Squad approval", { ai: true, hud: true }),
  // MARK: Bereich Agents (team/keys.ts); j/k und Enter stehen unter „Lists“
  on("team.new", "create", "New squad, routine, plan or task", "Agents", { ai: true, hud: true }),
  { id: "team.run", label: "Run the routine now; on a failed run: retry", keys: "R", scope: "area", area: "Agents", group: "Agents", ai: true, hud: true },
  { id: "team.pause", label: "Pause or resume the routine", keys: "P", scope: "area", area: "Agents", group: "Agents", ai: true },
  on("team.assign", "assign", "Assign a task", "Agents", { ai: true, hud: true }),
  { id: "team.period", label: "Analytics: next period", keys: "T", scope: "area", area: "Agents", group: "Agents", ai: true },
  { id: "team.metric", label: "Analytics: runs, cost, tokens or run time; Runs: mute the chosen agent", keys: "M", scope: "area", area: "Agents", group: "Agents", ai: true },
  { id: "team.watch", label: "Open what the agent is working on", keys: "W", scope: "area", area: "Agents", group: "Agents", ai: true },
  // Codex-Review F11: Reiter und Ziffern kommen aus team/tabs.ts, damit das Register nie hinter den Reitern zurückbleibt
  { id: "team.tabs", label: TEAM_TABS.map((t) => t.label).join(", "), keys: TEAM_TABS.map((_, i) => String(i + 1)).join(" / "), scope: "area", area: "Agents", group: "Agents", ai: true },
  // Plans (Agenten-Graph, team/PlansView.tsx): j/k und Enter in der Liste stehen unter „Lists“
  { id: "team.planWaves", label: "Previous or next agent; in Plans: move through the graph", keys: "H / L", scope: "area", area: "Agents", group: "Agents", ai: true },
  { id: "team.planBack", label: "Plans: from the graph back to the list", keys: "Escape", scope: "area", area: "Agents", group: "Agents", ai: true },
  { id: "team.planStart", label: "Plans: start the plan", keys: "Mod+Enter", scope: "area", area: "Agents", group: "Agents", ai: true, hud: true },
  { id: "team.planCancel", label: "Plans: cancel the running plan; on a run: stop it", keys: "Shift+Backspace", scope: "area", area: "Agents", group: "Agents", ai: true },
  { id: "team.planRetry", label: "Plans: retry failed steps", keys: "Shift+R", scope: "area", area: "Agents", group: "Agents", ai: true },
  on("team.planEdit", "edit", "Plans: edit the steps", "Agents", { ai: true, hud: true }),
  { id: "team.planBudget", label: "Plans: set or raise the budget", keys: "B", scope: "area", area: "Agents", group: "Agents", ai: true },
  { id: "team.planDelete", label: "Plans: delete a draft or finished plan", keys: "Mod+Backspace", scope: "area", area: "Agents", group: "Agents", ai: true },
  // Läufe (team/RunRow.tsx, team/AgentsView.tsx, home/AgentDetail.tsx)
  { id: "team.follow", label: "On a finished run: write a follow-up", keys: "F", scope: "area", area: "Agents", group: "Agents", ai: true },
  on("team.search", "search", "Search agents or memories", "Agents", { ai: true }),
  // Eingang: eigene Tasten der Bereiche (die gemeinsamen Listen-Tasten stehen unter „list“)
  on("notifications.undo", "undo", "Take back mark done", "Notifications"),
  { id: "notifications.stack", label: "Show or hide earlier notifications", keys: "L / H", scope: "area", area: "Notifications", group: "Notifications" },
  { id: "notifications.views", label: "For you, All, Needs you, Ideas, Suggestions", keys: "0 / 1 / 2 / 3 / 4", scope: "area", area: "Notifications", group: "Notifications" },
  { id: "foryou.dismiss", label: "Dismiss", keys: "D", scope: "area", area: "For you", group: "For you", ai: true },
  on("foryou.undo", "undo", "Take back the last action", "For you", { ai: true }),
  { id: "foryou.refresh", label: "Refresh suggestions", keys: "R", scope: "area", area: "For you", group: "For you", ai: true },
  { id: "foryou.lists", label: "Today, To do, Suggestions, Done", keys: "1 / 2 / 3 / 4", scope: "area", area: "For you", group: "For you", ai: true },
  // MARK: Projekt (home/ProjectDetail.tsx; Audit A12)
  on("project.edit", "edit", "Edit the project", "Project", { hud: true }),
  // MARK: Meetings (shell/areaKeys.ts)
  { id: "calls.move", label: "Next or previous recording; on a recording: paragraph of the transcript", keys: "J / K", scope: "area", area: "Meetings", group: "Meetings", hud: true },
  { id: "calls.open", label: "Open the recording; in a transcript: play from this paragraph", keys: "Enter", scope: "area", area: "Meetings", group: "Meetings" },
  on("calls.search", "search", "Search names and transcripts", "Meetings", { hud: true }),
  { id: "calls.lists", label: "Meetings, voice notes; on a recording: summary, transcript", keys: "1 / 2", scope: "area", area: "Meetings", group: "Meetings", hud: true },
  { id: "calls.back", label: "Back to all meetings", keys: "Escape", scope: "area", area: "Meetings", group: "Meetings" },
  { id: "calls.play", label: "Play or pause", keys: "Space", scope: "area", area: "Meetings", group: "Meetings", hud: true },
  { id: "calls.skip", label: "Skip 10 seconds back or forward", keys: "ArrowLeft / ArrowRight", scope: "area", area: "Meetings", group: "Meetings" },
  { id: "calls.speed", label: "Play slower or faster", keys: "< / >", scope: "area", area: "Meetings", group: "Meetings" },
  { id: "calls.record", label: "Start or stop recording", keys: "R", scope: "area", area: "Meetings", group: "Meetings" },
  { id: "calls.task", label: "Make a task from the paragraph", keys: "T", scope: "area", area: "Meetings", group: "Meetings" },
  { id: "calls.notes", label: "Open the notes page", keys: "O", scope: "area", area: "Meetings", group: "Meetings" },
  on("calls.ask", "ask", "Ask Based about the recording", "Meetings", { ai: true }),
  on("calls.more", "more", "More actions", "Meetings"),
  on("calls.rename", "edit", "Rename the recording", "Meetings"),
  on("calls.delete", "remove", "Delete the recording (asks first)", "Meetings"),
  // MARK: People (customers/, shell/screenKeys.ts)
  on("apps.new", "create", "New app; in an app with a list: new entry", "Apps", { hud: true }),
  on("apps.edit", "edit", "Edit the app, or finish editing", "Apps", { hud: true }),
  { id: "apps.pages", label: "Pages of the app", keys: "1 / 2 / 3 / 4 / 5", scope: "area", area: "Apps", group: "Apps", hud: true },
  { id: "apps.rows", label: "Next or previous entry in the list", keys: "J / K", scope: "area", area: "Apps", group: "Apps" },
  { id: "apps.moveBlock", label: "While editing: move the block up or down", keys: "Alt+Up / Alt+Down", scope: "area", area: "Apps", group: "Apps" },
  on("apps.removeBlock", "remove", "While editing: remove the block", "Apps"),
  on("people.new", "create", "New person, company, deal or pipeline; on a page: a task (person) or a person (company)", "People", { hud: true }),
  { id: "people.move", label: "Next or previous row", keys: "J / K", scope: "area", area: "People", group: "People" },
  { id: "people.open", label: "Open the row", keys: "Enter", scope: "area", area: "People", group: "People" },
  on("people.search", "search", "Search the list", "People", { hud: true }),
  { id: "people.lists", label: "People, companies, follow-ups, pipelines; on a page: its sections, 9 the last", keys: "1 / 2 / 3 / 4 / 5", scope: "area", area: "People", group: "People", hud: true },
  { id: "people.mail", label: "Write an email", keys: "M", scope: "area", area: "People", group: "People", hud: true },
  { id: "people.call", label: "Call", keys: "T", scope: "area", area: "People", group: "People" },
  { id: "people.log", label: "Log contact: you were in touch today", keys: "L", scope: "area", area: "People", group: "People" },
  { id: "people.pipeline", label: "Add to a pipeline", keys: "P", scope: "area", area: "People", group: "People" },
  on("people.select", "select", "Select the row", "People"),
  on("people.selectRange", "selectRange", "Select up to this row", "People"),
  on("people.selectAll", "selectAll", "Select all rows shown (then M, P, E and Backspace act on all)", "People"),
  on("people.assign", "assign", "Assign to an agent", "People", { ai: true }),
  on("people.ask", "ask", "Ask Based about the person or company", "People", { ai: true }),
  on("people.archive", "done", "Archive, or bring back from the archive", "People", { hud: true }),
  on("people.more", "more", "More actions", "People"),
  on("people.rename", "edit", "Edit the name", "People"),
  { id: "people.save", label: "Save the field you are editing", keys: "Mod+Enter", scope: "area", area: "People", group: "People" },
  on("people.delete", "remove", "Delete the person or company (asks first), or all selected rows (to Trash, with undo)", "People"),
  { id: "people.back", label: "Back to the list", keys: "Escape", scope: "area", area: "People", group: "People" },
  // MARK: Drive (apps/web/src/drive) – j/k, Enter, e, x, Esc stehen unter „Lists“
  { id: "drive.newFolder", label: "New folder", keys: "Shift+N", scope: "area", area: "Drive", group: "Drive" },
  on("drive.upload", "create", "Upload files", "Drive", { hud: true }),
  on("drive.find", "search", "Search in Drive", "Drive", { hud: true }),
  { id: "drive.views", label: "My Drive, Recent, Starred, Trash", keys: "1–4", scope: "area", area: "Drive", group: "Drive" },
  { id: "drive.up", label: "Up to the parent folder", keys: "H", scope: "area", area: "Drive", group: "Drive" },
  on("drive.rename", "edit", "Rename", "Drive", { hud: true }),
  { id: "drive.restore", label: "In Trash: restore", keys: "R", scope: "area", area: "Drive", group: "Drive" },
  on("drive.trash", "remove", "Move to Trash; in Trash: delete forever (asks first)", "Drive", { hud: true }),
  { id: "drive.connected", label: "On a file: show or hide what is connected", keys: "L", scope: "area", area: "Drive", group: "Drive" },
  { id: "drive.move", label: "Move to a folder", keys: "M", scope: "area", area: "Drive", group: "Drive" },
  { id: "drive.star", label: "Star", keys: "B", scope: "area", area: "Drive", group: "Drive" },
  { id: "drive.download", label: "Download", keys: "D", scope: "area", area: "Drive", group: "Drive" },
  on("drive.actions", "more", "Actions for the item", "Drive", { hud: true }),
  { id: "drive.nextFile", label: "Next or previous file", keys: "ArrowRight / ArrowLeft", scope: "area", area: "Drive", group: "Drive" },
];

/** Reihenfolge der Abschnitte in der Übersicht. */
export const KEY_GROUPS: readonly string[] = [G, ACT, NAV, GO, SPLIT, LISTS, TABS, "Sidebar", "Writing", "Selected blocks", "Database table", "Database cards", "Database calendar and timeline", "Simple table", "Graph", "Menus and dialogs"];

export const visibleEntries = (opts: { ai: boolean }): KeyEntry[] => KEYMAP.filter((e) => opts.ai || !e.ai);

const KEY_WORDS: Record<string, string> = { mod: "⌘ cmd command ctrl control", shift: "⇧", alt: "⌥ option opt", enter: "↩ return", escape: "esc ⎋", backspace: "⌫ delete", arrowup: "↑ up", arrowdown: "↓ down", arrowleft: "← left", arrowright: "→ right", space: "spacebar" };
const KEY_SYMBOL: Record<string, string> = { mod: "⌘", shift: "⇧", alt: "⌥", enter: "↩", escape: "⎋", backspace: "⌫", arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→" };

/**
 * Suchtext eines Eintrags (Audit A11): Beschriftung, Abschnitt und die Tasten in jeder Schreibweise – „Mod+K“,
 * „cmd+k“, „ctrl+k“, „⌘K“, „Shift+F10“, „⇧F10“.
 */
function keyHay(e: KeyEntry): string {
  const combos = e.keys.toLowerCase().split(" / ");
  const forms = combos.flatMap((c) => {
    const parts = c.split("+");
    const sym = parts.map((p) => KEY_SYMBOL[p] ?? p).join("");
    const words = parts.flatMap((p) => (KEY_WORDS[p] ?? "").split(" ").filter(Boolean));
    const alt = (KEY_WORDS[parts[0]!] ?? "").split(" ").filter(Boolean).map((w) => [w, ...parts.slice(1)].join("+"));
    return [c, sym, ...words, ...alt];
  });
  return `${e.label} ${e.group} ${forms.join(" ")}`.toLowerCase();
}

/** Einträge passend zur Suche (Wörter in Beschriftung, Abschnitt oder Tasten, in beliebiger Reihenfolge). */
export function searchKeymap(entries: readonly KeyEntry[], query: string): KeyEntry[] {
  // „⌘ K“ und „Shift + F10“ zählen wie „⌘K“ und „Shift+F10“
  const words = query.toLowerCase().replace(/\s*\+\s*/g, "+").replace(/([⌘⇧⌥])\s+/g, "$1").split(/\s+/).filter(Boolean);
  if (!words.length) return [...entries];
  return entries.filter((e) => { const hay = keyHay(e); return words.every((w) => hay.includes(w)); });
}

/** Nach Abschnitt gruppiert, in fester Reihenfolge; leere Abschnitte fallen weg. */
export function groupKeymap(entries: readonly KeyEntry[]): { group: string; entries: KeyEntry[] }[] {
  // feste Abschnitte zuerst, danach die Bereiche in Register-Reihenfolge
  const areas = [...new Set(entries.filter((e) => e.scope === "area").map((e) => e.group))];
  return [...KEY_GROUPS, ...areas].map((group) => ({ group, entries: entries.filter((e) => e.group === group) })).filter((g) => g.entries.length);
}

/** Womit die Stelle bestimmt wird: nur `closest`, damit es ohne DOM testbar bleibt. */
export interface ScopeTarget { closest(selector: string): unknown }

/** An welcher Stelle steht der Fokus? Bestimmt, welche Tasten die Kurzanzeige beim Halten von ⌘ nennt. */
export function scopeOf(el: ScopeTarget | null | undefined): KeyScope {
  if (!el) return "global";
  // Audit A07: Balken und Karten der Datenbank haben eigene Tasten, auch wenn sie in einer role=grid-Fläche liegen
  if (el.closest(".dbui-tl-bar, .dbui-cal-entry")) return "dates";
  if (el.closest("[data-row-id]") && !el.closest(".dbui-table")) return "cards";
  if (el.closest("[data-squad-approval]")) return "squadApproval";
  if (el.closest("[data-chat-results]")) return "chatSearch";
  if (el.closest("[data-list-keys]")) return "list";
  if (el.closest("[role=menu], [role=listbox], [role=dialog], .dbui-popover")) return "menu";
  if (el.closest(".bx2-cell, .bx2-table-wrap")) return "table";
  if (el.closest("[role$=grid]")) return "database";
  if (el.closest("[data-editable-id]")) return "editor";
  if (el.closest("[data-testid=block-editor]")) return "blocks";
  if (el.closest("nav.sidebar")) return "sidebar";
  if (el.closest("[data-testid=graph-canvas]")) return "graph";
  return "global";
}

const SCOPE_TITLE: Record<KeyScope, string> = {
  chatSearch: "Chat search", squadApproval: "Squad approval",
  global: "Everywhere", sidebar: "In the sidebar", editor: "While writing", blocks: "With blocks selected",
  database: "In a database table", cards: "On database cards", dates: "On a dated row", table: "In a table", menu: "In menus and dialogs", list: "In a list", graph: "On the graph", area: "In this area",
};

/**
 * Codex-Review F10 (13.12.2026): was eine Liste wirklich kann, sagt sie selbst in `data-list-keys` (Wörter aus
 * „open beside done select“; bewegen geht immer). Ohne Angabe gilt nur „open“, mit „none“ nur Bewegen. Die Kurzanzeige zeigt nur das.
 */
export type ListAction = "open" | "beside" | "done" | "select";
const LIST_NEEDS: Record<string, ListAction> = { "list.open": "open", "list.beside": "beside", "list.done": "done", "list.select": "select", "list.clear": "select" };
export function listSupport(el: ScopeTarget | null | undefined): ReadonlySet<ListAction> | undefined {
  const host = el?.closest("[data-list-keys]") as (ScopeTarget & { getAttribute?(n: string): string | null }) | null | undefined;
  if (!host) return undefined;
  const raw = host.getAttribute?.("data-list-keys")?.trim() ?? "";
  if (raw === "none") return new Set();
  return new Set((raw ? raw.split(/\s+/) : ["open"]) as ListAction[]);
}

/** Kurzanzeige: die wichtigsten Tasten der Stelle, dazu (außer in Menüs) die wichtigsten von überall. */
/** Bereich der Stelle (Audit A08): der Bildschirm sagt es in `data-key-area` („Mail“, „Agents“, „Calendar“ …). */
export function areaOf(el: ScopeTarget | null | undefined): string | undefined {
  const host = el?.closest("[data-key-area]") as (ScopeTarget & { getAttribute?(n: string): string | null }) | null | undefined;
  return host?.getAttribute?.("data-key-area") ?? undefined;
}

/** Bereich je Route (für `data-key-area` an der Hälfte, App.tsx). */
export const KEY_AREA: Readonly<Record<string, string>> = {
  home: "Home", tasks: "Tasks", team: "Agents", agent: "Agents", calendar: "Calendar", calls: "Meetings", call: "Meetings", meetings: "Meetings", customers: "People", customer: "People",
  mail: "Mail", foryou: "For you", notifications: "Notifications", project: "Project", drive: "Drive", connections: "Connections",
};

/** Wie viele Bereichstasten die Kurzanzeige höchstens nennt, wenn keiner als wichtig markiert ist. */
const AREA_HUD_MAX = 6;

/** Kurzanzeige: die wichtigsten Tasten der Stelle, die des Bereichs, dazu (außer in Menüs) die wichtigsten von überall. */
export function hudFor(scope: KeyScope, opts: { ai: boolean; list?: ReadonlySet<ListAction> | undefined; area?: string | undefined }): { title: string; entries: KeyEntry[] }[] {
  const supported = (e: KeyEntry) => !(e.id in LIST_NEEDS) || !opts.list || opts.list.has(LIST_NEEDS[e.id]!);
  const pick = (s: KeyScope) => visibleEntries(opts).filter((e) => e.scope === s && e.hud && supported(e));
  const focused = scope === "chatSearch" || scope === "squadApproval";
  const here = { title: SCOPE_TITLE[scope], entries: focused ? pick("area").filter(e => e.area === SCOPE_TITLE[scope]) : pick(scope) };
  if (scope === "menu") return [here];
  const inArea = opts.area && !focused ? visibleEntries(opts).filter((e) => e.scope === "area" && e.area === opts.area) : [];
  const marked = inArea.filter((e) => e.hud);
  const area = inArea.length ? [{ title: opts.area!, entries: (marked.length ? marked : inArea).slice(0, AREA_HUD_MAX) }] : [];
  if (scope === "global") return [...area, here];
  return [here, ...area, { title: SCOPE_TITLE.global, entries: pick("global") }].filter((g) => g.entries.length);
}

/** Einträge fürs Mac-Menü, je Menü in Register-Reihenfolge. */
export function menuEntries(): Record<string, KeyEntry[]> {
  const out: Record<string, KeyEntry[]> = {};
  for (const e of KEYMAP) if (e.menu) (out[e.menu] ??= []).push(e);
  return out;
}

/** Erste Kombination eines Eintrags (für Menü und Tastendruck aus dem Menü). */
export const firstCombo = (e: KeyEntry) => e.keys.split(" / ")[0]!;

// Selection controls on multi-select lists. Keep this extension separate while the list registry is in flight.
(KEYMAP as KeyEntry[]).push(
  { id: "list.allVisible", action: "selectAll", label: "Select visible rows", keys: ACTION_KEYS.selectAll, scope: "list", group: LISTS },
  { id: "list.range", action: "selectRange", label: "Select through this row", keys: ACTION_KEYS.selectRange, scope: "list", group: LISTS },
);

// Voice notes share one command across the app and the Mac shell.
(KEYMAP as KeyEntry[]).push({ id: "voiceNote", label: "Start or stop a voice note", keys: "Mod+Alt+Shift+M", scope: "global", group: G, hud: true });
// Secondary destinations are available even without a personal rail shortcut.
(KEYMAP as KeyEntry[]).push(
  { id: "go.graph", label: "Graph", keys: "G G", scope: "global", group: GO },
  { id: "go.coding", label: "Coding", keys: "G K", scope: "global", group: GO, ai: true },
  { id: "go.meetings", label: "Meetings", keys: "G E", scope: "global", group: GO },
);
// Whiteboard tools already handled by BoardController. Keep the editor out of the shell bundle.
// The browser test compares these entries with the live toolbar.
const whiteboard = [
  ["select", "Select", "V"], ["hand", "Hand", "H"], ["pen", "Pen", "P"],
  ["highlighter", "Highlighter", "Shift+P"], ["eraser", "Eraser", "E"], ["lasso", "Lasso", "L"],
  ["text", "Text", "T"], ["note", "Sticky note", "N"], ["shape", "Shape", "R"],
  ["connector", "Connector", "A"], ["frame", "Frame", "F"],
  ["page", "Page", "@"], ["file", "Image or file", "Shift+I"], ["present", "Present the frames as slides", "Mod+Enter"],
  ["next", "Focus the next object", "Tab / Shift+Tab"], ["edit", "Place, edit or open", "Enter"],
  ["clear", "Cancel or return to Select", "Escape"], ["delete", "Delete selection", "Backspace / Delete"],
  ["duplicate", "Duplicate selection", "Mod+D"], ["fit", "Fit to contents", "Mod+0"],
] as const;
for (const [id, label, keys] of whiteboard) {
  (KEYMAP as KeyEntry[]).push({
    id: "whiteboard." + id, label, keys, scope: "area", area: "Whiteboard", group: "Whiteboard",
    hud: ["select", "hand", "pen", "text", "note", "clear"].includes(id),
  });
}

// Datenbankwerkzeuge bei Fokus innerhalb der Ansicht. Eingabefelder behalten die Option-Zeichen.
for (const [id, label, keys] of [
  ["view", "Focus the view tabs", "Alt+V"], ["filter", "Filter", "Alt+F"], ["sort", "Sort", "Alt+S"],
  ["group", "Group", "Alt+G"], ["search", "Search this view", "Alt+L"], ["new", "New row", "Alt+N"],
  ["column", "Add property", "Alt+C"], ["rows", "Toggle selected rows", "Shift+Space"],
] as const) {
  (KEYMAP as KeyEntry[]).push({ id: "db." + id, label, keys, scope: "database", group: "Database table" });
}
(KEYMAP as KeyEntry[]).push({ id: "captureIdea", label: "Capture an idea on Mac", keys: "Mod+Alt+Shift+I", scope: "global", group: G });
(KEYMAP as KeyEntry[]).push(
  on("home.idea", "idea", "Save an idea to Inbox", "Home"),
  { id: "home.snooze", label: "Snooze for one hour", keys: "H", scope: "area", area: "Home", group: "Home" },
  on("home.select", "select", "Select the row", "Home"),
  on("home.selectRange", "selectRange", "Select up to this row", "Home"),
  { id: "home.selectMore", label: "Extend the selection by one row", keys: "Shift+J / Shift+K", scope: "area", area: "Home", group: "Home" },
  on("home.selectAll", "selectAll", "Select everything that can be marked done", "Home"),
);
(KEYMAP as KeyEntry[]).push(
  { id: "home.retry", label: "Retry failed run", keys: "R", scope: "area", area: "Home", group: "Home", ai: true },
  { id: "home.followUp", label: "Follow up on the selected run", keys: "F", scope: "area", area: "Home", group: "Home", ai: true },
);
for (let digit = 1; digit <= 9; digit++) {
  (KEYMAP as KeyEntry[]).push({ id: "find.result." + digit, label: "Open result " + digit, keys: "Ctrl+Shift+" + digit, scope: "area", area: "Quick Find", group: "Quick Find" });
}
(KEYMAP as KeyEntry[]).push(
  { id: "page.backlinks", label: "Focus backlinks", keys: "Mod+Alt+B", scope: "editor", group: "Writing" },
  { id: "page.askChat", label: "Ask in chat about the selected text", keys: "Mod+J", scope: "editor", group: "Writing", ai: true },
  { id: "page.comment", label: "Comment on the selected text, page or task", keys: "Mod+Shift+M", scope: "editor", group: "Writing" },
);
