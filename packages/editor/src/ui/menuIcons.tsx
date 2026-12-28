// Icons für Menüs im Editor: derselbe Satz wie in der Shell (24er-Raster, 2 px Strich, runde Enden), damit das
// Blockmenü aussieht wie das Seitenmenü. Der Editor ist ein eigenes Paket und kann die Icons der Shell nicht einbinden.
const P = {
  // Etappe 3 (12.12.2026): Erwähnungen von Dingen außerhalb der Seiten (Person, Mail, Call, Agent)
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0",
  company: "M6.5 20V5.5A1.5 1.5 0 0 1 8 4h8a1.5 1.5 0 0 1 1.5 1.5V20M4 20h16M10 8h.01M14 8h.01M10 12h.01M14 12h.01M10.5 20v-3.5h3V20",
  folder: "M4 7a1.5 1.5 0 0 1 1.5-1.5H9L11 8h7.5A1.5 1.5 0 0 1 20 9.5V17a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17z",
  mail: "M4.5 5.5h15A1.5 1.5 0 0 1 21 7v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17V7a1.5 1.5 0 0 1 1.5-1.5zM3.5 7l8.5 6 8.5-6",
  phone: "M6.5 4h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 6a2 2 0 0 1 2-2z",
  agent: "M8 8.5h8a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-4a3 3 0 0 1 3-3zM12 8.5V5M9.5 13h.01M14.5 13h.01",
  // Elija 18.11.: Board in der Seite – Board-Icon (Standard statt Dokument) und Sperre des Ausschnitts
  board: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM8 15c1.5-3 3-1 4.5-3.5S15 8 16.5 9",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-6A1.5 1.5 0 0 1 5.5 11z",
  unlock: "M7 11V8a5 5 0 0 1 9.6-2M5.5 11h13a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-6A1.5 1.5 0 0 1 5.5 11z",
  turn: "M4 8h13M13.5 4.5 17 8l-3.5 3.5M20 16H7M10.5 12.5 7 16l3.5 3.5",
  color: "M5 4.5h11A1.5 1.5 0 0 1 17.5 6v2A1.5 1.5 0 0 1 16 9.5H5A1.5 1.5 0 0 1 3.5 8V6A1.5 1.5 0 0 1 5 4.5zM17.5 7H19a1.5 1.5 0 0 1 1.5 1.5V11a1.5 1.5 0 0 1-1.5 1.5h-7V15M12 15v5",
  link: "M10.5 13.5a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1M13.5 10.5a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1",
  duplicate: "M9.5 8h9A1.5 1.5 0 0 1 20 9.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 8 18.5v-9A1.5 1.5 0 0 1 9.5 8zM16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8",
  move: "M4 12h13M12 6l6 6-6 6M20.5 5v14",
  trash: "M4.5 6.5h15M9.5 6.5V4.5h5v2M6.5 6.5l1 12.5a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5l1-12.5M10 10.5v6M14 10.5v6",
  markdown: "M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM7.5 15V9.5l2.5 3 2.5-3V15M16 9.5V15M14 13l2 2 2-2",
  sync: "M5 9a7.5 7.5 0 0 1 13-2.5M19 4v3.5h-3.5M19 15a7.5 7.5 0 0 1-13 2.5M5 20v-3.5h3.5",
  check: "M5 12.5l4.5 4.5L19 7.5",
  wrap: "M4 6.5h16M4 12h13a3 3 0 0 1 0 6h-3.5M15.5 15.5 13 18l2.5 2.5M4 18h5",
  // BSD-407 Teil 6.3/6.4: Bildleiste und Datums-Erwähnungen im Block-Editor
  alignLeft: "M4 6h16M4 10h10M4 14h16M4 18h10",
  alignCenter: "M4 6h16M7 10h10M4 14h16M7 18h10",
  alignRight: "M4 6h16M10 10h10M4 14h16M10 18h10",
  caption: "M4.5 5.5h15A1.5 1.5 0 0 1 21 7v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17V7a1.5 1.5 0 0 1 1.5-1.5zM7 14.5h4M13 14.5h4",
  download: "M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14",
  expand: "M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6",
  // Codeblock mit Ergebnis (HTML, Mermaid): Code | Split | Preview
  viewSplit: "M5.5 4.5h13A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5zM4 12h16M7.5 8.2h5",
  viewPreview: "M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  calendar: "M5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5zM4 10h16M8 3v4M16 3v4",
  bell: "M18 15.5V11a6 6 0 0 0-12 0v4.5L4.5 18h15zM10 20.5a2 2 0 0 0 4 0",
  // Blocktypen („Turn into“)
  text: "M5.5 6.5V5h13v1.5M12 5v14M9.5 19h5",
  h1: "M4 6v12M11 6v12M4 12h7M16 13.5l2.5-1.5v6",
  h2: "M4 6v12M11 6v12M4 12h7M15.5 13.3a1.6 1.6 0 0 1 3.1.5c0 1.4-3.1 2.4-3.1 4.2H19",
  h3: "M4 6v12M11 6v12M4 12h7M15.5 12.2H19l-2 2.3a1.7 1.7 0 1 1-1.6 2.6",
  bullet: "M5 7h.01M5 12h.01M5 17h.01M9.5 7H20M9.5 12H20M9.5 17H20",
  numbered: "M4 5.5 5.5 5v4M4 14.6a1.2 1.2 0 0 1 2.3.4c0 1-2.3 1.6-2.3 3h2.5M10.5 7H20M10.5 16H20",
  todo: "M4 6.5l1.3 1.3L7.5 5.5M4.5 14.5h3v3h-3zM11 7h9M11 16h9",
  toggle: "M4.5 5l3 2-3 2zM4.5 14l3 2-3 2zM11 7h9M11 16h9",
  quote: "M4.5 12.5H8V8H4.5v4.5c0 2 .8 3.3 2.5 4M13 12.5h3.5V8H13v4.5c0 2 .8 3.3 2.5 4",
  code: "M8.5 7.5 4 12l4.5 4.5M15.5 7.5 20 12l-4.5 4.5M13.5 5l-3 14",
  callout: "M5.5 4.5h13A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5zM8.5 9.5V8.5h7v1M12 8.5v7M10.5 15.5h3",
  equation: "M5.5 4.5h13A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5zM15 9.5V8.5H9l3 3.5-3 3.5h6v-1",
  page: "M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5zM14 3.5V8h4",
  // BSD-407 Teil 2g / BSD-342: Formatleiste
  bold: "M7 5h5.5a3.5 3.5 0 0 1 0 7H7zM7 12h6.5a3.5 3.5 0 0 1 0 7H7z",
  italic: "M10 5h8M6 19h8M14 5l-4 14",
  underline: "M7 4.5v6a5 5 0 0 0 10 0v-6M5.5 20h13",
  strike: "M5 12h14M16 7.5c-.7-1.7-2.2-3-4.2-3-2.4 0-4.3 1.4-4.3 3.4 0 .9.4 1.6 1.1 2.1M8 16.5c.7 1.7 2.2 3 4.3 3 2.4 0 4.2-1.4 4.2-3.4 0-.6-.2-1.2-.5-1.6",
  sqrt: "M3.5 13h3l3 6 4.5-14.5h6.5",
  comment: "M5.5 4.5h13A1.5 1.5 0 0 1 20 6v9a1.5 1.5 0 0 1-1.5 1.5H12L8 20v-3.5H5.5A1.5 1.5 0 0 1 4 15V6a1.5 1.5 0 0 1 1.5-1.5z",
  // Dieselbe Sprechblase wie „Chat“ in der Shell; der Kommentar hat die mit dem Strich am linken Rand
  askChat: "M5 5.5h14A1.5 1.5 0 0 1 20.5 7v8.5A1.5 1.5 0 0 1 19 17h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5zM8 11.25h8M12.8 8l3.2 3.25-3.2 3.25",
  textColor: "M6.5 17 12 4.5 17.5 17M8.7 12.5h6.6M5 20.5h14",
  // BSD-347: Ziele ohne eigenes Icon (Seite, Datenbank, Datei) – wie in der Seitenleiste, kein Emoji
  database: "M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM4 10h16M10 10v9",
  file: "M15.5 7.5 9.2 13.8a1.8 1.8 0 0 0 2.6 2.6l6.6-6.6a3.7 3.7 0 0 0-5.3-5.3l-6.6 6.6a5.6 5.6 0 0 0 7.9 7.9l5.6-5.6",
} as const;

export type MenuIconName = keyof typeof P;

export const menuIconPath = (name: MenuIconName): string => P[name];

/** Dasselbe Icon als SVG-Markup (für Inhalte, die nicht React zeichnet, z. B. Erwähnungen im Textfeld). */
export function menuIconMarkup(name: MenuIconName): string {
  return `<svg class="bx-menu-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${P[name]}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

export function MenuIcon({ name }: { name: MenuIconName }) {
  return (
    <svg className="bx-menu-icon" aria-hidden="true" viewBox="0 0 24 24">
      <path d={P[name]} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
