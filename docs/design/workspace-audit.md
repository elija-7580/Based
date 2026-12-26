# Based Next · Prüfung der Arbeitsoberfläche

**Früherer Durchlauf.** Den aktuellen Einstieg, die Verbindungswege und die technischen Grenzen beschreibt [Based im Alltag](workspace-operations.md).

**Stand der Umsetzung** · Die Änderungen liegen im Based-Projekt und im gebauten Webclient vor. Eine signierte Desktop-Version, ein Server-Rollout und ein Update bestehender Geräte stehen aus.

**Einstieg** · Für die Ansicht mit Hauptagent unter Settings → Agents & AI die Option AI features einschalten und Home öffnen. Die Auswahl und Einrichtung eines Modells ist getrennt von der Freigabe von Konten. Die Aufnahmen zeigen Testdaten. Es wurden keine privaten Postfächer benutzt und keine Nachrichten verschickt.

## Wichtigste Befunde

- **Hohe Priorität, behoben** · Das Slash-Menü lag neben der geöffneten Seitenvorschau. Im großen Graph verdeckten sich Knoten und Steuerelemente. Das Wechseln der persönlichen Startseite und der Fokus beim Navigieren per Tastatur waren unzuverlässig. Die Korrekturen wurden in eigenen Abläufen geprüft.
- **Bedienung, behoben** · Beim Halten der Modifikatortaste wurde Calendar gekürzt. In einem schmalen Datenbankfenster fehlte ein Teil des Ansichtsnamens. Auf dem Handy verschwand der untere Teil der Eingabe bei einer vollen Liste aus dem ersten Bildschirm. Auch im Dialog für Google und beim Einrichten von Codex musste die Aufteilung korrigiert werden.
- **Weiter beobachten** · In einem belasteten Suchlauf meldete Chromium unvollständige Ergebnisse. Der unveränderte Wiederholungslauf bestand. Einzelne Latenzspitzen bleiben messbar.
- **Offene Entscheidungen** · Die Lead-Ansicht bleibt auch auf dem Desktop. Eine Beschränkung auf das Web wurde vorgemerkt. Ein frei zuweisbarer CRM-Index für beliebige Tabellen steht aus.

## Teststand

Die Abschlussrunde des Webclients bestand 12 ausgewählte Chromium- und 7 WebKit-Tests sowie 57 Unit-Tests aus 12 Testdateien. Der zusätzliche Graph-Lauf umfasste 11 Browserfälle und 9 Unit-Tests. Für Konten, Kopplung, Datenbanken und Suche liefen weitere getrennte Testgruppen mit Überschneidungen. Der Screenshot-Durchlauf endete ohne gemeldete Seitenfehler und ohne Überbreite des Dokuments. Überprüft wurden unter anderem 390, 900, 1280 und 1728 Pixel, helle und dunkle Darstellung sowie die Eingabe mit eingeblendeter Bildschirmtastatur.

Web-Build, TypeScript-Prüfungen, ESLint der geänderten Dateien und Design-Guard bestanden. Der vollständige lokale Schnelltest stoppte bei einer Zeitgrenze für eine große Datenbank. Der isolierte Wiederholungslauf bestand mit unveränderter Grenze. Ein grüner kompletter CI-Lauf steht noch aus.


## 1 · Übersicht und persönliche Startseite

Die Arbeitsliste und der Hauptagent teilen sich die Fläche. Fällige Aufgaben, Rückfragen und Aufträge sind getrennt. Die Stundenleiste umfasst auch schon vergangene Termine. Set as Home im Seitenmenü führt zur gewählten Seite, Overview bleibt erreichbar.

![Übersicht und persönliche Startseite · 1](screens/web-shell-home-1280x820-light.png)

Schmales Fenster mit zwei getrennt scrollbaren Spalten. Bei geringer Höhe haben Entscheidungen und die Eingabe Vorrang.

![Übersicht und persönliche Startseite · 2](screens/web-shell-home-900x600-dark.png)

## 2 · Sidebar und Einstellungen

Mehr Platz für häufige Aktionen. Der Kopf enthält ein Workspace-Menü, die drei Punkte und den Schalter zum Einklappen. Name und Symbol gehören in die Einstellungen. Create und Search lassen sich separat einblenden und gemeinsam in drei Größen einstellen.

![Sidebar und Einstellungen · 1](screens/archive/web-workspace-sidebar.png)

