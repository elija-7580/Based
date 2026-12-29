# Astryx in Based Next

[Astryx](https://github.com/meta/astryx) ist Metas offenes Design-System (React 19, MIT, Beta): Komponenten,
Themes, Seitenvorlagen und eine CLI, die auch Agenten bedienen. Based Next nutzt es als Komponenten-Baukasten;
das Aussehen bleibt „Based Default“ (ADR 0012).

## Was eingebaut ist

- `apps/web`: `@astryxdesign/core`, `@stylexjs/stylex` (Peer), `@astryxdesign/cli` (dev). Kein `@astryxdesign/theme-*`.
- React 18 → 19 im ganzen Workspace (Astryx verlangt React 19).
- `src/main.tsx` lädt `reset.css` und `astryx.css` **vor** `styles.css` und legt `<Theme>` um die App.
  Astryx-Styles liegen in CSS-Layern (`reset` → `astryx-base` → `astryx-theme`); Based-Klassen ohne Layer gewinnen
  also immer. Die wenigen Element-Grundregeln von Based (`button`, `a`, `h1…`, Fokusring) stehen deshalb im Layer
  `reset`, damit sie Astryx-Komponenten nicht Schrift und Textfarbe wegnehmen.
- `AGENTS.md` und `.claude/CLAUDE.md`: Kurzanleitung der CLI für Agenten (`astryx init`).

## Theme „Based Default“

| Wo | Was |
|---|---|
| `packages/design-tokens/src/astryx.ts` | `astryxThemeSpec({ density })`: die Abbildung Based-Token → Astryx-Token als reine Funktion, getestet in `test/astryx.test.ts` (Werte, Kontraste, kein Marker, keine fremde Schrift) |
| `apps/web/src/astryxTheme.ts` | ruft damit nur `defineTheme` auf (Laufzeit-Theme, keine generierte Datei) |
| `apps/web/scripts/astryx-theme.ts`, `astryx-css.ts` | nur im Bau: rechnet das Theme aus `astryxTheme.ts` vorab aus und nimmt aus `astryx.css` die Regeln heraus, deren Klassen kein eingebundener Baustein nennt. Fehlt doch eine, bricht der Bau ab |
| `apps/web/src/icuMessage.ts` | setzt die englischen Astryx-Meldungen zusammen, im Bündel statt `intl-messageformat` (Alias in `vite.config.ts`); der Test vergleicht mit dem Original |
| `apps/web/src/astryxIcons.tsx` | Icons für Astryx-Komponenten im Based-Strich (ersetzt Lucide aus dem neutralen Theme) |

Abbildung in Kürze:

| Astryx | Based |
|---|---|
| `--color-background-body` / `-surface` / `-card` / `-popover` | `canvas` / `bg` / `surface-raised` / `surface-card` |
| `--color-text-primary` / `-secondary` / `-disabled` | `ink` / `muted` / `control-border` |
| `--color-accent` + `--color-on-accent` (primärer Button, Fokus) | `button` + `button-ink` (Tinte) |
| `--color-neutral`, `--color-accent-muted`, Track, Skeleton | `selected` |
| `--color-border` / `-emphasized` | `line` / `control-border` |
| Fehler | `danger` (Text, Rand, Füllung), Tönung `status-blocked` |
| Info / Warnung / Erfolg, Farbfamilien (Badge) | Tönungen `status-ready` / `-blocked` / `-neutral` / `-review` mit Tinte; `synced` nur für Icon und Rand |
| `--radius-inner` / `-element` / `-container` / `-page` | 6 / 10 / 18 / 36; Buttons, Badges, Segmente = Pille |
| `--spacing-1…4`, `-6`, `-8`, `-10` | `space-1…7` (gleiches 4-px-Raster) |
| `--shadow-low` / `-med` / `-high` | `shadow-control` / `-float` / `-menu` |
| Schrift | `--font-ui` / `--font-head` / `--font-mono` (Systemschrift), Größen aus den Typo-Rollen |
| Bewegung | 120 / 180 ms, `ease-out` |

Der **Marker ist nicht abgebildet** – er ist nie Akzent-, Button- oder Statusfarbe (ein Test prüft das).

**Aufbau der Einstellungen (18. 11. 2026):** drei Gruppen – *App* (Appearance, Pages, Meeting notes, Language & region,
Notifications), *Workspace* (General … Billing), *System* (This device, Updates, Diagnostics,
About). Über der Seitenliste steht ein Suchfeld; es findet Seiten, Abschnitte und einzelne Einstellungen über die
`keywords` der Abschnitte (`registerSettingsSection`), verzeiht einen Tippfehler und zeigt nur, was Kanal und
AI-Schalter gerade zeigen. Wer eine Einstellung baut, trägt ihren Namen in `keywords` ein. Was der Abschnitt nur
mit AI zeigt, steht in `aiKeywords`. ⌘K sucht seit 22. 12. 2026 dieselben Einstellungen, dazu alles, was „New“ anlegt, und
die Reiter innerhalb der Bereiche (`shell/quickCommands.ts`; ein neuer Reiter kommt dort in `PLACES`). Gefundene Seiten
stehen davor. Seiten ohne eigenen Abschnitt („Not yet“) stehen nicht in der Liste (`listedSettingsPages`); nur die Entwickler-Ansicht zeigt sie. Auf beta fehlen zusätzlich die Seiten aus `BETA_HIDDEN_SETTINGS`.

Schalter aus Einstellungen → Appearance:

| Schalter | Wirkung auf Astryx |
|---|---|
| Theme Hell / Dunkel / System | `<Theme mode>`; „System“ wird in `appearance.ts` aufgelöst, damit `data-theme` für tokens.css und Astryx gleich ist |
| Dichte | eigenes Theme `based-compact` (Steuerhöhen 24/28/36 statt 28/32/40) |
| Font Based | `data-typeface="based"`: `--font-ui`, `--font-head`, `--font-body` aus tokens.css, alle drei Schibsted Grotesk (seit 23. 11. 2026: eine Schrift überall); `--font-serif` (Literata) nur für die Seiten-Schrift „Serif“ – lokal gebündelt |
| Stil Bold | `data-style="bold"`: nur `--size-title`, `--weight-title`, `--weight-heading`, `--size-body` – keine Schrift |
| Marker, Calm | keine – der Marker ist kein Theme-Wert |

Wichtig: `<Theme>` färbt seinen Wrapper mit `--color-text-primary`, und alles mit `color: inherit` erbt das. Läuft
`mode` nicht mit dem Umschalter (früher: Standard `system`), stehen Seitentitel und Wortmarke bei abweichendem
Systemschema fast schwarz auf Dunkel. `theme.spec.ts` prüft Titel und Wortmarke in beiden Kombinationen.

Nicht aus Based-Tokens (es gibt keine): Diagrammfarben (`--color-data-*`) und Syntaxfarben von `CodeBlock` – Astryx-Standard.

Schriften für Font „Based“ (Schibsted Grotesk, Literata) sind lokal gebündelt, als variable Schriften (jedes Gewicht,
echte Kursive): `@fontsource-variable/schibsted-grotesk` und `@fontsource-variable/literata`, beide **SIL Open Font
License 1.1** (Lizenztext in den Paketen). `src/fonts.ts`: Der Start wartet höchstens 800 ms auf die Dateien, beim
Umschalten wechselt die Schrift erst, wenn sie geladen ist – nie Ersatzschrift, die dann umspringt. E2E
`theme.spec.ts` prüft, dass kein Request an fremde Hosts geht; `font-consistency.spec.ts` prüft Familien, Gewichte
und dass nichts künstlich verdickt wird.

## Based-Wrapper (`@based/ui/astryx`)

Dünne Wrapper, damit Views keine Astryx-Props kennen müssen. Ansehen: Einstellungen → Diagnostics → „Open design
kit“ (`#prefs-kit`), Screenshots `screens/archive/web-astryx-kit-*.png`.

| Baustein | Wofür |
|---|---|
| `BasedButton` | `variant`: `primary` (Tinte, eine pro Ansicht) · `secondary` · `ghost` · `danger`; `busy`, `disabled`, `type="submit"` |
| `BasedDialog` | Titel, Untertitel, Inhalt, `actions` rechts unten; `busy` sperrt das Schließen, `form` den Klick daneben |
| `BasedConfirm` | Rückfrage vor Unumkehrbarem (AlertDialog), schließt nach `onConfirm` |
| `BasedMenu` | Menü an einem Button: `items` mit `label`, `description`, `danger`, `{}` = Trennlinie |
| `BasedPopover` | freier Inhalt an einem Auslöser |
| `BasedField` | einzeiliges Feld mit Label, `hint`, `error` |

```tsx
import { BasedButton, BasedDialog, BasedField } from "@based/ui/astryx";

<BasedDialog open={open} onClose={close} title="Rename page" form
  actions={<><BasedButton label="Cancel" variant="ghost" onClick={close} /><BasedButton label="Rename" variant="primary" onClick={save} /></>}>
  <BasedField label="Page name" value={name} onChange={setName} error={error} />
</BasedDialog>
```

## Einstellungen erweitern

Seiten (wie in der Swift-Vorlage) stehen in `apps/web/src/shell/settings.ts`. Ein Bereich hängt seinen Abschnitt
über die Registry ein und fasst `Settings.tsx` nicht an:

```tsx
import { registerSettingsSection, type SettingsSectionProps } from "../screens/settings/registry.js";

function AIKeys({ client }: SettingsSectionProps) { … }
registerSettingsSection({ id: "ai-keys", page: "agents", title: "API keys", component: AIKeys,
  provides: ["API keys for AI providers"] }); // nimmt den Eintrag aus „Not available yet“
```

`page` ist eine ID aus `SETTINGS_PAGES`, `order` sortiert (Standard 100), die Rückgabe meldet wieder ab. Bausteine
für Zeilen: `screens/settings/parts.tsx` (`Group`, `Row`, `Value`). Adresse einer Seite: `#prefs-<id>`.

## Regeln

- Welches Element wofür, in welcher Größe und mit welchen Zuständen: [`elements.md`](elements.md). Die Bausteine
  hier setzen das um; `size` wird weggelassen (= `md`).

- Fertig gebaute CSS, kein StyleX-Compiler: keine `xstyle`-Props, keine Vorlagen, die StyleX brauchen.
- Nichts von fremden Servern laden (Schriften, Icons). `astryx theme add` nicht benutzen, es bindet `fonts.css` ein.
- Farben, Radien, Abstände kommen aus `@based/design-tokens`. Astryx-Tokens werden im Theme darauf abgebildet,
  nicht per `:root` überschrieben. Neue Abbildungen gehören in `astryxThemeSpec` (mit Test).
- **Eine Bedienoberfläche überall (Entscheidung Elija, 12. 11. 2026).** Eigene Bausteine bleiben nur der
  Blockinhalt im Editor (BlockNote-Blöcke) und der virtualisierte Tabellenkörper der Datenbank-Views. **Alles
  drumherum** – Slash-Menü, @-Menü, Formatleiste, Blockmenü (⋮⋮), „Turn into“, Farbwahl, Link-Popover, Filter-,
  Sortier- und Eigenschaftsmenüs der Datenbank, Seitenmenü, Quick Find, Dialoge, Sidebar-Einträge, Toolbars –
  sieht aus wie das Seitenmenü: `BasedMenu`/`BasedPopover` oder dieselben Klassen und Tokens. Kein
  BlockNote-/Ariakit-Standardaussehen in der fertigen App.
- **Views importieren nur `@based/ui/astryx`.** `@astryxdesign/core` direkt nur in `packages/ui`, `main.tsx` und
  `astryxTheme.ts`. Fehlt ein Baustein, kommt er als neuer Wrapper nach `packages/ui/src/astryx` (mit Eintrag im
  Design-Kit `#prefs-kit`), nicht als Einzelfall in einer View.
- **Keine neuen rohen `<button>`, Menü- oder Dialog-Klassen** in `apps/*` und `packages/editor`/`database-ui`:
  `BasedButton` (auch `ghost`/Icon-Variante) bzw. die Wrapper. Bestehende werden über die Backlog-Einträge
  „Design · Umstellung …“ ersetzt, nicht nebenbei.
- **Keine festen px-Werte** für Abstände, Radien, Größen – `var(--space-*|--radius-*|--size-*)`. Ausnahme: 1-px-Linien
  und 3-px-Marker-Strich.
- Agenten lesen vor jeder sichtbaren Änderung den Skill `.claude/skills/based-design/SKILL.md`.
- **Wächter (BSD-348):** `node ci/design-guard.mjs` (läuft in `run-ts.sh`) zählt rohe `<button>`, direkte
  Astryx-Importe, feste px und (seit 28. 12. 2026) von Hand gebaute Menüs, Popover und Fenster je Datei gegen `ci/design-allowlist.json`. Neue Verstöße machen den Lauf rot; die Liste
  darf nur schrumpfen (`--shrink` nach einer Umstellung).

## Offen

- Umstellung auf die Based-Bausteine läuft über Backlog-Einträge „Design · Umstellung …“ (Stand 12. 11.: 10 von 63
  Oberflächen nutzen die Wrapper, 41 importieren Astryx direkt, 153 rohe `<button>`, Editor-Menüs im
  Ariakit-Standard). Reihenfolge: Editor-Menüs → Seitenmenü/Quick Find → Sidebar → Dialoge → Rest.
- Schleier hinter Suche und Dialogen: Token `scrim` (auch `--color-overlay`), dunkelt in beiden Themen ab.
- Tokens für Diagramm- und Syntaxfarben, falls Astryx-Charts/CodeBlock genutzt werden.
- Glas (`data-material="glass"`) für Astryx-Popover und -Dialoge auf Apple-Plattformen.
- Bundle-Größe beobachten (Komponenten einzeln importieren: `@astryxdesign/core/Button`).

## Nachschlagen

`pnpm --filter @based/web exec astryx search "<begriff>"`, `… component <Name>`, `… docs theme`, `… doctor`.
