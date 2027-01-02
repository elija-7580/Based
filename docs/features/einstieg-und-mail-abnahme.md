<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Einrichtung und Aufgaben aus Mail · Abnahme vom 1. Januar 2027

## [#737 · Erste Schritte](https://github.com/elija-7580/Based/issues/737)

Die [Checkliste auf Home](../../apps/web/src/home/FirstDaysList.tsx) ist am Rechner seit dem 2. Januar 2027 eingeschaltet und erscheint, nachdem der Einstieg auf diesem Gerät abgeschlossen ist. Wer Based schon länger nutzt oder ein neues Gerät an einen gefüllten Workspace koppelt, sieht sie nicht. Ein Gerät, das den Einstieg schon vor dem Koppeln beendet hat, behält seine Liste. Gäste, das Telefon und reine Leseansichten zeigen sie ebenfalls nicht. `BASED_FIRST_DAYS=off` beim Bauen schaltet sie aus. Personal ist die Voreinstellung. Für die erste Aufgabe genügen ein lokaler Workspace und ein Titel. Eine Auswahl unter „Guide“ ist freiwillig. Die Liste lässt sich ausblenden und verschwindet nach 14 Tagen. Ist dann noch eine Aufgabe für morgen geplant, bleibt sie bis zum Ende dieses Tages. Ein Wechsel der Anleitung ändert keine Berechtigungen und erfordert keine Datenmigration. [Auswahl und Häkchen](../../apps/web/src/home/firstDays.ts) bleiben pro lokalem Workspace auf dem Gerät. Sie werden nicht zwischen Geräten abgeglichen. Die Bereiche lassen sich unabhängig davon unter Settings → Sidebar ändern.

Ein kleines Studio kann unter „Freelancer or founder“ Kontakte über People → More importieren, einen Kunden in Companies und einen Deal in Pipelines anlegen. Mail und Kalender werden unter Connections eingerichtet. Für ein Projekt muss AI eingeschaltet sein. Das Einrichten eines Agenten bleibt optional. Unter „Team“ lädt die verantwortliche Person über Sync & server zwei Personen ein, wählt ihre Rollen und gibt die Projektseite frei. Eine Kalenderverbindung des Besitzers wird dadurch nicht automatisch für andere freigegeben.

- [Serverprüfung](../../apps/server/test/team-first-days.test.ts) bestanden. Zwei lokale Einladungen, Admin und Mitglied, Kalenderadresse mit Beispieldaten, gemeinsamer Seitenkommentar. Der Test ruft keinen externen Kalender ab.
- [Lokale Speicherung](../../apps/web/src/home/firstDays.test.ts) bestanden. [Solo und Freelancer](../../apps/web/e2e/first-days.spec.ts) sowie [Team und Seitenleiste](../../apps/web/e2e/first-days-areas.spec.ts) bestanden in Chromium und WebKit. Die 20 Einstiegsfälle liefen mit getrennten WebKit-Ursprüngen erneut durch.
- Die Telefonansicht blendet die Anleitung aus. [Aufgabenerfassung über die mobile Schnittstelle](../../apps/web/e2e/phone-lists.spec.ts) ist separat zu prüfen. Native Geräte und der durchgängige Teamablauf in der Mac-App bleiben offen.

## [#787 · Aufgabe aus Mail](https://github.com/elija-7580/Based/issues/787)

Im [Dialog](../../apps/web/src/components/LinkedTask.tsx) übernimmt T den Betreff. Enter erstellt eine Aufgabe auch ohne Datum und Priorität. Der [Server](../../apps/server/src/mail/tasks.ts) speichert den Kalendertag und verknüpft die Aufgabe mit der Unterhaltung. Die Aufgabe enthält keinen Nachrichtentext.

- [Speicherfehler und Wiederholung](../../apps/server/test/mail-task-set.test.ts), [Neustart und Feldwerte](../../apps/server/test/mail-tasks.test.ts) und [Dialog](../../apps/web/src/components/LinkedTask.test.tsx) bestanden.
- Der [Browserfall](../../apps/web/e2e/mail-task-return.spec.ts) verwendet zwei Testkonten mit gleichem Betreff, einmal mit und einmal ohne Zusatzfelder. Nach einem Profilneustart von Kiritimati nach Los Angeles prüft er Liste, Detail und den Rückweg zur jeweiligen Unterhaltung. Der Fall bestand in Chromium und WebKit. Reale Postfächer und native Geräte bleiben offen.
