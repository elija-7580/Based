# Wege durch Based · Arbeitsliste vom 17.12.

Ausgangspunkt `69bfd231`, Vite-Produktionsbuild, Chromium mit frischem Testprofil, Tastatur und Touch. Größen 1280 × 820, 390 × 844 und 430 × 932. Die Bilder zeigen Stichproben. Jedes Urteil bezieht sich auf den jeweiligen Schritt. Die Beispielaufnahme nutzt ein simuliertes Mikrofon. Die Vergleichsprodukte dienen als Bedienvorbild. Keine gemessenen Werte aus einem angemeldeten Notion-Workspace.

| ID | Weg und Bild | Beobachtung | Vorbild und vermutete Ursache |
|---|---|---|---|
| O01 | [J1 · zwei Zeilen](../design/screens/owner-2026-12-17/j1-overwrite-1280-light.jpg) | ⌘N, datab, Enter, Einkauf, Enter. Fokus auf BODY. 15 Tab und Enter bis zum Eingabefeld. Kaffee, Enter, Brot, Enter lässt nur Brot stehen. Space, Esc zurück ins Raster und ⌘K Brot funktionieren. | [Notion Tabellen](https://www.notion.com/help/tables) mit neuer Zeile am Tabellenende. **1 Fokus und Eingabe**. Der Titel kennt nur den Texteditor. Das Raster hat am Ende kein nächstes Eingabeziel. |
| O02 | [J2 · Zeile](../design/screens/owner-2026-12-17/j2-peek-390-dark.jpg) | More → Search, Einkauf suchen, Enter, Titel antippen. Der Seitenstreifen bleibt sichtbar, Tags ist sichtbar. Die eigentliche Tastatur des iPhone fehlt im Test. | Notion Mobile, Suche in der Navigation. **2 Navigation**. Suchziel und verfügbare Fläche hängen von den gewählten Reitern ab. |
| O03 | [J3 · Aufnahme](../design/screens/owner-2026-12-17/j3-stop-390-dark.jpg) | ⌘N, voice, Enter startet eine Aufnahme als „Meeting notes“. Nach Stop ist „Play recording“ sichtbar. Kein Stand zur Ablage. | Notion Mobile mit direktem Einstieg für Notizen. **3 Erfassung**. Der erste Treffer für voice ist nicht eindeutig. |
| O04 | [J4 · Library](../design/screens/owner-2026-12-17/j4-l-1280-light.jpg) | Inbox, Home, Library, Tasks per G erreichbar. People steht als achter Eintrag in der Schiene. Aus dem fokussierten Aufgabenraster bleiben G A, G M und G D im Raster. Bei Fokus auf dem Panel klappt der Wechsel. | Linear, Bereichswechsel per Buchstabenfolge. **2 Navigation** und **1 Fokus**. Das Raster hat Vorrang. |
| O05 | [J5 · Tastensuche](../design/screens/owner-2026-12-17/j5-keys-390-dark.jpg) | Shift+F10 liefert Treffer. Graph ist registriert, People hat eine Leiste. Library fehlt die Leiste. Datenbank hat eine eigene, Whiteboard fehlt im Register. | Linear, kontextbezogene Tasten. **4 Hinweise**. Register und Fußleiste werden getrennt gepflegt. |
| O06 | [J6 · Chat](../design/screens/owner-2026-12-17/j6-chat-1280-light.jpg) | N, Rechnung, Enter in Tasks. Zeile mit Assignee und verknüpfter Aufgabe. Chat ohne Modell hat unten ein Eingabefeld mit „Choose a model to start“, oben einen eigenen Setup-Hinweis. | Linear, Status bei der Aufgabe. **5 Modell und Aktionen**. Eigene Einrichtungstexte pro Ansicht. |
| O07 | [J7 · Seite](../design/screens/owner-2026-12-17/j7-page-390-dark.jpg) | @Einkauf in einem Absatz findet die Seite. Im Chat ohne Modell konnte ich die gleiche Eingabe nicht abschließen. | [Notion Erwähnungen](https://www.notion.com/help/links-and-backlinks). **6 Objektverweise**. Vorschläge des Editors sind nicht automatisch in jedem Eingabefeld verfügbar. |
| O08 | [J8 · Morgen](../design/screens/owner-2026-12-17/j8-home-1280-light.jpg) | J wählt Rechnung, die Vorschau bietet Mark done und Open. Die übrigen Ziele unter Recent und am rechten Rand gehören nicht zur selben Liste. | Linear Inbox, gleiche Tasten für Zeilen. **1 Fokus**. Unterschiedliche Listen und Schaltflächen. |
| O09 | [J9 · Sync](../design/screens/owner-2026-12-17/j9-sync-390-dark.jpg) | ⌘, → Suche nach sync → Enter → Esc zurück zu Home. Im lokalen Browser zeigt die Seite leere Felder für URL und Token. In diesem ersten Durchgang kein Beitritt. | Notion, eigener Einstellungsbereich. **7 Gerätekopplung**. Unterschiedliche Voraussetzungen im Browser und in der Desktop-Hülle. |

## Abgleich mit den Audits vom 14.12.

Auf `codex/ui-usage` heißt der identische Bericht A01–A21. Die Folgeprüfungen verwenden F und G. Für A01–06 liegt 6d26bc83 auf main, für A07/08/11/12 fea4d84b, für A09/10/13–16 d94aa0d0, für A17/18 90b96804, für A20/21 edebd63c. Das ist ein Quellabgleich. A11, A20 und A21 zusätzlich im Browser nachvollzogen. A19 getrennt mit Task 1 klären. F24 und G14 bleiben Prüfhinweise. Keine alte Meldung ohne aktuellen Nachweis als neuen Fehler gezählt.

## Prüfinstrumente

Vercel web-design-guidelines und composition-patterns, bencium-controlled-ux-designer, AccessLint accessibility-inspect und accessibility-scan. Alle fünf unter dem gewünschten Namen. Echte Tasteneingaben, Fokusziel, Geometrie, Bilder und AccessLint Core 0.21.0 im laufenden Dokument. Kein vollständiger WCAG-Nachweis. Im leeren Desktop-Raster meldet der seitenweite Scan 23 Treffer einschließlich der nicht benannten Sync-Kurzinfo und ARIA-Attributen. Die Prüfung mit VoiceOver bleibt am Gerät.

## Weitere Beobachtung zu J1

O10 · [Spalten, Gruppierung, Ansichten und Zeilenseite](../design/screens/owner-2026-12-17/j1-columns.jpg). Chromium 1280 hell, nur Tastatur. Nach Esc aus der Zellenauswahl fünfmal Tab bis Add property. Im Menü ab Text ließ sich mit R keine Relation anspringen. 13 Tab bis Relation, 14 bis Rollup. Nach dem Einrichten vom Plus siebenmal ⇧Tab zurück ins Raster. Sortieren ab Name mit Enter, Tab, Enter. Filterbedingung ab Name mit Enter, dreimal Tab, Enter und achtmal ⇧Tab zum Filter. Gruppiervorgang ab Tags mit Enter, sechsmal Tab, Enter. Ab Add view insgesamt 29 Tasten für Board, List, Gallery, Calendar und Timeline, sieben zurück zur Tabelle. Von dort 14 Tab, Space, dreimal ⇧Tab, Enter bis zur Zeilenseite. Diese Schritte blieben unverändert. Notion bündelt die Auswahl unter [Properties](https://www.notion.com/help/database-properties). **1 Fokus und Eingabe** und **4 Hinweise**. Ohne Textsuche steigt die Arbeit mit der Länge des Typmenüs.

O11 · [Gruppierte Tabelle und Zeilenseite am Telefon](../design/screens/owner-2026-12-17/j1-wide-phones.jpg). Bei 390 und 430 stehen Name und ein Teil von Tags im Bild. Die Gruppe „No Tags“ liegt rechts außerhalb des sichtbaren Ausschnitts. Ein leer wirkender Streifen ist die Folge. **2 Navigation**. Wie in Notions kompakten Datenbankansichten sollte der Gruppenname beim horizontalen Scrollen sichtbar bleiben. Kein Eingriff in die Gruppierung im PR zur Erfassung.

O12 · J2, [Zeilenseite](../design/screens/owner-2026-12-17/j2-props-390-light.jpg) und [Rückkehr](../design/screens/owner-2026-12-17/j2-return-430-dark.jpg). Im direkten Treffer „Row 17“ fehlt am Seitenkopf der Bearbeitungszugang für Tags, den „Row 18“ über die Tabelle anbietet. Home verliert die Scrollposition beim Zurückgehen. Jeweils bei 390 und 430 in Hell und Dunkel von 62 auf 0. **2 Navigation** und **1 Fokus und Eingabe**. Vorbilder sind die vollständige Zeilenseite von Notion und das Weiterarbeiten in der Liste bei Linear.

## Strukturabgleich J4

Geprüfter Quellstand `ce94d40b` vor der Änderung. Die Zuordnung stammt aus `shell/sidebarNav.ts`, `shell/router.ts`, `shell/AreaTopbar.tsx`, `components/Sidebar.tsx`, `components/LibraryTabs.tsx` und `App.tsx`. A01–A21 siehe Abgleich oben. Die [zweite Prüfung](2026-12-14-ui-review-2.md) führt F01, F03, F04–F06 und F14 bereits als funktionierend. Kein neuer Fehler zu diesen IDs behauptet. Die Zeilen hier beschreiben die Struktur. Sie belegen für sich keine vollständige Bedienprüfung.

| Ziel | Am Hauptstand erreichbar | Abweichung oder Grenze | Im Entwurf zu O04 |
|---|---|---|---|
| Inbox | G I und weiterhin G N. For you über G F. | Der Wechsel zwischen Benachrichtigungen und Vorschlägen existiert. Freigaben und Vorschläge haben unterschiedliche Details. | Bei ausgeschalteter KI keinen leeren Wechsel zu For you anbieten. |
| Home | G H, bei gewählter Startseite über diese. Chat G C. | Der Befehl Dashboard öffnet absichtlich die Übersicht auch bei eigener Startseite. | Bei ausgeschalteter KI keinen Sprung zum Chat auslösen. |
| Library | G L. Seiten und Datenbankzeilen über die Seite, Dateien über Drive und G V, Graph über den Reiter. | People lag direkt in der Schiene. Kontakte und Firmen haben eigene URLs. Seitenvorschau und ganze Zeilenseite zeigen unterschiedliche Felder, O12. | Zugang zu People über die Library, bestehende Wahl und G U erhalten, neuer Pfad. G G zum Graph. |
| Tasks | G T und ⌘K → All tasks. | Trackerzeile und Request verwenden unterschiedliche Kennungen. Die Rastertasten blockierten die Navigation selbst nach Abwahl. | Nach Esc und ohne aktive Zelle die Bereichstasten zulassen. Eingaben behalten Vorrang. G T auch bei ausgeschalteter KI anzeigen. |
| Agents | G A, dazu Projekt, Agent, Plan, Lauf und Details. | Projekt- und Laufdetail sind eigenständige Routen. Coding hat einen eigenen Kopf. | G K zum Coding-Bereich wie über ⌘K. Direkte und untergeordnete Markierung schließen einander aus. |
| Mail | G M und Thread. | Der Nachrichteneingang im Mailkonto bleibt eine eigene Liste. Keine reale Post in der Cloud. | Keine Änderung an Threads. |
| Calendar | G D und G P für Calls. | Der Bildschirm für Besprechungen zeigt im normalen Build Calls mit dem Filter Meetings. Die Beta hat hier den älteren Reiter in der Library. | G E zum gleichen Ziel. Markierung und Pfad beachten den verfügbaren Einstieg. |
| Werkzeuge | Suche über ⌘K bzw. /, Papierkorb G X, Einstellungen G Komma, Verbindungen G O. | Mehrere Einträge lassen sich in Settings oder mit dem Kontextmenü einblenden. Eine bewusst ausgeblendete Position ist bei einem Sprung weiterhin ausgeblendet. | Änderungen am Standard lassen die Werkzeuge an ihrem Platz. |

[Schiene mit Namen](../design/screens/owner-2026-12-17/j4-nav-900-light.jpg) · [Folgetasten](../design/screens/owner-2026-12-17/j4-where-900-dark.jpg) · [Pfad im Kopf](../design/screens/owner-2026-12-17/j4-people-1280-light.jpg).

O13 · J4, [Tastenziele nach G](../design/screens/owner-2026-12-17/j4-where-900-dark.jpg). Vom Fokus im leeren Aufgabenraster zu Calendar. Am Hauptstand zuerst den Fokus aus dem Raster bewegen. Im Entwurf G D. Mit aktiver Zelle zuerst Esc. Eine G-Taste im Textfeld bleibt Text. Vorbild Linear. Ursache 1 und 2 wie O04.

O14 · J5, [Datenbank bei 900 × 600](../design/screens/owner-2026-12-17/j5-dbkeys-900-light.jpg). Oberkante des Hinweises bei 601,19. Die Mindesthöhe der Tabelle und der gesonderte Fuß addieren sich. Superhuman reserviert Platz für die Befehle am unteren Rand. [Library](../design/screens/owner-2026-12-17/j5-library-900-light.jpg) benötigt vom Titel bei fünf Einträgen in allen zehn Vorher-Bildern sechs Tab bis zum ersten Namen. Linear und Superhuman bewegen die Auswahl mit J und K. **4 Hinweise** und **1 Fokus und Eingabe**.

O15 · J5. [Zwei Arbeitsflächen](../design/screens/owner-2026-12-17/j5-split-900-light.jpg) im Entwurf, [Vergleich der Aufteilungen und Graph](../design/screens/owner-2026-12-17/j5-positions.jpg). In Chromium endet die Tabelle bei 900 × 600 drei Punkte unter dem Fuß. Die feste Mindesthöhe konkurriert mit der mehrzeiligen Werkzeugleiste. In der leeren Personensuche führt Esc zum Dokument statt zum Ausgangspunkt. Linear behält den Fokus in der aktiven Liste. **1 Fokus und Eingabe** und **4 Hinweise**.

## Weitere Befunde aus den Einzelprüfungen

O16 · J6, [Eingabe ohne eingerichtetes Modell](../design/screens/owner-2026-12-17/j6-modelchat-900-light.jpg). Der Versand und das lokale Schreiben werden durch dieselbe Sperre verhindert. Im Versuch lässt sich ein Text vor der Konfiguration schreiben. Superhuman bewahrt den lokalen Entwurf. Ursache 5.

O17 · J7, [Kommentar](../design/screens/owner-2026-12-17/j7-comment-900-light.jpg). Im Hauptstand keine Auswahl von Zielen im Kommentar, im Entwurf im Kontext der Zeilenvorschau zu dunkle Beschriftung der Einfügetaste. Die Vorschau ändert die Textfarbe des eingebetteten Dialogs. Den genauen Ursprung der Farbe noch isolieren. Vorbild Linear, Erwähnung direkt im Text. Ursache 6.

O18 · J8, [zuletzt geöffnete Seiten](../design/screens/owner-2026-12-17/j8-recent-390-light.jpg). Mit langen Titeln kann die zweite oder vierte fokussierte Schaltfläche außerhalb der sichtbaren Zeile bleiben. Vorbild Notion, direktes Öffnen der letzten Seite. Ursache 1.

O19 · J9, [Einladung am Telefon](../design/screens/owner-2026-12-17/j9-scan-390-light.jpg). Suche nach „Add a device“, einmal Enter und im Entwurf läuft bereits die Uhr des Tickets. Eine Einstellung direkt zu finden wie in Linear soll den Knopf erreichbar machen und die Entscheidung über das Erstellen beim Benutzer lassen. Ursachen 1 und 7.

## Nächste Prüfung je Weg

Alle neun Wege sind offen. Nach jeweils drei fehlgeschlagenen Prüfungen blieb der Entwurf außerhalb von main. Die [Prüffolge](2026-12-17-astra-owner-ledger.md) enthält die einzelnen Versuche und die Rückmeldungen der unabhängigen Prüfer. Die [Archivstände](2026-12-17-owner-ready.md#nicht-geschafft) enthalten den jeweiligen letzten Versuch.

1. J1 scheiterte im Datenbankkern. Auf einem ruhigen Rechner die 100.000-Zeilen-Probe ohne geänderte Schwelle wiederholen und erst bei stabiler Laufzeit den gesamten Weg mit Relation und Rollup prüfen.
2. J2 verlor die Position. In WebKit die Rückkehr zu Home nach Eintreffen der Aufgaben messen und die erste eigene Scrollbewegung des Benutzers schützen.
3. J3 scheiterte im Datenbankkern und beim Start in WebKit. Den letzten Sprachentwurf mit der Bestätigung aus #242 und Verlieren der Schreibberechtigung erneut prüfen.
4. J4 verfehlte die Budgets für Abfrage und Löschen. Mit dem vollständigen Kernlauf auch den Beta-Reiter Meetings und die eindeutige Markierung jedes Unterziels prüfen.
5. J5 verlor den Fokus und überdeckte die Tabelle. Nach Esc auf der leeren Personenliste das Fokusziel und im geteilten Fenster beide Kanten messen.
6. J6 verfehlte die Löschzeit. Beim Wechsel des Reiters während des Speicherns einen zweiten Versand ausschließen. Danach die vier Auftragsquellen jeweils bis zum Ergebnis prüfen.
7. J7 verfehlte den Mindestkontrast. Textfarbe des aktiven Knopfs in der Aufgabenvorschau prüfen, danach alle sieben Zieltypen samt Rückverweis und Neustart.
8. J8 schnitt fokussierte Ziele ab. Im gemeinsamen Aktionsstreifen beide Ränder bei Tab und Umschalt+Tab messen, danach Enter im hellen WebKit-Kalender prüfen.
9. J9 erzeugte beim Suchen ein Ticket. Vor jeder ausdrücklichen Freigabe null Einladungen prüfen und nach Abbruch die exakte Ausgangsposition kontrollieren.
