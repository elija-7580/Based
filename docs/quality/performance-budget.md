# Performance-Budget

Maßstab: Based soll die schlankeste, schnellste und akkusparendste Notizen-App sein – ohne Abstriche bei Korrektheit
und Daten. Diese Datei hält Zielwerte und den gemessenen Stand fest. Zahlen werden an die gemessene Realität
angepasst, **nie nach oben ohne Begründung im Entwicklungslog**. Eine Verschlechterung um mehr als 5 % zum Vortag
ohne bewussten Grund ist ein Fund (P1; Leck, Absturz oder Hängen P0).

## Messen

```
BASED_CHANNEL=beta pnpm --filter @based/web exec vite build
node ci/perf/measure.mjs --out perf.json        # Chromium über Playwright + CDP, gibt JSON aus
```

`ci/perf/measure.mjs` misst Bundle (roh/gzip, Erststart getrennt), Kaltstart, beim Start geladene Dateien, Heap nach
GC, DOM-Knoten, Listener, Leerlauf (Timer-Aufrufe, Worker-Nachrichten und CPU-Zeit in 10 s), Leck-Schleifen (50× Seite wechseln, 50× ⌘K),
Tippen auf einer 300-Block-Seite, den Start mit 20 000 Seiten und eine Datenbank mit 100 000 Zeilen (Heap, längste
Aufgabe beim Öffnen, Neuladen; einzeln mit `--only database`). `BASED_PERF_CHROME=<pfad>` nimmt ein vorhandenes
Chromium. Die Werte jedes Abends stehen in `perf-history.csv`. Alle Zahlen stammen aus dem Linux-Container
(Chromium headless); Mac-Werte (WKWebView, Energie, DMG) brauchen einen Mac-Test.

Bedienung (Tippen, Rollen, Datenbank, Bereiche, ⌘K, Chat, Mail, Kalender) misst `ci/perf/interactions.mjs`, Aufruf und
Gruppen stehen im Kopf der Datei. Vergleichen heißt: beide Builds gleichzeitig auf zwei Ports, dann trifft Last beide
gleich. Verlässlich ist `cpu` (Thread-Uhr), `wait` schwankt.

## Zielwerte und Stand (19.11.2026 abends, Beta-Build, main fad6141b; Vortag in Klammern)

