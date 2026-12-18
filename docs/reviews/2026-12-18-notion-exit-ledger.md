<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Protokoll zum Notion-Ausstieg

| Ablauf | Stand | Branch | PR | Nächster Schritt |
|---|---|---|---|---|
| A1 | Kern integriert, Anzeigen offen | automation/model | #262 | Task B |
| A2 | lokal geprüft und integriert | automation/mail | #263 | Echtes Konto beim Besitzer |
| A3 | integriert, Rechteauswahl bei B | automation/mcp | #265 | Geräteauswahl bei B |
| A4 | integriert, Mac und Eingang offen | automation/capture | #266 | Nativer Test und B |
| A5 | integriert, Tagestest offen | automation/agents | #274 | Tagestest erneut auf dauerhaftem Docker-Host starten |
| B1 | in Arbeit | automation/import | – | Großen Beispieldatensatz prüfen |
| B2 | Kernanforderungen integriert | automation/task-columns, automation/page-comments | #275, #276 | Darstellung bei B |
| B3 | ausstehend | automation/update | – | Update und Rückkehr prüfen |

## Entscheidungen und Versuche

- Auftrag unverändert gesichert. Keine Zugriffe auf persönliche Systeme.
- Startstand 5b60cbfa. Pflichttexte gelesen. Der externe Audit ist nicht eingehängt, seine Zusammenfassung im Auftrag ist die Grundlage. Noch keine Übergabe von B.

## A1 · Modellwahl

- [ ] Dieselbe aktuelle Serverentscheidung für Chat, Anrufe, Team, Aufgaben, Home, Planung, Eingang und Ideen. Feste Modellvorgaben und ausdrücklich lokale Wahl respektieren.
- [x] Keine Geräteübernahme nötig. Abo ohne Schlüssel, Abmeldung mit deutschem Anmeldebefehl, offline, Wiederverbindung und Serverwechsel prüfen. Keine unbeabsichtigte Abrechnung.
- [x] Produktivbuild mit lokalem Testserver in Chromium und WebKit, einschließlich Claude und ChatGPT. Sichtbare Arbeit außerhalb der Zuständigkeit an B übergeben.
- [x] Prüflauf, unabhängige Prüfung, grünes ts-fast. Bisher Verbinden → Anbieter wählen → aktivieren → schreiben, Ziel Verbinden → schreiben.
- Vorprobe auf 5b60cbfa mit Chromium und lokalem Server bestanden, alle vier Tests aus claude-plan und chatgpt. Graph nach erneutem Abruf mit Node-Proxy verfügbar. WebKit-Bibliotheken im Arbeitsbereich ergänzt.
- Modell und Tests aus #231 (a839bb41, Based, AGPL-3.0-or-later) an #233 angepasst. Feste Serverwahl bleibt bestehen, angemeldete Abos haben sonst Vorrang. Keine neue Speicherung von Zugangsdaten. Anzeige an B übergeben.
- Erste gezielte Prüfung auf ed8a5542 grün (18 Server- und 20 Webtests sowie pnpm -r typecheck). Beim Aktivieren der Ideenregel ohne Modell wird das aktuelle Abo festgehalten. Offline- und Neustarttests ergänzt. Bestehende E2E-Tests erwarten noch den manuellen Klick.
- Prüfung durch unabhängigen Agenten zu 653085ed. Alte Gerätewahl, festes Abo, Wechsel der Stufe für Ideen, ältere Server, falscher Anmeldehinweis und Testumgebung korrigiert. Automatische Ideenregeln folgen jetzt pro Aufnahme dem Abo, explizite bleiben fest. Prüfung mit unterschiedlichen Modellstufen und gesperrtem API-Rückfall.
- Erster roter Browserdurchgang gegenüber grüner Chromium-Basis. Die alten Specs warten auf „Use ChatGPT“ und „Use Claude plan“, obwohl „In use“ schon angezeigt wird. Neuer Neustarttest in Chromium bestanden. Dateigrenze für die alten Tests zur Klärung gestellt.
- Lösung innerhalb der Zuständigkeit. Der verbundene Workspace-Server ist die automatische Route. Eine ausdrückliche Modellwahl beendet diese für die Sitzung. Der lokale Mac-Dienst bleibt ein direkter Anbieter. Die bestehenden Specs bleiben unverändert. Neustart auf 653085ed mit Chromium und WebKit grün. Neue Prüfung auf je eine weitere Antwort vor und nach Neuladen verschärft.
- Basis-PR #260 läuft für die drei bestätigten Umgebungsfehler. Der erste lokale Gesamtcheck war rot (dieselben vier Serverfehler, außerdem während des Laufs geänderter Webtest). Separat auf ad70beaf alle 23 Webtests grün. Die ursprünglichen Abo-Specs bestanden auf 5b60cbfa und ad70beaf in beiden Browsern unverändert.
- Neuer Test vor und nach Neuladen auf WebKit zunächst rot. Ohne dauerhaftes Profil fehlt OPFS, der Chat fehlte nach dem Neuladen. Test nun wie chat.spec.ts mit dauerhaftem Profil. Der Start mit Umlaut im Profilpfad scheitert auch auf 5b60cbfa. Profil im ASCII-Testordner verwendet. Chromium und WebKit prüfen beide Antworten einschließlich des vorherigen Verlaufs. A1 erfordert keine Änderungen der alten Specs.
- Zweite unabhängige Prüfung. Bei Abmeldung kein automatischer Rückfall auf einen kostenpflichtigen Schlüssel bei vorhandenen Abo-CLIs. Explizite Wahl wird getrennt von historischen Geräteübernahmen gespeichert. Alte Server mit blockiertem Standard werden respektiert. 20 Server- und 25 Webtests grün. Beide simulierten Abos in den direkten Neustarttest aufgenommen.
- 10939161 im Produktionsbuild 12/12 grün. Unabhängiges Review zu 10939161 führte zu weiteren Korrekturen. Frühere feste Stufen bleiben erhalten, ein lokales Modell wartet auf seinen Schlüssel, der Server bleibt für Hintergrundläufe zuständig. Für die Zuständigkeit gilt weiterhin reservesQueue auch bei Netzfehlern. Automatische Ideen erhalten den Anmeldebefehl. Bestehende feste Ideenregeln behalten den bisherigen Anmeldepfad. Weitere Server-CLIs lassen sich für Aufgaben wählen, der Chat unterstützt direkt nur die beiden geforderten Abos. Gezielte Tests jetzt 46/46.
- Auf 50eb103d erneut 12/12 im Produktivbuild gegen lokale Server mit simuliertem Claude- und Codex-Login. Tests in beiden Browsern einschließlich Abwahl-Marker, automatischer Route, expliziter Wahl, Neustart und zwei gespeicherten Antworten. Server- und Webtypprüfung sowie Lint der geänderten Dateien grün. Die sichtbaren Hinweise in ModelState und ChatView sind weiter bei Task B, deshalb keine Freigabe der visuellen Checkliste.

