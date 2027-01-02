# Abnahme für kleine Teams · #733

**Offen.** Ein realer Mehrgerätelauf und eine Zeitmessung auf den Zielgeräten stehen aus. Die folgenden Mengen sind Testvorgaben. Ein lokaler Browserlauf belegt nur den jeweils geprüften Webablauf. Befunde und Wiederholungen in #599, #620, #628, #578, #600 und #667 verlinken, sofern sie dort bereits geführt werden. #733 bündelt die Entscheidung.

## Aufbau und Messung

- Separate Pilotumgebung mit synthetischen Inhalten, Testpostfach und Testkalender verwenden. Drei getrennte Konten A (Verwaltung am Mac), B (Bearbeitung im Web) und C (Lesen am iPhone) einrichten. Für den zweiten Lauf auf zehn Konten erweitern. Rollen je Objekt vorab prüfen. Jede Person meldet sich selbst an. Keine gemeinsam genutzten Sitzungen.
- Zwei reproduzierbare Bestände mit dokumentiertem Generatorstand und Startwert anlegen. Klein mit 1 Firma und 1 Projekt, groß mit 10 000 Firmen, 20 000 Kontakten, 1 000 Projekten und 50 000 Aufgaben. Jeweils IDs, Beziehungen, Versionsstände, Anzahl und Prüfsummen der Beispielanhänge als Sollbestand festhalten. Änderungen in einem separaten Ereignisprotokoll nachführen.
- Pro Lauf Build und Commit, vorherige Version, Serverversion und Hardware, Betriebssystem, Gerätemodell, RAM, Browser, Netz, Latenz, Datenmenge in Bytes, Anzahl aktiver Personen und Zeit in UTC erfassen. Uhren abgleichen. Kalte und warme Starts getrennt messen. Pro Kombination 20 Wiederholungen für Start bis bedienbar, Suche bis Treffer, Speichern bis lokale Anzeige und bis Anzeige am zweiten Gerät. Median, p95, Maximum, Fehler und Zahl der Versuche ausweisen. Ausfälle separat ausweisen und jeden Wiederanlauf einzeln stoppen.
- Für jeden Schritt Quelle, Ziel, Rolle, erwarteten und tatsächlichen Zustand nach Neuladen dokumentieren. Bereinigte Bildschirmbilder und Protokolle ohne Schlüssel, Codes oder Kontoinhalte ablegen. Bei Abweichung die betroffene Version, Schritte, Auswirkung und Wiederholung auf dem Originalgerät festhalten.

## Durchlauf und Entscheidung

| Prüfung | Nachweis für die Freigabe | Stand |
| --- | --- | --- |
| Einzelperson und Einstieg #737 | Auf frischem Mac und im Web ohne Server oder KI eine Aufgabe anlegen, neu öffnen und erledigen. Zeiten und Bedienwege mit der Vorversion vergleichen. Auf dem iPhone die Aufgabe anlegen und wiederfinden. | offen |
| Selbstständige und Team | Testkontakte importieren, Firma anlegen, Mail und Kalender verbinden, Deal und Projekt anlegen. A lädt B und C mit unterschiedlichen Rollen ein und teilt eine Verbindung gezielt. B bearbeitet den Vorgang, C liest ihn. Auf allen Geräten Sichtbarkeit und Grenzen prüfen. | offen |
| Durchgängiger Vorgang | B übernimmt die Anfrage „Muster 17“ aus dem Testpostfach, verknüpft Deal, Meeting und Angebot. A prüft und genehmigt, B legt das Projekt an. Jede Referenz in beide Richtungen prüfen, genau ein Angebot und ein Projekt zählen. Kein Versand an echte Empfänger. | offen |
| Rechte | C versucht Änderung, Freigabe und Nutzung der nicht geteilten Verbindung jeweils zweimal, auch nach Neuanmeldung. B versucht die A vorbehaltene Freigabe. Ablehnung und unveränderten Serverstand mit A prüfen. A entzieht B die Freigabe, B verbindet sich erneut. Keine neuen Inhalte oder nachträglich akzeptierten Schreibvorgänge. Bereits vorhandene Offline-Kopien getrennt bewerten. | offen |
| Gleichzeitigkeit und Offlinebetrieb | A und B bearbeiten verschiedene Felder und danach dasselbe Feld offline. In beiden Reihenfolgen verbinden. Netz vor und nach Bestätigung unterbrechen, erneut versuchen und neu anmelden. Alle Geräte müssen konvergieren. Abweichende Werte sind nachvollziehbar aufzulösen, jede bestätigte Änderung muss erklärbar bleiben. | offen |
| Neustart | Während einer laufenden Synchronisierung den isolierten Pilotserver neu starten. Health-Status, sichtbare Fehlermeldung, Wiederverbindung und Zeit bis zum vollständigen Abgleich festhalten. IDs und Anhänge mit dem Ereignisprotokoll vergleichen. | offen |
| Upgrade und Rückweg | Verschlüsselte Sicherung der Vorversion auf einem leeren separaten Ziel wiederherstellen und prüfen. Kopie aktualisieren, Änderungen ergänzen, erneut sichern und auf neuem Ziel wiederherstellen. Rückkehr mit Vorversion und zugehöriger Sicherung üben. Spätere Änderungen separat sichern und abgleichen. Dauer, letzten wiederherstellbaren Stand und jede Lücke dokumentieren. | offen |
| Support | Bei unterbrochener Verbindung über Settings → Diagnostics die Diagnose und über „Report a problem“ den Meldeweg prüfen. Ohne Versand feststellen, ob Betroffene Ursache, nächsten Schritt und betroffene Version benennen können. | offen |

