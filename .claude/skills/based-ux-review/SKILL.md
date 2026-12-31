---
name: based-ux-review
description: Prüft sichtbare Änderungen an Based und basednotes.app vor einem UI-PR oder bei einem UX-Audit. Vergleicht Bedienabläufe und Bilder, priorisiert belegte Mängel und prüft Korrekturen nach. Für reine Änderungen an Backend, Tests oder Dokumentation überspringen.
---

# Based aus Nutzersicht prüfen

Benenne zuerst die Aufgabe und das erwartete Ergebnis, etwa „Ein Diktat im vorhandenen Entwurf ergänzen,
ohne ihn zu senden“. Begrenze den Review auf berührte Abläufe und die Ansichten, die geänderte Bausteine nutzen.
Bei einem reinen Review Befunde zurückgeben. Änderungen, Veröffentlichungen oder externe Aktionen brauchen
einen entsprechenden Auftrag.

## Vergleich vorbereiten

- Ermittle Basis und Prüfstand aus dem PR oder dem lokalen Diff. Trenne neue, bestehende und zeitlich
  unklare Probleme. Bei einem Audit ohne Basis bewerte nur den Istzustand.
- Für die App gelten [Elemente](../../../docs/design/elements.md), [Checkliste](../../../docs/quality/checklist.md)
  einschließlich Labs-Ausnahmen und [Bildregeln](../../../docs/design/screens/README.md).
  Für die Website gilt die [eigene Gestaltung](../../../apps/website/src/next/README.md).
  Beurteile ihre Produktdemo und die umgebende Seite getrennt.
- Vergleiche Basis und Änderung mit identischen fiktiven Daten, Fenstermaßen, Zoom, Theme, Fokus und
  Scrollposition. Verwende getrennte Ausgabeordner oder sichere die erste Serie vor dem nächsten Lauf.
  Verwende keine privaten Nachrichten, Kalender, Namen oder Zugangsdaten als Testmaterial.
- Prüfe betroffene Desktop- und Mobilansichten hell und dunkel. Nutze für Desktop die Größen der Checkliste,
  für mobile Webansichten zusätzlich eine schmale Breite wie 375 CSS-Pixel. Dokumentiere bei nativen Apps
  Plattform, Gerät oder Simulator. Eine schmale Webansicht belegt kein natives Verhalten.
- Sieh die Bilder tatsächlich an. Gehe den Ablauf mit den unterstützten Eingabemethoden durch, einschließlich
  Abbruch und Wiederholung. Für zeitliche Aussagen verwende Interaktion, Aufnahme oder Messung.
  Bei fehlender Oberfläche, fehlendem Vergleich oder nur einem Standbild markiere die betroffenen Fragen als offen.

## Neun Perspektiven auf dieselbe Aufgabe

Verwende die Fragen als Prüfhilfe. Die jeweiligen Based-Regeln haben Vorrang. Fasse gleiche Ursachen zusammen.

| Perspektive | Beobachtbare Frage |
| --- | --- |
| 1 · Refactoring UI | Welches Element zieht zuerst den Blick an? Stimmen Gewicht, Ausrichtung und Abstand mit der wichtigsten Entscheidung überein? |
| 2 · On Web Typography | Bleiben Titel, Status und Aktion bei langen Namen, vergrößerter Schrift und wenig Platz unterscheidbar und lesbar? |
| 3 · Don’t Make Me Think | Kann jemand vor dem ersten Klick sagen, was danach passiert? Prüfe dies auch ohne Hover oder Einführung. |
| 4 · The Design of Everyday Things | Sind Bedienfläche und Wirkung einander eindeutig zugeordnet? Was bleibt nach einem Fehler erhalten und wie gelingt ein neuer Versuch? |
| 5 · Apple Human Interface Guidelines | Passen Fokus, Zurück, Tastatur und Touch-Ziele auf Mac und iPhone zum System? Auf anderen Plattformen die dortigen Konventionen prüfen. |
| 6 · Microinteractions | Entspricht die Rückmeldung dem echten Zustand? Rasch umkehren, abbrechen und mit reduzierter Bewegung wiederholen. Auf doppelte Aktionen achten. |
| 7 · Top Design | Welche konkrete Gestaltung macht Based erkennbar und hilft bei der Aufgabe? Prüfe etwa, ob Blau die Entscheidung hervorhebt oder mit Dekoration konkurriert. |
| 8 · Lean UX | Was soll messbar leichter werden? Vergleiche etwa Schritte bis zum Entwurf oder Fehlklicks. Trenne beobachtete Werte von Annahmen über Nutzer. |
| 9 · Steve Jobs Design Review | Welchen Schritt oder Text könnte man weglassen, ohne Orientierung, Kontrolle, Barrierefreiheit oder eine nötige Freigabe zu verlieren? |

## Befunde und Nachprüfung

Stelle den schwersten belegten Befund voran. **P0** bedeutet Datenverlust, ungewollte Außenwirkung oder
blockierter Kernablauf ohne Ausweg. **P1** bedeutet eine erhebliche Hürde mit Ausweichweg.
**P2** kennzeichnet Feinschliff. Weise reine Gestaltungsvorlieben als Vorschläge aus.

Pro Befund genügen Priorität, Ansicht und Zustand, reproduzierbare Schritte, Soll und Ist, Folge für die
Person, Bild- oder Testverweis, kleinstmögliche Korrektur und konkreter Nachtest. Eine ungetestete
Vermutung ist eine offene Frage. Keine Gesamtnote aus neun Einzelwerten bilden.

Beim Nachtest für das Diktat mit bestehendem Text beginnen, Aufnahme A stoppen, die Verarbeitung
abbrechen und B starten. Ein verspätetes Ergebnis von A simulieren. Nur B darf genau einmal im ursprünglichen
Entwurf erscheinen. Es darf keine Nachricht gesendet werden. Dafür eine Testquelle verwenden.

Nach einer Korrektur dieselben Schritte am neuen Stand wiederholen, den Regressionstest und das neue Bild
zuordnen. Erst nach erfolgreicher Nachprüfung als behoben führen. Ohne Befund den geprüften Umfang und
verbleibende Lücken nennen. Diese Angaben gehören in die Zusammenfassung für den PR.

- Aufgabe, Basis und Prüfstand
- Geräte, Größen, Themes und Zustände mit Vorher-/Nachher-Belegen
- Priorisierte Befunde und Nachtests
- Checkliste: geprüft …, behoben …, offen …