## Basisfehler · DNS im IMAP-Test

- [x] Auf 5b60cbfa reproduziert. `no-such-host.invalid` antwortet hier erst nach Ablauf der vier Sekunden. Erwartet wird `imap:host`, tatsächlich kommt `imap:timeout`.
- [x] Ausschließlich DNS für diesen einen Negativfall lokal mit ENOTFOUND beantworten. Transport, Zuordnung, übrige Verbindungsproben und alle Zeitgrenzen beibehalten.
- [x] IMAP-Tests, Typprüfung, unabhängige Prüfung und ts-fast. Danach A1 auf die neue Basis setzen. Branch `automation/imap-dns`.
- [x] Zweiter Basisfehler auf 5b60cbfa bestätigt. Die Testanmeldung „CLI fehlt“ findet das auf dem Cloud-Rechner installierte Codex. Nur in diesem Fall den Suchpfad auf das leere Testverzeichnis beschränken. Beide Umgebungsabhängigkeiten gemeinsam im kleinen Test-PR beheben.
- [x] IMAP und ChatGPT nach Korrektur 12/12 grün. Die erste unabhängige Prüfung hat keine weiteren Fehler benannt.
- [x] Auch zwei Fälle aus plan-usage.test.ts sind auf 5b60cbfa rot. CODEX_HOME überschreibt den simulierten Authentifizierungspfad. Diesen explizit an die Fixture binden. Alle Erwartungen unverändert lassen.
- Nach dem zweiten Review auch den konkreten DNS-Aufruf geprüft. Alle 18 Tests der drei Dateien grün. Keine Änderung am Produktivcode oder an Zeitgrenzen. Nächster Schritt ist ts-fast.
- #260 auf f95cfd3b integriert. Lokaler Gesamtcheck und ts-fast in GitHub grün. A1 auf diese Basis gesetzt.
- #262. Die Prüfung gegen f95cfd3b hat einen möglichen Wechsel der bezahlten API nach fester Auswahl und missverständliche Hinweise bei gesperrten lokalen Modellen gefunden. Feste Serverwahl bleibt auch nach Neustart erhalten, gleiche Kennungen werden der aktiven Route zugeordnet. Automatische Ideen nutzen auch bei konfiguriertem API-Standard nur ein angemeldetes Abo. Bei blockierter fester Auswahl kommt der passende Anmeldebefehl. Ohne eingerichtete Server-Engine bleibt der bestehende Hinweis zur fehlenden Anbindung. 25 Web- und 20 Servertests bestanden. Übergabe für die Regelauswahl ergänzt.
- #262 mit 07a46e85 auf main. Auf 39e16277 beide Browser 12/12 grün, lokaler Gesamtcheck und GitHub ts-fast grün. Verbinden → Modell aktivieren → schreiben wurde Verbinden → schreiben. Hinweise und Oberflächencheckliste bei B offen. Keine neue Übergabe von B.

## A2 · Mail

