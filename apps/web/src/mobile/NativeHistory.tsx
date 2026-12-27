// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Versionsverlauf einer Seite in der iPhone-App: erst die Versionen nach Tagen, ein Tipp zeigt, was damals dastand, und
// oben rechts steht „Restore“. Am Rechner liegen beide nebeneinander (components/VersionHistory.tsx), dafür ist ein
// Telefon zu schmal. Laden, Vergleichen und Wiederherstellen sind dieselben.
import { useMemo, useState } from "react";
import { MarkdownExporter, plainText, type Block, type HistoryVersion, type WorkspaceStore } from "@based/core";
import { systemUI } from "@based/ui/native";
import { answerBlocks } from "../phone/answerBlocks.js";
import { useNativeForm, type NativeForm } from "./nativeForm.js";
import type { NativeBlock } from "./nativeScreens.js";

export interface HistoryLine { version: HistoryVersion; day: string; time: string; /** „120 words · +5“ */ detail: string }

/** Inhalt der Version. Sie kennt nur ihre eigene Seite: Erwähnte Seiten heißen so, wie es damals im Text stand. */
function markdownOf(store: WorkspaceStore, page: string): string {
  const pageLink = (id: string) => { const to = store.blocks.get(id); return to && { title: plainText(to.text) || "Untitled", url: "based://page/" + id }; };
  return new MarkdownExporter(store, { pageLink }).exportBlocks(store.children("b:" + page).map((id) => store.blocks.get(id)).filter((b): b is Block => !!b && b.trashedAt === undefined), 0);
}

export function NativeHistory({ lines, loading, failed, unsaved, selected, latest, preview, page, missing, changed, busy, onSelect, onRestore, onClose }: {
  lines: readonly HistoryLine[]; loading: boolean; failed: string | undefined; /** Warum gerade keine neue Version gespeichert wird. */ unsaved: string | undefined;
  selected: number | undefined; latest: boolean; /** Inhalt der gewählten Version, sobald er da ist. */ preview: WorkspaceStore | undefined; page: Block | undefined;
  missing: number; /** Blöcke, die heute anders sind. */ changed: number; busy: boolean;
  onSelect: (id: number) => void; onRestore: (id: number) => void; onClose: () => void;
}) {
  // Am Rechner ist von Anfang an eine Version gewählt; hier ist sie es erst mit dem Tipp.
  const [open, setOpen] = useState<number>();
  const line = lines.find((l) => l.version.id === open), shown = line && selected === open ? preview : undefined;
  // Bilder der Version bleiben beim Namen: Zum Wiedererkennen reicht er.
  const text = useMemo(() => (shown && page ? answerBlocks(markdownOf(shown, page.id)).map((b): NativeBlock => (b.kind === "image" ? { kind: "text", text: b.text || "Image" } : b)) : []), [shown, page]);
  const words = (id: string, label: string, tone?: "quiet" | "danger") => ({ kind: "words" as const, id, label, ...(tone ? { tone } : {}) });
  const days = [...new Set(lines.map((l) => l.day))];
  const form: NativeForm = line ? {
    id: "history", title: `${line.day}, ${line.time}`, back: "back", close: "Done", ...(busy ? { busy: true as const } : {}), ...(failed ? { error: failed } : {}),
    save: { label: "Restore", ...(!shown || missing || latest && !changed ? { disabled: true as const } : {}) },
    sections: [
      ...(missing ? [{ id: "missing", items: [words("missing", `This version is incomplete: ${missing} stored ${missing === 1 ? "block is" : "blocks are"} missing.`, "danger")] }] : []),
      { id: "text", title: plainText(page && shown ? page.text : undefined) || "Untitled",
        ...(shown ? { note: changed ? `${changed} ${changed === 1 ? "block differs" : "blocks differ"} from now` : latest ? "This is the page as it is now." : "Nothing differs from now." } : {}),
        items: !shown ? [words("wait", failed ? "This version can't be shown." : "Loading…", "quiet")] : text.length ? [{ kind: "blocks", id: "blocks", label: "", blocks: text }] : [words("empty", "This page was empty.", "quiet")] },
    ],
  } : {
    id: "history", title: "Version history", close: "Done", ...(failed ? { error: failed } : unsaved ? { error: "Couldn't save a version: " + unsaved } : {}),
    sections: loading ? [{ id: "wait", items: [words("wait", "Loading…", "quiet")] }]
      : !lines.length ? [{ id: "none", title: "No versions yet", items: [words("none", "Versions are saved while you edit: after a pause, at least every 10 minutes, and when you open the page.", "quiet")] }]
      : days.map((day) => ({ id: day, title: day, items: lines.filter((l) => l.day === day).map((l) => { const id = String(l.version.id); return { kind: "row" as const, id, label: l.time, tap: true as const, row: { id, title: l.time, detail: l.detail, ...(l === lines[0] ? { end: "Latest" } : {}) } }; }) })),
  };
  const show = (id: string) => { const to = Number(id); if (busy || !lines.some((l) => l.version.id === to)) return; setOpen(to); onSelect(to); };
  useNativeForm(form, {
    press: (id) => { if (id === "back") { if (!busy) setOpen(undefined); } else show(id); }, tap: show,
    save: async () => {
      if (!line || !shown) return;
      const yes = await systemUI()?.confirm({ title: "Restore this version?", message: "The page goes back to how it was. The current state is kept as a version, and Undo reverts the restore.", action: "Restore", danger: false }).catch(() => false);
      if (yes) onRestore(line.version.id);
    },
    close: () => { if (!busy) onClose(); },
  });
  return null;
}