| Kennzahl | Ziel | Stand | Wächter |
| --- | --- | --- | --- |
| Erststart-JS (index-*.js mit fest importierten Teilen, gzip) | so klein wie möglich; Grenze 570 KiB, die CI prüft sie bei jedem Lauf (27.12.) | 552 KiB (27.12.; davor kurz 625, weil `assetBridge.ts` den ganzen Import mitholte) · 918,8 kB (1 065,7) nach BSD-595 | `apps/web/scripts/bundle-budget.mjs` |
| Store-Worker (store.worker-*.js, gzip) | Grenze 228 KiB | 219,3 KiB (02.01.2027) · 234 KiB (27.12.) · 19.11.: 319 → 281 KiB | `bundle-budget.mjs` |
| Erststart-JS (index-*.js mit fest importierten Teilen, gzip) | so klein wie möglich; Grenze 570 KiB, die CI prüft sie bei jedem Lauf (27.12.) | 552 KiB (27.12.; davor kurz 625, weil `assetBridge.ts` den ganzen Import mitholte) · 918,8 kB (1 065,7) nach BSD-595 | `apps/web/scripts/bundle-budget.mjs` |
| Erststart-CSS (gzip) | Grenze 97 KiB | 94 KiB (27.12.) | `bundle-budget.mjs` |
| Web-Bundle gesamt (dist) | so klein wie möglich | 27,0 MB, davon 11,0 MB `ort-wasm-simd-threaded.wasm` | – |
| Kaltstart bis Seitenleiste, leerer Workspace | < 1 s | 0,69 s (0,78); 23.11.: 0,82 s, abwechselnd gegen den Stand vom 22.11. gemessen 0,78 s (Median je 6 Läufe, +4,7 % im Rauschen, Einzelwerte 0,70–1,25 s) | `measure.mjs` |
| Start mit 20 000 Seiten bis Seitenleiste | < 2 s | 1,0 s (1,56), längste Aufgabe < 50 ms | `e2e/startup-perf.spec.ts`, `scale-perf.spec.ts` |
| JS-Heap nach Start, leer | – | 9,6 MB (11,2) | `measure.mjs` |
| JS-Heap mit 20 000 Seiten | kein lineares Wachstum mit der Gesamtgröße | 15,9 MB (0,32 MB je 1 000 Seiten) | `measure.mjs` |
| 50× Seite wechseln (300 Blöcke): DOM-Knoten nach GC | ±0 | ±0 (vor dem Fix vom 18.11.: +259 907 Knoten, +41 MB) | `e2e/editor-leak.spec.ts` |
| 50× ⌘K: Heap nach GC | kein Wachstum | −3,6 MB, +349 Knoten; 22.11.: 3 × 50 weitere Zyklen 1 166 → 1 200 → 1 133 Knoten, Heap +0,4 MB – kein Leck (Knoten pendeln) | `measure.mjs` |
| Leerlauf: Timer-Aufrufe in 10 s | 0 | 1 (vorher 200; BSD-596: Hänger-Wächter und Sitzungs-Marke ohne Dauer-Zeitgeber), 0 Intervalle | `measure.mjs` |
| Leerlauf: CPU des Hauptthreads | 0 % | 0,1 % (nach Editor-Weg 0,9 %) | `measure.mjs` |
| Leerlauf: requestAnimationFrame, laufende Animationen | 0 | 0 | `measure.mjs` |
| Leerlauf: Nachrichten aus Workern in 10 s | 0 | 0 seit BSD-655 (23.11.; vorher 20: Watchdog-Ping alle 500 ms bei vorderem Fenster) | `measure.mjs` (`workerMsgs`, seit 22.11.) |
| Tippen auf 300-Block-Seite | keine Long Tasks | 0 Long Tasks, 6,1 ms CPU je Zeichen (10,4) | `measure.mjs`, `e2e/startup-perf.spec.ts` |
| Fehler in der Konsole auf dem Messweg | 0 | 0 | `measure.mjs` |
| WebView + Node zusammen nach Start (Mac) | < 150 MB | Mac-Test nötig | – |
| Energie im Leerlauf (Aktivitätsanzeige) | „0,0“ | Mac-Test nötig | – |

## Bedienung (25.12.2026, vorher main b460db11, nachher mit main 6e8024b8 zusammengeführt)

Beispiel-Workspace mit 5 000 Seiten, einer Seite mit 2 000 Blöcken und Datenbanken mit 10 000 und 100 000 Zeilen, Linux-
Container. Rechenzeit des Hauptthreads in ms je Eingabe oder Rollschritt, Chromium über `ci/perf/interactions.mjs`:

| Handlung | vorher | nachher |
| --- | --- | --- |
| Tippen, 2 000 Blöcke | 37 | 18 |
| Enter / Löschtaste, 2 000 Blöcke | 501 / 405 | 74 / 65 |
| Rollen, 2 000 Blöcke | 317 | 44 |
| Slash-Menü öffnen / ⌘K tippen, 2 000 Blöcke | 432 / 1 060 | 80 / 90 |
| ⌘F öffnen / tippen, 2 000 Blöcke | 431 / 354 | 113 / 70 |
| ⌘K öffnen / tippen | 118 / 162 | 55 / 54 |
| Tabelle mit 10 000 Zeilen: rollen / Pfeiltasten / Zelle speichern | 121 / 62 / 140 | 44 / 16 / 45 |
| Tabelle mit 100 000 Zeilen: rollen / Pfeiltasten / Zelle speichern | 114 / 68 / 172 | 50 / 21 / 90 |
| Tippen im Chat mit 200 Nachrichten | 629 | 43 |
| Mail: Pfeiltasten / Antwort tippen | 113 / 66 | 42 / 15 |
| Eingang mit 500 Meldungen: J | 400 | 56 |
| Kalender: Monat öffnen | 407 | 194 |