- [x] Pro Konto und Message-ID genau ein Lauf und ein Entwurf, auch bei anderer UID, Wiederverbindung, Neustart im Lauf und gleichzeitigem IDLE und Abruf.
- [x] Fenster entfernen oder explizit machen. Kein stiller Versand. Ohne Message-ID bisherige sichere Identität behalten.
- [x] Ohne offene App mit simuliertem Abo zusammenfassen, Aufgabe anlegen und Antwort entwerfen. Bisher Mail öffnen → lesen → Aufgabe anlegen → Entwurf schreiben, Ziel nur Entwurf prüfen.
- [x] Testtransport, Server, MCP, Produktivbuild in Chromium und WebKit, unabhängige Prüfung und ts-fast.
- Zustellung aus dem eigenen Vorversuch 1852d351 (Based, AGPL-3.0-or-later) angepasst. Keine Versandregel übernommen. Der Cache speichert ausstehende Routinen im selben SQLite-Schreibvorgang wie die Mail. Ein Hash aus Konto und Message-ID bestimmt den Lauf, während die UID den Inhalt adressiert. Ohne Message-ID bleibt die lokale Kennung. Alle neuen Eingänge nach dem ersten Abgleich durchlaufen die Filter. Nur Benachrichtigungen bleiben auf 50 begrenzt. Regelmäßiger voller Abgleich auch bei IDLE. Erste 36 Tests grün.
- Vier neue Serverfälle grün. Die ausdrücklich gewählte Routine mit Präfix `[mail:triage]` schreibt eine Aufgabe in Tasks und einen lokalen Antwortentwurf in Mail → Review replies. Die CLI entscheidet nur über Texte. Die Antwort wird unter der Laufkennung zwischengespeichert, so bleibt ein Abbruch zwischen Entwurf und Aufgabe wiederaufnehmbar. Doppelte UIDs, Verbindungsabbruch, gleichzeitiges IDLE und Abruf, unterbrochene Zustellung und abgelehnter Versand getestet. Keine SMTP-Aktion.
- Produktionsbuild mit lokalem Server und Codex-Testprozess vor dem Öffnen der App. Chromium und WebKit sahen jeweils genau einen Entwurf. Nach unabhängiger Prüfung den Schutz der Quellmail bis zum Abschluss verlängert, UID-Wechsel nach der Modellantwort und Abruf von mehr als 50 Nachrichten am Stück ergänzt. IDLE und regelmäßiges Nachfragen bleiben gemeinsam aktiv, da die IMAP-Fähigkeitsliste noch keine laufende Überwachung garantiert. 94 Tests grün. Regulärer Stopp gibt nur nachweislich wiederaufnehmbare Mailarbeit zurück. Für fehlende Engine einen sichtbaren Wartegrund ergänzt.
- Nach Rebase auf d59e92f6 alle sieben neuen Mailtests grün. Hinweise zu D1 in der Designübergabe entsprechen den drei bereits in #260 behobenen Fehlern. Keine weitere Anforderung.
- #263. Erster lokaler Gesamtcheck rot in zwei Varianten von automation-soak.test.ts. Auf d59e92f6 alle drei Fälle grün. Geänderte Identität betrifft die Erwartung, die noch aus der UID abgeleitet wurde. Test gibt jetzt feste Message-IDs vor, prüft deren Hash und den zugehörigen lokalen Nachrichtenverweis getrennt. Alle 144 erwarteten Kennungen pro Durchgang, Status und MCP-Prüfungen bleiben erhalten. Jetzt 10/10 in beiden Tests.
- Zweite unabhängige Prüfung. Bei mehreren passenden Triage-Regeln übernimmt die erste den einzigen Antwortplatz pro Eingang. Bei UID-Wechsel wird die neue Quelle nach Konto, Message-ID und Absender vor dem Entwurf erneut geprüft. Nach Neubau des Ordners (UIDVALIDITY) kommen nur eindeutig neue RFC-IDs mit Eingangszeit nach dem letzten Abgleich aus dem geladenen Fenster in Betracht. Das Fenster beträgt dort und beim ersten Einlesen 500 Köpfe, im laufenden Betrieb gibt es keine 50er-Grenze für Auslöser. Die 24-Stunden-Grenze der Antwortprüfung und die Sicherheitsgrenzen von 20 Läufen je Routine und 60 Ereignissen pro Stunde bleiben. Ein Test speichert eine fremde abgelaufene Lease. 32/32 grün. Zweiter eigener roter Check war ein Typfehler des Ersatzbelegs. Auf d59e92f6 grün, nach expliziter Feldzuordnung ebenfalls grün, Lint grün. Aufgaben- und Ergebnisanzeige gehört zu B. Browser prüft den Entwurf, der Server vorab Aufgabe und Zusammenfassung.
- #263 als 846db5b1 auf main. Lokaler Gesamtcheck einschließlich 36 Smoke-, 10 Beta- und beider Mail-Browserfälle grün, GitHub ts-fast auf e3c30515 grün. Mail öffnen → lesen → Aufgabe anlegen → Antwort schreiben wird nach Einrichtung zu Mail → Review replies → prüfen. Keine Änderung an Anzeigen. D1 bleibt erledigt.

## A3 · MCP

