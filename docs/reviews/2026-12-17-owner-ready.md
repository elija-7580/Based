# Based am 17. Dezember · Prüfung für den Alltag

**0 von 9 Wegen freigegeben.** Alle neun Produkt-PRs sind nach je drei fehlgeschlagenen Prüfungen ohne Merge geschlossen. Ein Update von `main` bringt dir keine der hier gezeigten UI-Änderungen. Nur der Bericht, die Belege und die Übergabe sind im Abschluss-PR.

**Das Wichtigste für morgen**

- Bei einer neuen Datenbank nach Enter kontrollieren, ob wirklich eine neue Zeile aktiv ist. Auf dem Ausgangsstand ersetzte „Brot“ den Eintrag „Kaffee“. Vor dem nächsten Namen über „New“ eine eigene Zeile anlegen.
- Am Telefon die Datenbank über „More“ und „Search“ öffnen und die Zeile in der Tabelle antippen. Beim direkten Suchtreffer fehlten die Felder.
- Für eine Sprachnotiz den vorhandenen Befehl „Record a voice note“ verwenden. Die Aufnahme unter „Meeting notes“ abspielen und prüfen. Für die automatische Ablage von Ton braucht #242 ein fertiges Transkript und einen passenden Eingang. Das bloße Speichern einer Besprechung legt die Idee noch nicht ab.

[Arbeitsliste und Ausgangsbilder](2026-12-17-owner-journeys.md) · [Prüfprotokoll](2026-12-17-astra-owner-ledger.md)