WebKitGTK (Technik der Mac-App; ms bis zum nächsten Bild): Tippen 64 → 43, Enter 447 → 329, ⌘K öffnen 144 → 38, ⌘K
tippen 131 → 18, Tabelle rollen 275 → 123. Tippen im Chat mit 200 Nachrichten 89 → 35 (26.12.2026): Jede Taste zeichnete alle
Antworten neu und ließ das Gespräch neu anordnen.

Nicht schneller: eine Seite mit 2 000 Blöcken öffnen (rund 1 250 ms), eine Datenbank öffnen, Dialoge auf langen Seiten
(der Browser rechnet beim Sperren des Hintergrunds die ganze Seite neu), Enter in WebKit bleibt spürbar. Die erste
Änderung in 100 000 Zeilen rechnet mehr als vorher (267 → 354 ms), steht aber früher da (175 → 67 ms).

WebKitGTK, zweite Runde (gegen main 08c147680 gemessen, 27.12.2026; Median, ms bis zum nächsten Bild, vorher → nachher):
lange Seite öffnen, erstes Bild 1 894 → 270 (alle 2 000 Blöcke 1 894 → 1 247), Chat mit 200 Nachrichten 2 025 → 128, Enter
209 → 78, Löschtaste 181 → 73. Bis der Chat ganz dasteht, dauert es länger (2 025 → 2 576), dafür ist er währenddessen
bedienbar (längste Lücke 2 025 → 220). Tippen blieb gleich (Seite und Chat rund 40). Lange Listen zeichnen zuerst den
sichtbaren Teil (`packages/ui/src/drawing.ts`); wer das ganze DOM braucht, ruft `drawEverything()`.

Bereiche wechseln und durch Listen gehen, WebKitGTK, rund 5 400 Seiten (gegen main 08c147680, 27.12.2026; Ziel 100 ms je
Wechsel, 50 ms je Taste). Median aus fünf Wechseln, bei den Tasten die erste nach dem Öffnen:

| Handlung | vorher | nachher |
| --- | --- | --- |
| Einstellungen öffnen / von dort nach Home | 100 / 164 | 59 / 86 |
| Bibliothek öffnen / von dort nach Home | 240 / 172 | 100 / 92 |
| Inbox / Kalender | 169 / 166 | 86 / 84 |
| Chat / Aufgaben / Agents / Mail | 118 / 86 / 111 / 81 | 60 / 44 / 56 / 39 |
| Home: Pfeiltaste, E | 181, 141 | 28, 23 |
| Inbox: Pfeiltaste, E | 78, 44 | 28, 22 |

Die Bibliothek liegt genau am Ziel, einzelne Wechsel zur Inbox brauchten bis 145 ms. Ändert der Sync einen fremden
Titel, zeichnet nur noch neu, wer ihn zeigt (`apps/web/src/shell/shellState.tsx`; Inbox 354 → 1 Komponenten).
„Langsame Eingaben“ in der Diagnose sind in WebKit nicht immer echt: Eine Taste ohne sichtbare Wirkung (gehaltenes ⌘)
galt bis zum nächsten Bild als laufend. Seitdem fordert `shell/hangs.ts` nach jeder Eingabe ein Bild an.

Der größte Teil kam von einzelnen CSS-Regeln, die bei jeder Eingabe die ganze App neu rechnen ließen. Regeln dazu:
`docs/design/elements.md`, „Schnelle Selektoren“, Wächter `ci/css-speed.test.mjs`.

## Datenbanken (Beta-Weg 4, 18.11.2026 abends, von Hand über Playwright + CDP)