- [x] PR #245 mit main vergleichen. Befehlsinventar und Rechte je Client. Kontogebundene Mailverweise.
- [x] Papierkorb und endgültiges Löschen verlangen persönliche Zustimmung. Freigabe für eine Aktion, kein Wiederholen oder Umleiten.
- [x] Bestehende Beta-Erwartungen ohne Abstriche, falls nötig nur Ausgangszustand herstellen. Vorher direkter MCP-Aufruf → nachher Aufruf → einmal bestätigen.
- [x] Lokaler Server, MCP, Produktivbuild in Chromium und WebKit, unabhängige Prüfung und ts-fast.
- #245 (400d3a89, Based, AGPL-3.0-or-later) auf 846db5b1 angepasst. Kontogebundene Mailverweise und ihre Tests sind bereits identisch vorhanden. Elf Domänenbefehle, Inventar und Freigaben übernommen. Die Vorbereitung von beta-requests fordert den Papierkorb an, bestätigt über die App und wartet auf die Serverantwort. Keine der Prüfungen zum endgültigen Löschen oder Ablehnen geändert. 55 Serverfälle grün.
- Beta-Produktivbuild mit echter Bestätigung von Papierkorb und endgültiger Löschung in beiden Browsern grün. Zusätzlicher Produktivtest ohne Beta mit zwei individuell gewährten Rechten, Bestätigung und Ablehnung in Inbox → AI requests ebenfalls 2/2. Keine Änderung an Views, beide Beta-Themen und alle drei Größen mit bestehenden Layoutprüfungen. Keine Bildschirmfotos von B eingecheckt.
- Unabhängige Prüfung. Die effektive Liste folgt der authentifizierten Geräte-ID und den verfügbaren Konten. Beim Entzug eines Befehls schließen seine offenen Anfragen, alle anderen bleiben. Keine Freigabe durch MCP selbst. Regeln auch bei Lesen und Löschung verknüpfter Aufgaben und Zuweisungen über stdio prüfen. Die bestehende Vertrauensgrenze bleibt das gekoppelte Besitzergerät. Wer Besitzer-Sync schreiben kann, darf Entscheidungen übertragen. Das lokale Journal bindet Inhalt und Gerät, es ist kein zusätzlicher persönlicher Identitätsnachweis. 58 Tests, Typprüfung und Lint grün. Konfiguration an B übergeben. Ohne explizite Liste bleiben ältere Zugriffe kompatibel.
- #265 als e1914221 auf main. GitHub ts-fast und lokaler Gesamtcheck mit beiden zusätzlichen Browserfällen grün. Aus direktem Löschen wird Aufruf → einmal persönlich bestätigen. Keine neue Anforderung von B.

## Basis D4 und D6 · Uhrzeit der Testdaten

- [x] Eigener Basis-PR automation/fixture-time vor A5. Geprüfte Anfrage und getrennte zweite Anfrage unabhängig von der Importdauer testen. Auf 15328a7f einzeln 3,94 s, bei B über fünf Sekunden.
- [x] Erste Beispielaufnahme auf den heutigen Tag begrenzen, lokal auch 00:00 bis 00:19. Kein Eingriff in echte Aufnahmen. Vorher zeitabhängig, danach dieselben Schritte zu jeder Uhrzeit.
- [x] Kein Budget ändern. Tests auf der Basis und nach der Änderung, unabhängige Prüfung und grünes ts-fast.
- Der erste Testaufbau nutzte eine Zeichenkette als Gerätespeicher. Mit der automatischen Kennung auf 15328a7f drei erwartete Fehler um 00:00, 00:01 und 00:19. Nach Korrektur fünf Fälle grün. Nur der Start der neuesten Beispielaufnahme wird auf den lokalen Tagesbeginn begrenzt. Unveränderte Freigabeprüfungen mit statischen Importen in 117 ms bestanden.
- D5 Seitenkommentare und D6 Spaltenfolge nach A5, vor B1. Fokus, Tabellenreiter und Drive bleiben im Bereich von B.
- #273 als ba87e835 auf main. Nach unabhängiger Prüfung die fünf Zeitpunkte auch mit America/New_York und Asia/Kolkata grün. Lokaler Gesamtcheck einschließlich 11 bestandener Calls-Fälle und einem vorgesehenen WebKit-Auslass für die Aufnahme, GitHub ts-fast grün. A5 auf diesen Stand gesetzt, Tagestests laufen auf den unveränderten Archiven weiter.

## A4 · Ideen

