# Teams, Feldrechte, Verbindungen und Organisationswechsel · Entwurf

Status: vorgeschlagen, 2. Januar 2027. Nicht umgesetzt. Gehört zu [#728](https://github.com/elija-7580/Based/issues/728),
[#729](https://github.com/elija-7580/Based/issues/729), [#730](https://github.com/elija-7580/Based/issues/730) und
[#731](https://github.com/elija-7580/Based/issues/731). Der heutige Stand steht in [workspace-scope.md](workspace-scope.md).

Der Entwurf erweitert die vorhandenen Freigaben (`share.ts`), Konten (`members.ts`) und Regeln für Agenten
(`companyPolicy.ts`). Es entsteht keine zweite Rechtewelt. Neue Angaben liegen nur am Server oder in optionalen Feldern.
Kein Update schreibt einen Workspace um. Wer allein arbeitet, sieht und konfiguriert nichts davon.

## Was geschützt wird

| Gut | Wem es gehört | Wer es nicht sehen darf |
| --- | --- | --- |
| Datensätze einer Firma | Organisation | andere Organisationen, auch bei gleichem Namen |
| Zeilen und Notizen eines Teams | Team oder Person | übrige Mitglieder, Gäste, deren Agenten |
| Sensible Felder (Umsatz, Gehalt, private Nummer) | Organisation | Mitglieder ohne Feldrecht |
| Postfach, Kalender, Modellzugang | eine Person in einem Workspace | alle anderen, auch Besitzer und Admins ohne Delegation |
| Zugangsdaten | Server | alle Konten, Agenten und Protokolle |

## Bedrohungsmodell

| Gefahr | Gegenmaßnahme |
| --- | --- |
| Ein Mitglied umgeht die Oberfläche mit eigenen Anfragen. | Nur der Server entscheidet. Die App blendet lediglich aus. |
| Ein verborgener Wert wird über Umwege sichtbar: Anzahl, Summe, Sortierung, Filter, Suche, Rückverweis, Vorschau, Export. | Jede Auswertung rechnet auf dem bereits gefilterten Bestand. Filtern und Sortieren nach einem gesperrten Feld wird abgelehnt. |
| Ein Agent besitzt mehr Rechte als die Person, die ihn beauftragt. | Schnittmenge aus allen beteiligten Konten, Agent, Projekt und Regeln, geprüft vor jedem Werkzeugaufruf. |
| Text in Mails oder Seiten gibt einem Agenten Anweisungen. | Inhalte verleihen keine Rechte. Außenwirkung braucht eine Freigabe für genau diese Aktion. |
| Eine Person verlässt das Team, Gerät oder Lauf arbeitet weiter. | Der Entzug beendet Sitzungen, Läufe und Delegationen in einem Schritt. Bereits geladene Daten lassen sich nicht zurückholen. |
| Ein altes Gerät schreibt ein gesperrtes Feld zurück oder löscht es, weil es fehlt. | Der Server ergänzt verborgene Werte beim Schreiben und verwirft Änderungen daran. |
| Änderungen landen nach einem Wechsel in der falschen Organisation. | Getrennte Dateien und die vorhandene Prüfung von Workspace- und Konto-ID bei jeder Anfrage. |

Außerhalb des Modells liegen ein manipulierter Server, Zugriff auf das Serverdateisystem und Personen mit demselben
Browserprofil.

## Teams

Ein Team ist eine Liste von Konten und kann wie eine Person eine Freigabe erhalten.

- Serverlokale Tabellen `teams(id, name, created)` und `team_members(team, account)`.
- Freigaben erhalten optional `teamID` statt `userID`. Es gilt die höchste Rolle aus persönlicher und Teamfreigabe.
- Ein Austritt wirkt wie ein Entzug und nutzt dieselbe Bereinigung.
- Zuständigkeit (`owner`, `team`) bleibt eine normale Eigenschaft des Datensatzes. Sie filtert Ansichten, verleiht aber
  keinen Zugriff. Sonst könnte jede Person mit Schreibrecht sich selbst Zugriff geben.
- Ältere Server kennen `teamID` nicht. Sie dürfen daraus keinen Zugriff ableiten. Das braucht einen Rückwärtstest.

## Zeilen und Felder

Zeilen lassen sich schon einzeln freigeben. Dazu kommen zwei Stufen je Eigenschaft: „alle mit Zugriff“ und „nur
ausgewählte Personen oder Teams“.

- Die Regel liegt am Server (`property_access(property, principal, role)`), der Record der Eigenschaft bleibt gleich.
- Beim Abruf entfallen gesperrte Werte. Die Eigenschaft erscheint mit Namen und einem Hinweis „Kein Zugriff“.
- Formeln und Rollups auf einem gesperrten Feld sind ebenfalls gesperrt.
- Änderungsverlauf, Kommentare, Benachrichtigungen, Suche und Vektorindex verwenden dieselbe Prüfung.
- Private Notizen werden eigene Seiten mit eigener Freigabe statt geschützter Abschnitte in einer geteilten Seite.

Die Umsetzung berührt Abruf und Schreiben im Sync. Sie beginnt erst nach den laufenden Arbeiten daran.

## Verbindungen je Mitglied

- Jede Verbindung erhält am Server `account` (fehlt: Besitzer) und gilt nur in diesem Workspace.
- Eine Delegation nennt Verbindung, Empfänger (Person, Team oder Agent), Umfang (`read`, `draft`, `send`), Ablauf und
  die Person, die sie erteilt hat. Standard ist keine Delegation. `send` braucht weiterhin jede einzelne Freigabe.
- Ein Lauf erhält die Verbindungen der Person, die ihn gestartet hat, sowie ausdrücklich delegierte. Bestimmen mehrere
  Konten mit, zählt die Schnittmenge.
- Die Freigabe zeigt Absender, Konto, Empfänger und Herkunft.
- Nachrichten werden nicht automatisch ins CRM kopiert. Eine Übernahme ist eine sichtbare Aktion.
- Beim Verlassen enden Delegationen und Läufe. Danach werden Zugangsdaten und lokale Kopien des Postfachs gelöscht.

## Kontoverzeichnis und Wechsel

- Das Gerät führt eine Liste aus Serveradresse, Workspace-ID, Anzeigename und Konto-ID. Zugangsschlüssel bleiben in der
  Schlüsselablage des Geräts. Kein zentraler Dienst kennt die Liste.
- Jeder Eintrag besitzt eine eigene Datei samt Entwürfen, Tabs, Suche und Einstellungen, wie die lokalen Speicherplätze im Web.
- Vor einem Wechsel werden offene Änderungen gespeichert. Laufende Aufträge bleiben in ihrem Workspace.
- Gleichnamige Organisationen zeigen zusätzlich Adresse und Konto.

## Reihenfolge

1. Teams als Empfänger bestehender Freigaben
2. Eigentum an Verbindungen, danach eigene Konten der Mitglieder, danach Delegation
3. Verzeichnis und Wechsel, zuerst im Web, danach in den nativen Apps
4. Feldrechte nach Abschluss der Arbeiten am Sync

Jeder Schritt erweitert die Tests mit zwei Organisationen, Mitglied A und B, Gast und Agent und enthält einen Fall für
Solo-Nutzung ohne zusätzliche Einrichtung.

## Entscheidungen des Besitzers

| Frage | Empfehlung |
| --- | --- |
| Dürfen Admins Teams verwalten? | Ja. Admins sehen ohnehin alle Inhalte, jede Änderung steht im Protokoll. |
| Sehen Admins gesperrte Felder? | Ja in der ersten Fassung. Eine Sperre auch für Admins braucht eine eigene Rolle. |
| Zeigen gesperrte Felder ihren Namen? | Ja. Ein fehlendes Feld führt sonst zu doppelten Feldern. |
| Darf der Besitzer private Postfächer der Mitglieder lesen? | Nein. Er kann die Verbindung beenden. |
| Nutzen Läufe von Admins das Abo oder den Schlüssel des Besitzers? | Schlüssel ja, im Monatsbudget. Das persönliche Abo nur nach ausdrücklicher Delegation und Prüfung der Anbieterbedingungen. |
| Zählen Chats mit eigenem Schlüssel zum Monatsbudget? | Nein, solange die Person selbst zahlt. Ein Hinweis in den Einstellungen sollte das sagen. |
| Wer sieht Verläufe, in denen eine persönliche Verbindung genutzt wurde? | Die Person selbst, bis sie den Verlauf teilt. |
| Was geschieht mit Arbeit beim Austritt? | Geteilte Inhalte bleiben, private Verbindungen und ihre Kopien werden gelöscht. Vorher einen Export anbieten. |
