<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Protokoll zum Notion-Ausstieg

| Ablauf | Stand | Branch | PR | Nächster Schritt |
|---|---|---|---|---|
| A1 | Kern integriert, Anzeigen offen | automation/model | #262 | Task B |
| A2 | lokal geprüft und integriert | automation/mail | #263 | Echtes Konto beim Besitzer |
| A3 | integriert, Rechteauswahl bei B | automation/mcp | #265 | Geräteauswahl bei B |
| A4 | in Arbeit | automation/capture | – | Aufnahme und Ablage prüfen |
| A5 | ausstehend | automation/agents | – | Agenten und Dauertest prüfen |
| B1 | ausstehend | automation/import | – | Hybridimport prüfen |
| B2 | ausstehend | – | – | Übergabe nach jedem Abruf prüfen |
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

## A4 · Ideen

- [ ] Globales Mac-Kürzel, kleines Fenster für Text → Eingabe oder Aufnahme → Stopp. Zuerst lokal, offline und nach Neustart genau einmal übertragen.
- [ ] Lokale Spracherkennung ohne fremden Audiodienst. Transkript an derselben Aufnahme. Sichtbare und änderbare Zielregel je Art, Abo, verknüpftes Original und Ergebnis.
- [ ] Eingang mit Fortschritt und Ergebnislink an B übergeben. Bisher App suchen → öffnen → aufnehmen → selbst übertragen und ablegen, Ziel Kürzel → Text oder Aufnahme.
- [ ] Offline, WAV, Neustart, Serverausfall, Wiederholung. Lokaler Server, MCP, Produktivbuild in beiden Browsern, Checkliste, unabhängige Prüfung und ts-fast. Echte Mac-Probe gesondert.
- Bestandsaufnahme. Das Meeting-Modul enthält bereits eine lokale Whisper-Schnittstelle. Für die automatische Verarbeitung wird dieselbe Warteschlange mit whisper.cpp und Whisper base (beide MIT) genutzt. Kein fremder Audiodienst, kein zweites Audioobjekt. Ein separates Sprachziel schaltet die Verarbeitung ein. Die bisherige Textregel erteilt keine neue Zustimmung. Das neue Fenster nutzt die bestehende, wiederholbare interne Erfassung und den regulären Sync.
- Die Textregel bleibt unabhängig, ein zusätzliches Sprachziel aktiviert Whisper für WAV. Die Ausarbeitung verlinkt die Originalseite. Fehlt ein Teil des Uploads, wartet die Regel auf das Audio. Bei Modellinstallation wird erneut geprüft. Test mit echtem whisper.cpp v1.8.7, mehrsprachigem Whisper base (SHA-256 aus dem Based-Katalog bestätigt) und Beispiel samples/jfk.wav aus dem Upstream-Repository nach Serverneustart und doppelter Zustellung grün. 17 Bestandstests grün. Erster eigener roter Check war der Typ von stage. Auf e1914221 grün, nach Eingrenzung auf zwei Werte ebenfalls grün. Der lokale Aufbau mit pip schlug wegen eines veralteten Interpreterpfades fehl, python -m pip funktionierte.
- Das globale Kürzel ⌘⌥⇧I öffnet ein eigenes Seitenfenster mit demselben lokalen Schreiber wie das Hauptfenster. ⌘⌥⇧M für bestehende Sprachnotizen bleibt erhalten. Textentwurf mit fester Kennung, Sprachaufnahme bis fünf Minuten, Kodierung vor Ort. Keine Bestätigung ohne dauerhaften Speicher und Eingangsbeleg. Erste Sichtprobe des Produktivbuilds in Chromium und WebKit erfolgreich. 540 Punkte Breite lösen die Telefonansicht aus. Auf 660 Punkte für die normale Mac-Größe der Bedienelemente geändert.
- Zweiter eigener roter Check. Der neue Browserfall adressierte alle vier Statusregionen einschließlich leerer Knopftexte während des Speicherns. Auf e1914221 ist der neue Ablauf nicht vorhanden, dort fehlt das Ideenfeld. Die Prüfung sucht jetzt den genauen Speicherbeleg. Typprüfung Web, Lint und Design-Wächter grün. Sichtprobe im Produktivbuild bei 660 × 180 und den drei Prüfgrößen, hell und dunkel. Aufnahme, Pause, Fehler, langer Entwurf und lokaler Beleg in beiden Browsern betrachtet. Bilder separat im Arbeitsbereich, da docs/design/screens B gehört.
- Auf 6192975b 2/2 im Produktivbuild grün. Beide Browser speicherten bei gestopptem Testserver Text und Ton. Empfangsbestätigung nach dem ersten Schreiben der Aufnahme gezielt unterdrückt. Nach Wiederholung und komplettem Profilneustart lieferte MCP genau zwei fertige Läufe, mit simuliertem Codex und Whisper-Testprozess. Im Fenster zusätzlich die sichtbare Zielwahl für Text und Sprache sowie die ausdrückliche Aktivierung eingebaut. Eingangshaken an B übergeben.
