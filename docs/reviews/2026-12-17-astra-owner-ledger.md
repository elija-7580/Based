# Based für den Alltag · Arbeitsstand 17.12.2026

Branch `astra/owner-ready` ab `69bfd231` (origin/main, #229 bereits enthalten). Kein offener eigener PR. Getrennter Worktree in der Linux-Cloud. Kein Zugriff auf den installierten Mac oder ein echtes iPhone.

| Weg | Stand | Prüfpunkte |
| --- | --- | --- |
| J1 Datenbank | offen | Anlegen, Spalten und Typen, 20 Zeilen per Tastatur, Sortieren, Filtern, Gruppieren, sechs Ansichten, Relation und Rollup, Seite, Suche, Neuladen, Eingaben zählen |
| J2 Telefon | offen | 390 und 430, Seite und Zeile finden, ändern, abhaken, zurück, Tastatur und Ränder |
| J3 Sprache | offen | Start, Stopp, Datei, Wiedergabe, Transkript, Ablage, offline |
| J4 Struktur | offen | Sieben Bereiche, Startort, Zeile, Detail, Schiene und Tasten |
| J5 Tasten | offen | Hinweise, Aktionen, Rückkehr und Fokus |
| J6 Agenten | offen | Vier Quellen, Status, Ergebnis, Freigabe, Lauf, Einrichtung und Eingabe |
| J7 Links | offen | Fünf Eingaben, sieben Typen, Öffnen und Rückverweise |
| J8 Morgen | offen | Heute, Ergebnisse, Entscheidungen, zuletzt benutzt, Erfassen, Enter |
| J9 Einstellungen | offen | Suche, Rückkehr, QR und Kurzcode, Beitritt |

## Verlauf

- Auftrag unverändert abgelegt. Zuerst Vorgaben und Graph lesen, Hauptstand bauen, dann J1 bis J9 vor Änderungen durchgehen. Je Ursache ein PR mit Tests, Bildern und unabhängiger Prüfung. Nur nach grünen Prüfungen zusammenführen.
- Regeln, Design-Skill, Zielstruktur und Tastaturregeln gelesen. Der Bericht auf `codex/ui-usage` ist auf main identisch, IDs A01–A21. Die sechs Commits für den Chat bleiben getrennt. Alle fünf externen Checklisten unter dem verlangten Namen geladen. Graph nach schreibgeschütztem Cache und direktem Verbindungsfehler über Workspace-Cache und Cloud-Proxy indexiert. pnpm 10.28.0 mit Lockfile. Task 1 hat noch keine Übergabe auf main. Eigene Fragen früh auf den Branch. Nächster Schritt ist der Durchgang im Build.
- Nachtrag erhalten und gespeichert. Weiter im Hauptklon auf demselben Branch, keine Mac-Installation, kein Zugriff auf produktive Dienste. Erster Build von main in Chromium: J1 ⌘N, „datab“, Enter, Titel, Enter → BODY, dann 15-mal Tab bis „New“. Nächster Schritt ist der übrige Durchgang mit lokalen Daten. WebKit fehlten Systembibliotheken, daher Debian-Bibliotheken im Nutzerverzeichnis mit geprüfter Signatur und Prüfsummen.
- Erstprüfung J1–J9 auf 1280 und 390 in Chromium, Tastatur und Touch, 430 läuft. Vorlagen-Test im parallelen Durchgang beim App-Start zu langsam. Calls hat kurz nach Mitternacht keine Zeilen unter Today. Kein Produktfix ohne Reproduktion. WebKit nutzt lokal geprüfte Bibliotheken über LD_LIBRARY_PATH, da ldconfig nur Systempfade kennt. Bilder aus den alten Tests separat halten.
- J1, erste Ursache, Checkliste vor der Änderung. [ ] ⌘N, Datenbank, Titel und Enter führen direkt zur Zeileneingabe. [ ] Zwei Namen und 20 Namen ergeben genau zwei und 20 Zeilen, einschließlich schneller Eingabe. [ ] Keine Leerzeile durch Enter oder Esc, Fokus und Space nach Abschluss. [ ] Suche und erneutes Öffnen. [ ] Vorhandene Zellen, Tabellen in Seiten, Filter, Sortierung, Gruppen, Vorlagen, Aufgaben und schreibgeschützte Ansichten schützen. [ ] Jeweils Farben, Größen, echte Tasten und Touch, Endkontrolle. Auslöser O01 ist reproduziert, „Brot“ ersetzt „Kaffee“. A21 im Durchgang nicht erneut aufgetreten. Nächster Schritt ist der Regressionstest.
