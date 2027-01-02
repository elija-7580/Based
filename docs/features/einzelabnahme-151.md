# Based · Einzelabnahme von 151 Issues

[Quellstand adbe7224c](https://github.com/elija-7580/Based/commit/adbe7224c992ecf35f92559a6cbdd26966da8921) · 31.12.2026 · Based

**Ein Ticket abgenommen, 150 weiterhin offen.** Von 198 ursprünglich offenen Tickets wurden 47 im ersten Durchgang bearbeitet. Hier sind die übrigen 151 einzeln ausgewertet, einschließlich 304 Kontrollkästchen aus den Beschreibungen und sechs ergänzender Kommentare. Die ursprünglichen Kriterien sind jeweils im verlinkten Ticket nachlesbar.

## Ergebnis

- **1** · Abgenommen
- **8** · Konkreter Befund
- **34** · Praxisnachweis offen
- **70** · Teilnachweis
- **28** · Zielablauf unbelegt
- **10** · Entscheidung offen

**Zuerst bearbeiten** · Den lokalen Seitenlink in #679 korrigieren. Bei #796 und #799 erst die Verbindung zwischen Modul und Bedienweg nachweisen. Beim Direktversand in #601 die Rückmeldung für teilweise abgelehnte Empfänger prüfen. Die Geräteabnahmen separat planen.

## Was die Angaben bedeuten

Jedes Ticket hat genau einen Hauptstatus. Ein konkreter Befund kann eine reproduzierte Abweichung, eine fehlende Einbindung oder eine noch ausstehende Aktion sein. Ein Teilnachweis trägt zum Ziel bei. Ein unbelegter Zielablauf kann bereits Komponenten haben. Praxisnachweise betreffen zum Beispiel Geräte oder Konten. Entscheidungen bleiben der Produktverantwortung vorbehalten.

Die Testzahlen je Eintrag beziehen sich auf die verlinkte Datei oder die ausdrücklich benannte Suite. Einzelne Tests können mehreren Tickets als Vergleich dienen. Die Zahlen deshalb nicht addieren. Auch ein grüner Test für einen benachbarten Ablauf ist kein Nachweis für das gesamte Ticket. Bei Checklisten nennen die Einträge die Bereiche mit Teilbelegen und die übrigen Prüfpunkte. Kein Teilbeleg ist eine Freigabe.

## Prüfläufe und Grenzen

- Web, Agentenlogik, Server und Kernbibliothek · 481 Tests im ersten gezielten Lauf bestanden. Zusätzliche Suiten überschneiden sich damit. Die Gegenprobe für #679 scheiterte. Die Website bestand 69 Tests.
- Browser · 628 Fälle, davon 596 bestanden, 20 mit fehlgeschlagener Prüfung, elf mit Zeitüberschreitung und einer in WebKit übersprungen (5 000 Zeilen). Chromium (304 bestanden, 10 fehlgeschlagen) und WebKit (292 bestanden, 21 fehlgeschlagen, 1 übersprungen). Fehler in coding.spec.ts, figures.spec.ts, first-days.spec.ts, one-menu.spec.ts, plan-steps.spec.ts, scale-perf.spec.ts, server-model.spec.ts, simple-table.spec.ts, tabs.spec.ts, two-devices.spec.ts. In figures.spec.ts maß der Test bei team-squads 264 statt mindestens 304 Pixel. Dieser Fall betrifft die Darstellung leerer Bereiche, unabhängig von der Zahlenformatierung in #593. Zwei parallele Prozesse, keine automatischen Wiederholungen. Fehler in einem benachbarten Ablauf lösen eine Nachprüfung aus. Sie bestätigen allein keine gemeinsame Ursache.
- Android · 206 JVM-Tests, drei Brückentests und die drei Bedienabläufe note, chat und views im hellen Modus auf API 37 bestanden. Beim abschließenden Zurücksetzen des Nachtmodus meldete der temporäre Emulator einen ungültigen Modus.
- Apple · 50 native Logikprüfungen, die Inbox-Probe und elf Watch-Tests bestanden. Auf dem iPhone SE der dritten Generation mit iOS 26.5 bestand testFieldsLargest. testCalendar und testBegun scheiterten in einzelnen Schritten. Details bei #609, #610 und #681. Auf dem simulierten iPad Air 11 Zoll (M3) bestand testPad.
- Der lokale Standardlauf in einer isolierten Arbeitskopie bestand Typprüfung und Lint. 13 Prüfungen zu Update, Sicherung und Wiederherstellung scheiterten auf macOS, unter anderem an nicht unterstützten Optionen von date, stat und chmod. Keine Gesamtfreigabe.
- Getestet mit Beispieldaten. Physische Geräte, produktive Konten, Veröffentlichung und Dauerbetrieb über 24 Stunden oder 30 Tage wurden nicht abgenommen.

## Grundlagen, Agenten und Betrieb

### [#563 · Web-Clipper: Webseiten mit einem Klick in Based speichern](https://github.com/elija-7580/Based/issues/563)

**Zielablauf unbelegt** · Eine Linkvorschau im Editor deckt keine Erweiterung für Chrome oder Safari ab. Zielauswahl und Übernahme der markierten Stelle als Blöcke bleiben unbelegt.

[editor-bookmark.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/editor-bookmark.spec.ts) · Browser · 4 bestanden.

### [#578 · Neue Geräte beim ersten Abgleich schneller starten](https://github.com/elija-7580/Based/issues/578)

**Entscheidung offen** · Der Erstabruf ist in sync.ts ausdrücklich an firstPull gebunden. Tests für Gliederung und Seitennachladen ersetzen weder den offenen PR 569 noch die separate Einschaltentscheidung.

[first-pull.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/first-pull.test.ts) · 18 bestandene Testfälle.

### [#580 · Main Agent: Merken aus dem Gespräch mit echtem Modell prüfen](https://github.com/elija-7580/Based/issues/580)

**Praxisnachweis offen** · Speichern und Abrufen im Agentenlauf sind automatisiert geprüft. Das geforderte eigenständige Erinnern durch ein reales Modell steht aus.

[agent-memory.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/agent-memory.test.ts) · 1 bestandener Testfall.

### [#584 · Sprachanruf mit dem Main Agent, auch von der Apple Watch](https://github.com/elija-7580/Based/issues/584)

**Praxisnachweis offen** · PR 570 ist offen. Die Watch-Tests betreffen übertragene Aufnahmen. Gesprächsleiste, laufendes Zuhören und getrenntes Unterbrechen von Sprachausgabe und Aktion aus dem Kommentar sind nicht abgenommen. Ergänzung aus dem Kommentar · Sprachwechsel und Unterbrechung sowie Watch-Livegespräch gegenüber verzögerter Sprachnotiz unterscheiden.

[watch.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/watch.md) · Dokument- oder Codeprüfung.

### [#585 · Eingehende Webhooks als Auslöser für Routinen](https://github.com/elija-7580/Based/issues/585)

**Zielablauf unbelegt** · Routinen haben Zeit- und Ereignisauslöser. Ein externer, frei konfigurierbarer Webhook bis zum einmaligen Start ist nicht nachgewiesen.

[routines.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/routines.spec.ts) · Browser · 10 bestanden.

### [#586 · Connections: eigene und häufige Dienste mit echten Konten prüfen](https://github.com/elija-7580/Based/issues/586)

**Praxisnachweis offen** · Der Adaptertest arbeitet mit Testdiensten. Eigene Anbieter-Apps, echte Zustimmung und erneuter Abruf auf Mac und Server fehlen.

[own-services.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/own-services.test.ts) · 13 bestandene Testfälle.

### [#587 · Connections: fehlende Logos und Logo-Regeln](https://github.com/elija-7580/Based/issues/587)

**Praxisnachweis offen** · Die Webdarstellung prüft keine nativen Firmenlogos. Die sechs im Ticket benannten Dienste müssen am iPhone einschließlich Ersatzdarstellung verglichen werden.

[ai-logos.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/ai-logos.spec.ts) · Browser · 4 bestanden.

### [#588 · People: weitere Felder für Personen und Geschäfte](https://github.com/elija-7580/Based/issues/588)

**Teilnachweis** · Personenbezug und private Notiz sind belegt. Mehrfachadressen, Telefonnummern, Anschrift, Geburtstag, Zuständigkeit, Firmenlogos und Währung je Deal bleiben als Gesamtheit offen.

[person-context.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/person-context.test.ts) · 2 bestandene Testfälle.

### [#589 · Kontakte-Abgleich mit echten Konten prüfen](https://github.com/elija-7580/Based/issues/589)

**Praxisnachweis offen** · Die Gegenstellen im Test decken Synchronisationsrichtungen und getrennte iCloud-Einrichtung ab. Outlook-Registrierung, eigener CardDAV-Dienst und echte Postfachroutine fehlen.

[contacts-sync.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/contacts-sync.test.ts) · 4 bestandene Testfälle.

### [#590 · Passwort-Tresore und geschütztes Feld mit echten Konten prüfen](https://github.com/elija-7580/Based/issues/590)

**Praxisnachweis offen** · Der Live-Test für Tresore wurde ohne freigegebene Testkonten ausgelassen. 1Password, Bitwarden Cloud sowie Feldwahl auf Telefon und Server bleiben unbestätigt.

[vaults-real.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/vaults-real.test.ts) · Dokument- oder Codeprüfung.

### [#591 · Bitten um Zugänge aus Hintergrundläufen im Eingang zeigen](https://github.com/elija-7580/Based/issues/591)

**Teilnachweis** · Der Test filtert offene Anfragen und erklärt deren Folgen. Eine Zugangsanforderung aus einem Hintergrundlauf mit eingeschränkten Verbindungen bis zur Erledigung ist nicht belegt.

[requests-list.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/requests-list.test.ts) · 3 bestandene Testfälle.

### [#592 · App-Baukasten: Telefon, große Listen und echte Daten](https://github.com/elija-7580/Based/issues/592)

**Praxisnachweis offen** · Die App-Tests prüfen verknüpfte Datenbanken und vorhandene CRM-Daten. Touch, über 1.000 Einträge, Offline-Betrieb, kompakte Darstellung und echte Mail- und Kalenderquellen fehlen.

[apps.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/apps.test.ts) · 17 bestandene Testfälle.

### [#593 · Diagramme: Tausendertrennzeichen und negative Werte](https://github.com/elija-7580/Based/issues/593)

**Teilnachweis** · Vier Diagrammtests bestanden. Für −12 345 liefert die Standardformatierung -12345, mit numberWithCommas dagegen -12,345. Negative Balken sind vorhanden. Die automatische Gruppierung im Standardfall bleibt offen.

[chart.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/database-ui/src/logic/chart.ts#L31) · 4 Diagrammtests bestanden.

### [#594 · Coding-Agenten mit echten Anmeldungen am Mac prüfen](https://github.com/elija-7580/Based/issues/594)

**Praxisnachweis offen** · Die Erkennung verwendet unter anderem simulierte Programme. Anmeldung, tatsächliches Öffnen des Programmfensters und Testauftrag sind je installiertem Programm offen.

[agent-programs.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/agent-programs.test.ts) · 2 bestandene Testfälle.

### [#595 · Hintergrund-Agenten arbeiten im Code-Ordner des Projekts](https://github.com/elija-7580/Based/issues/595)

**Abgenommen** · Geschlossen. In beiden Datenformaten bestanden je 18 Fälle zur Sitzungsbindung und ein Übergabetest mit zehn Aufträgen, zwei gleichnamigen Projekten und zwei Neustarts. Der Testagent startete jeweils im korrekten Projektordner und durfte dort arbeiten. Ein geänderter Ordner wird neu geprüft.

[project-handoff.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/project-handoff.test.ts) · [Sitzungsbindung](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/project-session.test.ts) · 38 bestandene Testfälle über beide Formate.

### [#596 · Oberfläche: verbleibende alte Menüs und Flächen umstellen](https://github.com/elija-7580/Based/issues/596)

**Konkreter Befund** · Chromium meldete im hellen und dunklen Modus für sieben Menüs fehlende Schatten, darunter Slash-, Spalten-, Seiten- und Kontextmenü. Die Erwartung mit der aktuellen Designvorgabe abgleichen. Move to, Verlauf, Create, Befehlssuche und Mac-Darstellung bleiben separat zu prüfen.

[one-menu.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/one-menu.spec.ts) · Browser · 2 bestanden, 2 fehlgeschlagen.

### [#597 · Agents: Anfragen direkt in der Zeile entscheiden](https://github.com/elija-7580/Based/issues/597)

**Teilnachweis** · Die Freigabe auf Home belegt nicht, dass die Entscheidung unmittelbar in der Agents-Zeile ohne Umweg über den Eingang möglich ist.

[home-assign-approve.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/home-assign-approve.spec.ts) · Browser · 34 bestanden.

### [#598 · Teams: automatische Kontosperre und weitere Firmenfunktionen](https://github.com/elija-7580/Based/issues/598)

**Zielablauf unbelegt** · Die Firmenanmeldung ist vorhanden. Sperre beim Austritt, optionales SAML und Links zur eigenen Enterprise-Instanz sind nicht abgenommen.

[company-login.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/company-login.test.ts) · 21 bestandene Testfälle.

### [#599 · Firmen-Login, Sicherung und lange Läufe am echten System prüfen](https://github.com/elija-7580/Based/issues/599)

**Praxisnachweis offen** · Die lokale Wiederherstellung ist automatisiert geprüft. Fremdserver, echter Identitätsanbieter, zweiter Faktor, Schwärzung, lange Abo-Läufe und Rückkehr nach langer Trennung fehlen.

[backups.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/backups.test.ts) · 15 bestandene Testfälle.

### [#600 · Große Dateien und große Importe](https://github.com/elija-7580/Based/issues/600)

**Teilnachweis** · Der Dateitest deckt Bytegleichheit und Wiederanlauf ab. Ein direkter Gerätetransfer über 32 MB und ein großer vollständiger Import bleiben separat nachzuweisen.

[assets.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/assets.test.ts) · 9 bestandene Testfälle.

### [#601 · Mail: Hinweis, wenn nur ein Teil der Empfänger angenommen wurde](https://github.com/elija-7580/Based/issues/601)

**Konkreter Befund** · Der zeitgesteuerte Versand verarbeitet abgelehnte Empfänger. Der direkte Aufruf in mail/service.ts übergibt keinen entsprechenden Rückruf. Für diesen Weg fehlt der Teilzustellungshinweis.

[service.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/src/mail/service.ts#L2477) · Dokument- oder Codeprüfung.

### [#603 · Gäste: Text ohne Netz auf dem Gerät behalten](https://github.com/elija-7580/Based/issues/603)

**Entscheidung offen** · Gastrollen und Live-Änderungen sind geprüft. Aufbewahrung, Löschzeitpunkt und Widerruf für lokale Offline-Entwürfe sind nicht entschieden.

[collab-guests.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/collab-guests.test.ts) · 16 bestandene Testfälle.

### [#604 · Abgleich: seltene Randfälle](https://github.com/elija-7580/Based/issues/604)

**Teilnachweis** · Nach langer Abwesenheit wird vor Wiederherstellung gefragt. Wortlöschung nach Neustart, voller Gerätespeicher, parallele Optionen, ungeladene Inhalte und Last vieler Geräte bleiben offen.

[long-away.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/long-away.test.ts) · 10 bestandene Testfälle.

### [#605 · Bedienung bei langsamem Netz und großer Schrift](https://github.com/elija-7580/Based/issues/605)

**Praxisnachweis offen** · Die Netzsimulation ersetzt weder große Schrift am Telefon noch die Kombination aus langsamem Erststart, Kopplung nach Neustart und doppeltem Termin.

[bad-connection.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/bad-connection.spec.ts) · Browser · 12 bestanden.

### [#606 · Mac-App nach dem nächsten Bau am echten Mac prüfen](https://github.com/elija-7580/Based/issues/606)

**Praxisnachweis offen** · Browserprüfungen decken den nativen Druckdialog, Write anywhere nach Fokuswechsel, Beenden, Mausgesten und macOS-Sprachfreigabe nicht ab.

[mac-review.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/mac-review.spec.ts) · Browser · 20 bestanden.

### [#608 · Einstellungen: sichtbare Backticks im Text zum Terminal-Befehl](https://github.com/elija-7580/Based/issues/608)

**Konkreter Befund** · Die installierte und die nicht installierte Variante in LocalServerSection.tsx enthalten wörtliche Backticks. ToolCard reicht die Beschreibung an Row, dort wird der Text direkt als Hinweis ausgegeben. Kein korrigierter Text belegt.

[LocalServerSection.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/desktop/LocalServerSection.tsx#L158) · Dokument- oder Codeprüfung.

## Geräte, Import und Alltag

### [#609 · iPhone: kleine Fehler bei Video, HTML-Titel, Aufnahme und Kalender](https://github.com/elija-7580/Based/issues/609)

**Praxisnachweis offen** · iPhone SE, iOS 26.5 im Simulator. Der Test fand den Notizinhalt im geöffneten Termin nicht. Im Bild war nur die Überschrift am unteren Rand sichtbar. Langes Drücken öffnete den erwarteten Dialog nicht zuverlässig, Startzeit und Abbrechen waren deshalb ebenfalls nicht nachweisbar. Kein Beleg für Datenverlust. Der schnelle Wechsel zum Folgetag gelang in diesem Lauf. Der sporadische Wischfehler, das zu große Video, der HTML-Kommentar, der Aufnahmeabbruch und das Löschen der Sprachnotiz bleiben offen.

**Nachtrag 02.01.2027** · iPhone 17, iOS 26.5 im Simulator. Zu großes Video und auskommentierter Titel waren auf Seiten schon seit 164e48a56 behoben, im Chat zählte der Kommentar noch. Neu behoben: der Titel im Chat, der Rest einer Aufnahme nach einem Fehlstart und das Vergessen einer Sprachnotiz in einem Schritt (Unit-Tests). Kalender: Antwortete der Workspace erst nach dem Wisch, zählte dieser vom alten Tag. Die Stunden stehen jetzt sofort beim angetippten Tag (testCalendarTapThenSwipe).

[BasedUITests.swift](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/mobile/ios/UITests/BasedUITests.swift) · [iOS-Bedientests](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/mobile/ios/UITests/BasedUITests.swift) im Simulator.

### [#610 · iPhone und iPad: vierte Testrunde und Prüfung am echten Gerät](https://github.com/elija-7580/Based/issues/610)

**Praxisnachweis offen** · Im iPhone-SE-Simulator blieben Kommentar, Aufgabe und Termin nach dem Beenden der App erhalten. Der Test fand vor der Mailantwort das Beispielgespräch nicht. Eine verlorene Mail ist damit nicht belegt. Schnelles Tippen, iOS 17 und 18, VoiceOver, Hardwaretastatur, Diktat und die übrigen Nachtests am echten Gerät stehen aus.

[BasedUITests.swift](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/mobile/ios/UITests/BasedUITests.swift) · [iOS-Bedientests](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/mobile/ios/UITests/BasedUITests.swift) im Simulator.

### [#611 · iPhone: was noch im Web oder gar nicht vorhanden ist](https://github.com/elija-7580/Based/issues/611)

**Teilnachweis** · Native Ansichten und Webbrücke existieren. Firmenanmeldung, Whiteboard, reichhaltige Mailentwürfe, iPad-Start sowie Zeitzonen und Kalendergesten sind nicht vollständig nativ nachgewiesen.

[mobile.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/mobile.md) · Dokument- oder Codeprüfung.

### [#612 · iPhone: drei Entscheidungen zur Bedienung](https://github.com/elija-7580/Based/issues/612)

**Entscheidung offen** · Tabellenpfad vorhanden. Direkte Zellbearbeitung, Apples Einfügeknopf und Fortsetzung eines Uploads nach Seitenwechsel brauchen jeweils eine Produktentscheidung.

[phone-native-table.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/phone-native-table.spec.ts) · Browser · 10 bestanden.

### [#613 · Android-Chat: Stop und angefangene Eingaben](https://github.com/elija-7580/Based/issues/613)

**Teilnachweis** · Entwurfslogik und der Chat-Test im Android-Emulator bestanden. Unbestätigte Tastatureingabe beim Wechsel und das Stoppen genau eines parallelen Laufs bleiben offen.

[DraftsTest.kt](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/android/app/src/test/java/com/friedrichulrich/based/DraftsTest.kt) · Android · 206 JVM-Tests und 3 Brückentests bestanden. Bedientest im Android-Emulator bestanden.

### [#614 · Formulare: am iPhone teilen und bei neuer Antwort benachrichtigen](https://github.com/elija-7580/Based/issues/614)

**Praxisnachweis offen** · Der Weblink ist vorhanden. Mobiler Zugriff außerhalb des WLANs, native Freigabe und Benachrichtigung nach einer neuen Antwort fehlen.

[form-link.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/form-link.spec.ts) · Browser · 2 bestanden.

### [#615 · Vorlagen: per Link teilen, Teamspace wählen, Werkzeug für Agenten](https://github.com/elija-7580/Based/issues/615)

**Teilnachweis** · Sammlung und Dateiaustausch sind der Ausgangspunkt. Freigabe per Link, Teamzugriff und Nutzung einer empfangenen Vorlage durch Agenten sind nicht durchgängig belegt.

[templates.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/templates.spec.ts) · Browser · 16 bestanden.

### [#618 · iPhone-App in den App Store bringen](https://github.com/elija-7580/Based/issues/618)

**Entscheidung offen** · TestFlight und lokale Release-Tests ersetzen keine Store-Freigabe. Zustimmung vor KI-Nutzung, Prüfserver, Texte und Bilder bleiben offen.

[mobile.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/mobile.md) · Dokument- oder Codeprüfung.

### [#619 · Android-App fertigstellen](https://github.com/elija-7580/Based/issues/619)

**Praxisnachweis offen** · Die Android-JVM und Brücke sind geprüft. Update-Signatur, Tastaturen, TalkBack, QR-Kopplung, zwei Geräte, ältere Android-Versionen und Play-Store-Abnahme fehlen.

[README.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/android/README.md) · Android · 206 JVM-Tests und 3 Brückentests bestanden.

### [#620 · Push-Mitteilungen auf iPhone und Android](https://github.com/elija-7580/Based/issues/620)

**Praxisnachweis offen** · Keine bestätigte Push-Zustellung bei geschlossener App für beide Plattformen. Lokale Hinweise und die Watch-Übertragung belegen diesen Weg nicht.

[mobile.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/mobile.md) · Dokument- oder Codeprüfung.

### [#621 · Apple Watch: Gerätetest und Arbeiten ohne Verbindung](https://github.com/elija-7580/Based/issues/621)

**Praxisnachweis offen** · Elf Watch-Tests und die iOS-Übergabe prüfen Übertragungslogik, Wiederholungen und Bestätigungen. Aufnahme ohne Netz auf echter Uhr bis zur späteren Übernahme bleibt offen.

[WatchCaptureTransferTests.swift](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/watch/Tests/WatchCaptureTests/WatchCaptureTransferTests.swift) · Watch · 11 Logiktests bestanden.

### [#622 · Notion-Workspace vollständig übernehmen](https://github.com/elija-7580/Based/issues/622)

**Praxisnachweis offen** · Die hybriden Importpfade müssen noch gegen einen vollständigen freigegebenen Export einschließlich Schaltflächen, Vorlagen, Relationen und Anhängen geprüft werden.

[notion-hybrid.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/notion-hybrid.spec.ts) · Browser · 6 bestanden.

### [#624 · Checkliste für die ersten Tage einschalten](https://github.com/elija-7580/Based/issues/624)

**Entscheidung offen** · Die Einführung ist als eigener Ablauf vorhanden. Ob sie standardmäßig aktiviert werden soll, ist weiterhin eine separate Entscheidung. Alle acht WebKit-Fehler der Einführung waren Zeitüberschreitungen. Beim Nachlauf auf neuem Port bestand der Fall mit deaktivierter Einführung. Der Breitentest lief erneut ins Zeitlimit.

[first-days.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/first-days.spec.ts) · Browser · 8 bestanden, 8 fehlgeschlagen.

### [#625 · Chat öffnet nach dem Schließen der Einstellungen manchmal nicht mit ⌘J](https://github.com/elija-7580/Based/issues/625)

**Teilnachweis** · Die Suite prüft Escape und danach das Chatkürzel. In einem WebKit-Fall verlangte der Abgleich bereits vor Escape eine Bestätigung für den geänderten Testserver. Der Claude-Fall bestand einzeln auf einem neuen Port. Das belegt weder einen behobenen Fokusfehler noch einen zuverlässigen Wechsel unter Last.

[server-model.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/server-model.spec.ts) · Browser · 3 bestanden, 1 fehlgeschlagen.

### [#626 · Android: Sprachnotiz nimmt manchmal nicht auf und nennt keinen Grund](https://github.com/elija-7580/Based/issues/626)

**Praxisnachweis offen** · Der Android-Test note bestand im Emulator ohne Audio. Er akzeptiert auch einen expliziten Fehler. Hängende Aufnahme und erfolgreicher erneuter Start mit Mikrofon bleiben offen.

[BasedUITest.kt](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/android/app/src/androidTest/java/com/friedrichulrich/based/BasedUITest.kt) · Bedientest im Android-Emulator bestanden.

### [#628 · Tempo: übrige Bremsen beseitigen](https://github.com/elija-7580/Based/issues/628)

**Teilnachweis** · WebKit lud beim Schnellstart 100 020 Blöcke statt weniger als 51 000. Die isolierte Wiederholung mit einem Prozess bestand unverändert. Damit bleibt die Ursache offen. Upload-Rückstand, Streaming und lange Coding-Sitzungen und die Bereinigung abgebrochener Sicherungen zusätzlich prüfen. Messungen am Mac und iPhone mit echtem Suchmodell stehen aus.

[scale-perf.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/scale-perf.spec.ts) · Browser · 3 bestanden, 1 fehlgeschlagen.

### [#629 · Microsoft 365 anbinden](https://github.com/elija-7580/Based/issues/629)

**Teilnachweis** · Der Microsoft-Adapter betrifft Kontakte. Für Mail, Kalender und Dateien ist damit keine vollständige Microsoft-365-Anbindung belegt.

[microsoft-contacts.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/src/microsoft-contacts.ts) · Dokument- oder Codeprüfung.

### [#630 · Mail: was gegenüber Apple Mail noch fehlt](https://github.com/elija-7580/Based/issues/630)

**Teilnachweis** · Kennzeichen, Farben und weitere Mailaktionen sind geprüft. Die im Ticket geforderten Kategorien sowie signierte und verschlüsselte Nachrichten bleiben offen.

[mail-extras.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/mail-extras.test.ts) · 5 bestandene Testfälle.

### [#631 · Suche: Gelerntes löschen und abgleichen, systemweit suchen](https://github.com/elija-7580/Based/issues/631)

**Teilnachweis** · Lernende Treffer sind ein Teil des Suchwegs. Einsicht, Löschung, Geräteabgleich, Lernen im Erwähnungsmenü und systemweiter Mac-Zugriff sind nicht zusammen nachgewiesen.

[find-habits.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/find-habits.spec.ts) · Browser · 6 bestanden.

### [#632 · Eine Suche über alles, auch Mailinhalte](https://github.com/elija-7580/Based/issues/632)

**Teilnachweis** · Ein Mailziel in der Navigation belegt keine Volltextindizierung. Ein nur im Nachrichtentext vorkommender Treffer samt Kontowechsel bleibt als Testfall offen.

[semantic-search.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/semantic-search.spec.ts) · Browser · 2 bestanden.

### [#633 · Meetings: Sprecher erkennen und Notizen automatisch anlegen](https://github.com/elija-7580/Based/issues/633)

**Teilnachweis** · Transkription und erneuter Versuch nach Fehler sind abgedeckt. Sprechertrennung und korrekte Zuordnung einer Notiz bei zwei Stimmen fehlen als Nachweis.

[meeting.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/meeting.test.ts) · 16 bestandene Testfälle.

### [#634 · Änderungen von Agenten nachvollziehen und begrenzen](https://github.com/elija-7580/Based/issues/634)

**Teilnachweis** · Undo meldet das Ergebnis am jeweiligen Schritt. Gesamtrücknahme, vollständiger Autorenverlauf und Live-Beobachtung des gesamten Laufs bleiben offen.

[undoSteps.test.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/chat/undoSteps.test.tsx) · 1 bestandener Testfall.

### [#635 · KI-Zugriff je Seite oder Objekt festlegen](https://github.com/elija-7580/Based/issues/635)

**Zielablauf unbelegt** · Werkzeugrechte existieren. Eine persönliche Sperre je Objekt, die auch Suche, Kontext und Anhänge berücksichtigt, ist nicht nachgewiesen.

[mcp-rights.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/mcp-rights.spec.ts) · Browser · 2 bestanden.

### [#636 · Chat ohne Speichern](https://github.com/elija-7580/Based/issues/636)

**Zielablauf unbelegt** · Der reguläre Chat speichert Verlauf und Bearbeitungen. Ein temporärer Modus ohne Verlauf und Gedächtnis ist nicht belegt.

[conversation.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/chat/conversation.test.ts) · 13 bestandene Testfälle.

### [#637 · Mac: auf Wunsch laufend mitlesen, was am Bildschirm wichtig ist](https://github.com/elija-7580/Based/issues/637)

**Entscheidung offen** · Gezielte Desktopsteuerung ist vorhanden. Die dauernde Bildschirmbeobachtung setzt eine eigene Entscheidung über Einwilligung, Pause und Löschung voraus.

[desktop-control.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/desktop-control.md) · Dokument- oder Codeprüfung.

### [#638 · Gedächtnis: täglich zusammenfassen und verdichten](https://github.com/elija-7580/Based/issues/638)

**Zielablauf unbelegt** · Erinnerungen lassen sich importieren. Ein täglicher Verdichtungslauf mit Quellen und späteren Korrekturen ist nicht nachgewiesen.

[memory-import.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/memory-import.test.ts) · 6 bestandene Testfälle.

### [#639 · GitLab und Linear wie GitHub anbinden](https://github.com/elija-7580/Based/issues/639)

**Zielablauf unbelegt** · Die geprüfte Integration verarbeitet GitHub-Ereignisse. GitLab und Linear brauchen jeweils eine eigenständige Abnahme bis zur Aufgabe.

[github.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/github.test.ts) · 14 bestandene Testfälle.

### [#640 · Telegram und Slack anbinden](https://github.com/elija-7580/Based/issues/640)

**Zielablauf unbelegt** · Für Telegram und Slack fehlen Belege für Lesen, Antworten und Aufgabenerzeugung. Die Beeper-Planung deckt keine direkte Anbindung ab.

[connections.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/connections.md) · Dokument- oder Codeprüfung.

### [#641 · Chat zwischen Menschen im Team](https://github.com/elija-7580/Based/issues/641)

**Zielablauf unbelegt** · Vorhandene Teamfunktionen koordinieren Agenten. Eine Unterhaltung zwischen zwei menschlichen Mitgliedern ist damit nicht belegt.

[team.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/team.spec.ts) · Browser · 24 bestanden.

### [#642 · „Verlinkt von“ an jedem Objekt zeigen](https://github.com/elija-7580/Based/issues/642)

**Teilnachweis** · Verweise auf Seiten und Blöcke sind vorhanden. Die Gegenrichtung für Aufgaben, Personen, Mails und Dateien bleibt je Objekttyp offen.

[Backlinks.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/components/Backlinks.tsx) · Dokument- oder Codeprüfung.

### [#644 · Datenbanken aus Feeds und anderen Quellen füllen](https://github.com/elija-7580/Based/issues/644)

**Zielablauf unbelegt** · Die Datenbankerstellung zeigt keinen regelmäßigen Feedabruf und keine Wiedererkennung bereits importierter Beiträge.

[database-create.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/database-create.spec.ts) · Browser · 4 bestanden.

### [#645 · Persönliche Ansichten in geteilten Datenbanken](https://github.com/elija-7580/Based/issues/645)

**Teilnachweis** · Gespeicherte Ansichten sind vorhanden. Zwei getrennte Nutzer mit eigenen Filtern und Sortierungen in derselben geteilten Datenbank sind nicht belegt.

[database-views.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/database-views.spec.ts) · Browser · 29 bestanden, 1 übersprungen.

### [#646 · Widgets für Mac und Handy](https://github.com/elija-7580/Based/issues/646)

**Praxisnachweis offen** · Die Uhrenkomplikation deckt keine frei gewählten Datenbankansichten als Widget ab. Aktualisierung, Zugriff und Rücksprung aus dem ergänzenden Kommentar fehlen auf Mac und Telefon. Ergänzung aus dem Kommentar · Offline- und Rechtewechsel, gesperrtes Gerät und Rücksprung zur gewählten Ansicht prüfen.

[watch.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/watch.md) · Dokument- oder Codeprüfung.

## Produktausbau und Fehlerberichte

### [#647 · „Was ist neu“ in der App](https://github.com/elija-7580/Based/issues/647)

**Zielablauf unbelegt** · Versionshinweise im Repository belegen keine einmalige Anzeige nach dem Update mit späterem Wiederaufruf in der App.

[releases](https://github.com/elija-7580/Based/tree/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/releases) · Dokument- oder Codeprüfung.

### [#648 · Seiten nach GitHub oder WordPress veröffentlichen](https://github.com/elija-7580/Based/issues/648)

**Zielablauf unbelegt** · Ein Freigabelink veröffentlicht keinen Beitrag über GitHub oder WordPress. Beide Zielsysteme bleiben separat offen.

[sharing.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/sharing.md) · Dokument- oder Codeprüfung.

### [#649 · Based für Windows und Linux](https://github.com/elija-7580/Based/issues/649)

**Praxisnachweis offen** · Es liegt keine geprüfte Installation samt Update auf Windows und Linux vor. Auch die Auswahl des Systems auf der Warteliste bleibt zu prüfen.

[platforms.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/platforms.md) · Dokument- oder Codeprüfung.

### [#650 · Agenten können alles, was Menschen in Based können](https://github.com/elija-7580/Based/issues/650)

**Teilnachweis** · Die Paritätsmatrix beschreibt vorhandene Werkzeuge und Restpunkte. Für den Gesamtabschluss fehlt der aktuelle Vergleich aller Bedienaktionen mit den ausführbaren Werkzeugen.

[agent-parity-matrix.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/agent-parity-matrix.md) · Dokument- oder Codeprüfung.

### [#651 · Lokale Modelle: Auswahl für Transkription und schnellere Laufzeit](https://github.com/elija-7580/Based/issues/651)

**Teilnachweis** · Whisper-Audioaufbereitung ist getestet. Ein Verweis auf Parakeet in der nativen Transkription belegt keine Auswahl im Produkt oder beschleunigte lokale Suche.

[whisper-transcriber.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/whisper-transcriber.test.ts) · 5 bestandene Testfälle.

### [#652 · Graph übersichtlicher und beständig anordnen](https://github.com/elija-7580/Based/issues/652)

**Teilnachweis** · Graphausrichtung ist vorhanden. Stabile Positionen nach Neustart mit großem Bestand und die Lesbarkeit unter Last sind nicht abschließend belegt.

[graph-layout.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/graph-layout.spec.ts) · Browser · 2 bestanden.

### [#653 · Oberfläche: einheitliche Bausteine, Bewegungen und Feinschliff](https://github.com/elija-7580/Based/issues/653)

**Teilnachweis** · Gemeinsame Bausteine und Bewegungsregeln existieren. Die frühere Restliste ist nicht durch einen vollständigen Sichtvergleich aller betroffenen Ansichten erledigt.

[elements.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/design/elements.md) · Dokument- oder Codeprüfung.

### [#654 · Whiteboard: die letzten beiden Ausbaustufen](https://github.com/elija-7580/Based/issues/654)

**Teilnachweis** · Das Board ist bedienbar. Die beiden älteren Ausbaustufen sind im GitHub-Ticket nur über BSD-268 und BSD-269 benannt. Für die Abnahme fehlen konkrete Sollfälle.

[board.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/board.spec.ts) · Browser · 68 bestanden.

### [#655 · Weitere Dateiformate in Based öffnen](https://github.com/elija-7580/Based/issues/655)

**Teilnachweis** · Bild und PDF sind Ausgangsformate. Eine verbindliche Liste zusätzlicher Formate mit Öffnungs- und Fehlerfällen fehlt.

[preview-match.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/preview-match.spec.ts) · Browser · 10 bestanden.

### [#656 · Startseite frei gestalten](https://github.com/elija-7580/Based/issues/656)

**Teilnachweis** · Die Wahl einer Startseite ist vorhanden. Ein frei konfigurierbares Layout einzelner Inhalte ist damit nicht bestätigt.

[home-start.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/home-start.spec.ts) · Browser · 12 bestanden.

### [#658 · Smart Inbox: Fotos, Scans und Notizen automatisch einordnen](https://github.com/elija-7580/Based/issues/658)

**Teilnachweis** · Die Erfassung beachtet Einwilligung und bereits bearbeitete Inhalte. Der Weg vom Foto über Texterkennung bis zur manuellen Korrektur des Zielorts bleibt offen.

[capture-filing.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/capture-filing.test.ts) · 8 bestandene Testfälle.

### [#659 · Unterstützer von GitHub Sponsors automatisch übernehmen](https://github.com/elija-7580/Based/issues/659)

**Zielablauf unbelegt** · Eine Sponsoring-Verknüpfung ist vorhanden. Sie weist keinen automatischen Abgleich der Unterstützerliste bei Änderungen nach.

[FUNDING.yml](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/.github/FUNDING.yml) · Dokument- oder Codeprüfung.

### [#660 · Ordner aus iCloud Drive in Based einbinden](https://github.com/elija-7580/Based/issues/660)

**Teilnachweis** · Ordnersync und Anhänge sind geprüft. Nur online verfügbare iCloud-Dateien und deren Nachladen auf dem Mac brauchen eine gesonderte Abnahme.

[folder-sync.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/folder-sync.test.ts) · 5 bestandene Testfälle.

### [#661 · Factory: Aufträge laufen durch Agenten, Menschen geben frei](https://github.com/elija-7580/Based/issues/661)

**Teilnachweis** · Vorschau und geprüfte Agentenpläne sind Teilfunktionen. Eine zusammenhängende Factory mit Quelle, Parallelitätslimit, selbständigem Abruf, Prüfung und menschlicher Freigabe bleibt unbelegt.

[agents-run-preview.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/agents-run-preview.spec.ts) · Browser · 2 bestanden.

### [#662 · Orchestrierung: passende Agenten wählen und live zusehen](https://github.com/elija-7580/Based/issues/662)

**Teilnachweis** · Die Squad-Karte zeigt Zuständigkeiten. Für die automatische Verteilung und Live-Aktualisierung bei Übergabe, Fehler und Abbruch fehlt der durchgehende Nachweis.

[squad-map.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/squad-map.spec.ts) · Browser · 4 bestanden.

### [#663 · Coding-Agenten vom Handy aus steuern](https://github.com/elija-7580/Based/issues/663)

**Praxisnachweis offen** · Mobile Anfragen sind vorhanden. Ein echter mobil gestarteter Coding-Auftrag bis zur Freigabe am Telefon ist nicht abgenommen.

[phone-native-requests.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/phone-native-requests.spec.ts) · Browser · 8 bestanden.

### [#664 · Zwischen offenen Tabs mit der Tastatur wechseln](https://github.com/elija-7580/Based/issues/664)

**Teilnachweis** · Vorhandene Tabs und Navigation sind kein Nachweis eines tastaturbedienten Umschalters in Reihenfolge der letzten Nutzung. Im gesonderten WebKit-Fall für zwei Browser-Tabs erschien der neu angelegte Eintrag nicht rechtzeitig. Ein zweiter Test für das Wiederöffnen von Tabs überschritt 90 Sekunden.

[tabs.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/tabs.spec.ts) · Browser · 4 bestanden, 2 fehlgeschlagen.

### [#666 · Karten als Stapel durchgehen](https://github.com/elija-7580/Based/issues/666)

**Zielablauf unbelegt** · Bestehende Datenbankansichten belegen keinen Kartenstapel mit einzelnem Durchgehen und Wiederaufnahme.

[database-views.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/database-views.spec.ts) · Browser · 29 bestanden, 1 übersprungen.

### [#667 · Automationen im Hintergrund dauerhaft verlässlich machen](https://github.com/elija-7580/Based/issues/667)

**Praxisnachweis offen** · Die automatisierte Belastungsprüfung zählt Eingaben über Wiederholungen. Der geforderte Betrieb über einen realen Tag mit Mail, Kalender, Briefing und Rückfragen bleibt offen.

[automation-soak.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/automation-soak.test.ts) · 3 bestandene Testfälle.

### [#668 · Bezahlter Server für Privatnutzer](https://github.com/elija-7580/Based/issues/668)

**Entscheidung offen** · Für das bezahlte Angebot fehlen die Festlegung von Leistungsumfang und Preis sowie der anschließende Betriebsnachweis.

[server.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/server.md) · Dokument- oder Codeprüfung.

### [#669 · Website und Auffindbarkeit weiterführen](https://github.com/elija-7580/Based/issues/669)

**Praxisnachweis offen** · Die im Ticket vorgesehene Wirkungsmessung Mitte Januar 2027 liegt nach dem Prüfstichtag. Verzeichniseinträge und Messwerte sind separat offen.

[website-claims.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/website-claims.md) · Dokument- oder Codeprüfung.

### [#670 · Abgleich Ende zu Ende verschlüsselt und Hosting in der EU](https://github.com/elija-7580/Based/issues/670)

**Entscheidung offen** · Das Synchronisationsprotokoll allein beantwortet nicht, welche Inhalte ein gehosteter Agent verarbeiten darf. Produktumfang und EU-Betrieb sind zu klären.

[sync-protocol.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/sync-protocol.md) · Dokument- oder Codeprüfung.

### [#673 · Neues aus Update 17 und 18 an echten Geräten prüfen](https://github.com/elija-7580/Based/issues/673)

**Praxisnachweis offen** · Browserfälle ersetzen die Abnahme von markiertem Text, Mac-Oberfläche, Absenderwechsel und Gerätefreigabe lokaler Konten im installierten Build nicht.

[mac-access.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/mac-access.spec.ts) · Browser · 18 bestanden.

### [#674 · Diktieren mit echter Stimme an iPhone, Android und Mac prüfen](https://github.com/elija-7580/Based/issues/674)

**Praxisnachweis offen** · Unterbrechungen, Wiederholungen und Tastatursprache sind in der iOS-Logik geprüft. Echte deutsche und englische Sprache einschließlich Pausen und Abbruch fehlt auf allen drei Plattformen.

[chatDictation.test.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/chat/chatDictation.test.tsx) · 1 bestandener Testfall.

### [#675 · Kalenderkonten, die nur am Mac liegen, auf allen Geräten nutzen](https://github.com/elija-7580/Based/issues/675)

**Teilnachweis** · Die Gerätefreigabe von Mailkonten ist ein Vergleichsfall. Der am Mac eingerichtete Kalender muss auf dem zweiten Gerät separat lesbar und aktualisierbar sein.

[mail-mac-accounts.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/mail-mac-accounts.spec.ts) · Browser · 4 bestanden.

### [#676 · Gedächtnis: aus Freigaben, Kommentaren und Rückmeldungen lernen](https://github.com/elija-7580/Based/issues/676)

**Teilnachweis** · Entscheidungen unterscheiden eigene und fremde Änderungen. Regelvorschläge nach mehreren Freigaben, Kommentare und Rückmeldungen mit einem echten Modell bleiben unbelegt.

[decisions.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/decisions.test.ts) · 20 bestandene Testfälle.

### [#677 · Einfache Tabelle in eine Datenbank umwandeln](https://github.com/elija-7580/Based/issues/677)

**Zielablauf unbelegt** · Der einfache Tabellenblock ist vorhanden. Die verlustfreie Umwandlung mit leeren Zellen, Reihenfolge und Rücknahme ist nicht nachgewiesen. Beim Editieren ergab sich in beiden Browsern „QuietVery!“ statt „Very!uiet“. Die Cursorposition gesondert untersuchen.

[simple-table.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/simple-table.spec.ts) · Browser · 24 bestanden, 2 fehlgeschlagen.

### [#678 · Alte Pull Requests aufräumen](https://github.com/elija-7580/Based/issues/678)

**Konkreter Befund** · Die neun benannten PRs 464, 466 und 468 bis 474 sind weiterhin offen. Die Schließung ist eine gesonderte Änderung am Projekt. Keiner wurde in diesem Prüflauf geschlossen.

[Pull Requests](https://github.com/elija-7580/Based/pulls?q=is%3Apr+is%3Aopen) · GitHub · Liste der offenen PRs vom Prüftag.

### [#679 · Chat findet neu angelegte Seiten vor dem Abgleich nicht und verwirft lokale Seitenlinks](https://github.com/elija-7580/Based/issues/679)

**Konkreter Befund** · Reproduziert mit einer frisch angelegten SQLite-Testseite. read_page lieferte den Testinhalt. open_link scheiterte für dieselbe Kennung, da der Worker callSync statt des asynchronen Aufrufs verwendet. Die Verzögerung vor dem Server-Push bleibt separat offen.

[chat.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/worker/chat.ts#L139) · Isolierte Gegenprobe fehlgeschlagen.

### [#680 · iPad: Chat und Seitenfenster verdecken das Schließen, weitere Fehler](https://github.com/elija-7580/Based/issues/680)

**Praxisnachweis offen** · Im nativen iPad-Test bestand die Tabellenbearbeitung mit normaler und großer Schrift. Im Hochformat zeigte das Bild vor der Schriftvergrößerung ein einzelnes Sortiermenü. Die Doppelung mit vergrößerter Schrift, der Chatkopf aus der Inbox, das seitliche Seitenfenster und die Suchmarkierung sind noch zu prüfen.

**Nachtrag 01.01.2027** · iPad Air 11 Zoll (M3), iOS 26.5 im Simulator, Schrift „AccessibilityM“. Alle vier Punkte traten auf main (3e7fcb56e) noch auf und sind behoben. testPadOverlays prüft Schließen der Zeile und des Chats mit offener Tastatur, einfache Auswahllisten beim Sortieren und die Suche nach „Säge“. Die Suche zeigt genaue Treffer zuerst. Ungefähre („Pages“) bleiben darunter stehen, und genaue Treffer markieren kein ähnliches Wort.

[ipad-touch.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/ipad-touch.spec.ts) · Browser · 10 bestanden. [iOS-Bedientests](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/mobile/ios/UITests/BasedUITests.swift) im Simulator.

### [#681 · iPhone SE mit größter Schrift: abgeschnittene und verdeckte Texte](https://github.com/elija-7580/Based/issues/681)

**Praxisnachweis offen** · testFieldsLargest bestand auf dem simulierten iPhone SE der dritten Generation. Bei größter Schrift lagen die Eingaben für Ask und Chat im sichtbaren Bereich. Monatsname, untere Leiste, Stiftmenü und Ersteinrichtung sind damit noch nicht vollständig geprüft.

Nachtrag 02.01.2027: Monatsname, untere Knöpfe, Stiftmenü und erster Start sind behoben und mit testLargest, testAFirstStartLargest und testCalendarLongMonth am simulierten iPhone SE geprüft. Einfügen in Titel und Text prüft testPaste am iPhone. Offen: echtes Gerät, VoiceOver und die Tippflächen von Zurück und More: iOS meldet dort 36 × 36 pt, am Rand angetippt wurden sie nicht.

[BasedUITests.swift](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/mobile/ios/UITests/BasedUITests.swift) · [iOS-Bedientests](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/mobile/ios/UITests/BasedUITests.swift) im Simulator.

### [#682 · Android: Datenbank umbenennen, /table und Anzeige bei 200 % Schrift](https://github.com/elija-7580/Based/issues/682)

**Praxisnachweis offen** · Der Android-Test views bestand für Liste und Ansichtswechsel. Umbenennen, Zielansicht nach /table und verdeckte Inhalte bei 200 Prozent Schrift sind damit nicht visuell bestätigt.

[PageTableTest.kt](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/android/app/src/test/java/com/friedrichulrich/based/PageTableTest.kt) · Android · 206 JVM-Tests und 3 Brückentests bestanden. Bedientest im Android-Emulator bestanden.

## Navigation, Teams und CRM

### [#691 · Main Agent: ein dauerhaftes persönliches Gespräch für alle Projekte](https://github.com/elija-7580/Based/issues/691)

**Teilnachweis** · Ein laufendes Gespräch kann einen Auftrag auslösen. Der getestete lesende Check-in belegt keinen vollständigen Wechsel zwischen Mac und iPhone mit zwei parallelen Projekten und Ruhezeiten. Teilbelege für Gesprächsverlauf im Hauptchat, Projektübergabe, Check-in ohne Schreibzugriff. Ohne vollständigen Nachweis · Wiederaufnahme auf anderem Gerät, Zwei Projekte mit offener Frage.

[main-conversation.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/main-conversation.test.ts) · 5 bestandene Testfälle.

### [#697 · Eigenen Coding-Bereich entfernen und Entwicklungsarbeit direkt im Projektchat ermöglichen](https://github.com/elija-7580/Based/issues/697)

**Konkreter Befund** · Die Coding-Suite scheiterte in Chromium und WebKit unter anderem beim Sitzungsziel und der Modusauswahl. Erhalt alter Links, Arbeitsordner, Terminal, Diffs und Neustart auf beiden Geräten bleiben offen. Ergänzung aus dem Kommentar · Terminal unter Last, Links außerhalb des Ausschnitts und parallele Sitzungen auf Mac und iPhone vergleichen. Teilbelege für Projektwahl und Ordner, Alte Links und Sitzungen, Terminal und Diffs. Ohne vollständigen Nachweis · Gruppierung, Getrennte Arbeitsordner, Neustart am Ziel, Einheitlicher Sitzungsbezug, Drei parallele Sitzungen.

[coding.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/coding.spec.ts) · Browser · 6 bestanden, 12 fehlgeschlagen.

### [#698 · Agents: Zuständigkeiten, laufende Arbeit und Konfiguration verständlich gliedern](https://github.com/elija-7580/Based/issues/698)

**Teilnachweis** · Team, Läufe und Konfiguration sind auffindbar. Die durchgängige Zuordnung zu Leitung, aktueller Arbeit und Rückweg bei leerem und stark belegtem Workspace ist nicht abgenommen. Teilbelege für Leitung und Zuständigkeit, Laufübersicht, Konfiguration. Ohne vollständigen Nachweis · Rückweg zum Projekt, Leerer und voller Bestand.

[team.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/team.spec.ts) · Browser · 24 bestanden.

### [#702 · Home – welche Inhalte wann erscheinen, wie sie aussehen und wann sie verschwinden](https://github.com/elija-7580/Based/issues/702)

**Teilnachweis** · Tagesansicht und Prioritätslogik sind getestet. Der ergänzte erste Bildschirm mit genau einer nächsten Handlung, identischen Inbox-Zählern und konkurrierenden Nachfragen braucht noch einen Sichtvergleich. Ergänzung aus dem Kommentar · 900 und 1440 Pixel, beide Farbschemata, leerer Tag, viele Issues, lange Frage und Projekt ohne Repository prüfen. Teilbelege für Relevanz der Entscheidungen, Tagespriorität, Abgleich mit Inbox, Letzte Arbeit. Ohne vollständigen Nachweis · Gemischter Testtag.

[home-priorities.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/home-priorities.test.ts) · 8 bestandene Testfälle.

### [#709 · Home – festlegen, wann eine Nachricht zum Projekt, zur Seite, Aufgabe oder Erinnerung wird](https://github.com/elija-7580/Based/issues/709)

**Teilnachweis** · Die Ergebnislogik unterscheidet veränderte, fehlgeschlagene und rein lesende Aufrufe. Die gemeinsame Identität über Home, Inbox, Projekt und Chat einschließlich unklarem Ziel ist noch nicht durchgängig belegt. Teilbelege für Kontext ohne Auftrag, Verknüpftes Ergebnis. Ohne vollständigen Nachweis · Unklares Ziel, Durchgängige Identität, Vergleich Home und Chat.

[run-outcome.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/run-outcome.test.ts) · 15 bestandene Testfälle.

### [#716 · Chat auf Mac und iPhone – Kontextbelegung am Modell anzeigen und verständlich erklären](https://github.com/elija-7580/Based/issues/716)

**Praxisnachweis offen** · Der Kontextring zeigt im Web gemessene Details. Dass Modellbelegung, Abo und Kosten am Mac und iPhone mit demselben Gespräch konsistent erscheinen, ist nicht geprüft. Teilbelege für Ring am Modell, Messwert und Herkunft. Ohne vollständigen Nachweis · Trennung von Kontingent und Nutzung, Mac und iPhone.

[ContextRing.test.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/chat/ContextRing.test.tsx) · 1 bestandener Testfall.

### [#727 · CRM pflegt sich aus Kommunikation und Kalender: nachvollziehbare Vorschläge statt Datenpflege](https://github.com/elija-7580/Based/issues/727)

**Teilnachweis** · Das CRM verwaltet eindeutige Beziehungen. Der Weg von autorisierter Mail und Meeting über einen belegten Vorschlag bis zur bestätigten, korrigierbaren Änderung ohne Überschreiben fehlt. Teilbelege für Verknüpfte Historie. Ohne vollständigen Nachweis · Vorschläge aus Quellen, Herkunft und Zeitpunkt, Manuelle Änderungen, Firma mit 100 Kontakten.

[crm.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/crm.test.ts) · 26 bestandene Testfälle.

### [#728 · Workspace- und Identitätsgrenzen für Private und Organisationen verbindlich machen](https://github.com/elija-7580/Based/issues/728)

**Praxisnachweis offen** · Konten und Geräte sind vorhanden. Der geforderte Wechsel zwischen privatem und zwei Organisationsbereichen mit getrennten Entwürfen und Offline-Rückkehr ist nicht abgenommen. Teilbelege für Eindeutige Identität, Mitgliedschaft je Dienst. Ohne vollständigen Nachweis · Getrennte Entwürfe, Zwei Organisationen, Offline-Wechsel, Solo-Einstieg.

[accounts.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/accounts.spec.ts) · Browser · 12 bestanden.

### [#729 · Organisationsrechte für CRM, Projekte, Dateien und Agenten konsistent durchsetzen](https://github.com/elija-7580/Based/issues/729)

**Teilnachweis** · Entziehen einzelner Administratorfreigaben ist geprüft. Die gemeinsame Rollenmatrix für CRM, Datenbankzeilen, Projekte, Dateien und Agenten ist nicht vollständig belegt. Teilbelege für Rollen und Zuständigkeit, Widerruf. Ohne vollständigen Nachweis · Sichtbarkeit je Eintrag, Rechte über alle Zugriffswege, Rollenmatrix.

[members-given.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/members-given.test.ts) · 3 bestandene Testfälle.

### [#730 · Organisationsrichtlinien und sichere Agentenarbeit pro Workspace](https://github.com/elija-7580/Based/issues/730)

**Teilnachweis** · Die Richtlinienlogik verschärft bestehende Regeln. Vererbte Vorgaben für Konten, Modelle, Kosten und Aktionen über zwei getrennte Workspaces sind nicht gemeinsam abgenommen. Teilbelege für Richtlinienvererbung, Entwurf und Ausführung. Ohne vollständigen Nachweis · Identität je Lauf, Kosten und Freigaben, Zwei Workspaces.

[company-policy.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/company-policy.test.ts) · 35 bestandene Testfälle.

### [#731 · Eigene Mail-, Kalender-, Kontakte- und AI-Verbindungen je Teammitglied](https://github.com/elija-7580/Based/issues/731)

**Praxisnachweis offen** · Freigegebene Konten sind vorhanden. Zwei getrennte Mitglieder mit eigenen Identitäten und ausdrücklich geteilter Quelle sind für Suche, Benachrichtigung, Agent und Versand offen. Teilbelege für Kontoinhaber und Workspace, Persönliche Dienste. Ohne vollständigen Nachweis · Quellenzugriff, Sendende Identität, Zwei Personen und Teamkonto.

[shared-accounts.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/shared-accounts.spec.ts) · Browser · 22 bestanden.

### [#732 · Durchgängiger CRM-zu-Projekt-Workflow für Freelancer und Teams](https://github.com/elija-7580/Based/issues/732)

**Teilnachweis** · Regeln für Aufgabenstatus und Zuständigkeit sind geprüft. Anfrage, Deal, bestätigte Projektanlage, Agentenübergabe und genau einmaliges Nachfassen fehlen als zusammenhängender Ablauf. Teilbelege für Kontakt bis Aufgabe. Ohne vollständigen Nachweis · Projekt aus Deal, Einmaliges Nachfassen, Begrenzte Agentenaufgabe, Ende-zu-Ende-Fall.

[task-workflow.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/task-workflow.test.ts) · 2 bestandene Testfälle.

### [#733 · Business-Pilot-Gate: Mehrgerätebetrieb, Wiederherstellung und nachgewiesene Zuverlässigkeit](https://github.com/elija-7580/Based/issues/733)

**Praxisnachweis offen** · Im WebKit-Lauf hielt die Abfrage zum Serverwechsel den Abgleich an. Ein Zweigerätetest ist kein Pilot mit drei bis zehn Mitgliedern. Reale Messwerte, Einsatz über mehrere Rollen, Upgrade und Wiederherstellung fehlen. Im isolierten Nachlauf erschien das App-Grundelement nicht innerhalb von 30 Sekunden. Keine bestätigte Ursache. Teilbelege für Unterbrechung und Neustart, Migration und Rückkehr. Ohne vollständigen Nachweis · Pilotgruppe, Kundenablauf, Gerätemessungen.

[two-devices.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/two-devices.spec.ts) · Browser · 1 bestanden, 1 fehlgeschlagen.

### [#734 · Sales- und Operations-Dashboards auf dem bestehenden Datenmodell](https://github.com/elija-7580/Based/issues/734)

**Teilnachweis** · Die Verkaufsansicht ist vorhanden. Vergleich mit bekannten Summen, Währungstrennung, gespeicherten Sichten und Rechten für die Leitung steht aus. Teilbelege für Prognose und Pipeline. Ohne vollständigen Nachweis · Währungen, Sichten und Rollen, Kontrollsummen, Leitungsfragen.

[sales.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/src/crm/sales.ts) · Dokument- oder Codeprüfung.

### [#735 · CRM-Migration und Rückexport aus gängigen Unternehmenssystemen](https://github.com/elija-7580/Based/issues/735)

**Teilnachweis** · Der CSV-Test löst Relationen auf. VCF, wiederholbare Zuordnung, 10.000 Kontakte sowie vollständiger Rückexport und Wiederimport sind nicht zusammen nachgewiesen. Teilbelege für Vorschau und Zuordnung. Ohne vollständigen Nachweis · Externe IDs, Quellsysteme, 10.000 Kontakte, Verlustfreier Rückweg.

[csv-relation-import.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/core/test/csv-relation-import.test.ts) · 3 bestandene Testfälle.

### [#736 · Enterprise-Governance: Betriebsrollen, Audit, Retention und Offboarding](https://github.com/elija-7580/Based/issues/736)

**Teilnachweis** · Die Aufbewahrungsfrist für Protokolle ist getestet. Provisionierung, Austritt, Audit, Löschung und Supportverfahren brauchen eine gemeinsame Betriebsabnahme. Teilbelege für Auditverlauf, Aufbewahrung und Rücksicherung. Ohne vollständigen Nachweis · Eintritt und Austritt, Betriebsdokumentation, Rollenwechsel.

[audit-retention.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/audit-retention.test.ts) · 5 bestandene Testfälle.

### [#737 · Progressive Einrichtung: Personal, Freelancer/Founder und Team](https://github.com/elija-7580/Based/issues/737)

**Teilnachweis** · Die Einführung ist vorhanden. Die drei veränderbaren Einstiege mit passender Vorlage und einem vollständig durchgespielten Solo- und Teamfall sind nicht nachgewiesen. Teilbelege für Gleiche Datenbasis. Ohne vollständigen Nachweis · Nutzungstiefe, Firmeneinstieg, Erste Solo-Aufgabe, Funktionsgerechte Hinweise.

[first-days.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/first-days.spec.ts) · Browser · 8 bestanden, 8 fehlgeschlagen.

## Arbeitsabläufe und Projekte

### [#787 · Mail – Fälligkeit und Priorität direkt beim Anlegen einer Aufgabe setzen](https://github.com/elija-7580/Based/issues/787)

**Teilnachweis** · Der Server prüft die zuvor bestätigten Mailaufgaben. Priorität und Fälligkeit im Dialog sowie Rücksprung bei zwei gleichlautenden Betreffzeilen aus verschiedenen Konten sind offen. Teilbelege für Aufgabe und Rückverweis. Ohne vollständigen Nachweis · Datum und Priorität, Anzeige nach Neustart, Berechtigter Rückweg, Zwei Mailkonten.

[mail-task-set.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/mail-task-set.test.ts) · 1 bestandener Testfall.

### [#788 · Eigene Based-Kalendertermine per @ in Chat und Kommentaren verlinken](https://github.com/elija-7580/Based/issues/788)

**Teilnachweis** · Die Kalenderwerkzeuge arbeiten mit Terminen und verknüpften Aufgaben. Stabile Serieninstanzen in den drei Erwähnungsmenüs einschließlich gerätegebundener Quellen sind nicht belegt. Teilbelege für Stabile Instanz. Ohne vollständigen Nachweis · Erwähnung an drei Orten, Keine Nebenwirkung, Lokale Ausnahme, Picker und Escape.

[calendar-workspace-tools.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/calendar-workspace-tools.test.ts) · 7 bestandene Testfälle.

### [#789 · Globale Suche nach Inhaltstyp filtern und „Nur Titel“ konsistent anwenden](https://github.com/elija-7580/Based/issues/789)

**Teilnachweis** · QuickFind unterstützt „Nur Titel“, Seite und Zeit. Die Filterstruktur enthält keinen entsprechenden allgemeinen Inhaltstyp. Kombination und verspätete Treffer bei Typwechsel bleiben offen. Teilbelege für Filter vor Begrenzung. Ohne vollständigen Nachweis · Inhaltstyp, Veraltete Treffer, Gleiche Begriffe.

[quickFindFilters.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/shell/quickFindFilters.ts) · Dokument- oder Codeprüfung.

### [#790 · Im Teamchat einen Agenten gezielt ansprechen und im selben Thread weiterarbeiten](https://github.com/elija-7580/Based/issues/790)

**Zielablauf unbelegt** · Eine Agentenzuweisung ist vorhanden. Im menschlichen Teamgespräch fehlen der bestätigte Aufruf genau eines Agenten und die im Kommentar verlangte Ergebnisübergabe an ein zweites Mitglied. Ergänzung aus dem Kommentar · Übergabe, Korrektur durch ein zweites Mitglied und Vorschau nach Rechtewechsel im selben Thread prüfen. Ohne vollständigen Nachweis · Adressierung, Kontext im Thread, Ergebnis im Gespräch, Wiederzustellung, Mitglieder und Rollen.

[team.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/team.spec.ts) · Browser · 24 bestanden.

### [#791 · CRM – Firmenliste nach der Phase einer gewählten Pipeline gruppieren](https://github.com/elija-7580/Based/issues/791)

**Teilnachweis** · Die Firmenliste ist vorhanden. Zwei Pipelines mit abweichender Phase derselben Firma, parallele Boardänderung, Suche und Archivfilter sind nicht gemeinsam belegt. Teilbelege für Pipelinewahl. Ohne vollständigen Nachweis · Phasenfolge, Boardabgleich, Suche und Archiv, Zwei Pipelines.

[people-list.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/people-list.spec.ts) · Browser · 12 bestanden.

### [#792 · Offene Agentenentscheidungen auf Mac und iPhone einzeln durchgehen](https://github.com/elija-7580/Based/issues/792)

**Teilnachweis** · Sechs Webfälle prüfen Position, parallele Antworten, Status und Schutz vor erneuter Eingabe. Die Swift-Probe mit zwölf Fragen aus drei Projekten bestand. Rückkehr zur Scrollposition und gehaltene Touch-Geste am iPhone bleiben offen. Teilbelege für Einstieg und Listenposition, Stabile Frage, Navigation und Bestätigung, Parallele Entscheidung, Zwölf Fragen und Touchschutz.

[DecisionReview.test.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/inbox/DecisionReview.test.tsx) · 6 bestandene Testfälle.

### [#793 · Pro Abnahmekriterium zeigen, was ein Agent tatsächlich geprüft hat](https://github.com/elija-7580/Based/issues/793)

**Teilnachweis** · Stabile IDs, verspätete Ergebnisse und die gemeinsame Anzeige in Plan und Lauf sind getestet. Die Oberfläche bezeichnet die Belege als manuell und auf diesen Tab beschränkt. Automatische Versionsprüfung und Projektchat bleiben offen. Teilbelege für Version und Beleg, Ausführung und Prüfung, Zusammenfassung und Zugriff, Entwertung, Verspätetes Ergebnis.

[AcceptanceChecks.test.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/team/AcceptanceChecks.test.tsx) · 4 bestandene Testfälle.

### [#794 · Bei automatischer Modellwahl Abo-Limits und nächste Verfügbarkeit berücksichtigen](https://github.com/elija-7580/Based/issues/794)

**Teilnachweis** · Das Zeitfenster, getrennte Konten, Warnung statt Sperre, erneute Prüfung und einmalige Fortsetzung nach Neustart sind getestet. Anzeige des Wartegrunds und ausdrücklich erlaubter Anbieterwechsel brauchen noch den gemeinsamen Produktnachweis. Teilbelege für Zulässige Konten, Warnung und Sperre, Feste Wahl und Ausweichregel, Wartehinweis und Fortsetzung, Kontrollierte Uhr.

[routine-quota.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/routine-quota.test.ts) · 8 bestandene Testfälle.

### [#795 · Erfolgreichen Agentenplan als versionierten Projektablauf wiederverwenden](https://github.com/elija-7580/Based/issues/795)

**Teilnachweis** · Die Tests bestätigen die übernommenen Skills, fehlende Berechtigung, Zyklen, Deaktivierung und laufende Fassungen. Die Bindung einer bestehenden Routine an eine ausdrücklich gewählte Version ist noch nicht nachgewiesen. Teilbelege für Geprüfte Vorlage, Eingabe im Zielprojekt, Deaktivierung, Zwei Projekte und Versionswechsel. Ohne vollständigen Nachweis · Routine an Version binden.

[workflows.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/workflows.test.ts) · 5 bestandene Testfälle.

### [#796 · Neue Hintergrundaufträge gezielt auf geeignete eigene Rechner verteilen](https://github.com/elija-7580/Based/issues/796)

**Konkreter Befund** · Vier Tests prüfen Gerätevorschlag und lokale Nachprüfung. Die Importprüfung findet das Modul ausschließlich im Test des Moduls. Eine dauerhafte Zuteilung aus einem echten Projekt über den Scheduler ist damit nicht belegt. Teilbelege für Koordinator und feste Ziele, Eignung und Kapazität, Dauerhafte Bindung, Zwei Rechner. Ohne vollständigen Nachweis · Wartezustand.

[device-placement.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/device-placement.test.ts) · 4 bestandene Testfälle.

### [#797 · Im Projektchat eine Stelle in der Vorschau markieren und gezielt ändern lassen](https://github.com/elija-7580/Based/issues/797)

**Teilnachweis** · Markierungen in einer isolierten HTML-Vorschau, gleiche Beschriftungen, Größenwechsel und abgelehnter Entwurf sind geprüft. Tastatur und Touch bis zur einmaligen Zustellung ins Ursprungsprojekt bleiben offen. Teilbelege für Bereich und Text, Gemeinsamer Auftrag, Ungültige Markierungen, Isolierte Vorschau, Versand und Abbruch.

[PreviewNotes.test.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/chat/PreviewNotes.test.tsx) · 2 bestandene Testfälle.

### [#798 · Eigene Live-Ansichten neben dem Projektchat anheften](https://github.com/elija-7580/Based/issues/798)

**Teilnachweis** · ProjectActivity bindet offene, laufende und wartende Vorgänge an Projekt und Konto. Die Tests trennen Konten und entziehen Ansichten. Eine frei gewählte Baukastenansicht mit Agentenvorschlag und Quellenvorschau ist nicht belegt. Teilbelege für Aktive Läufe, Persönliche Auswahl, Widerruf und Löschen, Projektwechsel auf kleinem Gerät. Ohne vollständigen Nachweis · Konfigurierbare Ansicht.

[ProjectActivity.test.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/chat/ProjectActivity.test.tsx) · 4 bestandene Testfälle.

### [#799 · Gemeinsam geplante Pull Requests vor dem Merge zusammen prüfen](https://github.com/elija-7580/Based/issues/799)

**Konkreter Befund** · Drei lokale Repositorytests bestehen für Kombinationsfehler, Konflikt, geänderte Basis und Abbruch. Das Modul wird nur im Test importiert. Die Auswahl und der ausdrückliche Start im Projekt fehlen als Produktnachweis. Teilbelege für Isolierte Prüfung, Konflikt und Status, Veraltete Kombination, Temporäres Repository. Ohne vollständigen Nachweis · Auswahl und Start.

[pull-combination.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/pull-combination.test.ts) · 3 bestandene Testfälle.

### [#826 · Chat-Kontext nach Quellen und Verlauf aufschlüsseln und im Gespräch lesbar halten](https://github.com/elija-7580/Based/issues/826)

**Teilnachweis** · Der Kontextwert bleibt nach erneutem Öffnen beim richtigen Ziel. Eine nachvollziehbare Aufteilung nach allen Quellen samt Öffnen und schmaler Mac-Darstellung ist durch den Messwert nicht belegt. PR 889 ist offen. Teilbelege für Platz und Herkunft, Chat- und Modellwechsel. Ohne vollständigen Nachweis · Quellanteile, Zuwachs und Verdichtung, Quellen öffnen.

[contextReading.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/chat/contextReading.test.ts) · 4 bestandene Testfälle.

## Kommunikation und Assistenz

### [#831 · Beeper als optionale, zunächst nur lesende Nachrichtenquelle auf Mac und Server verbinden](https://github.com/elija-7580/Based/issues/831)

**Zielablauf unbelegt** · Im aktiven Web-, Server- und Agentencode wurde kein Beeper-Adapter gefunden. Gerätebindung, Auswahl einzelner Chats, Leserechte und nachträgliche Verlaufsübernahme aus dem Kommentar bleiben offen. Ergänzung aus dem Kommentar · Ältere Antworten nachladen, Änderungen und Löschung übernehmen, Verfügbarkeit ohne eingeschalteten Mac getrennt ausweisen. Ohne vollständigen Nachweis · Kontostand, Freigegebene Chats, Lesemodus, Lokale Gerätebindung, Nachrichtenidentität, Zwei Konten und Widerruf.

[connections.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/connections.md) · Dokument- oder Codeprüfung.

### [#832 · Beeper-Nachrichten gemeinsam mit Mail in Inbox und Suche anzeigen](https://github.com/elija-7580/Based/issues/832)

**Zielablauf unbelegt** · Die Inbox vereinigt Vorgänge aus vorhandenen Quellen. Ohne bestätigten Beeper-Eingang sind die Zuordnung zu For you und Alle sowie aktualisierte Nachrichten nicht abgenommen. Ohne vollständigen Nachweis · Suche und Inbox, Gruppierung, Lokaler Status, Kontotrennung, Mac und iPhone.

[inbox-unified.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/inbox-unified.test.ts) · 15 bestandene Testfälle.

### [#833 · Gelesene und gesendete Beeper-Nachrichten im Tagesbriefing berücksichtigen](https://github.com/elija-7580/Based/issues/833)

**Zielablauf unbelegt** · Der Briefing-Test erhält ältere Agentenergebnisse. Gelesene und gesendete Messenger-Nachrichten sowie spätere Nachlieferungen haben noch keinen bestätigten Quellenpfad. Ohne vollständigen Nachweis · Änderungen je Konto, Einheitlicher Stand, Quellen zusammenführen, Lücken, Terminänderung.

[briefing-sources.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/briefing-sources.test.ts) · 8 bestandene Testfälle.

### [#834 · Beeper-Gespräche passenden Personen, Firmen und Projekten zuordnen](https://github.com/elija-7580/Based/issues/834)

**Zielablauf unbelegt** · Der Mailtest erkennt Korrespondenten. Die wieder lösbare Zuordnung eines Messenger-Chats zu gleichnamigen Kontakten, Firmen und Projekten ist nicht bestätigt. Ohne vollständigen Nachweis · Adapter, Bestätigte Verknüpfung, Gruppenabsender, Chronik, Gleiche Namen.

[mail-correspondents.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/mail-correspondents.test.ts) · 1 bestandener Testfall.

### [#835 · Offene Zusagen und ausstehende Antworten aus Beeper-Chats nachverfolgen](https://github.com/elija-7580/Based/issues/835)

**Teilnachweis** · Die Logik stellt einmalig eine Frage und berücksichtigt Korrekturen. Eigene Zusage, Gruppenbeitrag und bereits vorhandene Aufgabe müssen noch gemeinsam mit einer späteren Antwort geprüft werden. Teilbelege für Art der Zusage, Antwort und Verpflichtung. Ohne vollständigen Nachweis · Mehrdeutige Aussagen, Aufgabenverknüpfung, Beispielverlauf.

[commitments.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/commitments.test.ts) · 10 bestandene Testfälle.

### [#836 · Main Agent zeigt Fortschritt und Rückfragen direkt an derselben Auftragskarte](https://github.com/elija-7580/Based/issues/836)

**Teilnachweis** · Der Projektverlauf öffnet den Originallauf. Eine einzelne beständige Karte im Hauptgespräch mit parallelen Läufen, Entscheidung aus der Inbox und Wiederaufnahme ist nicht durchgängig nachgewiesen. Teilbelege für Beständige Karte, Antwortoptionen. Ohne vollständigen Nachweis · Entscheidungsabgleich, Quellen nach Neustart, Zwei Aufträge und Geräte.

[ProjectActivity.test.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/chat/ProjectActivity.test.tsx) · 4 bestandene Testfälle.

### [#837 · Main Agent durchsucht freigegebene Beeper-Chats und bereitet Antworten lokal vor](https://github.com/elija-7580/Based/issues/837)

**Zielablauf unbelegt** · Die normale Chatsuche findet ältere Beiträge. Eine Suche ausschließlich in freigegebenen Beeper-Konten bis zum lokalen Entwurf mit eindeutigem Ziel ist nicht belegt. Ohne vollständigen Nachweis · Agentenfreigabe, Quellensuche, Zielkonflikt, Lokaler Entwurf, Widerruf.

[search.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/chat/search.test.ts) · 1 bestandener Testfall.

### [#838 · Selbst gehostete Messenger-Bridges als Alternative zur Beeper-API bewerten](https://github.com/elija-7580/Based/issues/838)

**Zielablauf unbelegt** · Kein dokumentierter Vergleich der drei Netzwerke zu Verlauf, Datenorten, Rechten und Wartung im geprüften Bestand. Eine Betriebsempfehlung bleibt ausstehend. Ohne vollständigen Nachweis · Netzwerkvergleich, Leistungsumfang, Datenfluss, Wartung, Empfehlung.

[connections.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/connections.md) · Dokument- oder Codeprüfung.

### [#839 · Beeper-Antwort nach einmaliger Freigabe an den geprüften Chat senden](https://github.com/elija-7580/Based/issues/839)

**Zielablauf unbelegt** · Die Mailfreigabe ersetzt keine Messenger-Freigabe. Lesepfad und lokaler Entwurf müssen vor dem Versand an ein eindeutig gebundenes Konto abgenommen sein. Ohne vollständigen Nachweis · Schreibrecht, Zielvorschau, Freigabe entwerten, Einmaliger Versand, Rückverweis.

[chat-mail-approval.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/chat-mail-approval.spec.ts) · Browser · 16 bestanden.

### [#840 · In Verbindungen je Konto zeigen, was Based und Agenten wirklich dürfen](https://github.com/elija-7580/Based/issues/840)

**Teilnachweis** · Die Verbindungsübersicht existiert. Eine je Konto und Gerät getrennte Aussage zu persönlichen Rechten, Agentenrechten und tatsächlichen MCP-Fähigkeiten fehlt als Endnachweis. Teilbelege für Kontoansicht. Ohne vollständigen Nachweis · Person und Agent, MCP-Fähigkeiten, Aktualisierung, Gleichnamige Konten.

[connections.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/connections.spec.ts) · Browser · 26 bestanden.

### [#841 · Im Chat Daten vergleichen und kurze Formulare direkt in der Antwort ausfüllen](https://github.com/elija-7580/Based/issues/841)

**Teilnachweis** · Artefakte sind vorhanden. Ein versioniertes interaktives Antwortformat mit vollständiger Validierung, Quellen und abgebrochenem Stream auf allen drei Chatflächen ist nicht belegt. Teilbelege für Drei Ansichten. Ohne vollständigen Nachweis · Antwortformat, Formularfelder, Vollständiger Stream, Fehlerfälle.

[chat-artifacts.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/chat-artifacts.spec.ts) · Browser · 54 bestanden.

### [#842 · Widersprüche zwischen Projektwissen, Mail und Chat mit beiden Quellen auflösen](https://github.com/elija-7580/Based/issues/842)

**Teilnachweis** · Die Entscheidungslogik trennt Nutzer- und Agentenaussagen. Bei widersprüchlichen Fristen aus zwei Quellen fehlt die einmalige Klärung bis zur synchronen Übernahme in allen Ansichten. Teilbelege für Herkunft der Korrektur. Ohne vollständigen Nachweis · Objektbezug, Eine Rückfrage, Übernahme, Gleichnamige Projekte.

[decisions.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/decisions.test.ts) · 20 bestandene Testfälle.

### [#843 · Kontakte kanalübergreifend nachverfolgen und den nächsten Entwurf vorbereiten](https://github.com/elija-7580/Based/issues/843)

**Teilnachweis** · Die Mailnachverfolgung erkennt unbeantwortete Fragen. Über mehrere Kanäle sind das einmalige Fälligwerden und zuverlässige Stoppen nach einer passenden Antwort noch offen. Teilbelege für Fälligkeit, Antwort stoppt Erinnerung. Ohne vollständigen Nachweis · Kontakt und Zweck, Entwurf ändern, Wochenablauf.

[mail-followup.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/mail-followup.test.ts) · 6 bestandene Testfälle.

### [#844 · Modellfähigkeiten und Kostenschätzungen je Anbieter mit aktuellem Datenstand anzeigen](https://github.com/elija-7580/Based/issues/844)

**Teilnachweis** · Der Modellkatalog lädt Anbieterinformationen. Eine versionierte Fähigkeitsmatrix samt sauberer Trennung von API-Schätzung, Abo und tatsächlichen Kosten ist nicht vollständig belegt. Teilbelege für Eindeutiges Modell, Grenzen und Eingaben. Ohne vollständigen Nachweis · Versionierte Angaben, Kostenarten, Namensgleiche Modelle.

[modelCatalog.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/chat/modelCatalog.test.ts) · 9 bestandene Testfälle.

### [#845 · Projektabläufe im Plangraphen bearbeiten und gefahrlos mit Beispieldaten testen](https://github.com/elija-7580/Based/issues/845)

**Teilnachweis** · Plan- und Schrittansichten existieren. Ein nebenwirkungsfreier Probelauf mit zwei parallelen Zweigen, Fehlerkorrektur und erneutem Teiltest fehlt als Nachweis. Im WebKit-Test fehlte der erwartete Fokus an der Checkbox des dritten Schritts. Teilbelege für Graph ändern. Ohne vollständigen Nachweis · Probelauf, Keine Außenwirkung, Teilwiederholung, Parallele Zweige.

[PlanGraphSteps.tsx](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/src/tasks/PlanGraphSteps.tsx) · Dokument- oder Codeprüfung.

### [#846 · LinkedIn-Beiträge aus Based vorbereiten und nach Freigabe über das eigene Profil veröffentlichen](https://github.com/elija-7580/Based/issues/846)

**Zielablauf unbelegt** · Die Seitenfreigabe belegt keinen LinkedIn-Adapter. Lokaler Text- und PDF-Entwurf, zielgebundene Zustimmung, abgebrochener Upload und bestätigte Veröffentlichung sind offen. Ohne vollständigen Nachweis · Verbindung, Lokaler Beitrag, Einmalige Freigabe, Übertragungsstatus, Testadapter.

[sharing.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/sharing.md) · Dokument- oder Codeprüfung.

### [#847 · Für einen Auftrag gezielt zwischen Based-Funktion, Browser und freigegebener Mac-App wählen](https://github.com/elija-7580/Based/issues/847)

**Teilnachweis** · Die Gerätebindung bleibt bei Wiederaufnahme und Delegation erhalten. Ein Auftrag über native Funktion, Browser und lokalen Mac mit sichtbarer Entscheidung an jedem Übergang fehlt. Teilbelege für Werkzeugwahl. Ohne vollständigen Nachweis · Auftragskarte, Mac-Aktion, Browserübergabe, Weg ohne Browser.

[agent-devices.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/agent-devices.test.ts) · 5 bestandene Testfälle.

### [#848 · Erstkontakte in der Inbox prüfen und wichtige neue Absender sichtbar halten](https://github.com/elija-7580/Based/issues/848)

**Teilnachweis** · Die Erfassung sortiert neue Eingaben unter kontrollierten Bedingungen. Zulassen, später entscheiden und ausblenden für Kundenanfragen gegenüber Rundmails sind nicht durchgängig nachgewiesen. Ohne vollständigen Nachweis · Eingangsoption, Erklärung, Auswahl, Bekannte Vorgänge, Kunde und Newsletter.

[capture-triage.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/capture-triage.test.ts) · 7 bestandene Testfälle.

### [#849 · Zwei Modell- oder Promptvarianten mit denselben Prüffällen vergleichen](https://github.com/elija-7580/Based/issues/849)

**Teilnachweis** · Der Chatvergleich ist ein Ausgangspunkt. Es fehlt eine feste Briefing-Sammlung mit denselben Eingaben, vorab bezifferten Kosten und bewerteten Fehlern je Variante. Teilbelege für Gleiche Eingaben. Ohne vollständigen Nachweis · Beispielsammlung, Kosten vorab, Bewertung, Kontrollantworten.

[chat-compare.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/chat-compare.spec.ts) · Browser · 6 bestanden.

## Website, Betrieb und Experimente

### [#852 · Website-Hero mit interaktiver Demo von der Mail bis zur Freigabe](https://github.com/elija-7580/Based/issues/852)

**Zielablauf unbelegt** · Die Website besitzt Produktansichten. Eine bedienbare Beispieldemo von der Mail bis zur Freigabe mit mobiler Fassung und reduzierter Bewegung ist nicht abgenommen. Ohne vollständigen Nachweis · Desktop, Text, Smartphone, Beispielmail, Freigabe, Reduzierte Bewegung.

[site.test.mjs](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/website/test/site.test.mjs) · Website-Suite mit 69 bestandenen Fällen.

### [#853 · Auffällige Serverzugriffe zu prüfbaren Hinweisen bündeln](https://github.com/elija-7580/Based/issues/853)

**Teilnachweis** · Das Protokoll erfasst Anmeldeereignisse. Ein gemeinsamer Hinweis mit Zeitfenster, Bündelung und Rollenprüfung ist nicht durch die Einzelereignisse belegt. Teilbelege für Bestätigte Quellen, Berechtigung. Ohne vollständigen Nachweis · Ereignisarten, Bündelung, Testuhr.

[audit.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/audit.test.ts) · 20 bestandene Testfälle.

### [#854 · Berechtigte Personen bei wichtigen Sicherheitshinweisen einmal benachrichtigen](https://github.com/elija-7580/Based/issues/854)

**Zielablauf unbelegt** · Eine Aufbewahrungsfrist für Ereignisse ist keine Benachrichtigung. Zustellung je Gerät, erneute Rechteprüfung und Unterdrückung von Wiederholungen bleiben offen. Ohne vollständigen Nachweis · Zustellung, Systemzustimmung, Einmaligkeit, Aktuelle Rolle, Beispielereignisse.

[audit-retention.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/server/test/audit-retention.test.ts) · 5 bestandene Testfälle.

### [#855 · Wiederholte abgelehnte Werkzeuganfragen eines Agenten erkennbar machen](https://github.com/elija-7580/Based/issues/855)

**Teilnachweis** · Der Verlauf unterscheidet unterschiedliche Ziele und frühere Ergebnisse. Eine nutzbare Anzeige unabhängiger Wiederholungen mit Grund und Zeitraum ist nicht nachgewiesen. Teilbelege für Doppelte Zustellung. Ohne vollständigen Nachweis · Ablehnungen, Anzeige, Berechtigung, Haupt- und Teilauftrag.

[approval-history.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/approval-history.test.ts) · 3 bestandene Testfälle.

### [#856 · Optionalen, isolierten Honeypot als zusätzliche Warnquelle erproben](https://github.com/elija-7580/Based/issues/856)

**Entscheidung offen** · Für den optionalen isolierten Betriebsversuch fehlt die Entscheidung auf Basis einer abgeschlossenen Auswertung. Der Versuch wurde im Rahmen der Abnahme nicht aktiviert. Ohne vollständigen Nachweis · Isolierter Versuch, Passiver Betrieb, Ereignisumfang, Bündelung, Beispielereignisse, Entscheidung.

[server-guards.md](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/docs/quality/server-guards.md) · Dokument- oder Codeprüfung.

### [#857 · Sicherheitshinweise im bestehenden Aktivitätsprotokoll prüfen und abschließen](https://github.com/elija-7580/Based/issues/857)

**Teilnachweis** · Das Aktivitätsprotokoll ist vorhanden. Eine eigene Hinweisliste samt Geprüft, Fehlalarm und dauerhaft nachvollziehbarem Bearbeitungsstand bleibt offen. Teilbelege für Hinweisansicht. Ohne vollständigen Nachweis · Regel und Details, Bearbeitungsstatus, Rollen, Beispieldaten.

[activity-log.spec.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/web/e2e/activity-log.spec.ts) · Browser · 4 bestanden.

### [#858 · Website mit wöchentlichen Search-Console-Daten verbessern und gezielte Ratgeber ausbauen](https://github.com/elija-7580/Based/issues/858)

**Praxisnachweis offen** · Es fehlen aktuelle freigegebene Search-Console-Daten, eine belegte Wochenserie, priorisierte Maßnahmen und ein Vorher-Nachher-Vergleich je Zielseite. Ohne vollständigen Nachweis · Datenzugang, Kennzahlen, Maßnahmen, Wirkungsvergleich, Bestehende Seiten, Themenlücken, KI-Suche.

[site.test.mjs](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/website/test/site.test.mjs) · Website-Suite mit 69 bestandenen Fällen.

### [#882 · Experiment · Selbstorganisierende Projektagenten nach SMAT mit Orchestrator-Teams vergleichen](https://github.com/elija-7580/Based/issues/882)

**Zielablauf unbelegt** · Die Squad-Tests betreffen den vorhandenen Betrieb. Ein Vergleich selbstorganisierender Teams mit drei gleichen Aufgaben und einem einheitlichen Budget ist nicht dokumentiert. Ohne vollständigen Nachweis · Aufgaben, Messbericht, Wiederaufnahme, Entscheidungsgrenze.

[squads.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/squads.test.ts) · 14 bestandene Testfälle.

### [#888 · Experiment · Prime Agent / RLM: persistenter Agent-Kontext und überprüfbare Harness-Lernschritte](https://github.com/elija-7580/Based/issues/888)

**Zielablauf unbelegt** · Speichern und Abruf von Erinnerungen sind getestet. Ein messbarer Lernvergleich einschließlich Neustart, pausierter Arbeit und Rücknahme einer schlechten Änderung fehlt. Ohne vollständigen Nachweis · Drei Aufgaben, Qualität und Aufwand, Neustart und Rücknahme, Weiterführung.

[agent-memory.test.ts](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/packages/brain/test/agent-memory.test.ts) · 5 bestandene Testfälle.

### [#894 · Evaluate Cloudflare Search for Agents on basednotes.app public website only](https://github.com/elija-7580/Based/issues/894)

**Entscheidung offen** · Die öffentliche Website ist vorhanden. Für den Versuch fehlen Freigabe, Ausgangsmessung, Abgrenzungsnachweis und 30 Tage Beobachtung. Keine Cloudflare-Einstellung geändert. Ohne vollständigen Nachweis · Umfang und Kosten, Genehmigter Start, Ausschlüsse, 30-Tage-Vergleich.

[site.test.mjs](https://github.com/elija-7580/Based/blob/adbe7224c992ecf35f92559a6cbdd26966da8921/apps/website/test/site.test.mjs) · Website-Suite mit 69 bestandenen Fällen.