Freigabe erst nach vollständiger Belegprüfung für denselben Kandidaten. Fehlende Funktionen als blockiert erfassen. Ungeklärter Datenverlust, unzulässiger Zugriff, Duplikate oder gescheiterte Wiederherstellung stoppen die Abnahme. Für Latenzen die [bestehenden Budgets](performance-budget.md) und die Vorversion heranziehen. Abweichungen mit Ursache und Entscheidung festhalten.

## Ergebnis je Lauf

| Lauf / UTC / Build | Gerät / System / Netz | Rollen / Bestand | Schritt / Soll / Ist | n / Median / p95 / Max. / Fehler | Beleg / Befund / Nachtest |
| --- | --- | --- | --- | --- | --- |
| ausstehend | — | — | — | — | — |

Ergänzende Einzeltests sind [Einstieg](../../apps/web/e2e/first-days.spec.ts), [Kontakte und Vertrieb](../../apps/web/e2e/contacts-sales.spec.ts), [Wiederanlauf](../../packages/sync/test/recovery.test.ts) und [Beta-Dateien](../../packages/sync/test/beta-fixtures.test.ts). Der durchgängige Vorgang mit mehreren Rollen bleibt gesondert nachzuweisen.

## Grenzen des Einstiegs #737

Die Home-Checkliste erscheint im Desktoplayout mit `BASED_FIRST_DAYS=on` nach dem Einstieg, höchstens 14 Tage. „Personal“ ist die Vorgabe. „Freelancer or founder“ und „Team“ zeigen zusätzliche Wege zu bestehenden Bereichen. Die Auswahl gilt auf diesem Gerät im jeweiligen Browserspeicher. Sie verändert weder Vorlagen noch Berechtigungen, Konten oder Workspace-Daten. Ein Wechsel erfordert keine Migration. Unter Settings → Sidebar lassen sich Bereiche aus- und einblenden. Die Checkliste lässt sich ausblenden und direkt per Undo zurückholen.

Ein geöffneter Bereich zählt nicht als erledigter Schritt. Für Projekte muss in diesem Einstieg KI eingeschaltet sein. Einladungen und geteilte Verbindungen hängen von Server und Rechten ab. Die Telefonansicht hat diese Checkliste nicht. Die Abnahme auf Mac und iPhone, der Workspace-Wechsel und der vollständige Kunden- und Teamablauf bleiben offen.

### Teilnachweis vom 1. Januar 2027