Im Menü der Übersicht lassen sich Kalender, Briefing, Projekte, Fortschritt und Seiten einzeln ausblenden. Freigaben bleiben in allen Arbeitsfiltern erhalten.

![Sidebar und Einstellungen · 2](screens/archive/web-workspace-overview.png)

Workspace settings öffnet General. Hier liegen Name, Symbol, Speicherstatus und Export.

![Sidebar und Einstellungen · 3](screens/archive/web-workspace-settings.png)

## 3 · Tastatur und Erstellen

Gedrückt halten blendet die Tasten am Ziel ein. Auf dem Mac gilt ⌘, bei einer PC-Tastatur Strg. Die feste Hinweiszeile ist standardmäßig aus. In der ersten Fassung wurde Calendar abgeschnitten. Die Beschriftungen brauchen jetzt weniger Platz.

![Tastatur und Erstellen · 1](screens/archive/web-key-dark-900.png)

Über Create → Customize lassen sich ⌘N und die Ziffern 1 bis 9 mit verfügbaren Erstellaktionen belegen. Das Plus öffnet immer das Menü. Eine bereits belegte Ziffer tauscht den Platz.

![Tastatur und Erstellen · 2](screens/archive/web-customize-light-1280.png)

## 4 · Kontext und Eingabefokus

Der horizontale Versatz der Seitenvorschau wurde doppelt gezählt. Das Slash-Menü öffnet jetzt im sichtbaren Bereich am Text. Geprüft wurden ein Schrägstrich im Titel, das Einfügen einer Überschrift per Slash und anschließendes Weiterschreiben.

![Kontext und Eingabefokus · 1](screens/archive/web-side-peek-slash-light-1280.png)

Ein seitliches Formular erhält die Firmenansicht im Hintergrund. Based leitet aus der Domain einen änderbaren Namensvorschlag ab und prüft auf mögliche Duplikate. Diese Funktion benötigt kein externes Modell.

![Kontext und Eingabefokus · 2](screens/archive/web-workspace-company.png)

## 5 · Library, Seiten und eigene Datenbanken

In Library → CRM öffnet Database → Open as database die Originaldatenbank. Der Stern fügt sie zu Favorites hinzu. Im Test wurde die Firmentabelle in Partners umbenannt. Für Pflanzen und Erde führt New → Blank database zu einem eigenen Schema.

![Library, Seiten und eigene Datenbanken · 1](screens/archive/web-crm-native-database-dark-1280.png)

Embed in page zeigt dieselben Datensätze mit eigenen Ansichten und Filtern. Freigegebene Agenten können Seiten anheften und verknüpfte Ansichten anlegen. Die CRM-Zuordnung und die Vertriebsfunktionen brauchen weiterhin die ursprünglichen Feld-IDs. Eine beliebige Datenbank kann diesen Spezialindex noch nicht übernehmen.

![Library, Seiten und eigene Datenbanken · 2](screens/archive/web-crm-native-embedded-dark-1280.png)

## 6 · Termine und Gespräche

Kalender, Meetings und Calls haben eine gemeinsame Navigation. Bei wenig Platz übernimmt die Bereichsleiste die Navigation. Die Testtermine kommen aus einem lokalen iCalendar-Feed. Die Agenda berücksichtigt die sichtbaren Kalender.

![Termine und Gespräche · 1](screens/web-shell-calendar-1280x820-dark.png)

Besprechungsnotizen bleiben mit dem Kalender erreichbar. Der Test deckt keinen echten Telefonanruf und keine produktive Gesprächsaufzeichnung ab.

![Termine und Gespräche · 2](screens/archive/web-workspace-meetings.png)

## 7 · Modellwahl und Agenten

Chat und Home verwenden die gleiche Modellwahl. Beim ersten Aufruf stehen Anbieter, lokale Modelle und der Weg zur vollständigen Einrichtung bereit. Die Navigation hebt den aktuellen Chat hervor.

![Modellwahl und Agenten · 1](screens/archive/web-workspace-chat.png)

Die Einrichtung zeigt die benötigten Angaben und die Berechtigungsstufe. Die Wahl des Hauptagenten bleibt von der Chatwahl getrennt. Die Einrichtung wurde ohne echtes Anbieter-Abo geprüft.

![Modellwahl und Agenten · 2](screens/archive/web-workspace-model-setup.png)

Die KI-Funktionen sind pro Gerät zunächst aus. Unter Settings → Agents & AI → AI features lassen sie sich einschalten.

![Modellwahl und Agenten · 3](screens/archive/web-workspace-agent-settings.png)

