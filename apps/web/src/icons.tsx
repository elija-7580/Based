// Icons nach v8: Linien auf 24-px-Raster, 2 px, runde Enden; aktive Navigation gefüllt. Kein Sparkle für KI.

const P = {
  // Formatleiste im Mail-Schreibfeld; dieselben Zeichen wie in der Formatleiste des Editors (packages/editor/src/ui/menuIcons.tsx).
  bold: "M7 5h5.5a3.5 3.5 0 0 1 0 7H7zM7 12h6.5a3.5 3.5 0 0 1 0 7H7z",
  italic: "M10 5h8M6 19h8M14 5l-4 14",
  underline: "M7 4.5v6a5 5 0 0 0 10 0v-6M5.5 20h13",
  strike: "M5 12h14M16 7.5c-.7-1.7-2.2-3-4.2-3-2.4 0-4.3 1.4-4.3 3.4 0 .9.4 1.6 1.1 2.1M8 16.5c.7 1.7 2.2 3 4.3 3 2.4 0 4.2-1.4 4.2-3.4 0-.6-.2-1.2-.5-1.6",
  listBullets: "M5 7h.01M5 12h.01M5 17h.01M9.5 7H20M9.5 12H20M9.5 17H20",
  listNumbers: "M4 5.5 5.5 5v4M4 14.6a1.2 1.2 0 0 1 2.3.4c0 1-2.3 1.6-2.3 3h2.5M10.5 7H20M10.5 16H20",
  quote: "M4.5 12.5H8V8H4.5v4.5c0 2 .8 3.3 2.5 4M13 12.5h3.5V8H13v4.5c0 2 .8 3.3 2.5 4",
  clearFormat: "M6 6V5h11v1M11.5 5 9 19M7 19h4M14.5 14.5l5 5M19.5 14.5l-5 5",
  home: "M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 19z",
  homeDoor: "M10 20.5v-5h4v5",
  // Ausschnitte für gefüllte Zeichen (Handy-Leiste): ohne sie wird aus dem Haken, der Linie oder der Klappe ein Fleck.
  tasksCheck: "M8.5 12.3l2.4 2.4 4.6-4.9",
  calendarRule: "M5.2 10h13.6",
  mailFlap: "M5.6 8.3 12 13l6.4-4.7",
  driveRule: "M4.2 13h15.6",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.6-4.6",
  inbox: "M4 13 6.6 6.2A1.5 1.5 0 0 1 8 5.2h8a1.5 1.5 0 0 1 1.4 1L20 13v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18zM4 13h4.5l1.5 2.5h4l1.5-2.5H20",
  agent: "M12 3.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20.5a7.5 7.5 0 0 1 15 0z",
  // Der Hauptagent (28.12.2026): das Blatt mit Gesicht aus den Zeichnungen, damit er nicht wie ein Profil aussieht.
  mainAgent: "M7 3h7.5L19 7.5V19.5A1.5 1.5 0 0 1 17.5 21h-11A1.5 1.5 0 0 1 5 19.5v-15A1.5 1.5 0 0 1 6.5 3zM14.5 3v4.5H19M9.5 12h.01M14.5 12h.01M9.5 15.8c1.5 1.3 3.5 1.3 5 0",
  graph: "M6.5 4a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM17.5 6a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM10.5 15a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.8 7.2l6.4.8M7.5 8.8l2.2 6.4M16 10.6l-4 5",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8",
  model: "M8 7h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5",
  perm: "M12 3.5 19 6.5v5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9v-5zM9 12l2 2 4-4",
  auto: "M5 12h4l2-6 2 12 2-6h4",
  fast: "M13 3 5 14h6l-1 7 8-11h-6z",
  deep: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  bullets: "M4 6h.5M9 6h11M4 12h.5M9 12h11M4 18h.5M9 18h11",
  pick: "M4 7h16M4 12h16M4 17h10",
  ask: "M12 3.5 19 6.5v5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9v-5zM12 9v4M12 16h.01",
  free: "M7 11V8a5 5 0 0 1 9.6-2M5.5 11h13a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-6A1.5 1.5 0 0 1 5.5 11z",
  research: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.6-4.6",
  night: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  tutor: "M3 9l9-5 9 5-9 5zM7 11.5V16c0 1.5 2.2 3 5 3s5-1.5 5-3v-4.5",
  plus: "M12 5v14M5 12h14",
  send: "M12 19V5M6 11l6-6 6 6",
  chevron: "M7 10l5 5 5-5",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  check: "M5 12.5l4.5 4.5L19 7.5",
  page: "M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5zM14 3.5V8h4",
  computer: "M3 5h18v12H3zM12 17v3M8 20h8",
  browser: "M3 4.5h18v15H3zM3 9h18M6 6.8h.1M9 6.8h.1",
  handset: "M8 2.5h8a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5zM11 18.5h2",
  tablet: "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 18h2",
  phone: "M6.5 4h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a1.5 1.5 0 0 1-1.5 1.5C11 19 5 13 5 5.5A1.5 1.5 0 0 1 6.5 4z",
  // Objekt-Vertrag (Etappe 4): Person in „Connected“ und im Objektmenü
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0",
  buildings: "M4 20V6.5A1.5 1.5 0 0 1 5.5 5h6A1.5 1.5 0 0 1 13 6.5V20M13 10h5.5a1.5 1.5 0 0 1 1.5 1.5V20M3 20h18M7.5 9h2M7.5 12.5h2M7.5 16h2M16 13.5h1M16 16.5h1",
  calendar: "M5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5zM4 10h16M8 3v4M16 3v4",
  trash: "M4.5 6.5h15M9.5 6.5V4.5h5v2M6.5 6.5l1 12.5a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5l1-12.5M10 10.5v6M14 10.5v6",
  star: "M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z",
  back: "M15 5l-7 7 7 7",
  forward: "M9 5l7 7-7 7",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  close: "M6 6l12 12M18 6 6 18",
  restore: "M4 12a8 8 0 1 0 2.3-5.6M4 4.5v4h4",
  right: "M10 7l5 5-5 5",
  stop: "M7 7h10v10H7z",
  // Mail: in den Spam-Ordner, Absender blockieren
  junk: "M5.5 8h13v10.5A1.5 1.5 0 0 1 17 20H7a1.5 1.5 0 0 1-1.5-1.5zM4 4.5h16V8H4zM9.8 11.8l4.4 4.4M14.2 11.8l-4.4 4.4",
  block: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM6.4 6.4l11.2 11.2",
  history: "M4 12a8 8 0 1 0 2.3-5.6M4 4.5v4h4M12 8v4.5l3 2",
  expand: "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7",
  collapse: "M4 14h6v6M20 10h-6V4M10 14l-7 7M14 10l7-7",
  comments: "M3 4h14v10H9l-4 3v-3H3zM8 8h4M20.5 8v10H18v3l-4-3h-3",
  chat: "M5 5.5h14A1.5 1.5 0 0 1 20.5 7v8.5A1.5 1.5 0 0 1 19 17h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z",
  // BSD-264: Board (Whiteboard-Seite), aus dem Entwurf „Based – Whiteboard“
  board: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM8 15c1.5-3 3-1 4.5-3.5S15 8 16.5 9",
  speaker: "M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11",
  branch: "M7 4.5v15M7 15.5c0-4 10-3 10-8M17 4.5v3",
  mic: "M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v3.5M9 20.5h6",
  database: "M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM4 10h16M10 10v9",
  template: "M4.5 4.5h6v15h-6zM14 4.5h5.5V10H14zM14 13.5h5.5v6H14z",
  library: "M4.5 4.5h3.5v15H4.5zM10 4.5h3.5v15H10zM15.3 5.4l2.9-.8 3.6 14-2.9.8z",
  chart: "M5 19.5V11M12 19.5V4.5M19 19.5v-6",
  form: "M4.5 4.5h15v15h-15zM8 9h8M8 13h5",
  apps: "M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z",
  teamspace: "M9 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3.5 19.5a5.5 5.5 0 0 1 11 0M16 5.5a2.5 2.5 0 0 1 0 5M17.5 14.5a4.5 4.5 0 0 1 3 5",
  duplicate: "M9.5 8h9A1.5 1.5 0 0 1 20 9.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 8 18.5v-9A1.5 1.5 0 0 1 9.5 8zM16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8",
  move: "M4 12h13M12 6l6 6-6 6M20.5 5v14",
  edit: "M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17zM13.5 8.5l3 3",
  sidebar: "M5.5 4.5h13A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5zM9.5 4.5v15",
  // Geteilte Ansicht: Fenster mit Trennlinie in der Mitte
  split: "M5.5 4.5h13A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5zM12 4.5v15",
  terminal: "M4.5 4.5h15a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V6a1.5 1.5 0 0 1 1.5-1.5zM7 9.5l3 2.5-3 2.5M12.5 15H17",
  // Gliederung: drei Zeilen wie die Balken am Seitenrand; Link: Kettenglied; Export: Pfeil aus der Ablage
  outline: "M4.5 6.5h15M9 12h10.5M13.5 17.5h6",
  link: "M10.5 13.5a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1M13.5 10.5a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1",
  export: "M12 15V4M8 7.5L12 3.5l4 4M5 12.5v5A1.5 1.5 0 0 0 6.5 19h11a1.5 1.5 0 0 0 1.5-1.5v-5",
  textSize: "M3.5 18.5L8.5 6l5 12.5M5.3 14.5h6.4M15 18.5l2.75-6.5 2.75 6.5M16 16.2h3.5",
  width: "M4 12h16M7.5 8.5L4 12l3.5 3.5M16.5 8.5L20 12l-3.5 3.5",
  // Ausschneiden: Schere; Einfügen: Klemmbrett; Alles auswählen: Rahmen mit Zeilen
  cut: "M6.5 4a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6.5 15a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.6 8.2 20 18M8.6 15.8 20 6",
  paste: "M9 4.5h6v2.5H9zM15 5.5h2A1.5 1.5 0 0 1 18.5 7v12a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V7A1.5 1.5 0 0 1 7 5.5h2M9 12h6M9 16h4",
  selectAll: "M4 7V5.5A1.5 1.5 0 0 1 5.5 4H7M17 4h1.5A1.5 1.5 0 0 1 20 5.5V7M20 17v1.5a1.5 1.5 0 0 1-1.5 1.5H17M7 20H5.5A1.5 1.5 0 0 1 4 18.5V17M8 9h8M8 12h8M8 15h5",
  // Blockmenü: Umwandeln (zwei Pfeile), Farben (Tropfen), Kopieren und synchronisieren (Kreispfeile)
  turnInto: "M4 8h13M14 5l3 3-3 3M20 16H7M10 13l-3 3 3 3",
  palette: "M12 3.5c3 3.6 6 7 6 10.2a6 6 0 0 1-12 0C6 10.5 9 7.1 12 3.5z",
  sync: "M19.5 9A8 8 0 0 0 5 7.5M4.5 4v3.5H8M4.5 15A8 8 0 0 0 19 16.5M19.5 20v-3.5H16",
  // Aufgaben: Kreis mit Haken (eigener Bereich in der Leiste)
  tasks: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM8.5 12.3l2.4 2.4 4.6-4.9",
  // Leiste: „For you“ (Glühbirne) und „Notifications“ (Glocke), 11.12.2026
  bulb: "M9 17.5h6M10 20.5h4M12 3.5a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2v1.2h5.2v-1.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3.5z",
  bell: "M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0",
  bellOff: "M6 16.5V11c0-1.6.6-3 1.6-4.1M10.2 5.3A6 6 0 0 1 18 11v3.5M4.5 18.5h13M10 20.5a2 2 0 0 0 4 0M4 4l16 16",
  print: "M7 9V4h10v5M7 17H5a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 5 9h14a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 19 17h-2M7 14h10v6H7z",
  // Drive (11.12.2026): Laufwerk für die Leiste, Ordner, Bild, Laden und „kleiner“ für die PDF-Anzeige
  drive: "M6.2 5h11.6a1.5 1.5 0 0 1 1.45 1.1L21 13v4.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5V13l1.75-6.9A1.5 1.5 0 0 1 6.2 5zM3 13h18",
  driveLight: "M16.5 16h.01",
  image: "M5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-11A1.5 1.5 0 0 1 5.5 5zM4.5 16.5l4-4 4 4 2.5-2.5 4.5 4.5M15 9.5h.01",
  indent: "M4 5.5h16M11 10h9M11 14h9M4 18.5h16M4 9.5l3 2.5-3 2.5",
  outdent: "M4 5.5h16M11 10h9M11 14h9M4 18.5h16M7 9.5 4 12l3 2.5",
  keyboardDown: "M4.5 4h15A1.5 1.5 0 0 1 21 5.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 12.5v-7A1.5 1.5 0 0 1 4.5 4zM7 7.5h.01M10.3 7.5h.01M13.7 7.5h.01M17 7.5h.01M8.5 10.7h7M9 18l3 2.8 3-2.8",
  minus: "M5 12h14",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-6A1.5 1.5 0 0 1 5.5 11z",
  // Mail (Elija 11.12.2026): Umschlag, Büroklammer, Fahne, Archivkasten, Antworten/Allen antworten/Weiterleiten, Ordner, Laden
  mail: "M5.5 5.5h13A1.5 1.5 0 0 1 20 7v10a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17V7a1.5 1.5 0 0 1 1.5-1.5zM4.5 7.5 12 13l7.5-5.5",
  attach: "M19 11.5l-6.8 6.8a4.2 4.2 0 0 1-6-6L13 5.5a2.8 2.8 0 0 1 4 4l-6.8 6.8a1.4 1.4 0 0 1-2-2l6.3-6.3",
  flag: "M6 20.5V4.5M6 5h11l-2.5 4 2.5 4H6",
  archive: "M4.5 5h15a1 1 0 0 1 1 1v2.5h-17V6a1 1 0 0 1 1-1zM5 8.5V18a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V8.5M10 12.5h4",
  reply: "M10 6l-5 5 5 5M5 11h8a6 6 0 0 1 6 6v1.5",
  replyAll: "M8.5 6.5l-4.5 4.5 4.5 4.5M13.5 6.5 9 11l4.5 4.5M9 11h5.5a5.5 5.5 0 0 1 5.5 5.5v2",
  forwardMail: "M14 6l5 5-5 5M19 11h-8a6 6 0 0 0-6 6v1.5",
  folder: "M4 7.5A1.5 1.5 0 0 1 5.5 6h4l2 2.5h7A1.5 1.5 0 0 1 20 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z",
  download: "M12 4v11M8 11.5l4 4 4-4M5 19.5h14",
} as const;

