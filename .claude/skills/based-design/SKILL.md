---
name: based-design
description: Pflicht vor jeder sichtbaren Änderung an Based Next (apps/web, apps/desktop, packages/editor, packages/database-ui, packages/ui) – Designsprache „Based Default“, Based-Bausteine auf Astryx, Tokens, Selbstprüfung.
---

# Based-Design anwenden

Alle Pfade beginnen im Repository-Stamm.

1. Vor der Änderung `docs/design/elements.md` vollständig lesen. Der einleitende Gestaltungsabschnitt und die
   jeweiligen Plattformregeln haben Vorrang vor älteren Beispielen. `docs/design/README.md` erklärt die Gestaltung,
   `packages/design-tokens/tokens.json` liefert die Werte, `docs/design/astryx.md` beschreibt die Web-Integration.
2. Aktuellen Stand bei 1280 × 820 hell und dunkel mit dem Design-Kit vergleichen (Settings → Diagnostics →
   Open design kit, `#prefs-kit`). Für jedes Bedienelement den Eintrag in Abschnitt 4 und die Ergänzungen prüfen.
   Fehlt ein Element, zuerst Spezifikation, gemeinsamen Baustein und Design-Kit ergänzen und testen.
3. In Web-Views `@based/ui/astryx` verwenden. Editorinhalt und virtualisierten Tabellenkörper erhalten.
   `docs/design/native-free.md` gilt für den Web-Inhalt. Für SwiftUI, Compose und native Leisten gelten die
   Plattformabschnitte in `elements.md`. Keine externen Schriften oder Icons laden.
4. Größen, Schrift, Fokus und Einblendungen anhand der Abschnitte 1–5 prüfen. Keine neuen `@keyframes`.
   UI-Beschriftungen bleiben unmarkierbar, Inhalte markierbar. Texte in der Web-Oberfläche sind US-Englisch.
5. `node ci/design-guard.mjs` und `node ci/language-guard.mjs` ausführen. Keine Ausnahmen hinzufügen.
   Die visuellen Prüfungen in `docs/quality/checklist.md` und die Tests aus `AGENTS.md` abschließen.