## 8 · Apple und Google

Ein gemeinsames Apple-Menü bündelt iCloud, Ordner, Kontakte und Kalenderabos. Mail und Kalender teilen ein App-Passwort. Für Kontakte kann der Server nach Zustimmung die vorhandene Kalenderanmeldung verwenden. Zugriff auf iCloud Drive braucht eine Ordnerfreigabe.

![Apple und Google · 1](screens/archive/web-workspace-apple.png)

Der Google-Dialog bündelt die gewünschten Workspace-Dienste. Der Browser-Test mit simulierten Endpunkten verband Drive und Docs mit einer Anmeldung. Die eigene Google-OAuth-Konfiguration, die Serverfreigaben für den vollständigen Posteingang und Kontakte sowie Rechte von Hintergrundagenten bleiben getrennt.

![Apple und Google · 2](screens/archive/web-accounts-workspace-light-1280.png)

Das Menü trennt Workspace, Drive, den vollständigen Posteingang, Kontakte und Kalenderabos.

![Apple und Google · 3](screens/archive/web-workspace-google.png)

Die Ordnerauswahl kann synchronisierte Mac-Ordner freigeben. Lesezugriff durch Hintergrundagenten setzt eine eigene Erlaubnis für den jeweiligen Ordner und Agenten voraus.

![Apple und Google · 4](screens/archive/web-workspace-drive.png)

## 9 · Server und Geräte

Desktop-Funktionen in einem Testprofil mit simulierter Mac-Brücke. Start & sync verbindet den lokalen Server. Bei einem bestehenden Server genügt das Einfügen des Kopplungslinks. Die Bestätigung am anderen Gerät bleibt erhalten. Gespeicherte Schlüssel stehen nicht mehr im Formular.

![Server und Geräte · 1](screens/archive/web-pairing-sync-light-1280.png)

Über Workspace → Add a device gelangt man zu Sync & server. Claude, Cursor und Codex haben getrennte Konfigurationen. Der Zugriff auf den Server ist pro App widerrufbar. Der erste Entwurf schnitt den Eintrag für Codex ab. Die manuelle Adresse steht jetzt unter den Apps.

![Server und Geräte · 2](screens/archive/web-pairing-ai-apps-dark-1280.png)

## 10 · Graph mit 20.000 Seiten und 16.999 Verbindungen

Der bisherige Graph verlor bei großen Importen seine Konturen. Die Übersicht gruppiert einfache Unterseiten und blendet isolierte Seiten aus. Suche und All pages erreichen weiterhin den vollständigen Bestand. Kopf und Zoomleiste liegen außerhalb der Zeichenfläche.

![Graph mit 20.000 Seiten und 16.999 Verbindungen · 1](screens/archive/web-graph-overview-light-1280.png)

Fit und Beschriftungen richten sich nach der verfügbaren Fläche. Verdeckte Namen erscheinen beim Auswählen oder Zoomen. Viele wechselseitig verknüpfte Seiten können weiterhin ein dichtes Netz ergeben.

![Graph mit 20.000 Seiten und 16.999 Verbindungen · 2](screens/archive/web-graph-overview-dark-900.png)

## 11 · Suche und Wartezeit

Lokale Treffer erscheinen, während langsamere Quellen noch suchen. Der Test mit einer künstlichen Mail-Wartezeit von 750 ms ergab für den ersten lokalen Treffer 13 statt 774 ms im Median aus fünf Läufen. Gemessen wurde die Datenrückgabe ohne Darstellung. Die separate Messung im Chromium-Browser ergab vom Eingabeereignis bis zum Bild nach dem ersten sichtbaren Seitentreffer 79 ms im Median aus sieben Durchläufen mit einem kleinen Arbeitsbereich. Die Werte reichten von 59 bis 288 ms. Mit mehreren parallelen Prüfungen waren es einmal 321 ms.

![Suche und Wartezeit · 1](screens/archive/web-workspace-search.png)

Zum Vergleich wurden 20.000 Kontakte und 60.000 Textblöcke verwendet. Die sieben Eingaben bis project benötigten in der Kontaktliste zusammen 34 statt 204 ms CPU-Zeit. Einzelne exakte Abfragen schwankten unter Last. Die Library zeigt dieselbe gefundene Seite und die favorisierte Pflanzendatenbank.

![Suche und Wartezeit · 2](screens/archive/web-workspace-library.png)

## 12 · Mobil und kleine Fenster