- [x] Globales Mac-Kürzel, kleines Fenster für Text → Eingabe oder Aufnahme → Stopp. Zuerst lokal, offline und nach Neustart genau einmal übertragen.
- [x] Lokale Spracherkennung ohne fremden Audiodienst. Transkript an derselben Aufnahme. Sichtbare und änderbare Zielregel je Art, Abo, verknüpftes Original und Ergebnis.
- [x] Eingang mit Fortschritt und Ergebnislink an B übergeben. Bisher App suchen → öffnen → aufnehmen → selbst übertragen und ablegen, Ziel Kürzel → Text oder Aufnahme.
- [x] Offline, WAV, Neustart, Serverausfall, Wiederholung. Lokaler Server, MCP, Produktivbuild in beiden Browsern, Checkliste, unabhängige Prüfung und ts-fast. Echte Mac-Probe gesondert.
- Bestandsaufnahme. Das Meeting-Modul enthält bereits eine lokale Whisper-Schnittstelle. Für die automatische Verarbeitung wird dieselbe Warteschlange mit whisper.cpp und Whisper base (beide MIT) genutzt. Kein fremder Audiodienst, kein zweites Audioobjekt. Ein separates Sprachziel schaltet die Verarbeitung ein. Die bisherige Textregel erteilt keine neue Zustimmung. Das neue Fenster nutzt die bestehende, wiederholbare interne Erfassung und den regulären Sync.
- Die Textregel bleibt unabhängig, ein zusätzliches Sprachziel aktiviert Whisper für WAV. Die Ausarbeitung verlinkt die Originalseite. Fehlt ein Teil des Uploads, wartet die Regel auf das Audio. Bei Modellinstallation wird erneut geprüft. Test mit echtem whisper.cpp v1.8.7, mehrsprachigem Whisper base (SHA-256 aus dem Based-Katalog bestätigt) und Beispiel samples/jfk.wav aus dem Upstream-Repository nach Serverneustart und doppelter Zustellung grün. 17 Bestandstests grün. Erster eigener roter Check war der Typ von stage. Auf e1914221 grün, nach Eingrenzung auf zwei Werte ebenfalls grün. Der lokale Aufbau mit pip schlug wegen eines veralteten Interpreterpfades fehl, python -m pip funktionierte.
- Das globale Kürzel ⌘⌥⇧I öffnet ein eigenes Seitenfenster mit demselben lokalen Schreiber wie das Hauptfenster. ⌘⌥⇧M für bestehende Sprachnotizen bleibt erhalten. Textentwurf mit fester Kennung, Sprachaufnahme bis fünf Minuten, Kodierung vor Ort. Keine Bestätigung ohne dauerhaften Speicher und Eingangsbeleg. Erste Sichtprobe des Produktivbuilds in Chromium und WebKit erfolgreich. 540 Punkte Breite lösen die Telefonansicht aus. Auf 660 Punkte für die normale Mac-Größe der Bedienelemente geändert.
- Zweiter eigener roter Check. Der neue Browserfall adressierte alle vier Statusregionen einschließlich leerer Knopftexte während des Speicherns. Auf e1914221 ist der neue Ablauf nicht vorhanden, dort fehlt das Ideenfeld. Die Prüfung sucht jetzt den genauen Speicherbeleg. Typprüfung Web, Lint und Design-Wächter grün. Sichtprobe im Produktivbuild bei 660 × 180 und den drei Prüfgrößen, hell und dunkel. Aufnahme, Pause, Fehler, langer Entwurf und lokaler Beleg in beiden Browsern betrachtet. Bilder separat im Arbeitsbereich, da docs/design/screens B gehört.
- Auf 6192975b 2/2 im Produktivbuild grün. Beide Browser speicherten bei gestopptem Testserver Text und Ton. Empfangsbestätigung nach dem ersten Schreiben der Aufnahme gezielt unterdrückt. Nach Wiederholung und komplettem Profilneustart lieferte MCP genau zwei fertige Läufe, mit simuliertem Codex und Whisper-Testprozess. Im Fenster zusätzlich die sichtbare Zielwahl für Text und Sprache sowie die ausdrückliche Aktivierung eingebaut. Eingangshaken an B übergeben.
- Unabhängige Prüfung zu a2c86e5e. Bearbeitung erzeugt eine neue Textkennung. Abgeschickte Daten warten vor der Dekodierung in IndexedDB bis zur lokalen Bestätigung. Beim nächsten Start nimmt das Hauptfenster unbestätigte Einträge desselben Geräteknotens wieder auf. Das Ende einer laufenden Aufnahme ohne Stopp bleibt eine Grenze. Die Wahl „Nur fertiger Text“ erläutert die bisherige Verarbeitung vorhandener Transkripte. Änderungen nur am Sprachziel lassen ausstehende Textarbeit bestehen. Vor dem Lesen des WAV prüft der Server das Modell. Das Docker-Modul wurde mit Zertifikatskette des Cloud-Proxys gebaut, nachdem der Abruf aus dem unkonfigurierten Basiscontainer am unbekannten Aussteller gescheitert war. Keine Abschaltung der Prüfung.
- Rebase auf 9583d2ba nach #264. Im geteilten Tastenregister beide Anhänge erhalten. Keine neuen Anforderungen aus B. Auch im Docker-Container ohne Netzwerk wurde das Beispiel-WAV mit Whisper base verständlich erkannt. Die Auswahlliste im Ideenfenster in Chromium und WebKit hell und dunkel geprüft. Für die bisher wartende Textidee bei Wahl des Sprachziels einen Neustarttest ergänzt.
- #266. Zweite unabhängige Prüfung auf f27ef570. Entwürfe jetzt pro lokalem Geräteknoten und nur bei passender Kennung bereinigen. Nach Absenden bleibt der Text bis zur Bestätigung unveränderlich. Beim Ändern der Textseite bleibt die unveränderte Sprachregel samt wartenden Aufnahmen erhalten. Ein Regelwechsel erhält die letzte bestätigte Verarbeitungsstufe. Zusätzlicher Browserfall für einen Neustart vor dem Schreiben und nach verlorenem Beleg, ohne erneuten Klick. Gezielte Serverprüfungen zuvor 19/19.
- #266 als c30ab861 auf main. GitHub ts-fast auf 8ee05e0f grün. Lokaler Gesamtcheck mit vier Browserfällen grün. Typprüfung, Lint und gezielte Tests mit echtem Whisper auf dem letzten Commit erneut grün (19/19). Vorher App öffnen → aufnehmen → selbst transkribieren und ablegen, jetzt ⌘⌥⇧I → Text → Eingabe oder Aufnehmen → Stop. Checkliste: geprüft 96 Aufnahmen der Fensterzustände und Zielauswahl im Produktivbuild, behoben zu schmale Breite und Zwischenspeicherung, offen tatsächliche Mac-Hülle, Tastenkonflikte, Mikrofon und Eingang von B.

## A5 · Agenten