Lokaler Web-Build aus der gemeinsam bearbeiteten Arbeitskopie auf `adbe7224c`, mit synthetischen Daten und per Test aktiviertem Einstieg. Die zehn Unit-Tests in `firstDays.test.ts` und die zehn Chromium-Fälle in `first-days.spec.ts` bestanden. In WebKit bestanden der Solo-Fall ohne KI sowie beide neuen Fälle für den Wechsel der Auswahl und das Anlegen von Firma und Projekt. Für die beiden neuen Fälle waren getrennte lokale Origins nötig. Beim wiederholten Start unter derselben Origin fehlte der Willkommensschritt trotz neuem Profil. Der vollständige WebKit-Lauf bleibt offen.

Die Teamansicht wurde in Chromium in Hell und Dunkel bei 900 × 600, 1280 × 820 und 1728 × 1000 geprüft. Die Checkliste hatte jeweils dieselbe sichtbare und scrollbare Breite. Geprüft wurde der Weg zur Mitgliederverwaltung. Rollenvergabe, gemeinsame Konten und Freigabe mit mehreren Personen wurden dabei nicht ausgeführt.

### Lokaler Dreierlauf · zweite Runde

Der [automatisierte Pilot](../../apps/server/test/business-pilot.test.ts) verwendet einen lokalen HTTP-Server und
drei getrennte SQLite-Datenbanken. Besitzer, Bearbeiter und Leser arbeiten mit Testdaten. Der Test prüft die
Zuordnung gleichnamiger Inhalte, Offlineänderungen, Serverneustart und den Entzug einer Freigabe.
Er ersetzt weder die Wiederherstellung aus einer Sicherung noch den gemeinsamen Arbeitstag auf Mac, Web und iPhone.

### Offlinewechsel und verschlüsselte Wiederherstellung · vierte Runde

Der [Adresswechseltest](../../apps/server/test/business-pilot.test.ts) verwendet zwei echte lokale Serverdatenbanken
unter derselben Adresse. Nach einer Offlineänderung verweigert der Client die Übertragung an eine andere
Organisation und danach an ein anderes Konto der ursprünglichen Organisation. Nach Rückkehr zum richtigen
Konto erhält ein zweiter Client die Änderung.

Mit Docker und lokalem Docker-Kontext im Repository-Stamm `ci/encrypted-restore.sh` aufrufen.
Der Test arbeitet in einem kurzlebigen Alpine-Container mit dem vorhandenen Beta-Testbestand
`beta-1ff6eff1-records.sqlite` und einer Beispieldatei. Eingaben sind schreibgeschützt eingehängt,
die Arbeitsdaten und die einmalige age-Identität liegen im Arbeitsspeicher des Containers.
Ergebnis am 1. Januar 2027 auf ARM64 unter Linux mit age 1.2.1 und SQLite
– ohne Schlüssel blieb der jüngere Stand unverändert. Mit Schlüssel stimmten der vollständige SQL-Dump,
alle 33 Records und der Anhang überein. Der jüngere Stand blieb als Rückweg erhalten.
Die Prüfung verwendet die Sicherungsfunktionen und die Vorbereitungs- und Austauschschritte von
`restore.sh`. Start und Stopp der Compose-Dienste sowie die Gesundheit des echten Servers sind davon ausgenommen.

### Rechte und Gleichzeitigkeit · fünfte Runde

Zwei weitere Fälle im [automatisierten Pilot](../../apps/server/test/business-pilot.test.ts) bilden Teile der Zeilen
„Rechte“ sowie „Gleichzeitigkeit und Offlinebetrieb“ nach, mit lokalem HTTP-Server, drei getrennten SQLite-Dateien
und Testdaten:

- Ein Leser ändert eine Seite zweimal, beim zweiten Mal mit neuem Zugang. Der Serverstand bleibt gleich und der
  Leser erhält ihn zurück. Ein Bearbeiter verliert die Freigabe, während er offline schreibt. Seine Änderung
  erreicht den Server danach nicht.
- Besitzer und Bearbeiter ändern offline verschiedene Seiten und dieselbe Zeile, der Server startet neu. In beiden
  Reihenfolgen der Rückkehr behalten alle drei Clients beide Beiträge, ein weiterer Abgleich ändert nichts mehr.

Offen bleiben die Freigabe nach Genehmigung, geteilte Verbindungen, Unterbrechungen rund um die Bestätigung,
Anhänge und der Lauf auf echten Geräten. Die Tabelle oben bleibt deshalb auf „offen“.