[Übergabe an Aufgabe 1](2026-12-17-astra-owner-handover.md) · [Update vom Mac](#stand-für-das-update-vom-mac) · [Offene Punkte](#nicht-geschafft)

Die Tabelle vergleicht den jeweiligen Ausgangsstand mit dem Entwurf. **Die Geräteprüfungen sind Abnahmeschritte für einen künftigen Build mit den genannten Funktionen.** Die neue Tastenkombination für Sprache und der Menüpunkt „Add a device“ sind auf `main` nicht verfügbar. Die Bilder zeigen lokale Testdaten. Ein Klick öffnet das Bildpaar.

| Weg | Stand und Nachweis | nur am echten Gerät prüfbar | PR | Vorher und nachher |
|---|---|---|---|---|
| J1 Datenbanken | **offen**. Eingabe im Testbuild mit database-entry.spec.ts. Drei rote lokale Schnellprüfungen im unveränderten Datenbankkern. | Am Mac mit ⌘N eine Datenbank anlegen, Enter nach dem Namen, zwei Umlaute und zwanzig Zeilen eingeben. Am iPhone nach der Synchronisierung Zeile 20 suchen. Die Bildschirmtastatur darf die Eingabe nicht verdecken. | [#232](https://github.com/elija-7580/Based/pull/232) | [<img src="../design/screens/owner-2026-12-17/j1-series-1280-light.jpg" width="190" alt="Desktop im Vergleich">](../design/screens/owner-2026-12-17/j1-series-1280-light.jpg) |
| J2 Nachschlagen | **offen**. Aus Suche und Tabelle in Chromium geprüft. In WebKit geht die Position beim Rücksprung verloren. | Auf dem iPhone mit aktivierter Systemtastatur über die Suche eine Zeile ändern, Aufgabe abhaken, zurückwischen und Position sowie Abstand zum Home-Indikator prüfen. | [#235](https://github.com/elija-7580/Based/pull/235) | [<img src="../design/screens/owner-2026-12-17/j2-rail-390-dark.jpg" width="190" alt="Leiste im Vergleich">](../design/screens/owner-2026-12-17/j2-rail-390-dark.jpg) |
| J3 Sprache | **offen**. 19/20 in voice.spec.ts. WebKit kam bei 1728 hell nicht bis zum Start. Zwei Pflichtläufe scheiterten im Datenbankkern. | Am Mac bei geladener App aus Mail mit ⌘⌥⇧M starten und erneut stoppen. Genau eine Aufnahme, kein Systemton. Auf dem iPhone Mikrofon freigeben, im Flugmodus aufnehmen und abspielen, App beenden, wieder öffnen und erneut abspielen. Ohne Transkript muss die Aufnahme warten. Mit fertigem Transkript, aktivierter Ablage aus #242 und passender App nach Wiederverbindung die verlinkte Zielseite prüfen. | [#238](https://github.com/elija-7580/Based/pull/238) | [<img src="../design/screens/owner-2026-12-17/j3-speak-390-dark.jpg" width="190" alt="Aufnahme im Vergleich">](../design/screens/owner-2026-12-17/j3-speak-390-dark.jpg) |
| J4 Struktur | **offen**. 56 Unit-Tests und 18 gezielte Browserfälle bestanden. Schnellprüfung und Bereichsprüfung am CPU-Budget gescheitert. | Im Mac-Fenster alle sieben Bereiche aus dem nativen Menü bzw. über die jeweiligen Tasten öffnen, auch mit zweitem Fenster und dem bisherigen Navigationsprofil. Auf dem iPhone More → Contacts öffnen und zur ursprünglichen Liste zurückwischen. | [#239](https://github.com/elija-7580/Based/pull/239) | [<img src="../design/screens/owner-2026-12-17/j4-nav-900-light.jpg" width="190" alt="Schiene im Vergleich">](../design/screens/owner-2026-12-17/j4-nav-900-light.jpg) |
| J5 Tastatur | **offen**. area-keys.spec.ts 14/14 und acht bestehende Fälle in beiden Browsern grün. Fokusverlust und Überdeckung im erweiterten Durchgang. | Am Mac mit Vollzugriff per Tastatur und VoiceOver die Zuordnung im App-Menü, Fensterwechsel und den Fokus nach Esc in einem Dialog prüfen. | [#241](https://github.com/elija-7580/Based/pull/241) | [<img src="../design/screens/owner-2026-12-17/j5-dbkeys-900-dark.jpg" width="190" alt="Tasten im Vergleich">](../design/screens/owner-2026-12-17/j5-dbkeys-900-dark.jpg) |
| J6 Agenten | **offen**. 30/30 im gezielten Endlauf für Entwürfe. Schnellprüfung im Core rot, Zuweisung aus vier Quellen fehlt. | Mit deinem Server und Abo aus einer echten Mail eine Aufgabe zuweisen. Freigabe, laufenden Auftrag, Rückkehr zur Mail und Ergebnis im Lauf prüfen. | [#243](https://github.com/elija-7580/Based/pull/243) | [<img src="../design/screens/owner-2026-12-17/j6-modelchat-900-light.jpg" width="190" alt="Chat im Vergleich">](../design/screens/owner-2026-12-17/j6-modelchat-900-light.jpg) |
| J7 Verweise | **offen**. 30/32 im erweiterten Lauf. Aktive Taste im Dialog verfehlt AA. Rückverweise aus Chat, Kommentar und Mail fehlen. | Eine echte Mail und eine Datei aus dem Mac-Workspace erwähnen, den Link nach Sync auf dem iPhone öffnen und den Rückverweis auf dem Mac prüfen. | [#246](https://github.com/elija-7580/Based/pull/246) | [<img src="../design/screens/owner-2026-12-17/j7-commentlink-430-dark.jpg" width="190" alt="Kommentar im Vergleich">](../design/screens/owner-2026-12-17/j7-commentlink-430-dark.jpg) |
| J8 Home | **offen**. 49/50 vor dem letzten Umbau. Zeitlimit in WebKit und abgeschnittene Fokusziele bei langen Namen. | Nach einer Nacht mit dem echten Server Home öffnen. Fällige Aufgaben, Post und Agentenergebnisse mit dem Eingang vergleichen und per Enter öffnen. | [#247](https://github.com/elija-7580/Based/pull/247) | [<img src="../design/screens/owner-2026-12-17/j8-answer-390-light.jpg" width="190" alt="Antwort im Vergleich">](../design/screens/owner-2026-12-17/j8-answer-390-light.jpg) |
| J9 Geräte | **offen**. 5/6 in tailnet.spec.ts. Vier Beitritte bestanden. In WebKit fehlt das Menüziel, auf dem Telefon startet die Einladung zu früh. | Am Mac „Add a device“ wählen, den QR-Code mit der iPhone-Kamera scannen, die sechs am iPhone angezeigten Ziffern innerhalb von 120 Sekunden am Mac eingeben und freigeben. Nach Neustart je eine Testseite in beide Richtungen synchronisieren. | [#248](https://github.com/elija-7580/Based/pull/248) | [<img src="../design/screens/owner-2026-12-17/j9-device-900-dark.jpg" width="190" alt="Kopplung im Vergleich">](../design/screens/owner-2026-12-17/j9-device-900-dark.jpg) |

## Systemursachen

Die Ursachen aus der [Arbeitsliste](2026-12-17-owner-journeys.md) betreffen mehrere Wege zugleich. Die folgenden Abschnitte zeigen, welche Stellen der jeweilige Entwurf ändert. Unter „Nicht geschafft“ ist je Weg der letzte archivierte Stand verlinkt. Manche Archive enthalten zusätzliche Prüfungen und Protokolle nach dem Schließen des PRs. Die Entwürfe entstanden getrennt. Ein gemeinsamer Build aller Entwürfe wurde nie geprüft.

- **Fokus und Texteingabe** betreffen Tabellenende, Bereichswechsel, Suche, Rückkehr und die ersten Zeichen auf Home.
- **Navigation** betrifft die Leiste am Telefon, die Schiene, die Library und den Pfad zum Objekt.
- **Erfassung** betrifft Mikrofon, Aufnahme, Original, Wiedergabe und Ablagebeleg.
- **Tastenhinweise** betreffen Register, Hilfe und den Platz für die Leiste unter der Tabelle.
- **Modell und Aktionen** betreffen Entwürfe, Einrichtung, Zuweisungen und die Vorschau vorhandener Antworten.
- **Objektverweise** benötigen dieselbe Auswahl und eine gespeicherte Gegenrichtung.
- **Gerätekopplung** benötigt ein direkt erreichbares Ziel und einen getrennten Schritt für die Freigabe.

Geprüft wurden Produktionsbuilds der Web-App in Chromium und WebKit, mit Tastatur und emuliertem Touch. Die Bildserien verwenden 900 × 600, 1280 × 820, 1728 × 1000 sowie 390 × 844 und 430 × 932, hell und dunkel. Wo eine Serie unvollständig ist, steht die Grenze beim jeweiligen Weg. Lokaler Server, Skriptmodell und Testpostfach ersetzen die echten Dienste. Die genannten Testzahlen stammen aus einzelnen Durchgängen und überschneiden sich.

Die vorhandenen Farben, die Wahl zwischen Systemschrift und Based und die bestehenden Boards bleiben erhalten. Die Beispiele im Design-Kit, die Änderungen an den gemeinsamen Elementen und die zugehörigen Designregeln liegen auf den jeweiligen Produktbranches.

### J1 · Titel und Tabellenende

Nach dem Datenbanktitel landete der Fokus im Dokument. Nach dem letzten Zellennamen blieb die Zelle aktiv. Wer „Kaffee“, Enter, „Brot“, Enter tippte, behielt nur „Brot“. Vorbild für die Eingabe direkt am Tabellenende ist [Notions Tabelle](https://www.notion.com/help/tables).

Im Testbuild kostet der Einstieg ab dem fertig getippten Titel in Chromium bei 1280 × 820 **eine statt 17 Tasten**, jeweils null Klicks. Zuvor waren es Enter, 15 Tab und Enter. Für 20 Namen kommen 20 Enter hinzu, Esc kehrt ins Raster zurück. Der alte Ablauf endete schon nach zwei Namen mit einer Überschreibung. Eine Schrittzahl für 20 korrekt erfasste Namen auf diesem alten Weg gibt es deshalb nicht. Die [Arbeitsliste unter O10](2026-12-17-owner-journeys.md#weitere-beobachtung-zu-j1) enthält die Zählungen für Spaltenmenü, Sortieren, Filtern, Gruppieren, Ansichten und Zeilenseite. Für das Setzen der konkreten Relation, das Ablesen des Rollups, das Neuladen und die Suche über ⌘K fehlen vollständige Vergleichszahlen. Die Notion-Dokumentation dient als Referenz. Eine eigene Vergleichsmessung in einem angemeldeten Notion-Arbeitsbereich fehlt.

![Titel der leeren Datenbank und Eingabefokus](../design/screens/owner-2026-12-17/j1-start-900-light.jpg)
![Zwei Namen mit Enter auf dem Telefon](../design/screens/owner-2026-12-17/j1-series-390-dark.jpg)
![Gemeinsame Zeileneingabe im Design-Kit](../design/screens/owner-2026-12-17/j1-kit-1280-dark.jpg)

Nach der zwanzigsten Eingabe bleibt das Feld über der festen Berechnungszeile. [390 dunkel](../design/screens/owner-2026-12-17/j1-end-390-dark.jpg) · [430 hell](../design/screens/owner-2026-12-17/j1-end-430-light.jpg) · [weitere Größen und Zustände](../design/screens/owner-2026-12-17/).

### J2 · Unterwegs nachschlagen

Im Telefonmenü hing die Suche davon ab, ob Tasks angezeigt wurde. Beim Öffnen brauchte man zuerst „More“. Vorbild für den direkten Einstieg ist [Notion auf dem Telefon](https://www.notion.com/help/notion-for-mobile). Home, Inbox, Tasks, Datenbanken, Kontakte und Einstellungen verwenden dieselbe Leiste. Das Suchfenster hatte unter den Ergebnissen unbedienbare Hinweise ohne Tasten. Das Schließen sitzt am Telefon direkt am Eingabefeld. Am Desktop bleiben die Tastenkürzel.

Bei sichtbarem Tasks-Reiter ab Home, ohne die sechs Zeichen des jeweiligen Suchtexts mitzuzählen, ergab der Vergleich folgende Wege.

- Suche öffnen von zwei auf einen Tipp.
- „Big 20“ oder „Row 17“ direkt öffnen von drei auf zwei Tipps.
- Dieselbe Zeile über die Tabelle öffnen von vier auf drei Tipps, jeweils mit Scrollen.

![Leiste links vorher und rechts nachher](../design/screens/owner-2026-12-17/j2-rail-390-dark.jpg)
![Mehr und Suche oben vorher und unten nachher](../design/screens/owner-2026-12-17/j2-search-430-light.jpg)

[In fünf weiteren Ansichten](../design/screens/owner-2026-12-17/j2-app-390-light.jpg) · [Desktop mit Tastatur](../design/screens/owner-2026-12-17/j2-desktop-1280-dark.jpg)

### J2 · Im Treffer weiterarbeiten

Zuvor öffnete „Row 17“ aus der Suche eine Textseite ohne Tags. Wie in [Notion](https://www.notion.com/help/database-properties) gehören die Eigenschaften direkt unter den Titel. Die Vorschau aus der Tabelle und die ganze Zeilenseite teilen jetzt die Felder, die Bearbeitungslogik und die Prüfung auf Schreibschutz. Die ganze Zeilenseite wird auch bei direkten Links, beim Öffnen aus der Vorschau und nach Navigation über ⌘K verwendet.

Zum Öffnen der Tag-Eingabe ab Home waren über die Tabelle **fünf Tipps**, sechs Zeichen und Scrollen nötig. Im Entwurf sind es über den direkten Treffer **drei Tipps** und sechs Zeichen. Die eigentliche Eingabe bleibt gleich. Beim Rücksprung war der Anfang von Home sichtbar, obwohl die Liste vorher gescrollt war. In Chromium behält der Entwurf die Position im Verlauf. WebKit springt beim Nachladen der Aufgaben von 62 auf 51 oder 0. Das Vorbild ist die Rückkehr in die Liste bei Linear.

![Zeile ohne Felder, mit Feldern und nach Bearbeitung](../design/screens/owner-2026-12-17/j2-props-390-light.jpg)
![Zurück zum Ausgangspunkt auf Home](../design/screens/owner-2026-12-17/j2-return-430-dark.jpg)

Die Suchleiste im ersten Bildpaar entspricht dem Stand vor der Arbeit an den Zeileneigenschaften. [Ganze Zeilenseite am Desktop](../design/screens/owner-2026-12-17/j2-props-1280-dark.jpg)

### J3 · Eine Aufnahme mit einem Original

Im Ausgangsstand entstand über „Record a voice note“ eine Besprechung. Im Entwurf lösen Calls, Erstellen, das Tastenkürzel und die untere Telefonleiste dieselbe Mikrofonaufnahme aus. Der Dialog verwendet Pause und Stop aus dem Besprechungsblock. Die Aufnahme wird über dieselbe Funktion wie andere Erfassungen in den Eingang geschrieben. Ein späteres Transkript benötigt keine zweite Aufnahme. Der Ablagestand in der Notiz und im Eingang richtet sich nach dem Beleg der konkreten Aufnahme. Der spätere Serverstand aus #242 enthält dafür `captureIdea`. Beim Sprachentwurf fehlte dieses Feld auf dem Hauptstand noch.

Gezählt ab Home mit erteilter Berechtigung. In der Web-App mit Mac-Tastaturbelegung zuvor ⌘N, fünf Buchstaben und Enter, im Entwurf einmal ⌘⌥⇧M. Am Telefon zuvor zwei Tipps plus „voice“, jetzt ein Tipp. Stop und Wiedergabe bleiben je eine Aktion. Vorbild für den Direkteinstieg sind Sprachmemos und der Schnelleintrag von Things. Für den Bearbeitungsstand sind es Notion AI Meeting Notes.

![Telefonleiste mit der Aufnahme](../design/screens/owner-2026-12-17/j3-homevoice-390-light.jpg)
![Mikrofon und gemeinsamer Aufnahmeblock](../design/screens/owner-2026-12-17/j3-speak-1280-dark.jpg)
![Wiedergabe und Stand der Ablage](../design/screens/owner-2026-12-17/j3-listen-430-light.jpg)
![Eingang mit dem Stand der Aufnahme](../design/screens/owner-2026-12-17/j3-receipt-390-dark.jpg)

Der Test bei 430 hell verwarf die erste Antwort nach dem Speichern. Nach „Retry saving“ gab es in beiden Browsern einen Dateischreibvorgang, eine Seite und einen Hinweis. Getrennte Wiedergabeprobe in den bestandenen Fällen von voice.spec.ts. Vor dem Neuladen wurde die Wiedergabe gestoppt und danach erneut gestartet. Die Anzeige erreichte jeweils mindestens 0:01. Chromium verwendete das Testmikrofon. Dem Linux-WebKit fehlt MediaRecorder. Dort prüfte der Test zuerst den echten Fehler und danach mit einer WAV-Quelle den weiteren Weg. Für die Texterkennung diente ein festes Testtranskript. In der Browser-Spec erfolgte das Neuladen wieder online. Der frühe Chromium-Versuch mit Offline-Neustart betraf den ersten Build. Ein Offline-Kaltstart mit dem letzten Entwurf ist offen.

### J4 · Schiene und Bereichswechsel

Im alten Standard standen acht Bereiche. Auf 900 × 600 passten nur Symbole hinein. Der Entwurf übernimmt die sieben Hauptziele aus der Zielstruktur. Bei 900 × 600 passen alle sieben Namen. Wie in Linear gibt es persönliche Direktzugriffe. Vorhandene benutzerdefinierte Reihenfolgen mit People und der dortige Direktzugriff bleiben erhalten. Der Pfad im Kopf führt wie in Notion zurück zum Hauptbereich.

Von Home zu People braucht der neue Standard zwei Klicks über Library, vorher einen. Von Library oder mit angeheftetem Direktzugriff bleibt es bei einem Klick. G U kostet weiter zwei Tasten. Am Telefon bleiben es zwei Tipps über More und Contacts. Aus dem Aufgabenraster ohne ausgewählte Zelle reichen G und der Zielbuchstabe. Zuvor blieb der Sprung aus. Bei ausgewählter Zelle kommt zuerst Esc. Eine Texteingabe soll immer im Feld bleiben. In der Variante ohne KI entfallen die Sprünge zum ausgeblendeten Chat und zu For you. Der Entwurf hält wie Linear die angebotenen Tastenziele mit den erreichbaren Bereichen synchron. „G G“ öffnet Graph, „G E“ Meetings und „G K“ Coding.

Die Kontrastprobe an Bereichsmarkierung, People, Pfad und Folgetasten ergab für beide Schriftoptionen an allen fünf Größen mindestens 5,42 zu 1 in Hell und 6,88 zu 1 in Dunkel. Am Telefon wurden Kontaktziel und Kopf geprüft. AccessLint fand am Desktop bei Library 19 → 18 und bei People 17 → 16 Auffälligkeiten, am Telefon unverändert eine und zwei.

![Die Schiene in einem kleinen Fenster](../design/screens/owner-2026-12-17/j4-nav-900-light.jpg)
![Direktzugriff und Seitenkopf](../design/screens/owner-2026-12-17/j4-people-1280-dark.jpg)
![Ziele nach der ersten Taste](../design/screens/owner-2026-12-17/j4-where-900-dark.jpg)

### J5 · Tastenleiste und Tastaturfokus

Die Bestandsaufnahme vom 15. Dezember war bei People und Graph überholt. People hatte bereits eine Leiste und Graph fünf Einträge im Register. Bei einer Vollseitendatenbank stand die Tastenleiste bei 900 × 600 ab Höhe 601,19 außerhalb des Fensters. Im Entwurf von #241 liegt sie nach dem Umbruch von 536 bis 580. Das betrifft die Vollseiten mit Tabelle, Liste, Galerie, Board, Kalender, Timeline und Diagramm. Der jeweilige Inhalt der Hinweise bleibt erhalten. Die Telefonleiste bleibt der Touch-Bedienung vorbehalten.

Die Library verwendet den gleichen Fuß. Vorbild sind die kontextbezogenen Tasten von Superhuman und die Listen von [Linear](https://linear.app/docs/keyboard-shortcuts). Vom Titel der Library bis zum Öffnen des ersten Eintrags zuvor **sieben Tasten**, sechs Tab und Enter. Im Entwurf **zwei Tasten**, J und Enter. Bei einer langen Liste bewegt End den Fokus bis zum letzten Eintrag. X wählt aus, Umschalt+X erweitert die Auswahl. Das Whiteboard erhält wie in Figma einen Eintrag je vorhandenem Werkzeug in der Tastatursuche. Dort gab es zuvor keinen Treffer für „Whiteboard“. Der Weg zur Suche bleibt eine Tastenkombination und der Suchtext. Die Werkzeuge selbst benötigen weiterhin je einen Tastendruck.

Der geringste gemessene Kontrast für Titel und Tastenleiste in beiden Schriftarten beträgt am Desktop 5,42 zu 1. Auf den Telefonen bleibt nur der Titel sichtbar, dort mindestens 14,45 zu 1.

Im dauerhaften Browserprofil bleibt „Projects“ nach dem Neuladen erreichbar. Alt+Enter öffnet die Datenbank in der zweiten Hälfte. In der Probe zum Chat konnte A eine Änderung bestätigen und blieb im Textfeld ein Buchstabe. D lehnte die Anfrage eines Teams ab.

![Library mit Fokus und Bereichstasten](../design/screens/owner-2026-12-17/j5-library-900-light.jpg)
![Vollseitendatenbank im kleinen Fenster](../design/screens/owner-2026-12-17/j5-dbkeys-900-dark.jpg)
![Tastatursuche am Telefon](../design/screens/owner-2026-12-17/j5-sheet-390-light.jpg)
![Hilfe auf dem Whiteboard](../design/screens/owner-2026-12-17/j5-boardkeys-1280-light.jpg)
![Tastenkappen im Design-Kit](../design/screens/owner-2026-12-17/j5-kitkeys-1280-dark.jpg)


### J6 · Modellstatus und Entwürfe

Ab dem offenen Chat führt vorher wie nachher **ein Klick** auf „Set up a model“ zur Einrichtung. Vor dem Einrichten konnte man im Chat keinen Text erfassen. Für einen erhaltenen lokalen Entwurf vor der Einrichtung gab es daher keine endliche Schrittzahl. Im Entwurf genügt am Telefon **ein Tipp** ins Feld, dann der Text. Enter ohne Modell behält ihn. Bei leerer Einrichtung erreicht man die Auswahl vom Textfeld aus mit **Umschalt+Tab und Enter** oder einem Tipp. Die Zahl der Einrichtungstasten auf Home beim Warten sinkt von zwei auf eine. In Requests führt ein Klick zur Einrichtung. Bisher musste man die Einstellungen und dort „Agents & AI“ selbst suchen. Vorbild für das Schreiben vor dem Versand ist Superhuman, für den Status bei der Aufgabe Linear.

Calls, Team, Tasks, die Aufgabenkarte und die Planung auf Home, For you, Chat und Projektchat verwenden dieselbe Modellanzeige. Die gemeinsame Zeile in `@based/ui/astryx` ordnet Text und Aktion nebeneinander an, bei wenig Platz untereinander. `ModelState` verwendet die vorhandene Konfiguration und die Antwort der jeweiligen Laufzeit. Das angekündigte Modul `ai/model.ts` steht im Entwurf [#231](https://github.com/elija-7580/Based/pull/231) und war im Hauptstand nicht verfügbar. Keine neuen Farben oder Schriften.

Im ersten Durchgang mischten sich die Unterhaltungen der beiden Farben. Im zweiten bestanden 41 von 42 Browserfällen, darunter alle 20 Varianten der Eingabe in chat.spec.ts. Der vorhandene Test von Home lief in WebKit in die Zeitgrenze. Im getrennten Enddurchgang bestanden alle 30 Fälle in chat.spec.ts, chat-project.spec.ts und home.spec.ts mit unveränderter Frist. Home brauchte im WebKit-Durchgang 28,2 Sekunden. In der separaten Prüfung der Zuweisung blieb der Text in zehn von zehn Fällen beim Einrichten bestehen. Davor schloss die Einrichtung den Dialog und der Text war weg. Die Rückkehr benötigt jetzt einmal Esc oder einen Tipp.

AccessLint meldet im Einrichtungsdialog die zwei deaktivierten Aktionen „Load models“ und „Save“. Die aktiven Beschriftungen und Knöpfe der Modellanzeige erreichten mit beiden Schriften in der Stichprobe von Chat, Team und Zuweisung mindestens 5,42 zu 1 hell und 6,88 zu 1 dunkel. Zwei bestehende Meldungen über aria-description der Modellauswahl und der Berechtigungen sind jetzt auch bei der Einrichtung sichtbar.

![Allgemeiner Chat mit Entwurf, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelchat-900-light.jpg)

![Chat während der Einrichtung, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelsetup-390-dark.jpg)

![Projektchat, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelproject-1280-light.jpg)

![Projektchat während der Einrichtung, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelprojectsettings-430-light.jpg)

![Beispiel im Design-Kit, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelkit-1280-dark.jpg)

![Agenten, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelteam-900-light.jpg)

![Zuweisung im Dialog, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelassign-390-dark.jpg)

![Rückweg zur Zuweisung, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelassignsetup-390-light.jpg)

![Einrichtung aus Requests, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelrequests-430-dark.jpg)

![Planung auf Home, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelhome-1280-dark.jpg)

![Wartender Auftrag auf Home, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modeltask-390-light.jpg)

![Anruf ohne Zusammenfassung, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelcall-900-light.jpg)

![Vorschläge ohne Modell, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelforyou-430-dark.jpg)

![Nächster Lauf beim Vorschlag, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j6-modelsuggest-1280-light.jpg)

### J7 · Gemeinsame Texteingabe und Sprung zum Ziel

In Aufgabe, Kommentar und Mail war beim Schreiben kein Objektwähler verfügbar. Im Versuch verwenden sie dieselbe Auswahl wie Home, Chat und Projektchat. In Linear sind Verweise im fertigen Kommentar direkt benutzbar, in Notion wird das Objekt beim Schreiben gewählt. Deshalb bleibt der Name im Satz und öffnet das Ziel als Link. Der Editor hat weiter seine eigene Liste für Seiten, Objekte und Termine. Er greift wie der Dialog auf das Objektverzeichnis zu.

Zum Einsetzen auf dem Telefon oder mit der Tastatur im Mailtext vorher außerhalb des Entwurfs suchen, Link kopieren, zurückwechseln und einfügen. Diese vier Aktionen waren nur mit einem separat erreichbaren Ziel möglich. Im Versuch sind es im bereits offenen Mailtext zwei Aktionen plus der Suchtext. @ öffnet den Wähler, Enter oder ein Tipp setzt den Treffer ein. Die vier alten Aktionen zählen den Umweg außerhalb von Based auf der Ebene von Arbeitsschritten. Eine Tastenmessung dieses Umwegs fehlt. In der eigenen Chatnachricht und im Kommentar den Link direkt öffnen, ein Klick oder fokussiert einmal Enter. In Home bleiben es @, Suchtext und Enter.

![Mailentwurf mit @, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j7-mail-390-dark.jpg)

![Mailentwurf mit direktem Sprung, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j7-maillink-1280-light.jpg)

![Auswahl beim Kommentieren, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j7-comment-900-light.jpg)

![Kommentar mit Link, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j7-commentlink-430-dark.jpg)

![Auftrag an den Hauptagenten, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j7-request-1280-light.jpg)

![Eigene Chatnachricht, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j7-posted-1280-dark.jpg)

![Gemeinsame Auswahl in Home, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j7-home-390-light.jpg)

![Verweis im Design-Kit, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j7-kit-1280-light.jpg)

![Fokus am Verweis im Editor](../design/screens/owner-2026-12-17/j7-editor-390-light.jpg)

![Antwort auf eine Mail](../design/screens/owner-2026-12-17/j7-reply-430-dark.jpg)

![Projektchat nach dem Schreiben](../design/screens/owner-2026-12-17/j7-projectlink-1280-light.jpg)

### J8 · Ergebnis wiederfinden und sofort schreiben

Die Vorschau löste nur Seiten und Läufe auf. Bei der Frage nach der Hauptstadt Portugals blieb nach dem Schließen „Answered“ übrig. In der Prüfung kehrt die Antwort wie in einer Linear-Vorschau mit denselben Aktionen zum Speichern und Weiterarbeiten zurück. Aus der Liste mit einer fertigen Antwort zuerst Ende, dann Enter. Vorher dieselben zwei Tasten ohne nutzbares Ergebnis. Esc führt zur Liste. Für einen neuen Auftrag bleibt es bei I und Text wie in Superhuman. Im Ausgangsversuch fehlten dabei bis zu fünf Zeichen.

Kürzlich besuchte Seiten standen auf breiten Flächen bereit und verschwanden bei wenig Platz. Im Versuch führt eine gemeinsame Aktionszeile wie in Notion zu den letzten vier Seiten. Aus der Liste bei 900 und 390 vier bis sieben Tab statt keiner erreichbaren Zeile. Bei 1280 bleiben es fünf bis acht Tab. [Lange Titel auf 390](../design/screens/owner-2026-12-17/j8-recent-390-light.jpg) zeigen den abgeschnittenen Fokus. Vom fokussierten Namen reicht Enter. Bei vollständig sichtbarem Ziel ist auf dem Telefon ein Tipp vorgesehen. Den langen zweiten und vierten Namen erreichte die Treffermessung auf 390 und 430 nicht zuverlässig. Zum Öffnen einer ausstehenden Mailprüfung reicht weiterhin Enter am Namen. Der Test arbeitet mit einer Mail-Attrappe. Wie bei der Objektvorschau in Linear soll Enter beim Termin zur betreffenden Notiz führen. In der schreibgeschützten Vorschau fehlen die Schreibaktionen bewusst. Bei einer Meldung ohne verknüpftes Ziel soll die Vorschau selbst den Fokus aufnehmen und den fehlenden Link erklären. Für diese letzte Änderung fehlt der vollständige Durchgang.

![Tagesliste und zuletzt geöffnete Seite, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j8-agenda-900-dark.jpg)

![Schnelle Eingabe, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j8-ask-390-dark.jpg)

![Ergebnis und Aktionen, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j8-answer-1280-light.jpg)

![Rückkehr zur Liste, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j8-return-430-light.jpg)

![Leere Liste mit Mailhinweis, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j8-empty-1280-light.jpg)

![Hinweis nach einem Wochenende, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j8-limit-390-light.jpg)

![Aktionszeile im Design-Kit, links vorher und rechts nachher](../design/screens/owner-2026-12-17/j8-kit-900-light.jpg)

Das Eingabefeld reagiert am Telefon auf den kleineren sichtbaren Bereich beim Schreiben. Diese Regel benutzen [Chat](../design/screens/owner-2026-12-17/j8-chat-390-light.jpg), [Projektchat](../design/screens/owner-2026-12-17/j8-projectchat-430-dark.jpg), [Projektdetail](../design/screens/owner-2026-12-17/j8-project-390-light.jpg) und Home. Nach Esc aus der Ergebnisvorschau geht der Fokus zur Liste. In der [Mailprüfung](../design/screens/owner-2026-12-17/j8-review-390-light.jpg) bleiben die beiden Blättertasten bei nur einem Vorschlag gesperrt.

### J9 · Von den Einstellungen zum Gerät

Die Einstellungen haben auf dem Hauptstand bereits eine eigene Fläche und Suche. Die Schaltfläche „Pair…“ lag im Test mit laufendem Lokalserver bei 1280 × 820 erst ab Höhe 1216, bei 390 × 844 ab 1813. Wie bei Notion öffnet der Name des Arbeitsbereichs im Entwurf ein Menü. Wie in Linear führt die Einstellungssuche direkt zum betreffenden Abschnitt. Die vorhandene Freigabe bleibt beim Besitzer des Hauptgeräts.

Aus der Library auf dem Desktop bisher ⌘Komma, „sync“, Enter, scrollen und „Pair…“. Das sind drei Aktionen plus vier Buchstaben und Scrollen. Im Entwurf drei Klicks bis zum QR-Code über den Arbeitsbereich, „Add a device“ und „Pair…“. Ab dem fokussierten Menüknopf in der Tastaturprobe Enter, Home, Enter und Enter. Nach dem Öffnen der Einladung sind auf dem empfangenden Telefon vorher und nachher null Zeichen nötig. Die sechs Ziffern gibt man am Hauptgerät ein.

![Name des Arbeitsbereichs als Menü](../design/screens/owner-2026-12-17/j9-menu-1280-light.jpg)
![Suche nach Add a device](../design/screens/owner-2026-12-17/j9-search-900-dark.jpg)
![Fokus auf Pair im sichtbaren Bereich](../design/screens/owner-2026-12-17/j9-device-1280-light.jpg)
![QR-Ansicht mit abgedeckten Daten](../design/screens/owner-2026-12-17/j9-scan-900-dark.jpg)
![Fehler auf 390 nach einem Enter im Suchfeld](../design/screens/owner-2026-12-17/j9-scan-390-light.jpg)

Im Vorversuch wurde der QR-Code in Chromium aus dem Bild ausgelesen. Die neuen Browsertests erzeugten pro Durchgang eine frische Einladung und öffneten deren Einmal-Link in einem eigenen Telefonprofil. In vier von vier Fällen erschien die vom Telefon angelegte Testseite auf dem Hauptgerät. [Kurzcode am Empfänger, abgedeckt](../design/screens/owner-2026-12-17/j9-verify-390-light.jpg). Auf 390 und 430 zeigt die rechte Hälfte des Bildpaars den Fehler nach Enter. Dort gelang kein Vorher-Nachher-Paar mit Fokus vor dem Erstellen der Einladung.

## Entscheidungen, die du umkehren kannst

Diese Entscheidungen sind Vorschläge aus den archivierten Entwürfen. Dein installierter Stand bleibt unverändert.

- Text in Requests bleibt bis zum Versand in diesem Tab. Im Chat löst die Wahl eines Modells keinen automatischen Versand aus.
- Enter startet die Eingabe in einer neuen leeren Vollseitentabelle. Tab und Klick übernehmen den Entwurf, Esc verwirft ihn. Die alte Aktion „New“ bleibt außerhalb der Eingabe erhalten.
- Erfassung am Tabellenende gilt nur bei eindeutiger Einfügeposition. Eingebettete, gefilterte, gruppierte, sortierte und gesperrte Ansichten und Aufgaben behalten ihr Verhalten.
- Das Feld übernimmt Farben und Schriftwahl der vorhandenen Eingaben. Auf schmalen Flächen weichen die Hinweise der Eingabebreite.
- Die mobile Suche steht direkt vor „More“. Auf besonders schmalen Geräten bleibt „Erstellen“ mindestens 44 × 44 groß.
- ⌘⌥⇧M dient zum Starten und Stoppen einer Sprachnotiz bei geladener Mac-App. Während des Starts und beim Neuladen wird kein Mikrofonbefehl für später aufgehoben.
- Eine bestätigte Dateikopie bleibt getrennt von der inhaltlichen Ablage. Solange das Serverziel fehlt, bleibt „Waiting for filing“ stehen.
- People steht im Entwurf unter Library. Mit „Show in sidebar“ lässt sich der Direktzugriff wieder anheften. Die vorhandenen Telefonbezeichnungen bleiben.
- Meetings bleibt bei Calendar, solange Calls verfügbar ist. Im Beta-Build liegt der vorhandene Reiter bei Library.
- In der Library behält Enter den Klick auf den Seitennamen, X die getrennte Auswahl. Das Telefon zeigt bei reiner Touch-Bedienung keine Tastenleiste.
- Bei Mail bleibt die interne Linkadresse im Klartext des Entwurfs sichtbar. Welcher Text tatsächlich versendet wird, ist unbestätigt. Die Vorschau verlinkt ausschließlich in Based. Eine Erwähnung erteilt niemandem Zugriff.
- „Since last visit“ bezieht sich auf den letzten sichtbaren Aufruf von Home auf diesem Gerät. Erfasst ist nur das vom Speicher gelieferte Fenster von höchstens zehn Ergebnissen aus den letzten 24 Stunden. Die Oberfläche speichert dazu einen Zeitpunkt.
- Das Arbeitsbereichsmenü bietet die Kopplung direkt an. Die vollständigen Einstellungen bleiben daneben erreichbar. Die Suche soll zur gleichen Stelle führen.

## Braucht dich

- Vor dem Umzug aus Notion sollten zwanzig Namen nach dem Neuladen und dem Abgleich auf dem iPhone vollständig erhalten sein.
- Keine neuen Umgebungsvariablen, Migrationen oder einmaligen Schritte für Server und Mac aus diesen UI-Änderungen.
- Beim Wechsel von einem alten TestFlight-Build zuerst lokale Inhalte sichern und den Abgleich prüfen. [Der bestehende Wechsel des Speicherorts](../mobile.md#wechsel-vom-alten-testflight-build) kann eine neue Kopplung erfordern.
- Die Cloud hat keinen Zugriff auf deine Geräte, dein Tailnet, dein Abo, echte Post oder die Webhooks. Kein Upload, kein Update und keine Installation ausgeführt.

### Stand für das Update vom Mac

Aus Aufgabe 1 sind bis `43cef896` die PRs #233, #236, #240, #242 und #249 enthalten. Die folgenden Hinweise betreffen diesen Serverstand. Die Verträge zur Modellwahl aus #231 und die Übergabe aus einer Mail an einen Agenten aus #245 gehören nicht dazu. [Serveranleitung](../server.md#github-issues) und [Datenformat](../data-format.md) beschreiben die Einzelheiten.

- Der Server legt die SQLite-Tabellen `server_routine_pending` und `server_routine_calendar` automatisch an. Der GitHub-Abgleich legt `server_github_sync` an. Kein manuelles Umschreiben alter Aufträge oder Routinen. Alte Zeitpläne ohne Zeitzone behalten die Ortszeit des ausführenden Geräts.
- Für Abos prüfen, ob über `BASED_CODING_ENV` ein API-Schlüssel an die jeweilige CLI vererbt wird. Eine solche Sitzung wird als ungeeignet für das Abo gemeldet. `BASED_AGENT_PROVIDER` und `BASED_AGENT_MODEL` haben bei expliziter Wahl Vorrang.
- Der optionale GitHub-Abgleich braucht die Repository-Zuordnung in `BASED_GITHUB_PROJECTS` und für das reine Tailnet einen auf dieses Repository begrenzten `BASED_GITHUB_TOKEN`. Nur für einen vorhandenen öffentlichen Webhook ist `BASED_GITHUB_WEBHOOK_SECRET` relevant. Ohne GitHub-Verbindung sind alle drei entbehrlich.
- Bei bestehender eigener Compose-Datei für GitHub die drei Variablen aus der Vorlage unter `based.environment` übernehmen, den Dienst mit der neuen Konfiguration erstellen und als Besitzer `GET /github/v1/status` prüfen. `closeOnDone` erfordert eine eigene Bestätigung je Issue. Die Oberfläche für diese Bestätigung gehört nicht zum gezeigten Modellstatus.
- #242 legt `server_capture_ideas` und `server_capture_retry` automatisch an. Die Ablage ist optional. Als Besitzer `GET /agents/v1/providers` und `GET /agents/v1/capture-ideas` prüfen. Für eine private Zielseite bei Bedarf einmal `POST /agents/v1/capture-ideas` mit `{"enabled":true,"parentID":"Seiten-ID","model":"chatgpt/auto","dailyLimit":10}` senden. Alternativ `claude/auto`. Für Ton ist ein fertiges Meeting-Transkript nötig. Abschalten mit `{"enabled":false}`.

- [#249](https://github.com/elija-7580/Based/pull/249) ergänzt das optionale Feld `props.memoryAgentID`. Bestehende Zeilen bleiben erhalten. Keine Migration und keine neue Umgebungsvariable. Alte „Saved by“-Angaben genügen für die Anzeige. Automatisch in den nächsten Lauf gelangen nur aktive Einträge mit passender gespeicherter Agentenkennung. Soll der Hauptagent bei Abo-Sitzungen auf dem Server am Ende einer Antwort freiwillig eine Erinnerung ablegen dürfen, in seinen Einstellungen genau `allow based.remember` eintragen. Das ist optional. [Serveranleitung zu Erinnerungen](../server.md#erinnerungen-je-agent)

## Nicht geschafft

Auch der reine [Berichts-PR #250](https://github.com/elija-7580/Based/pull/250) bleibt offen. Dreimal scheiterte `--fast` im unveränderten Kern auf Basis von `5e146682`. Im letzten Versuch dauerte das Anlegen der ID-Spalte 3294 von erlaubten 2500 ms, das Löschen von 20.000 Zeilen 898 von 700 ms. Die Übernahme des neuen Serverstands aus #249 in den Berichtsbranch erfolgte nach dem letzten Test. Kein grüner Gesamtlauf auf diesem Stand.

Für keinen der neun Entwürfe lagen alle drei Freigaben vor. Direkte Browserprüfungen ersetzen weder `ci/typecheck/run-ts.sh --fast` noch `--e2e-area` und den GitHub-Job `ts-fast`. Die Grenzwerte blieben unverändert.

J1 blieb auf [astra/owner-ready · 409fc894](https://github.com/elija-7580/Based/tree/409fc8945f6fefb6f6788237f0209b1362e17460). Vier Datenbank-Specs mit 38 bestandenen Browserprüfungen ersetzen keine Freigabe. Die vollständige Vergleichsserie mit Relation, Rollup und allen sechs Ansichten fehlt. In der gruppierten Tabelle verschwindet der Gruppenname auf dem Telefon aus dem sichtbaren Bereich.

J2 blieb auf [astra/owner-phone · 1b2e7021](https://github.com/elija-7580/Based/tree/1b2e7021e76062ccdb96a1c9f25509e63b7a1b4c). Die erste Fassung bestand 66 Browserfälle. Mit bearbeitbaren Eigenschaften im Direktaufruf bestanden sieben von zwölf Prüfungen. Ein Timeout beim WebKit-Start und vier falsche Positionen blieben. Der neue Sperrtest und die Rückkehr aus der ganzen Seite zur Mitte einer großen Tabelle sind unbestätigt.

J3 blieb auf [astra/owner-voice · 04fa54cd](https://github.com/elija-7580/Based/tree/04fa54cdb22cec58e36ce6a553b486f9c5274c15). WebKit erreichte bei 1728 hell den Zustand data-ready nicht rechtzeitig. Die Ergänzungen zur Vorschau und zum Wechsel der Schreibrechte kamen nach dem Start der 20 Browserfälle. Eine echte inhaltliche Ablage ist auf dem geprüften Serverstand nicht belegt. Zwischenstände einer noch laufenden Aufnahme bei einem erzwungenen App-Ende sind ungesichert. Die Mac-Hülle wurde weder kompiliert noch ausgeführt. Die Tests der Hüllenkonfiguration prüfen den registrierten Befehl im Quelltext.

J4 blieb auf [astra/owner-structure · 570522ab](https://github.com/elija-7580/Based/tree/570522ab6e6117fdc5fc879167dac8ed39175194). Die Prüfung mit dem Datenbankkern aus #236 scheiterte vor dem Browser bei Abfrage und Löschen (1837 von erlaubten 1200 ms und 1029 von 700 ms). Die Aktivierung des Meetings-Reiters im Beta-Build, die Markierung aller Unteransichten und der Abgleich mit dem gerenderten Tastaturdialog blieben offen.

J5 blieb auf [astra/owner-keys · 3d44ef5b](https://github.com/elija-7580/Based/tree/3d44ef5b1ad360c4b6d16992df9b17847ceba54d). Nach Esc in der leeren Personensuche landet der Fokus in beiden Browsern auf dem Dokument. Auf [900 × 600 mit geteilter Ansicht](../design/screens/owner-2026-12-17/j5-split-900-light.jpg) verdeckt der Fuß in Chromium drei Punkte des Datenbankbereichs. Beim Titel der Library kann die Kurzinfo über dem nächsten Namen stehen. Hinweise an jeder Aktion fehlen noch, darunter Umschalt+X. Die laufende Schnellprüfung wurde nach dem dritten Fehlbefund beendet.

J6 blieb auf [astra/owner-agents · 41ebf3c8](https://github.com/elija-7580/Based/tree/41ebf3c818cd81ff4459bd7dc478c7854fa69f68). Der beste Löschversuch dauerte 777 von erlaubten 700 Millisekunden. Beim Wechsel auf den Reiter Tasks und zurück vor der Speicherbestätigung kann ein bereits gesendeter Auftrag noch einmal im Entwurf stehen. Die direkte Zuweisung aus allen vier Quellen, Ergebniszeilen und Freigaben sind nicht vollständig umgesetzt. Dem Objektverzeichnis des Workspace fehlt der Kontobezug für einen Mailfaden. Auf 390 verdeckt die Navigation im leeren Zustand einen Teil der Home-Eingabe. Die spätere Gegenprobe mit Text in J8 traf die aktive Sendetaste.

J7 blieb auf [astra/owner-links · 1cae6b59](https://github.com/elija-7580/Based/tree/1cae6b5968950b075eff85c206ff5ba03c076ac2). Die erste Browsergruppe bestand 30/30. Die nächste fand „Lou Winters“ in beiden Browsern nur als Seite. In der [Auswahl im Kommentar](../design/screens/owner-2026-12-17/j7-comment-900-light.jpg) war „Insert“ danach am Desktop kaum lesbar, 1,27 zu 1 hell und 1,22 zu 1 dunkel. Die letzte Änderung der Trefferposition und der Schutz beschädigter Adressen sind nicht vollständig geprüft. Der zusätzliche Test zur Antwort in der Mail-Attrappe wurde nach dem letzten Durchgang ergänzt. Die Wiederholung wurde nach dem Kontrastbefund gestoppt. Für diesen Test liegt kein Ergebnis vor. Für Rückverweise aus den neuen Klartextfeldern fehlt ein belegter Speicherweg über den Neustart hinweg.

J8 blieb auf [astra/owner-morning · a53bff2a](https://github.com/elija-7580/Based/tree/a53bff2a0bb311c0427f314a928b097cc502d805). Bei der Rückkehr zum offenen Tab fehlte zuerst die Markierung. Nach der Änderung bestand die Simulation in beiden Browsern. Im erweiterten Lauf kam der helle WebKit-Kalender bei der letzten Abfrage ins Zeitlimit. Der neue getrennte Test und die Rückkehr nach dem Wochenende sind ohne Endprüfung. Der Test mit langen Seitentiteln verfehlte beim zweiten und vierten Knopf auf 390 und 430 das Ziel. Bei 900 war der Rand abgeschnitten, bei 1280 hell lag die Mitte des vierten Knopfs außerhalb der Schaltfläche. Auch der separate Nachweis der Based-Schrift durch die berechneten Stile von Home fehlt.

J9 blieb auf [astra/owner-pairing · 799a5d46](https://github.com/elija-7580/Based/tree/799a5d4639ec4c1b6571212aa2bc82d3d512c18c). Ein doppelter Menüpfeil wurde korrigiert. In WebKit blieb die Library beim Tastaturweg offen. Auf beiden schmalen Fenstern in beiden Farben erzeugte ein einziges Enter nach „Add a device“ bereits ein Ticket. Bei fünf von sechs schnellen Esc-Proben war 240 Millisekunden nach dem Abbruch noch die Einstellung aktiv. Fokus nach Freigabe oder Ablauf, genaue Rückkehr, falscher Code und Schutz vor erneuter Verwendung sind für diesen Weg unbestätigt. Ein echter Test muss auch die Kamera, den Start der App über den Systemlink, den Schlüsselbund nach Neustart und das eigene Tailnet einschließen.

Auf dem unveränderten Produktstand `5e146682` bestanden die Prüfungen der Konfigurationsdateien von @based/desktop und @based/mobile sowie 26 Desktop- und fünf Mobiltests. Die Tests prüfen unter anderem die Rechte der Fenster, den mitgelieferten Node-Start und die Konfiguration der Telefonhülle. Die Mac- und iPhone-App wurden nicht gebaut.

Die fünf Prüfinstrumente waren Vercel `web-design-guidelines` und `composition-patterns`, `bencium-controlled-ux-designer` und AccessLint `accessibility-inspect` und `accessibility-scan`. AccessLint meldete in der Tabelle vor und nach der Änderung je 23 Befunde am Desktop und fünf am Telefon. Eine vollständige Prüfung auf WCAG AA fehlt. Bei der neuen Zeileneingabe blieb die Zahl der Meldungen gleich. Ein vergleichbarer Nachweis aller fünf Größen, beider Schriftoptionen, aller Zustände und aller betroffenen Ansichten fehlt. Die native Menüleiste, das Teilen über iOS, die Watch und die Lage der Bildschirmtastatur auf dem Gerät wurden nicht geprüft.