- [ ] Einen echten lokalen Docker-Durchlauf über 24 Stunden mit Skriptmodell und sieben Auslösern belegen. Zu jeder Eingabe genau ein Abschluss, über MCP erreichbar. Zeitraffer gesondert.
- [x] Gründe und sichere Wiederholung von Aufgaben und Routinen. Externe Wirkungen vor Wiederholung prüfen. Haken für Home und Eingang sowie GitHub-Abschluss mit Zustimmung an B.
- [x] Datenbankzeile mit Eigenschaften und Beziehungen lesen, Ergebnis in der Seite und nur in erlaubten Eigenschaften, Autor, Schreibgrenzen pro Agent mit sicherer Voreinstellung.
- [x] Protokoll mit Auslöser, Modell, Dauer und Ziel. Kalender und Zeilenauslöser mit nächstem und letztem Lauf sowie verpassten Terminen. Kein Board erforderlich.
- [ ] GitHub nur mit Testdaten. Lokaler Server, MCP, Produktivbuild in Chromium und WebKit, unabhängige Prüfung und ts-fast. Bisher Protokoll suchen → Daten prüfen → neu auslösen, Ziel Grund sehen → sicher wiederholen.
- Sieben Arten von Eingaben im isolierten Docker-Server vorbereitet. Eigene SQLite-Datei, kein Netzwerk, doppelte Zustellung von Mail, Idee und signiertem GitHub-Ereignis. Nur die getrennte Zuweisung über MCP darf den importierten Auftrag starten. Pilot mit echtem Fünfminutentakt vor dem Tagestest.
- Typprüfung grün. Der erste Pilot konnte tsx im privaten Archiv ohne Docker-Rechte nicht lesen. Dem Container die lokale Benutzerkennung statt zusätzlicher Rechte geben.
- Tagestest auf b82e8f2c am 17.12. um 21:03:09 MEZ gestartet. Erste Welle um 21:04:10 mit sechs Eingaben, sechs Modellaufrufen, sechs über MCP belegten Abschlüssen und null ausgehenden Mails. Dieser Stand prüft den bestehenden Scheduler. Die neuen Schutzregeln folgen mit eigenen Tests.
- Pilot in 301,075 Sekunden fertig, sieben von sieben Abschlüssen mit je einem Modellaufruf und MCP-Abruf, null Versand. Kein Ersatz für den Tagestest. Neuer Schutz vor doppelten Werkzeugaufrufen, Abbruch nach externer Wirkung mit verlorenem Beleg und Neustart geprüft. Vor dem Schreiben wird der Name vermerkt, ein unklarer Ausgang sperrt die Wiederholung. Reiner Anbieterfehler wiederholbar. Kalender-, Zeilen- und Fehlerbelege über MCP sowie Worker für B. 38 bestehende und drei neue Serverfälle sowie Typprüfung für Brain, Server und Web grün. Kein Zugriff auf echte Issues.
- Schreibgrenzen als exakte Seiten- und Datenbankkennungen, auch bei Entzug nach Zuweisung geprüft. Zusätzliche Datenbanken nur per Freigabe und Personenspalte. Verknüpfte Zeilen gehen mit Titel und ID in den Auftrag. Antworten, ggf. ein freies Textfeld und der Tracker-Status tragen den Autor. Gezielte Tests 86 im Kern, 45 auf dem Server sowie nach Einbeziehung von Mail und Ideen weitere 44, teilweise überlappend. Typprüfung aller drei Pakete grün. Bearbeitungsrechte für Agenten an B übergeben.
- A5 im Produktivbuild Chromium und WebKit mit lokalem Server 2/2. Verknüpfte Zeile vor dem Öffnen der App erledigt, fehlerhafte Routine über den bestehenden Knopf in der Laufansicht wiederholt und denselben Beleg per MCP und in der App gelesen. Wiederholung nach möglicher Wirkung im Worker abgewiesen. Neue Knöpfe direkt auf Home und im Eingang und die GitHub-Auswahl gehören zu B. #267 von B ist parallel offen. Kein neues Layout in A5.
- Erste unabhängige Prüfung zu 6fcc6643. Lokale Kalenderregeln bekommen keine falschen Based-Termine. Hauptaufträge und bereits abgeschlossene GitHub-Aufträge sowie gestoppte Pläne prüfen denselben Wiederholungsschutz. Rechteentzug ohne Zustellung verlinkt den Lauf. Bei verweigerter lokaler Aktion oder Vorschau wird kein Schreibversuch vorgetäuscht. Fehler- und Erfolgsblöcke hatten bereits getrennte Kennungen. Neues Beispiel prüft zusätzlich das Ergebnisfeld nach dem Neuversuch. GitHub-Probe verwendet den vorhandenen Test für zwei gleichzeitige Bestätigungen mit genau einem PATCH. Verpasster Kalendertermin im Verlauf geprüft. 26 Serverfälle grün.
- Erster eigener roter Gesamtcheck A5. Projektbudget stoppte eine bereits vorab genehmigte Anfrage noch vor dem ersten Modellaufruf. Die neue Sperre behandelte das erstmals angelegte Protokoll als Altbestand. Auf c30ab861 alle 1351 aktiven Brain-Tests grün. Jetzt zählt das Vorhandensein eines vorherigen Chats. 56 gezielte Tests einschließlich unverändertem Projektbudget grün. Nächster Schritt ist der erneute Gesamtcheck. D1 bleibt erledigt.
- Zweiter Tagestest am 17.12. um 21:20:07 MEZ mit allen neuen Schutzregeln aus 8cd698e2 gestartet. Ein separates, unveränderliches Archiv pro Container. Kein Netzwerk, pro Test eigener Dienst auf Loopback und eigener Speicher. Auch hier sechs von sechs Ereignissen in der ersten Minute über MCP abrufbar. Beide Durchgänge werden getrennt gezählt. Erwarteter Abschluss am 18.12. ab 21:20 MEZ.
- Lokaler Gesamtcheck auf 8cd698e2 grün mit Standardformat, Eigenschafts-Records und verzögertem Laden. 36 Smoke-, 10 Beta- und 2 zusätzliche Browserfälle. Keine Testfotos eingecheckt. Branch an GitHub übertragen. Noch ausstehend sind die zwei realen Zeitmessungen, die erneute Prüfung und der Merge-Check.
- Nach #267 auf f506f04b die D3-Anfrage in der Automationsübergabe beantwortet. Home hat bereits einen eigenen Wiederholungsknopf. Der bestehende Knopf nutzt den gemeinsamen Worker. Für die Anzeige des Sperrgrunds und die GitHub-Bestätigung stehen die genauen Voraussetzungen, der zuständige Auftrag und die Rückgabewerte bei B. Keine neue Anforderung an den Datenbankkern.
- Um 22:50 MEZ den Fortbestand nach der Erneuerung der Cloud-Sitzung kontrolliert. Beide Container laufen seit dem ursprünglichen Start. Nur die Überwachung der Protokolle musste wieder verbunden werden.