| Kennzahl | Ziel | Stand |
| --- | --- | --- |
| 5 000 Zeilen: öffnen, 10 Spaltenarten, 9 Ansichten anlegen | keine Fehler, keine Aufgabe > 200 ms | 0 Fehler; je Ansicht 113–175 ms; längste Aufgabe 173 ms (Spalte „ID“) |
| 5 000 Zeilen: 50× Ansicht wechseln, DOM-Knoten/Listener nach GC | ±0 | ±0 Knoten, ±0 Listener, Heap +0,4 MB |
| 100 000 Zeilen: Tabelle öffnen | < 2 s, keine Aufgabe > 200 ms | 1,7 s; Aufgaben 412 und 472 ms |
| 100 000 Zeilen: Spalte „ID“ hinzufügen | keine Aufgabe > 200 ms | **2 227 ms** am Stück im Hauptthread (Backlog) |
| 100 000 Zeilen: JS-Heap des Hauptthreads | nur das Sichtbare | 64 MB nach dem Öffnen, 131 MB nach 3 Spalten + 6 Ansichten, 72 MB nach Neuladen (leer: 11 MB) – wächst linear (Backlog) |
| 100 000 Zeilen: Neuladen mit offener Tabelle | < 2 s | 5,9 s |

## Datenbanken (BSD-605, gemessen 19.11.2026, Beta-Build, main c3ba1fe + BSD-604 Teil 1)

`node ci/perf/measure.mjs --only database` (Datenbank per `seedDatabase`, 100 000 Zeilen, Tabelle offen):

| Kennzahl | Ziel | Stand |
| --- | --- | --- |
| JS-Heap des Hauptthreads nach GC, Tabelle offen | < 30 MB, auch nach 6 Ansichten | 63,5 MB (leer 11 MB; ~0,53 MB je 1 000 Zeilen) |
| Längste Aufgabe beim Öffnen | < 200 ms | 318 ms (3 Long Tasks), Öffnen 1,1 s |
| Neuladen mit offener Tabelle bis zur ersten Zeile | < 2 s | 2,5 s, längste Aufgabe 212 ms |
| DOM-Knoten | wächst nicht mit den Zeilen | 684 |
| Spalte „ID“ anlegen: längste Aufgabe | < 200 ms | ~1 030 ms (vorher 2 083 ms; `e2e/database-perf.spec.ts`) |

Heap-Snapshot mit offener Tabelle (75 MB gesamt): Den Hauptteil hält die **Replik der Seite im Hauptthread**
(`PageReplica.store`, `apps/web/src/worker/client.ts`) – alle 100 000 Zeilen als Records (~414 000 Objekte, 11,6 MB
Objekte + 3,3 MB Property-Arrays + 3,6 MB Zahlen; Zeichenketten wie Typ „page“, Bearbeiter und Stempel-Knoten je
Zeile einzeln, weil `postMessage` sie nicht teilt, zusammen ~5 MB) samt `blocks`- und `childIndex`-Map. Dazu kommen
eine zweite Map mit 100 000 Einträgen in `StoreClient` (`titles`: der Worker meldet die Titel aller Seiten, auch
jeder Zeile), mehrere Kopien der Zeilenliste der Abfrage (je 0,46 MB) und die Messwerte des Virtualisierers
(Float64Array, 1,6 MB). Der Plan aus BSD-605 (Hauptthread bekommt nur ein Fenster der Zeilen, Abfragen im Worker)
trifft also die Ursache; das ist ein Umbau von Replik und Datenbank-Ansicht und kommt nach dem 23.11.

## Import großer Exporte (Beta-Weg 2, 23.11.2026, Beta-Build, main c93417db)

Erzeugter Notion-HTML-Export (je Seite 20 Absätze), Import über Einstellungen → Import wie ein Tester, Playwright + CDP;
Skript im Bericht vom 23.11. beschrieben (nicht im Repo).
BSD-665 (24.11.): Records gehen als übertragener Puffer vom Import-Worker zum Store-Worker (`packImportPayload`), der
Hauptthread klont nichts mehr. Wächter: `e2e/import-perf.spec.ts` (@perf, 3 000 Seiten, Chromium, < 200 ms); vorher
im selben Lauf 243 ms. Gemessen im normalen Build, Linux-Container unter Last (Import-Dauer daher nicht vergleichbar).

