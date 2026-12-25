# Neue Website (Entwurf, 24. 12. 2026)

52 Seiten für das, was Based Notes jetzt ist: Startseite, zwölf Produktseiten, elf Vergleiche, fünf Ratgeber, Pricing,
Self-hosting, Security, MCP, Keyboard, Import, Leaving Notion, Beta, Inspirations, Roadmap, Manifesto, FAQ, Docs und die
Pflichtseiten.

**Erzählung:** Jede Seite beginnt mit dem Problem („Your software has you running errands.“), der erste Absatz nennt es
in einem Satz und antwortet dann genau auf die Suchfrage der Seite.

**Gestaltung:** Die Website ist ein Büro aus Papier: weiße Blätter auf farbigen Tischen, und jemand hat mit blauem
Kugelschreiber hineingeschrieben. Blau heißt: Hier entscheidet ein Mensch. Deshalb höchstens ein Stiftstrich je Seite
neben der Überschrift. Papiere sind eckig, Bedienelemente rund wie in der App (`docs/design/elements.md`, v13).

- **Farbe:** Jede Abteilung hat eine (`lib/look.mjs`), überall dieselbe: Seitenkopf, Etage im Aufzug, Kachel unter
  „Keep reading“. Grau gibt es nur in der kleinen Kopie der App. Im Dunkelmodus bleiben Papier und Tische hell, dunkel
  werden der Raum dazwischen und die App-Fenster.
- **Zeichnungen:** Büropapiere mit Beinen, die die Botengänge machen (`lib/ink.mjs`). Eigene Zeichnungen aus dem
  Generator, kein fremdes Material. Alle im selben Maßstab, jede steht auf der Unterkante ihres Kastens. Sie zeigen nur,
  was daneben auch in Worten steht.
- **Logo:** Das schwarze B der Überschriften, mitten im Schritt (Elija, 25.12.2026). Quelle ist `lib/brand.mjs`; Kopf,
  Fuß, Browser-Tab, `mark.svg` und die Bilder zum Teilen nehmen es von dort. Oben steht es wie auf einem Briefkopf neben
  dem Namen, am Seitenende als Firmenschild über die ganze Breite. Im Browser-Tab hat es keine Beine, dort wären sie
  nicht zu erkennen. Mac, iPhone, Watch und die Website, die online ist, behalten das Zeichen aus `docs/design/logo`.

**Nicht online.** Online ist, was `scripts/build.mjs` nach `public/` schreibt und auf dem Branch `deploy` liegt. Beides
kennt diesen Ordner nicht.

## Bauen und ansehen

```
node apps/website/scripts/build-next.mjs                 # nach apps/website/public-next/ (nicht im Git)
python3 -m http.server -d apps/website/public-next 4322
node apps/website/scripts/build-next.mjs --preview DIR   # eine einzige index.html mit allen Seiten, ohne Server
node apps/website/scripts/og-next.mjs                    # Bilder für geteilte Links neu zeichnen (braucht Playwright)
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
| `lib/paper.mjs`, `client/paper.mjs` | Laufzettel mit Brief, Aufzug, Arbeitsvertrag, Rechnung, Liste zum Durchstreichen. Eine Unterschrift bleibt im Speicher der Seite und wird nirgends gesichert |
| `demo/` | die bedienbare kleine App: `world` (Beispieldaten), `views` (Zustand zu HTML), `act` (Zustand ändern), `scenes` und `minis` (kleine Beispiele neben einem Absatz) |
| `client/` | im Browser: `morph` (Dinge wandern von ihrem alten an ihren neuen Platz), `demo`, `site` |
| `shots/` | Bilder aus der echten App, nur Beispieldaten: `<name>-light.webp`, `-dark.webp`, `-1360.webp`; tauschen = Datei ersetzen |
| `og/` | ein Bild je Seite für geteilte Links |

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
- **Docs, Imprint, Privacy, Download:** kommen aus `src/docs`, `src/legal`, `src/info`. Veraltete Sätze ersetzt
  `pages/more.mjs` (`FIX`); ändert sich so ein Satz an der Quelle, bricht der Bau ab.
- **Warteliste:** derselbe Aufruf wie bisher (`POST /api/waitlist`), Einwilligungssatz wörtlich aus `server/waitlist.mjs`.

## Vor dem Umschalten

1. Elijá liest Pricing, Arbeitsvertrag, Vergleiche und Ratgeber. Entschieden am 24. 12.: Name „Based Notes“, für alle
   kostenlos, Firmen zahlen für Support und eigene Lizenz, keine gehostete Version. „Export und Verlauf bleiben frei,
   keine KI-Guthaben“ ist ein Vorschlag.
2. Imprint und Privacy: Der Imprint sagt „private, nichts wird verkauft“. Vor bezahlten Plänen ändern. Privacy nennt
   noch die Schrift der alten Seite (Schibsted Grotesk).
3. Die Website beschreibt main. Die Beta, die Leute bekommen, muss auf diesem Stand sein.
4. Bilder in `shots/` neu aufnehmen, sobald die Seitenleiste mit sieben Bereichen, „Today“ und die Tastenkappen beim
   Halten von ⌘ auf main sind. Die Seite „Keyboard“ beschreibt die Kappen schon so.
5. Statistik: Die alte Seite lädt `analytics.*.js`, die neue nicht. Entscheiden, dann Privacy anpassen.
6. `build-next.mjs` nach `public/` schreiben lassen und `site.test.mjs` umstellen; `sitemap.xml` neu einreichen.
7. Suche: `www` mit 301 auf die Adresse ohne `www`, Sitemap in Search Console und Bing einreichen, IndexNow anstoßen.
   Für Antworten von KI-Suchen zählen vor allem Nennungen auf anderen Seiten (AlternativeTo, European Alternatives,
   Awesome-Listen, Product Hunt, Show HN). `llms.txt` schadet nicht und bringt dort nichts.