- Nach Rebase auf ba87e835 lokaler Gesamtcheck grün. Alle 38 zusätzlichen Browserfälle aus agent-activity, idea-window, area-work, mail-routine, mcp-rights, server-model, chatgpt und claude-plan bestanden, je 19 in Chromium und WebKit. Task B hat jetzt die Chat-Hilfe, den Ideenstatus, die getrennten Links zu Original und Ablage sowie die Triage-Vorlage eingebunden. Die Tests von B verwenden dafür Beispieldaten. Keine Unterschiede in Dienst und Scheduler zum laufenden 8cd698e2.

### Stündliche Prüfung im isolierten Docker-Dienst

Je Stand die Anzahl eindeutiger abgeschlossener Läufe bis zum Uhrsignal. In beiden Containern wird stündlich für jede Eingabe genau ein Lauf, ein Modellaufruf und ein Abruf über MCP geprüft. Die nächste Ereignisgruppe ist in der Tabelle noch nicht mitgezählt.

| Stunde | b82e8f2c | 8cd698e2 | Mailversand |
|---|---|---|---|
| 1 | 7 | 7 | 0 |
| 2 | 14 | 14 | 0 |
| 3 | 21 | 21 | 0 |
| 4 | 28 | 28 | 0 |
| 5 | 35 | 35 | 0 |
| 6 | 42 | 42 | 0 |
| 7 | 49 | 49 | 0 |
| 8 | 56 | 56 | 0 |

- Zwischenstand 18.12. um 05:52 MEZ für beide isolierten Docker-Server. Je 62 Eingaben, 62 abgeschlossene Läufe, 62 Modellaufrufe, 62 MCP-Belege, keine ausgehende Mail. Acht volle Stunden und je sechs Ereignisse der neunten Stunde. Danach meldet die Cloud den Rechner als gestoppt (409 environment_offline). Die 24 Stunden und der abschließende Abruf aller 168 Läufe pro Stand sind offen. Keine Hochrechnung. Die letzte lokal grüne Fassung 8344789c liegt auf GitHub. Ab hier über die GitHub-Verbindung protokolliert, der lokale Graph ist beim Ausfall unerreichbar.
- #274. GitHub ts-fast grün, in der Browsermatrix scheiterte morning.spec.ts beim Wiederöffnen der Antwort in beiden Browsern. Derselbe Stand ohne A5 war im Lauf 50224557222 vollständig grün. Zweiter eigener roter Check. Home öffnet bei gesetzter Laufkennung die Laufansicht. Deshalb erhält nur die fehlgeschlagene Hauptaufgabe die zusätzliche Kennung. Der WebKit-Fokusverlust nach Escape in crawl.spec.ts ist auf der unveränderten Basis von B belegt. Cloud-Neustart nach 30 Minuten mit Zeitüberschreitung abgebrochen.
- Unabhängige Prüfung von #274. Lokale Speicherwerkzeuge verwenden denselben Schreibnachweis wie auf dem Server. Die Routine im Worker prüft den Plan und den aktuellen Auftrag. Ohne angezeigte Versuchszahl gilt nur Versuch null und nur der fehlgeschlagene Zustand. Ab dem zweiten Versuch muss die Ansicht die Versionsnummer übergeben. Für B weiterhin offen. Der Tagestest prüft jetzt zusätzlich vor der ausdrücklichen Zuweisung, dass noch kein Lauf oder Modellaufruf vom GitHub-Ereignis kam, und danach den richtigen Agenten. Dieser Zusatz ist im abgebrochenen Tagestest noch nicht enthalten.

- #274 als 85d53f1c auf main. GitHub-Lauf 50248355235 mit allen acht Browsergruppen und ts-fast grün. Fehlergrund in Home und Wiederholen über den Worker statt erneuter Auftragseingabe. GitHub-Schließknopf, detaillierte Anzeige der Sperrgründe und Schreibgrenzen in der Oberfläche bleiben bei B. Tagestest ausdrücklich offen. D4 und D6 Beispielaufnahmen erledigt.

## B2 · D6 Reihenfolge in All tasks

