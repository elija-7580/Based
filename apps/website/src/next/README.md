# Website basednotes.app (seit 25. 12. 2026)

57 Seiten für das, was Based Notes jetzt ist: Startseite, zwölf Produktseiten, dreizehn Vergleiche, acht Ratgeber, Pricing,
Self-hosting, Security, MCP, Keyboard, Import, Leaving Notion, Beta, Inspirations, Roadmap, Manifesto, FAQ, Docs und die
Pflichtseiten.

**Startseite:** Sie sagt zuerst, was es ist (Elijá, 26. 12. 2026: „deutlich klarer“). Überschrift, ein Absatz und die
bedienbare App stehen auf dem ersten Bildschirm, auch am Handy. Danach kommt der Reihe nach: was es ersetzt, was ein Agent
tut, wie es innen aussieht, was anders ist, für wen es passt und für wen noch nicht, was es kostet. Überschriften sagen es
ohne Bild; der Witz steht daneben (Zettel, Vertrag, Rechnung). Ein Test hält die Reihenfolge fest.

**Übrige Seiten:** Jede beginnt mit dem Problem, der erste Absatz nennt es in einem Satz und antwortet dann genau auf die
Suchfrage der Seite.

**Gestaltung:** Die Website ist ein Büro aus Papier: weiße Blätter auf farbigen Tischen, und jemand hat mit blauem
Kugelschreiber hineingeschrieben. Blau heißt: Hier entscheidet ein Mensch. Deshalb höchstens ein Stiftstrich je Seite
neben der Überschrift. Papiere sind eckig, Bedienelemente rund wie in der App (`docs/design/elements.md`, v13).

- **Farbe:** Jede Abteilung hat eine (`lib/look.mjs`), überall dieselbe: Seitenkopf, Reiter der Mappe, Kachel unter
  „Keep reading“. Grau gibt es nur in der kleinen Kopie der App. Im Dunkelmodus bleiben Papier und Tische hell, dunkel
  werden der Raum dazwischen und die App-Fenster.
- **Zeichnungen:** Büropapiere mit Beinen, die die Botengänge machen (`lib/ink.mjs`). Eigene Zeichnungen aus dem
  Generator, kein fremdes Material. Alle im selben Maßstab, jede steht auf der Unterkante ihres Kastens. Sie zeigen nur,
  was daneben auch in Worten steht.
- **Logo:** Das schwarze B der Überschriften, mitten im Schritt (Elija, 25.12.2026). Quelle ist `lib/brand.mjs`; Kopf,
  Fuß, Browser-Tab, `mark.svg` und die Bilder zum Teilen nehmen es von dort. Oben steht es wie auf einem Briefkopf neben
  dem Namen, am Seitenende als Firmenschild über die ganze Breite. Im Browser-Tab hat es keine Beine, dort wären sie
  nicht zu erkennen, dafür eine weiße Kachel: Safari beachtet `prefers-color-scheme` in Symbolen nicht. Symbole tragen
  ihre Prüfsumme im Namen, weil Browser sie sonst wochenlang behalten. Mac, iPhone, Watch und Web-App zeichnen dieselbe Form aus `docs/design/logo`.

**Online** ist `public/` auf dem Branch `deploy`. Ein Merge nach main stellt nichts online.

## Bauen und ansehen

```
node apps/website/scripts/build-next.mjs                 # nach apps/website/public/, wird mit committet
pnpm --filter @based/website serve                       # http://localhost:4321
node apps/website/scripts/build-next.mjs --preview DIR   # eine einzige index.html mit allen Seiten, ohne Server
node apps/website/scripts/og-next.mjs                    # Bilder für geteilte Links neu zeichnen (braucht Playwright)
node apps/website/scripts/icons-next.mjs                 # Symbole als PNG und ICO neu zeichnen, nach jeder Änderung am Zeichen
node --test apps/website/test/next.test.mjs
```

Ohne Abhängigkeiten, ohne fremde Anfragen. Jede Seite ist fertiges HTML und ohne JavaScript vollständig lesbar.

## Aufbau

