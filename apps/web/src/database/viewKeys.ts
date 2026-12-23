// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Audit A20 (14.12.2026): die Tastenleiste unter einer ganzen Datenbank sagt, was die Tasten in der gezeigten Ansicht
// tun. Vorher stand überall die Tabellen-Leiste („Enter edit“), auf dem Board öffnete Enter aber die Zeile, im
// Diagramm gab es gar keine Zeilen. Gleiche Wörter wie das Register (shell/keymap.ts, Stellen cards/dates).

export interface ViewHint { keys: string; label: string }

export function viewKeyHints(type: string | undefined): ViewHint[] {
  switch (type ?? "table") {
    case "table":
      return [{ keys: "Arrows", label: "move" }, { keys: "Enter", label: "edit" }, { keys: "Space", label: "open" }, { keys: "Mod+D", label: "duplicate/fill" }, { keys: "Shift+Space", label: "rows" }, { keys: "Alt+C", label: "column" }, { keys: "Mod+Backspace", label: "delete" }, { keys: "Shift+F10", label: "row menu" }];
    case "list":
      return [{ keys: "Arrows", label: "move" }, { keys: "Enter", label: "open" }, { keys: "Mod+D", label: "duplicate" }, { keys: "Mod+Backspace", label: "delete" }, { keys: "Shift+F10", label: "row menu" }];
    case "board": case "gallery":
      return [{ keys: "Arrows", label: "move" }, { keys: "Enter", label: "open" }, { keys: "Shift+F10", label: "row menu" }];
    case "calendar": case "timeline":
      return [{ keys: "Arrows", label: "move" }, { keys: "Enter", label: "open" }, { keys: "Alt+ArrowLeft / Alt+ArrowRight", label: "move dates" },
        { keys: "Shift+ArrowLeft / Shift+ArrowRight", label: "earlier or later" }, { keys: "T", label: "today" }, { keys: "+ / -", label: type === "timeline" ? "zoom" : "week or month" },
        { keys: "U", label: "no date" }, { keys: "Shift+F10", label: "row menu" }];
    case "chart":
      return [{ keys: "Tab", label: "next mark" }, { keys: "Enter", label: "show rows" }, { keys: "Escape", label: "back to chart" }];
    default:
      return [];
  }
}