- [ ] Nur die neu erstellte Workspace-Ansicht hat Assignee nach Status. Bestehende Ansichten, Spaltenkennungen und eigene Tabellen bleiben unverändert.
- [ ] Vorher seitlich suchen oder verschieben → nachher direkt nach Status. Kernprüfung, Produktivbuild in beiden Browsern, unabhängige Prüfung und ts-fast.
- Der Rechner ist nach fehlgeschlagener Wiederherstellung weiter offline. Der lokale Graph und Docker sind nicht verfügbar. Querverweise und Änderungen über GitHub prüfen, Tests in der vorhandenen CI ausführen.
- Nur die Reihenfolge in der neuen Tabellenansicht wird gesetzt. Datenbankschema, Kennungen, Breiten, andere Ansichten und eigene Tracker bleiben erhalten. Test für Anlage, Verschieben und erneutes Öffnen sowie den separaten Tracker ergänzt.
- #275. Erster ts-fast grün. Nach unabhängiger Prüfung zusätzlich die Folge der gespeicherten Kennungen direkt nach zweimaligem Laden aus derselben Persistenz prüfen. Einmal nach der Anlage und einmal nach dem Verschieben.

- #275 als 300db509 auf main. Nach Neuladen dieselben Spaltenkennungen. ts-fast grün. WebKit-Fokus nach Escape wie auf der Basis bei Anrufen und Bibliothek einmal rot. Auf demselben Commit beim erneuten Lauf grün, alle Browsergruppen bestanden.

## B2 · D5 Kommentare zu Seiten

- [ ] Lesen und Schreiben auf normalen Seiten nach pageID. Freigaben beachten, auch Gast „Can comment“. Normale Erwähnungen dürfen keinen Lauf starten.
- [ ] Bestehende Aufgabenkommentare unverändert lassen. Vorher nur Aufgabenzeile → nachher Seite direkt. Datenschnittstelle und Übergabe an B. Kein eigenes Bedienelement.
- [ ] Gezielte Tests, Produktionsbuild in beiden Browsern, unabhängige Prüfung und ts-fast.
- D5. Die Freigabe-API prüft die geerbte Rolle bei jedem Abruf und jedem Kommentar, ohne Push-Rechte zu erweitern. Der Server setzt Autor und Ziel, anonyme Linknamen bleiben privat. Nur gewöhnliche Seiten, keine Erwähnungsaufträge, keine veröffentlichte HTML-Ausgabe und kein Offline-Kommentar. Für B gibt es zwei Methoden von ShareAPI statt einer lokalen Rechteannahme im Worker. Prüfung mit Gast, Einladung, Rollenwechsel und Widerruf ergänzt.
- #276. Erster ts-fast grün. Unabhängige Prüfung hat eine Abweichung bei schreibgeschütztem Speicher gefunden. Leserecht und Schreibangebot werden nun getrennt geprüft. Tests für den gesperrten Speicher und eine freigegebene Aufgabenzeile ergänzt. Bestehende Aufgabenkommentare mit ihrer eigenen Testsuite geprüft. Der Browserfall prüft den HTTP-Zugang aus dem Produktivbuild. ShareAPI selbst wird im Servertest gegen den laufenden Dienst aufgerufen. Die Ansicht gehört zu B.

- #276 als 7f272a1d auf main. Lauf 50263689551, ts-fast und Browsergruppen grün. Eine gewöhnliche Seite kann über ihre Kennung direkt kommentiert werden. Der Gast benötigt mindestens die Kommentierrolle. Keine unverlangten Agentenläufe. Kein Schreibrecht für den Seiteninhalt. Die sichtbare Einbindung bleibt bei B.
- A5 bleibt beim Tagestest offen. Der Umgebungsdienst meldet inzwischen wieder „running“, die ausgewählte Shell bleibt nach dem fehlgeschlagenen Start unerreichbar. Der Besitzer kann sie ebenfalls nicht starten. Prüfung weiter über GitHub und bestehende CI.

## B1 · Notion-Daten

- [ ] Hybridimport mit mindestens 3000 Seiten und 25 Datenbanken, allen angeforderten Eigenschaften, Ansichten, Blöcken, Kommentaren, Symbolen, Covern und Vorlagen. Datentypen und Verluste im sichtbaren Bericht und unter Abdeckung dokumentieren.
- [ ] Beziehungen, Selbstbezüge, Gegenrichtung und Rollups vor und nach Neuladen. Formelwerte erhalten und auswertbare Ausdrücke übernehmen. Stabile IDs, additive Änderungen.
- [ ] Zwei Aktualisierungen mit Eigenänderung und Konflikt, ohne Löschen. Markdown und CSV pro Datenbank exportieren und zurücklesen.
- [ ] Vorher einzeln übertragen → nachher ZIP und API → Bericht lesen → während des Übergangs täglich aktualisieren. Lokaler Testserver im CI-Lauf, Produktionsbuild in beiden Browsern, unabhängige Prüfung, ts-fast.
- Testwelt aus einer gemeinsamen ZIP- und API-Quelle vorbereitet. 3006 gewöhnliche Seiten, 25 Datenbanken, 280 Zeilen. Zusätzliche HTML-Beispiele für synchronisierten Text, Kommentar, Vorlage, Spalten und Einbettung. Zwei Risiken entdeckt. Beim Delta fehlt das unveränderte Zielschema einer Relation. Lokale Änderungen direkt an einer Zeile oder am Seitentitel erscheinen nicht sicher im Konfliktbericht.
- Delta lädt die Zielschema-Definitionen mit weiterhin zeitgefilterten Zeilen. Bei geändertem Titel oder geänderten Eigenschaften wird eine beidseitige Änderung als Konflikt gezählt und auch der Seiteninhalt geschützt. Originalwerte von Formeln als Zusatzfeld am Zeilenblock gesichert. Der bestehende Bericht nennt die generellen Grenzen und meldet betroffene Spalten für Schaltflächen, statische Formeln und Rollups sowie auf Text reduzierte Relationen.
