# UX-Nachprüfung für #859 · 1. Januar 2027

Die [neun Fragen](../../.claude/skills/based-ux-review/SKILL.md) wurden an einer Änderung der App und einer Änderung der Website erprobt. Die Aufnahmen zeigen Testdaten. Die Bildpaare sind Belege für diese Stände, keine Designvorlagen.

## App · Darf ich diesen Kalender bearbeiten?

**P1, bestand bereits vor der Änderung.** In Einstellungen → Verbindungen → CalDAV zeigte die Kontenzeile nach dem Verbinden nur „access depends on the calendar“. Bei gemischten Rechten ließ sich daraus für keinen der drei Kalender entscheiden, wo eine Änderung erlaubt ist. „Connected“ sagte nur etwas über die Verbindung aus.

**Vorher und nachher.** Gegenüber dem Ausgangsstand `adbe7224c` gruppiert die [geänderte Kontenzeile](../../apps/web/src/calendar/caldav.tsx) die Namen nach den gemeldeten Rechten. „Editing allowed“ nennt Work und Private, „Read only“ nennt Holidays. „Agent access unverified“ trennt die offene Frage nach dem Zugriff des Agenten ab. Die Uhrzeit der letzten Prüfung stammt aus dem jeweiligen Lauf.

| Fenster | Vorher | Nachher |
| --- | --- | --- |
| 375 × 812 | [hell](../design/screens/archive/ux-859/calendar-before-375-light.png) · [dunkel](../design/screens/archive/ux-859/calendar-before-375-dark.png) | [hell](../design/screens/archive/ux-859/calendar-after-375-light.png) · [dunkel](../design/screens/archive/ux-859/calendar-after-375-dark.png) |
| 1280 × 820 | [hell](../design/screens/archive/ux-859/calendar-before-1280-light.png) · [dunkel](../design/screens/archive/ux-859/calendar-before-1280-dark.png) | [hell](../design/screens/archive/ux-859/calendar-after-1280-light.png) · [dunkel](../design/screens/archive/ux-859/calendar-after-1280-dark.png) |

**Nachtest.** Den lokalen Testkalender über „Other calendar account“ verbinden, die Rechte ohne Öffnen von „Manage“ ablesen und „Team check-in“ in Kalender und Home suchen. Der [Browserfall](../../apps/web/e2e/calendar-manual.spec.ts) bestand vorher in Chromium hell und dunkel, danach in Chromium und WebKit in beiden Farbschemata. Der grüne Ausgangstest allein erkannte die unklare Beschriftung nicht. Die [16 Tests für CalDAV](../../apps/web/src/calendar/caldavStore.test.ts) prüfen unter anderem gleichnamige Kalender mit verschiedenen Rechten und verspätete Ergebnisse nach einem Entzug.

**Sichtprüfung.** Bei 375, 900, 1280 und 1728 CSS-Pixeln in Chromium hell und dunkel bleiben Kontoname, Erläuterung und „Manage“ getrennt lesbar. Bei 375 steht die Bedienung unter dem umbrochenen Text. Kalenderzeichen und grüner Verbindungspunkt behalten ihre Bedeutung. Die Gruppierung beantwortet die Frage für drei von drei Kalendern direkt in der Zeile. Dafür braucht es weder ein weiteres Menü noch eine neue Farbe. Die Ausschnitte belegen keine Touch-Zielgröße oder native App.

## Diktat · Abbruch und Wiederholung aus #850

Mit einer Testquelle „Call tomorrow.“ eingeben und die Schreibmarke hinter „Call“ setzen. A starten, stoppen, während der Verarbeitung Escape drücken. B starten, A verspätet abschließen, B stoppen und „Léa“ zweimal zustellen. Ergebnis im [Test des geteilten Entwurfs](../../apps/web/src/components/sharedDictation.test.tsx) ist einmal „Call Léa tomorrow.“. Es wurde nichts gesendet. Ein weiterer Fall prüft den Abbruch schon beim Mikrofonstart.

