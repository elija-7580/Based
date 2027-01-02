# Erste Aufgabe nach dem Einstieg · #1048

**Messung offen.** Ablauf und Testfälle sind vorbereitet. Gemessene Zeiten gibt es noch nicht, deshalb stehen unten leere Zeilen.

## Was geprüft wird

Der letzte Schritt des Einstiegs bietet neben „Import from Notion“ und „Start empty“ den Weg „Do a first task“ mit drei Zielen. Jedes Ziel legt eine als Beispiel gekennzeichnete Seite und eine Aufgabe für heute in Tasks an. Seite und Aufgabe sind miteinander verlinkt. Es gibt keinen Zugriff auf ein Modell, ein Konto oder das Netz, und nichts ist vorab erledigt.

Die drei Ziele arbeiten mit Beispielen. Eine Aufgabe, die ein Agent mit eigenem Modellzugang ausführt, ist damit nicht abgenommen.

| Frage | Beleg |
| --- | --- |
| Inhalt, Kennzeichnung, Verweise, Wiederholung, Papierkorb, Sperre, Nur-lesen | [firstGoals.test.ts](../../apps/web/src/worker/firstGoals.test.ts), je Ziel fünf frische Testspeicher |
| Auswahl, Zurück, Doppelklick, Fehler mit neuem Versuch, Beta ohne Tasks, Modell für iPhone und Android | [WelcomeGoals.test.tsx](../../apps/web/src/screens/WelcomeGoals.test.tsx) |
| Weg im Browser, Neuladen, Offlinebetrieb, Suche, 900 × 600 und Telefonbreite | [first-goal.spec.ts](../../apps/web/e2e/first-goal.spec.ts) |
| Zeit bis zur ersten Aufgabe auf Mac, im Web und am Telefon | offen, Ablauf unten |

## Ablauf der Messung

1. Vorversion (`14e7fe82f`) und Kandidat mit Commit, Gerät, Betriebssystem und Browser notieren. Nur Testspeicher ohne Konto und ohne eigene Inhalte verwenden.
2. Je Weg und Gerät mindestens fünf frische Workspaces. Nach jedem Lauf das Profil verwerfen, am Telefon die Testinstallation entfernen.
3. Start der Stoppuhr beim ersten sichtbaren Schritt des Einstiegs, „Skip“ bis zur Wahl. Ende, sobald eine Aufgabe für heute in Tasks geöffnet ist.
4. Vorher: „Start empty“, dann Tasks öffnen und die Aufgabe von Hand anlegen. Nachher: „Do a first task“, Ziel wählen, Verweis auf die Aufgabe öffnen.
5. Zeit, Klicks oder Tipps, Abbrüche und Rückfragen je Lauf aufschreiben. Median und Spanne nennen, abgebrochene Läufe mitzählen.
6. Einen Lauf je Gerät vor der Auswahl und einen direkt danach beenden und neu starten. Es darf weder eine zweite Seite noch eine zweite Aufgabe geben.

Based zeichnet dafür nichts auf und sendet nichts. Die Werte trägt ein, wer den Lauf gemacht hat.

| Gerät | Weg | Commit | Läufe | Median | Spanne | Abbrüche | Beleg |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mac | vorher | — | 0 von 5 | — | — | — | ausstehend |
| Mac | nachher | — | 0 von 5 | — | — | — | ausstehend |
| Web | vorher | — | 0 von 5 | — | — | — | ausstehend |
| Web | nachher | — | 0 von 5 | — | — | — | ausstehend |
| iPhone | vorher | — | 0 von 5 | — | — | — | ausstehend |
| iPhone | nachher | — | 0 von 5 | — | — | — | ausstehend |
| Android | vorher | — | 0 von 5 | — | — | — | ausstehend |
| Android | nachher | — | 0 von 5 | — | — | — | ausstehend |

## Grenzen

- Die Kennung der Seite ist zufällig. Wählen zwei Geräte dasselbe Ziel ohne Verbindung, stehen nach dem Abgleich zwei Seiten und zwei Aufgaben da. Es geht nichts verloren, danach öffnet das Ziel die ältere Seite.
- In der Beta ist Tasks ausgeblendet, deshalb fehlt dort der Weg.
- Preise, Bezahlung und eine öffentliche Einführung gehören nicht zu diesem Stand.
