// „Nichts vom System“: Jeder Klick in Based öffnet Based-Oberfläche. Einmal am Start aufrufen (apps/web/main.tsx);
// danach gilt im ganzen Fenster: eigenes Kontextmenü, eigene Auswahlliste für jedes <select>, eigene Tooltips statt
// der title-Blase, keine Writing Tools/Siri-Vorschläge (BSD-366). Datum/Uhrzeit: DateField/TimeField (fields.tsx). Styles: native.css.
import { installContextMenu, type ContextMenuOptions } from "./contextMenu.js";
import { installFinger } from "./finger.js";
import { installLayers } from "./layer.js";
import { setMenuIcons } from "./menu.js";
import { installSelects } from "./select.js";
import { installTooltips } from "./tooltip.js";
import { installNoWritingTools } from "./writingTools.js";

export { registerContextItems, contextEntries, pasteInto } from "./contextMenu.js";
export type { ClipboardAccess, ContextInfo, ContextMenuOptions, SpellingAccess } from "./contextMenu.js";
export { menuIcon, setMenuIcons, showMenu } from "./menu.js";
export { MenuGlyph } from "./MenuGlyph.js";
export { closeLayers, openLayer } from "./layer.js";
export { openSelect, selectEntries } from "./select.js";
export { openCalendar, openTimeList, setCalendarWeekStart } from "./calendar.js";
export { DateCalendar, DateField, TimeField, type CalendarKeys } from "./fields.js";
export * from "./logic.js";
export { installNoWritingTools } from "./writingTools.js";
export { useReturnCaret, useReturnFocus } from "./returnFocus.js";
export { openSystemMenu, pickEntry, registerSystemMenu, setSystemUI, systemItems, systemMenuOf, systemUI, type SystemConfirm, type SystemMenuItem, type SystemUI } from "./systemUI.js";
export { openOverlay } from "./openOverlay.js";
export { FEEL, feel, feelOf, type Feel } from "./feel.js";
export { installHold, useRowGestures, type RowGesture, type RowSort, type SwipeAction } from "./rowGestures.js";

let uninstall: (() => void) | undefined;

export function installNativeFree(opts: ContextMenuOptions = {}): () => void {
  uninstall?.();
  installLayers();
  setMenuIcons(opts.icon);
  const parts = [installContextMenu(opts), installSelects(), installTooltips(), installFinger(), installNoWritingTools()];
  document.documentElement.dataset.nativeFree = "";
  uninstall = () => { parts.forEach((f) => f()); delete document.documentElement.dataset.nativeFree; uninstall = undefined; };
  return uninstall;
}