Auf dem Smartphone folgen Liste und Eingabe aufeinander. Bei voller Liste war der Eingabebereich teilweise unterhalb des ersten Bildschirms. Die Liste passt sich jetzt an die Höhe an. Der zusätzliche Tab ist frei belegbar.

![Mobil und kleine Fenster · 1](screens/archive/web-workspace-home-dark-390.png)

Bei schmalen Datenbanken wechselte der Ansichtsname zu früh in die Kürzung. Die Werkzeuge nutzen eine weitere Zeile. Im Google-Dialog bleiben die Aktionen erreichbar, während die Dienstauswahl scrollt.

![Mobil und kleine Fenster · 2](screens/archive/web-crm-native-database-dark-390.png)

## Grenzen und nächste Freigabe

1. Mit einem echten Mac und einem zweiten Gerät die Installation, das Starten und Beenden des Servers, Tailscale, Kamera, Kopplung und den Widerruf prüfen. Die Browserprüfung nutzte einen isolierten Server und simulierte native Funktionen.
2. Vor einem produktiven Einsatz den vollständigen OAuth-Rückweg bei Google und die iCloud-Synchronisation mit Testkonten prüfen. Für Hintergrundaufträge bei geschlossener App muss ein eigenständiger Server laufen. Native Abos und externe KI-Apps wurden nicht live verbunden.
3. Mit dem konkreten Import Suchzeiten, Bildrate und Speicherbedarf unter Last prüfen. Der synthetische Graph ist kein Nachweis für alle realen Datenbestände.
4. Vor dem Merge die vollständige Projektprüfung und die native Auslieferung abschließen. Trotz Bildschirmgrößen-, Tastatur- und Fokusprüfungen steht eine Abnahme mit VoiceOver auf echten Geräten aus.

## Anforderungsliste für weitere Änderungen
Ziel ist die tägliche Nutzung von Based mit Seiten und frei bearbeitbaren Datenbanken als Grundlage. Die Übersicht soll die meisten Entscheidungen direkt ermöglichen.

1. Die Sidebar zeigt Aktionen, Ziele, favorisierte Seiten und Gerätestatus in getrennten Gruppen. Workspace-Name und Markenlogo sollen die Arbeit nicht verdrängen. Einstellungen und Kopplung müssen direkt erreichbar sein.
2. Create und Search sind verstellbar. Die Belegung von ⌘N soll frei wählbar sein. Langes Halten von ⌘ zeigt Hinweise direkt an den Bedienelementen. Texteingaben einschließlich / haben Vorrang.
3. Home folgt der gewählten Seite. Die Übersicht behält den Hauptagenten und die Arbeitsliste nebeneinander. Briefing, Fortschritt, Projekte und Kalender lassen sich ausblenden. Entscheidungen bleiben sichtbar.
4. Kalender, Meetings und Calls gehören zusammen. Alle Termine der sichtbaren Kalender einschließlich früherer und ganztägiger Ereignisse sollen im Tagesplan stehen.
5. Home und Chat bieten dieselbe Modellwahl, Einrichtung und klare Angaben zu Berechtigungen. Mobile Nutzung einschließlich Bildschirmtastatur wird separat geprüft.
6. Pro Anbieter ein Menü mit Logo, Zugriffsstatus und möglichst einer Anmeldung für Mail, Kalender, Drive und Kontakte. Keine automatische Ausweitung der Agentenrechte.
7. Server, KI und weitere Geräte sollen mit möglichst wenigen Schritten zusammenfinden. Fehler und noch nötige Freigaben werden am jeweiligen Schritt angezeigt.
8. People, Firmen und Leads sind Vorlagen. Datenbanken mit eigenen Eigenschaften, etwa Pflanzen und Erde, müssen sich bearbeiten, verknüpfen, einbetten, favorisieren und mit freigegebenen Agentenwerkzeugen bedienen lassen.
9. Dialoge sollen den Kontext erhalten. Große Graphen müssen lesbar bleiben. Bei der Suche zählen die Zeit bis zum ersten Ergebnis und die Aktualität der Treffer.
10. Ein vollständiger Durchlauf mit Testdaten dokumentiert Befunde, Korrekturen, offene Punkte und Screenshots. Eine Beschränkung der Lead View auf das Web bleibt eine offene Produktentscheidung.

[Gesamtplan](https://app.notion.com/p/415618c1167e81b1953afd7a29b06532) · [Designsprache](https://app.notion.com/p/413618c1167e81abab1bfee3c8c49f27)
