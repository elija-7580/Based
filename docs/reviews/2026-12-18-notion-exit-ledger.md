<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Protokoll zum Notion-Ausstieg

| Ablauf | Stand | Branch | PR | Nächster Schritt |
|---|---|---|---|---|
| A1 | lokal in Prüfung | automation/model | – | Browser und CI |
| A2 | ausstehend | automation/mail | – | IMAP und Wiederanlauf prüfen |
| A3 | ausstehend | automation/mcp | – | PR 245 und Rechte prüfen |
| A4 | ausstehend | automation/capture | – | Aufnahme und Ablage prüfen |
| A5 | ausstehend | automation/agents | – | Agenten und Dauertest prüfen |
| B1 | ausstehend | automation/import | – | Hybridimport prüfen |
| B2 | ausstehend | – | – | Übergabe nach jedem Abruf prüfen |
| B3 | ausstehend | automation/update | – | Update und Rückkehr prüfen |

## Entscheidungen und Versuche

- Auftrag unverändert gesichert. Keine Zugriffe auf persönliche Systeme.
- Startstand 5b60cbfa. Pflichttexte gelesen. Der externe Audit ist nicht eingehängt, seine Zusammenfassung im Auftrag ist die Grundlage. Noch keine Übergabe von B.

## A1 · Modellwahl

- [ ] Dieselbe aktuelle Serverentscheidung für Chat, Anrufe, Team, Aufgaben, Home, Planung, Eingang und Ideen. Feste Modellvorgaben und ausdrücklich lokale Wahl respektieren.
- [ ] Keine Geräteübernahme nötig. Abo ohne Schlüssel, Abmeldung mit deutschem Anmeldebefehl, offline, Wiederverbindung und Serverwechsel prüfen. Keine unbeabsichtigte Abrechnung.
- [ ] Produktivbuild mit lokalem Testserver in Chromium und WebKit, einschließlich Claude und ChatGPT. Sichtbare Arbeit außerhalb der Zuständigkeit an B übergeben.
- [ ] Prüflauf, unabhängige Prüfung, grünes ts-fast. Bisher Verbinden → Anbieter wählen → aktivieren → schreiben, Ziel Verbinden → schreiben.
- Vorprobe auf 5b60cbfa mit Chromium und lokalem Server bestanden, alle vier Tests aus claude-plan und chatgpt. Graph nach erneutem Abruf mit Node-Proxy verfügbar. WebKit-Bibliotheken im Arbeitsbereich ergänzt.
- Modell und Tests aus #231 (a839bb41, Based, AGPL-3.0-or-later) an #233 angepasst. Feste Serverwahl bleibt bestehen, angemeldete Abos haben sonst Vorrang. Keine neue Speicherung von Zugangsdaten. Anzeige an B übergeben.
- Erste gezielte Prüfung auf ed8a5542 grün (18 Server- und 20 Webtests sowie pnpm -r typecheck). Beim Aktivieren der Ideenregel ohne Modell wird das aktuelle Abo festgehalten. Offline- und Neustarttests ergänzt. Bestehende E2E-Tests erwarten noch den manuellen Klick.
- Prüfung durch unabhängigen Agenten zu 653085ed. Alte Gerätewahl, festes Abo, Wechsel der Stufe für Ideen, ältere Server, falscher Anmeldehinweis und Testumgebung korrigiert. Automatische Ideenregeln folgen jetzt pro Aufnahme dem Abo, explizite bleiben fest. Prüfung mit unterschiedlichen Modellstufen und gesperrtem API-Rückfall.
- Erster roter Browserdurchgang gegenüber grüner Chromium-Basis. Die alten Specs warten auf „Use ChatGPT“ und „Use Claude plan“, obwohl „In use“ schon angezeigt wird. Neuer Neustarttest in Chromium bestanden. Dateigrenze für die alten Tests zur Klärung gestellt.
- Lösung innerhalb der Zuständigkeit. Der verbundene Workspace-Server ist die automatische Route. Eine ausdrückliche Modellwahl beendet diese für die Sitzung. Der lokale Mac-Dienst bleibt ein direkter Anbieter. Die bestehenden Specs bleiben unverändert. Neustart auf 653085ed mit Chromium und WebKit grün. Neue Prüfung auf je eine weitere Antwort vor und nach Neuladen verschärft.

## Basisfehler · DNS im IMAP-Test

- [ ] Auf 5b60cbfa reproduziert. `no-such-host.invalid` antwortet hier erst nach Ablauf der vier Sekunden. Erwartet wird `imap:host`, tatsächlich kommt `imap:timeout`.
- [ ] Ausschließlich DNS für diesen einen Negativfall lokal mit ENOTFOUND beantworten. Transport, Zuordnung, übrige Verbindungsproben und alle Zeitgrenzen beibehalten.
- [ ] IMAP-Tests, Typprüfung, unabhängige Prüfung und ts-fast. Danach A1 auf die neue Basis setzen. Branch `automation/imap-dns`.
- [ ] Zweiter Basisfehler auf 5b60cbfa bestätigt. Die Testanmeldung „CLI fehlt“ findet das auf dem Cloud-Rechner installierte Codex. Nur in diesem Fall den Suchpfad auf das leere Testverzeichnis beschränken. Beide Umgebungsabhängigkeiten gemeinsam im kleinen Test-PR beheben.
- [x] IMAP und ChatGPT nach Korrektur 12/12 grün. Die erste unabhängige Prüfung hat keine weiteren Fehler benannt.
- [ ] Auch zwei Fälle aus plan-usage.test.ts sind auf 5b60cbfa rot. CODEX_HOME überschreibt den simulierten Authentifizierungspfad. Diesen explizit an die Fixture binden. Alle Erwartungen unverändert lassen.
- Nach dem zweiten Review auch den konkreten DNS-Aufruf geprüft. Alle 18 Tests der drei Dateien grün. Keine Änderung am Produktivcode oder an Zeitgrenzen. Nächster Schritt ist ts-fast.
