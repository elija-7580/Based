# Agenten und Notion in Based

Stand 26. Dezember 2026. Die beiden Reihen sind getrennt. Die Korrekturen sind in den beiden obersten PRs #473 und #475 gebündelt. Die darunterliegenden PRs bleiben auf ihrem bisherigen Stand.

| Bereich | Was du ausprobieren kannst | Nachweis |
| --- | --- | --- |
| [Konten](https://github.com/elija-7580/Based/pull/462) und [Wechsel](https://github.com/elija-7580/Based/pull/466) | Unter Agents → Runtimes Konten benennen und trennen. Im Chat, am Agenten oder für eine einzelne Aufgabe Modell und Konto wählen. | Simulierte Anmeldungen, zwei parallele Gespräche, getrennte Ordner und Verlauf von Claude über Codex zum zweiten Claude-Konto. |
| [Programme](https://github.com/elija-7580/Based/pull/469) und [Herdr](https://github.com/elija-7580/Based/pull/471) | Programme erkennen und auswählen, MCP-Einrichtung kopieren, Herdr einschalten, Aufgabe starten und Ausgabe als Kommentar übernehmen. | [Matrix mit 46 Einträgen, eigenen Programmen, Herdr und MCP](../agent-programs.md). Simuliertes ACP-Programm und Herdr-Protokoll 22 mit Neustart. |
| [Git](https://github.com/elija-7580/Based/pull/472) und [Coding](https://github.com/elija-7580/Based/pull/473) | Eigene Arbeitskopie wählen, Änderungen prüfen und freigeben. | In temporären Git-Projekten lassen `git status` und `git add -A` die Arbeitskopien aus. Freigaben zeigen das Argument auch bei identischem Titel. |
| [Notion](https://github.com/elija-7580/Based/pull/465) und [Vorschau](https://github.com/elija-7580/Based/pull/475) | Einmal unter Connections verbinden. In ⌘K `notion: Garten` eingeben oder einen Link einfügen. Mit `@notion: Garten` erwähnen, verknüpfen, lesen und einzeln freigeben. | Simulierter MCP-Server mit erfundenen Seiten und Tabellen. Ablehnung, geänderte Fassung, Rechteverlust, Wartefrist, Zeitüberschreitung und Offlinebetrieb geprüft. |

## Was du selbst prüfen musst

- **Mac und Abos.** Vorhandene Anmeldungen gelten als erstes Konto. Der lokale Server legt den privaten [Projektordner](../server.md#personal-subscriptions-and-switching) `~/Based Projects` selbst an. Bei einer Namenskollision versucht er `~/Based Projects (Local)`. Coding und Herdr tragen den Pfad ein. Eigene Einstellungen haben Vorrang. Zwei echte Anmeldungen, Modelllisten, Verbrauch und Linux mit Bubblewrap stehen aus. Nur vom Programm gemeldete Werte erscheinen.
- **Wechsel.** Du entscheidest jeden Wechsel. Jede ausdrückliche Übergabe startet eine neue Sitzung mit dem bisherigen Verlauf, auch beim selben Konto. Nur Coding bietet bei erkanntem Limit mit eindeutigem künftigem Termin einen geplanten Neustart an. Erneute Freigaben bleiben nötig. Fehlstarts lassen sich erneut versuchen oder stoppen. Die Kontoauswahl im Chat gilt ab der nächsten Antwort für alle Chats auf diesem Gerät. Die Auswahl bei der Aufgabenzuweisung gilt für diesen Lauf.
- **Programme.** Echte ACP-Adapter, einen externen MCP-Client und Herdr auf dem Zielrechner testen. In Herdr selbst antworten. Aktivitätsanzeigen belegen keinen Erfolg. Die Zuordnung zur Aufgabe bleibt während der geöffneten Laufzeitansicht bestehen.
- **Notion.** Anmeldung und verfügbare Werkzeuge mit einem Testbereich prüfen. Inhalte bleiben in Notion. Die Tabelle nutzt die erste Datenquelle. Eindeutige Textstellen sowie befüllte Titel-, Text- und Zahlenfelder sind bearbeitbar. Neue Seiten und Zeilen benötigen wie Agentenvorschläge eine eigene Freigabe. Zwischen letzter Prüfung und Schreiben kann sich der Inhalt noch ändern. Eine unklare Neuanlage zuerst in Notion prüfen.

## Rückweg und Entscheidung

Konten lassen sich trennen, Programme entfernen und Herdr ausschalten. Das optionale Feld `account` lässt den Modellnamen unverändert. Alte Apps verwenden die erste Anmeldung. Git entfernt nur saubere, unveränderte Arbeitskopien aus dem laufenden Serverprozess und behält den Branch. Das Trennen von Notion leert den lokalen Zwischenspeicher. Bereits bestätigte Änderungen in Notion bleiben bestehen.

Die gezielten Chromium-Prüfungen bestehen. Der lokale Gesamtcheck meldet auf beiden Zweigen dieselben 14 Fehler wie auf `main` bei `ec3ebc727`. Sie betreffen das Chat-Stylesheet, die Ablage von Testbildern für Laufergebnisse und zwölf Sicherungs-, Wiederherstellungs- und Updateprüfungen. Echte Anmeldungen und ein erfolgreicher WebKit-Lauf in GitHub Actions fehlen. [Prüfprotokoll](agent-programs-ledger.md)

**Coding bleibt vorerst unter „Erweitert“.** Die Koordination kann diese Entscheidung jederzeit ändern.