| Ort | Inhalt |
| --- | --- |
| `pages/` | Texte: `home`, `product`, `compare` und `guides` (mit Quellen und Prüfdatum), `more` |
| `lib/facts.mjs` | **Name und Preismodell an einer Stelle.** Beträge für Firmen kommen hier hinein, sobald sie feststehen |
| `lib/html.mjs` | Rahmen, Kopf, Fuß, strukturierte Daten, Bausteine für Abschnitte |
| `lib/look.mjs`, `lib/ink.mjs` | Farbe und Zeichnung je Seite; die Zeichnungen selbst. Neue Seite: hier eintragen |
| `lib/pen.mjs` | der blaue Stift: durchstreichen, unterstreichen, einkreisen, verbessern. Das gedruckte Wort bleibt im Text stehen |
| `lib/pairs.mjs` | Gegenüberstellungen, siehe unten |
| `lib/keys.mjs` | Jede Taste, die die Website nennt, mit der Kennung aus `apps/web/src/shell/keymap.ts`. `next.test.mjs` vergleicht beides: ändert sich eine Taste in der App, wird der Test rot |
| `lib/areas.mjs` | Mappe mit Reitern auf der Startseite: die Bereiche heißen wie in der Seitenleiste der App (ein Test vergleicht), Bilder nur hell und immer das ganze Fenster: `shots/area-<id>.webp` (dazu `-1160`), unter 960 px `-phone` |
| `lib/paper.mjs`, `client/paper.mjs` | Laufzettel mit Brief, Arbeitsvertrag, Rechnung, Liste zum Durchstreichen. Eine Unterschrift bleibt im Speicher der Seite und wird nirgends gesichert |
| `demo/` | die bedienbare kleine App: `world` (Beispieldaten), `views` (Zustand zu HTML), `act` (Zustand ändern), `scenes` und `minis` (kleine Beispiele neben einem Absatz) |
| `client/` | im Browser: `morph` (Dinge wandern von ihrem alten an ihren neuen Platz), `demo`, `site` |
| `shots/` | Bilder aus der echten App, nur Beispieldaten: `<name>-light.webp`, `-dark.webp`, `-1360.webp`; tauschen = Datei ersetzen. Bis 640 px `<name>-phone-light.webp`, `-dark.webp`: ganze Bildschirme, 860 breit, Höhe in `PHONE` (`lib/html.mjs`). Ohne Handybild fehlt das Bild dort |
| Handy (bis 640 px) | Block „Handy“ am Ende von `site.css`: dichte Listen, kleine Zeichnungen, Tippflächen um 40 px, Felder mit 16 px. Fußzeile und Vertrag ab § 3 klappt `client/site.mjs` zu (`data-fold`), im HTML sind sie offen. Nichts läuft rechts aus dem Bild: Bilder, Board, Tastatur, Plan und Befehle passen in die Breite |
| `og/` | ein Bild je Seite für geteilte Links |
| `icons/` | Symbole für Startbildschirm, Lesezeichen und ältere Browser |

- **Aufzählungen:** Eine Liste steht nur allein, wenn ihr nichts gegenübersteht. Sonst sagt sie beide Seiten: gedacht und
  gemacht (`thoughts`), getippt und bekommen (`typed`), zwei Blätter (`facing`), geht noch nicht und bis dahin (`gaps`),
  Aufgabe und Zuständiger (`matrix`). Handschrift ist der Mensch, Druck die Maschine. Kein Baustein zweimal hintereinander
  auf einer Seite.
- **Schriften:** Special Gothic Expanded One (Überschriften) und Nothing You Could Do (Handschrift), beide SIL OFL 1.1,
  aus `@fontsource` übernommen und selbst ausgeliefert. Die Lizenztexte liegen daneben und gehen mit online. Fließtext
  ist die Systemschrift.
- **Bewegung:** Bewegt wird nur, was seinen Platz, seine Größe oder seinen Stand ändert (`data-f` gibt einem Ding
  einen Namen). Kein Einblenden beim Scrollen. „Weniger Bewegung“ im System schaltet alles ab.
- **Kalender-Beispiel:** benutzt `apps/web/src/calendar/quickEntry.ts`, also denselben Leser wie die App.
- **Docs, Imprint, Privacy, Download:** kommen aus `src/docs`, `src/legal`, `src/info`. Dort ändern, dann neu bauen.
- **Besuchsstatistik:** eigenes Matomo auf dem Server, geladen erst nach „Allow“ (`client/visits.mjs`, Datenschutz
  `#analytics`). In der Vorschau gibt es sie nicht.
- **Warteliste:** derselbe Aufruf wie bisher (`POST /api/waitlist`), Einwilligungssatz wörtlich aus `server/waitlist.mjs`.

## Offen seit dem Umschalten (25. 12. 2026)

1. Imprint: Vor dem ersten bezahlten Angebot braucht er mehr als Ort und E-Mail (Anschrift, Gewerbe). Das entscheidet Elijá.
2. Eingeladene bekommen noch keine App (Elijá, 25. 12. 2026), nur eine Mail, die ihre Anmeldung bestätigt
   (`server/mail.mjs`, einrichten mit `deploy/website/setup-mail.sh`). Öffnet die Beta, ändern sich `/beta/`, `/download/`,
   die Frage „How do I join the beta?“, der Schluss jeder Seite (`end` in `lib/html.mjs`) und der Text der Mail.
3. Bilder in `shots/`: am 25. 12. neu aufgenommen (706a40478) und mit ba1212a80 („Today“) samt PR 403 Bildpunkt für
   Bildpunkt verglichen: gleich. Tastenkappen gehören nicht hinein: die App zeigt sie nur, solange ⌘ gehalten wird. Bereiche mit eigener Spalte neben
   der Leiste stehen in `COLUMN` (`lib/html.mjs`), damit der Ausschnitt erst dahinter beginnt.
4. Suche: Sitemap und IndexNow sind seit dem 25. 12. erledigt; geänderte Seiten nach dem Umschalten wieder per IndexNow
   melden. Für Antworten von KI-Suchen zählen vor allem Nennungen auf anderen Seiten (AlternativeTo, European Alternatives, Awesome-Listen, Product Hunt, Show HN).
5. „Export und Verlauf bleiben frei, keine KI-Guthaben“ auf der Seite Pricing war ein Vorschlag und ist nicht ausdrücklich bestätigt.
6. Konten für mehrere Personen, Firmen-Login, zweiter Faktor und Protokoll (PR 387, 390) stehen auf der Seite als neu. Sobald ein
   echtes Firmenkonto angemeldet war: `FINE` in `pages/home.mjs`, Roadmap, `/compare/macro/` und die zwei Guides nachziehen.
