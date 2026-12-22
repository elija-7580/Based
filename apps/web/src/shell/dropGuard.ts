// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Eine Datei, die neben einem Ablageziel losgelassen wird (Seitenrand, Seitenleiste, Titel), öffnete der Browser an
// Stelle der App. Ziele rufen selbst `preventDefault` auf und bleiben unberührt; überall sonst passiert nichts.

function takesFiles(t: EventTarget | null): boolean {
  return (t as Partial<HTMLInputElement> | null)?.type === "file";
}

export function guardFileDrops(win: Window): () => void {
  const guard = (e: DragEvent) => {
    if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files") || takesFiles(e.target)) return;
    e.preventDefault();
    if (e.type === "dragover") e.dataTransfer.dropEffect = "none";
  };
  win.addEventListener("dragover", guard);
  win.addEventListener("drop", guard);
  return () => { win.removeEventListener("dragover", guard); win.removeEventListener("drop", guard); };
}