Der [Pegeltest](../../apps/web/src/components/DictationMeter.test.tsx) prüft laufende Zeit und Freigabe der Messung. Bei reduzierter Bewegung bleibt die Zeit sichtbar und kein Audioanalysator startet. Zusammen mit [Serverdiktat](../../apps/web/src/components/serverDictationUI.test.tsx) und [Vergrößern des Chats](../../apps/web/src/chat/chatDictation.test.tsx) bestanden 23 von 23 Tests. Das sind Komponententests ohne echtes Mikrofon. Sie belegen weder die Erkennungsqualität noch alle elf Bewegungen aus #850.

## Reduzierte Bewegung · Umschalter und Tabs aus #850

Bei der Kontrolle nach dem Überfahren der Seitenleiste meldete Chromium vereinzelt einen laufenden Effekt.
In fünf Instrumentierungen war der Auslöser das Einhängen des Umschalters „Home view“. Astryx hält die
Deckkraft seines Pseudoelements `::after` über die Web Animations API konstant auf null. Die beiden
Schlüsselbilder zeigen denselben Zustand. Der Browser kann den Effekt während der ersten Millisekunde
als laufend melden.

Der [Bewegungstest](../../apps/web/e2e/motion.spec.ts) erkennt nur diese statische Kombination an einem
Astryx-Umschalter mit zwei vollständig transparenten Schlüsselbildern, linearer Kurve, Standardkomposition,
einer Millisekunde Dauer und `fill: both`. Eine Änderung der Deckkraft oder eine zusätzliche Verschiebung
wird bei derselben Dauer weiterhin gemeldet. Die Kontrollprobe prüft beides. Kein Zeitbudget wurde verändert.

Auf dem vorhandenen lokalen Web-Build bestanden zwei Durchläufe der vier Fälle in Chromium und WebKit
(16 Prüfungen ohne automatische Wiederholung). Die Pfeiltasten wechselten Fokus und Auswahl gemeinsam.
Ein synthetischer Tab-Drag zeigte die Zielkante und entfernte sie bei Abbruch ohne Umsortierung.
Offen bleiben insbesondere die native Abbruchgeste, das Verschieben von Aufgaben, die Bewegung beim
Rückgängigmachen und der vollständige Bildvergleich der elf Interaktionen.

## Antwortblöcke · Daten vergleichen und ein Formular beantworten, aus #841 und #850

Stand 2. Januar 2027, Basis `4eddc68fe`. Die Aufgabe: im Chat vier Projekte nach Resttagen ordnen, danach
ein kurzes Formular ausfüllen und genau einmal senden. Die Befunde stammen aus dem Lesen des Codes der Basis.
Alle bestanden schon vor der Änderung.

| Priorität | Befund an der Basis | Korrektur |
| --- | --- | --- |
| P1 | Bei einer unvollständigen Antwort blieb der Fokus auf „Send reply“. Die Meldung war nicht mit ihrem Feld verbunden. Ohne Blick auf den Bildschirm war die fehlende Angabe schwer zu finden. | Der Fokus geht zum ersten Fehler. Die Meldung gehört zum Feld, bei einer Auswahl zur Gruppe. |
| P1 | Nach dem Senden verschwand der Knopf und mit ihm der Fokus. Die nächste Tab-Taste begann an unklarer Stelle. | „Answered“ übernimmt den Fokus, wenn er im Formular stand. |
| P2 | Sortierte Zeilen sprangen. Welche Zeile wohin gewandert war, ließ sich nicht verfolgen. | Die Zeilen gleiten in 180 ms an ihren Platz, auch beim Umkehren mitten in der Bewegung. Mit reduzierter Bewegung stehen sie sofort. |
| P2 | Der Pfeil im Spaltenkopf verschob beim Sortieren die Spalten. | Der Pfeil behält seinen Platz. |

**Nachtest.** Der [Browserfall](../../apps/web/e2e/chat-answer-blocks.spec.ts) geht den Ablauf mit Testdaten durch:
sortieren, umkehren, mit der Tastatur sortieren, Formular leer senden, den 29. Februar 2027 eingeben, berichtigen
und einmal senden. Bilder von Tabelle, Balken und Formular entstehen bei 1280 × 820 und 390 × 844 hell und dunkel.
Dafür in Actions den Workflow `CI` mit `only=chat-answer-blocks`, `times=1`, `browser=chromium` und `screens=true`
je einmal auf `ecea06557` (Basis mit dem Test, ohne Korrektur) und auf dem Prüfstand starten. Die Bilder liegen
danach 14 Tage im Artefakt `screens`.