| Kennzahl | Ziel | 3 000 Seiten | 10 000 Seiten |
| --- | --- | --- | --- |
| Import bis zur Zusammenfassung | – | 9,7 s | 33,6 s |
| Längste Aufgabe im Hauptthread | < 200 ms | 296 ms → 97–106 ms (BSD-665) | **1 140 ms** → 134 ms (BSD-665) |
| JS-Heap nach GC (leer 10 MB) | kein lineares Wachstum | 16,8 MB | 24,6 MB |
| Export Markdown (ganzer Workspace) | keine Long Tasks | 0,7 s, 0 | 2,7 s, 0 |
| Leerlauf-CPU danach | 0 % | 0 % | 0,4 % |
| Neuladen bis bereit | < 2 s | 1,3 s | 2,8 s |
| Fehler in der Konsole | 0 | 0 | 0 |

## Auf beta ausgeblendet, aber im Erststart-Chunk

Beim Start lädt der Beta-Build nur `index`, `store.worker`, `hangWatchdog.worker` und `sqlite3.wasm` – kein Chunk für
Graph, Coding, Chat, xterm, Mermaid, PDF oder onnxruntime. Chat und Agenten-Einstellungen sind seit BSD-595 eigene
Chunks. Im Erststart-Chunk stecken laut Sourcemap (19.11., roh) aber noch Echtzeit-Text (yjs, Hocuspocus, lib0 ≈ 110 kB)
und Agenten-Kerncode (`core/editor/agent.ts`, `core/whiteboard/agent.ts` ≈ 43 kB) – beides auf beta ausgeblendet –
sowie Importer (≈ 165 kB) und Whiteboard (≈ 75 kB), die erst beim Import bzw. beim ersten Board gebraucht werden
(Backlog, nach dem 23.11.). Die Küstenlinien der Karte (67 kB roh, 25 kB gzip) lädt seit dem Review vom 19.11. erst
die erste Karte; `e2e/beta-build.spec.ts` prüft das.

**02.01.2027, Startdatei:** zod (≈ 30 KiB gzip) und die Abfragen mit ihren Formeln (≈ 20 KiB) hingen nur an kleinen
Helfern und stehen nicht mehr im Startskript: 574,1 → 524,4 KiB, Grenze jetzt 531 KiB. Die Stile des Meeting-Blocks laden
mit ihm: Start-CSS 96,4 → 95,5 KiB, Grenze weiter 97 KiB. Zeit bis zur Bedienbarkeit unverändert (Median 3,37 s statt
3,38 s, je 16 Läufe im Wechsel, leeres Profil, 10 Mbit/s, CPU halb so schnell, erstes Bild 0,79 s statt 0,85 s).
`packages/core/test/start-parts.test.ts` hält die Helfer frei von beidem. Im Start-CSS bleiben Stile, bei
denen gleich starke Regeln anderer Dateien mitreden (etwa `pairing.css` und `.settings-group > *`): Dort entscheidet die
Reihenfolge.

**02.01.2027, Store-Worker:** 241,3 → 219,3 KiB, Grenze jetzt 228 KiB (mit den offenen PRs 1001, 972, 1005 und 1006: 224,1 KiB). Rollup teilt nur ganze Dateien auf: Braucht der Start
eine Funktion, kommt alles mit, was nachgeladene Teile aus derselben Datei benutzen. Darum stehen Titel und Zeilen
(`query/rows.ts`), Seitenlinks (`interop/page-link.ts`), Ansichten (`store/database-views.ts`) und Aufgaben-Tracker
(`store/database-tasks.ts`) für sich. Nachgeladen wird dadurch nichts Neues. Der Versionsverlauf bleibt fest im Start: Er sichert
den Stand einer Seite, bevor die erste Änderung gespeichert wird.
Die Oberfläche bekam dadurch zwölf kleine Dateien mehr, die sich über HTTP/1.1 vor den Worker reihten (+50 bis 75 ms). Teile unter
2 kB legt der Build deshalb zusammen (`experimentalMinChunkSize`, 475 → 376 Dateien): Bedienbar nach 2521 statt 2873 ms auf main
(Median aus je 12 ersten Aufrufen, 10 Mbit/s, 40 ms, halbe CPU). `waitForSelector` taugt für solche Messungen nicht, es rundet
auf Stufen bis 500 ms; gemessen wird in der Seite mit einem `MutationObserver` auf `data-ready`.

