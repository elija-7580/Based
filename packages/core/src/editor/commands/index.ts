// BSD-382 (ADR 0016, E1): Befehle des neuen Block-Editors. Die Ansicht ruft nur diese Befehle auf und ändert nie
// selbst Records; jeder Befehl ist eine Transaktion (ein Undo-Schritt) und gibt den neuen Fokus zurück.
export {
  applyInlineMarkdown, applyMarkdownShortcut, inlineMarkdown, nextGrapheme, previousGrapheme, convertEmptyBlock, deleteBackward, deleteBlocks, deleteForward, removeEmptyLine, insertBlock, insertColumns, insertMention,
  setBlockProps, setColumnRatios, dissolveColumns, duplicateBlocks, formatText, indentBlocks, markdownShortcut, mergeBackward, mergeForward,
  moveBlocks, moveBlocksBy, moveBlocksToPage, moveText, newBlockID, outdentBlocks, placeHTMLFile, HTML_FILE_MAX_CHARS, replaceText, setBlockText, setChecked, splitBlock, turnInto, turnIntoEquation, turnIntoPage, wrapInSyncedBlock,
} from "./blocks.js";
export type { BlockPlace, DropZone, Focus, ReplaceTextOptions, TextRange } from "./blocks.js";
export { BASED_CLIPBOARD_MIME, copyBlocks, insertContent, insertContentAfter, isBasedClipboard, parsePaste } from "./paste.js";
export type { BasedClipboard, PasteContent, PasteOptions } from "./paste.js";
export {
  canNestUnder, isBoundary, isCollapsed, isTextBlock, isToggle, liveChildren, nextVisible, previousVisible, sortByDocument, TEXT_TYPES, topLevel, visibleChildren, visibleOrder,
} from "./tree.js";
export { editPlainText, hasMark, marksAt, replaceRuns, runsLength, runsOf, setMark, snapRange, splitRuns, toRichText, toggleMark, type MarkKey, type Marks, type Run } from "./text.js";
export { addTableColumn, addTableRow, deleteTableColumn, deleteTableRow, insertTable, setTableCell, setTableColor, tableCellColor, tableModel, tableProps, type TableModel } from "./table.js";
export {
  clampTableRect, clearTableCells, colorTableCells, copyTableCells, deleteTableColumns, deleteTableRows, duplicateTableColumns, duplicateTableRows, formatTableCells, insertTableColumns, insertTableRows,
  inlineHTML, moveTableColumns, moveTableRows, parseCellText, parseTableCells, pasteTableCells, setTableCellRuns, setTableHeader, setTableWidths, TABLE_CLIPBOARD_MIME, TABLE_COLUMN_MIN, TABLE_PASTE_MAX, tableCells, type TableRect,
} from "./table-edit.js";
export { turnTableIntoDatabase } from "./table-database.js";
export { copyFlat, editFlat, FLAT_BREAK, FLAT_OBJECT, flatBeside, flatDoomed, flatPage, flatRange, flatRanges, flatRoots, flatText, isFlatText, isMeetingPart, type FlatEdit, type FlatLine, type FlatMeetingPart, type FlatMeetings } from "./flat.js";