export type IconName = keyof typeof P;
/** Namen aller Zeichen, zum Prüfen gespeicherter Namen (eigene Apps). */
export const ICON_NAMES: ReadonlySet<string> = new Set(Object.keys(P));

export function Icon({ name, size = 20, filled = false, cut }: { name: IconName; size?: number; filled?: boolean; cut?: IconName }) {
  return (
    <svg aria-hidden="true" data-icon={name} data-filled={filled ? "" : undefined} width={size} height={size} viewBox="0 0 24 24" style={{ flex: "none" }}>
      <path d={P[name]} fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      {cut && filled ? <path d={P[cut]} fill="none" stroke="var(--bg)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /> : null}
    </svg>
  );
}

/** Dasselbe Icon als DOM-Element – für Oberflächen außerhalb von React (Based-Kontextmenü, @based/ui/native). */
export function iconElement(name: string, size = 18): SVGSVGElement | undefined {
  const d = (P as Record<string, string>)[name];
  if (!d) return undefined;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of [["aria-hidden", "true"], ["width", String(size)], ["height", String(size)], ["viewBox", "0 0 24 24"]]) svg.setAttribute(k!, v!);
  svg.style.flex = "none";
  const path = document.createElementNS(ns, "path");
  for (const [k, v] of [["d", d], ["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "2"], ["stroke-linecap", "round"], ["stroke-linejoin", "round"]]) path.setAttribute(k!, v!);
  svg.appendChild(path);
  return svg;
}

export function DriveSourceIcon({ google }: { google: boolean }) {
  return google ? <svg aria-hidden="true" width="26" height="26" viewBox="0 0 32 32">
    <path fill="var(--drive-green)" d="M11 3h10L10 23H0z"/>
    <path fill="var(--drive-yellow)" d="M11 3h10l11 20H22z"/>
    <path fill="var(--drive-blue)" d="M5 29l5-9h20l2 3-4 6z"/>
  </svg> : <svg aria-hidden="true" width="26" height="26" viewBox="0 0 32 32" fill="var(--drive-blue)">
    <path d="M8 26a7 7 0 0 1-2-13.7 10 10 0 0 1 19.6-.4A7.1 7.1 0 0 1 25 26Z"/>
  </svg>;
}

// A small day/night landscape, drawn locally. Keeps the action legible on the left
// while text, including very long titles, can grow above the horizon.
export function DayLandscape({ hour }: { hour: number }) {
  const night = hour < 6 || hour >= 19;
  return <svg className="phone-landscape" aria-hidden="true" viewBox="0 0 360 128" preserveAspectRatio="none">
    <svg x="205" width="155" height="128" viewBox="0 0 155 128">
      {night ? <>
        <path fill="var(--block-yellow-text)" d="M86 21a19 19 0 1 0 22 26A20 20 0 0 1 86 21Z"/>
        <path fill="currentColor" opacity=".6" d="M58 33l1 4 4 1-4 1-1 4-1-4-4-1 4-1zm77-19 1 3 3 1-3 1-1 3-1-3-3-1 3-1zM62 56h2v2h-2zM68 12h2v2h-2zM120 51h2v2h-2z"/>
      </> : <>
        <circle cx="92" cy={hour < 10 || hour > 16 ? 56 : 38} r="23" fill="var(--block-orange-text)" opacity=".86"/>
        <path d="M58 14q6-2 10 4 3-6 10-6M86 7q4-1 7 3 2-4 7-4" fill="none" stroke="currentColor" strokeWidth="1.5"/>
      </>}
    </svg>
    <path fill="currentColor" opacity=".17" d="M78 128Q175 101 218 80L248 67 260 70 298 49 313 58 332 54 360 38V128Z"/>
    <path fill="currentColor" opacity=".3" d="M30 128L135 116 192 96 216 92 242 79 264 85 295 73 320 78 360 57V128Z"/>
    <path fill="currentColor" opacity=".46" d="M0 126Q117 114 161 110T255 95L294 86 323 85 360 69V128H0Z"/>
    <path fill="var(--surface-soft)" opacity=".9" d="M191 128Q282 111 242 108T284 94Q230 103 255 105T240 128Z"/>
    <path fill="currentColor" d="M243 128Q265 113 294 106T360 83V128Z"/>
    {([[282,111,15], [296,109,26], [306,106,18], [321,101,33], [334,97,47], [347,91,29], [356,91,55]] as const).map(([x,y,h]) =>
      <path key={x} transform={`translate(${x} ${y}) scale(${h / 40})`} fill="currentColor" d="M0-40l-5 16 3-1-6 12 4-2-7 12h10v5h2v-5h10l-7-12 4 2-6-12 3 1Z"/>)}
  </svg>;
}