## Laufzeit-Analyse 20.11.2026 (Store-Worker in Node, Elijas Größenordnung)

Workspace aus 20 000 Seiten mit je 25 Blöcken und einer Datenbank mit 100 000 Zeilen (620 000 Records), Store-Host
(`apps/web/src/worker/host.ts`) direkt in Node auf `node:sqlite`, Linux-Container (2 Kerne). Messskript nicht im Repo;
die Wächter stehen in `packages/core/test/runtime-costs.test.ts`, `apps/web/src/worker/host-costs.test.ts`,
`apps/web/src/worker/titleMap.test.ts` und den Ordner-Sync-/Backup-Tests des Servers.

| Vorgang | vorher | nachher |
| --- | --- | --- |
| Neue Datenbankzeile (Worker) | 101 ms, Gliederung 3,2 MB an die Oberfläche | 0,6 ms, keine Gliederung |
| Zeile umsortieren (Worker) | 95 ms (p95 591 ms), Gliederung neu | 0,9 ms |
| Seite anlegen / Favorit / Papierkorb (Worker, mit ~15 ms Messaufschlag) | 114 / 100 / 112 ms | 64 / 47 / 58 ms |
| `buildOutline` allein | 95 ms | 59 ms (Gerüst als eigene Liste, ein Durchgang) |
| Titel tippen: Titel-Tabelle im Hauptthread (120 000 Titel) | ~22 ms je Taste (ganze Map kopiert) | < 0,1 ms (`LayeredMap`) |
| Titel tippen: unverlinkte Erwähnungen (Worker) | 124 ms je Taste, auch bei jedem anderen Titel | einmal 1,5 s nach der letzten Taste, nur bei eigenem Titel |
| Quick Find nur Titel (@-Menü) | 25–36 ms | 4–11 ms |
| Quick Find Volltext je Anfrage | 35–270 ms | 23–270 ms (BSD-515 bleibt der Hebel) |
| Quick Find beim Tippen, Taste bis eine Trefferzeile steht (28. 12. 2026, Chromium, 5 000 Seiten und 10 500 Zeilen, Median / p95) | 35 / 44 ms, davor leere Liste | 12 / 39 ms, Liste bleibt stehen (die Treffer selbst und der erste Buchstabe kommen wie bisher) |
| Datenbankseite öffnen (Worker, 100 000 Zeilen) | 509 ms | 209 ms (Teilbaum einmal statt dreimal) |
| „Edited …“ einer Seite mit 2 000 Unterseiten (Hauptthread) | ~28 ms je Taste | höchstens einmal je Sekunde |
| 20 000 von 40 000 Zeilen zufällig löschen | 807 ms | 342 ms (Geschwisterliste per binärer Suche) |
| Library / Graph bauen | 235 / 853 ms | 155 / 530 ms |
| Ordner-Sync (iCloud), lokaler Server, je Runde alle 5 s | ~230 ms Durchsuchen aller Records + Zustand schreiben | nur geänderte Records; alles alle 10 min |
| Backup stündlich ohne Änderung | ganzer Export + Hash | übersprungen (Store-Revision) |
| Worker im Leerlauf | Takt alle 20 s (Versionsverlauf) | kein Takt, solange keine Seite auf eine Version wartet |

Offen (Backlog): Gliederung als Änderung statt 3 MB je Strukturänderung (ADR 0017 A5); Seiten-Replik nimmt den
Inhalt aller Unterseiten mit (Seite mit 2 000 Unterseiten: 52 000 Records, ~550 ms bis zur Replik); Quick Find und
Suchindex (Aufbau 3,5 s beim ersten ⌘K, BSD-515); sortierte Ansicht mit 100 000 Zeilen sortiert je Zellenänderung im
Hauptthread neu (~110 ms, BSD-605); der lokale Server hält mit Ordner-Sync eine zweite volle Kopie des Workspaces im
Speicher (ADR 0017 Stufe D); Meeting-Erkennung fragt in der Mac-App alle 3 s das Mikrofon ab.
