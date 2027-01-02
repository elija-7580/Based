// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zeichen des iPhones (SF Symbols) zu den Zeichen von Based. Die Leiste, der Kopf und die Menüs der App zeichnet iOS;
// dort sähe unser eigener Satz fremd aus. Was hier fehlt, steht ohne Zeichen im Menü.
import type { IconName } from "../icons.js";

const SYMBOL: Partial<Record<IconName, string>> = {
  home: "house", bell: "tray", inbox: "tray", tasks: "checkmark.circle", calendar: "calendar", mail: "envelope", library: "books.vertical",
  search: "magnifyingglass", agent: "person.2", chat: "bubble.left", comments: "text.bubble", settings: "gearshape", drive: "externaldrive", folder: "folder",
  mic: "mic", plus: "plus", more: "ellipsis", back: "chevron.backward", forward: "chevron.forward", close: "xmark", check: "checkmark",
  page: "doc.text", database: "tablecells", board: "rectangle.on.rectangle", star: "star", trash: "trash", restore: "arrow.uturn.backward",
  edit: "square.and.pencil", duplicate: "plus.square.on.square", move: "folder", link: "link", export: "square.and.arrow.up", history: "clock.arrow.circlepath",
  outline: "list.bullet.indent", image: "photo", attach: "paperclip", download: "arrow.down.circle", print: "printer", archive: "archivebox",
  reply: "arrowshape.turn.up.left", replyAll: "arrowshape.turn.up.left.2", forwardMail: "arrowshape.turn.up.right", junk: "xmark.bin", flag: "flag",
  person: "person", buildings: "building.2", graph: "point.3.connected.trianglepath.dotted", terminal: "terminal", sync: "arrow.triangle.2.circlepath",
  bulb: "lightbulb", bellOff: "bell.slash", copy: "doc.on.doc", cut: "scissors", paste: "doc.on.clipboard", selectAll: "selection.pin.in.out",
  palette: "paintpalette", turnInto: "arrow.triangle.swap", sidebar: "sidebar.left", split: "rectangle.split.2x1", lock: "lock", stop: "stop.fill",
  send: "arrow.up", textSize: "textformat.size", width: "arrow.left.and.right", computer: "laptopcomputer", phone: "phone", research: "doc.text.magnifyingglass",
  model: "cpu", tutor: "graduationcap", teamspace: "person.3", apps: "square.grid.2x2", chart: "chart.bar", form: "list.bullet.rectangle", template: "squares.leading.rectangle",
} as Partial<Record<IconName, string>>;

// Menüs, die ihren Einträgen kein Zeichen geben: das erste Wort sagt, was geschieht.
const VERB: [RegExp, string][] = [
  [/^copy.*link/i, "link"], [/^connected/i, "point.3.connected.trianglepath.dotted"], [/^(delete|remove|move to trash|empty)/i, "trash"], [/^rename|^edit|^write/i, "pencil"], [/^(duplicate|copy)\b/i, "doc.on.doc"], [/^share|^export/i, "square.and.arrow.up"],
  [/^print/i, "printer"], [/^agenda|^calendar|event/i, "calendar"], [/^customize|^filter/i, "slider.horizontal.3"], [/^settings|^preferences/i, "gearshape"], [/^archive/i, "archivebox"],
  [/^move/i, "folder"], [/^mark .*unread/i, "envelope.badge"], [/^mark/i, "checkmark.circle"], [/^new chat/i, "square.and.pencil"], [/^(new|add|create)/i, "plus"], [/^import/i, "square.and.arrow.down"], [/^refresh|^sync|^retry/i, "arrow.clockwise"],
  [/^assign task/i, "plus"], [/^assign/i, "person.badge.plus"], [/^open/i, "arrow.up.forward"], [/^(stop|cancel)/i, "xmark"], [/^(mute|unsubscribe)/i, "bell.slash"], [/^show|^view/i, "eye"], [/^hide/i, "eye.slash"],
];

/** Zeichen der Datenbanken (packages/database-ui/src/ui.tsx), dort `db-…` genannt: Ein paar heißen wie eines oben und meinen etwas anderes. */
const DATABASE: Record<string, string> = {
  text: "text.alignleft", hash: "number", chevronDown: "chevron.down.circle", list: "list.bullet", check: "checkmark", calendar: "calendar", person: "person", file: "paperclip", link: "link",
  formula: "function", open: "arrow.up.right.square", search: "magnifyingglass", plus: "plus", pin: "mappin.and.ellipse", table: "tablecells", board: "rectangle.split.3x1", gallery: "square.grid.2x2",
  chart: "chart.bar", timeline: "chart.bar.xaxis", form: "list.bullet.rectangle", dashboard: "rectangle.3.group", eye: "eye", eyeOff: "eye.slash", group: "rectangle.grid.1x2", filter: "line.3.horizontal.decrease",
  sort: "arrow.up.arrow.down", trash: "trash", copy: "plus.square.on.square", lock: "lock", arrowUp: "arrow.up", arrowDown: "arrow.down", close: "xmark", settings: "slider.horizontal.3", more: "ellipsis",
  warning: "exclamationmark.triangle", target: "target", arrowLeft: "arrow.left", arrowRight: "arrow.right",
};

export function systemSymbol(icon: string | undefined, label = ""): string | undefined {
  if (/^find related/i.test(label)) return "text.magnifyingglass"; // sonst zweimal dieselbe Lupe im Menü der Seite
  const own = icon?.startsWith("db-") ? DATABASE[icon.slice(3)] : icon ? SYMBOL[icon as IconName] : undefined;
  return own ?? VERB.find(([test]) => test.test(label))?.[1];
}