**Offen.** Beim Schreiben dieses Abschnitts war noch keiner dieser Läufe abgeschlossen und kein Bildpaar angesehen.
Die Ergebnisse stehen im Pull Request. Nicht geprüft sind 900 × 600 und 1728 × 1000, ein echter Screenreader,
Antworten eines echten Modells und die native iPhone-App.

## Website · Eine Entscheidung in der Demo treffen

**P1 im Ausgangsstand.** Die echte Website führt zum Wartelisteneintrag. Der handschriftliche Pfeil lädt daneben zum Ausprobieren ein. In der Demo lautet die erste Entscheidung, ob 14 Wikiseiten in den Papierkorb dürfen. Auf dem Telefon verdeckte die Statistikfrage die Aufgabe und zeigte ein eigenes „Allow“. Der Knopf „Deny“ der Demo endete zudem unterhalb des Bildschirms.

| 375 × 812, erster Besuch | Vorher · `417e1ac18` | Nachher · `3778e3b35` |
| --- | --- | --- |
| Kein Scrollen | [hell](../design/screens/archive/ux-859/site-417e1ac18-375-light.png) · [dunkel](../design/screens/archive/ux-859/site-417e1ac18-375-dark.png) | [hell](../design/screens/archive/ux-859/site-3778e3b35-375-light.png) · [dunkel](../design/screens/archive/ux-859/site-3778e3b35-375-dark.png) |

**Korrektur und Nachtest.** Die mobile Fassung verkürzt den Einstieg und stellt die Statistikfrage später. Gelber Hintergrund, blaue Handschrift und Papiergestaltung bleiben erhalten. Im dunklen Schema wechselt das App-Fenster. Dieselben lokalen Dateien aus `apps/website/public/` je Git-Stand in einem frischen Chromium-Kontext ohne gespeicherte Entscheidung laden. Bei 100 % Zoom und reduzierter Bewegung vor dem Scrollen im ersten `[data-demo]` die Position von „Deny“ und die Erreichbarkeit seiner Mitte prüfen. Nur die Demo bedienen, keine Anmeldung absenden.

- Bei 375 × 812 verschob sich „Deny“ von y = 808–846 auf 715–753 CSS-Pixel. Ein Tippen ergibt „Denied. Nothing was changed.“.
- Bei 1280 × 820 und 1728 × 1000 war die Entscheidung vorher und nachher schon ohne Scrollen erreichbar. Ein Klick ergab dieselbe Rückmeldung.
- **P2, bestehend, offen bei #852.** Bei [900 × 600](../design/screens/archive/ux-859/site-adbe7224c-900-light.png) überlagert die Statistikfrage die Demo und „Deny“ liegt bei y = 599–629. Nach 200 Pixeln Scrollen funktioniert der Klick auf `adbe7224c`. Bei dieser Fensterhöhe den Abstand vor der Demo verkürzen und erneut prüfen, ob der ganze Knopf vor dem Scrollen erreichbar ist.

Alle vier Größen wurden hell und dunkel am Ausgangsstand, an der Korrektur und an `adbe7224c` geprüft. Die [Website-Tests](../../apps/website/test/next.test.mjs) bestanden 36 von 36, einschließlich der verzögerten Statistikfrage. Der geprüfte Ablauf betrifft das Ablehnen der Beispielaktion. Für den in #852 gewünschten Weg von einer Mail zur Freigabe fehlt weiterhin ein eigener Nachweis.

**Checkliste: geprüft** wurden Lesbarkeit, Bedienhinweise, Zustandswechsel, Rückmeldung und der erste erreichbare Schritt. **Behoben** sind die unklaren Kalenderrechte und die verdeckte mobile Demo im jeweiligen Prüfstand. **Offen** bleiben der kleine Desktop, reale Geräte, große Systemschrift und ein Verständlichkeitstest mit neuen Nutzern.
