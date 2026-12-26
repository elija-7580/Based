// Astryx-Theme „Based Default“. Die Abbildung Based-Token → Astryx-Token steht (getestet) in
// @based/design-tokens/astryx; hier wird sie nur an defineTheme gereicht. Laufzeit-Theme statt `astryx theme build`:
// die App ist eine reine Client-App, und so gibt es keine generierte Datei, die von tokens.json abweichen kann.
// Im Bündel steht das fertige Ergebnis dieser Datei (scripts/astryx-theme.ts), damit der Start nichts rechnen muss.
// Kein fonts.css, keine fremden Icons – Based lädt nichts von fremden Servern.
import { defineTheme, type DefinedTheme, type DefineThemeInput } from "@astryxdesign/core/theme";
import { astryxThemeSpec, type Density } from "@based/design-tokens/astryx";
import { basedIconRegistry } from "./astryxIcons.js";

const build = (density: Density): DefinedTheme => {
  const spec = astryxThemeSpec({ density });
  return defineTheme({ name: spec.name, tokens: spec.tokens as NonNullable<DefineThemeInput["tokens"]>, motion: spec.motion, components: spec.components, icons: basedIconRegistry });
};

const built = new Map<Density, DefinedTheme>();
const themeOf = (density: Density): DefinedTheme => {
  let theme = built.get(density);
  if (!theme) built.set(density, theme = build(density));
  return theme;
};

/** Je Dichte ein Theme (Steuerhöhen stehen fest im Theme); Hell/Dunkel schaltet `<Theme mode>`. Gerechnet wird nur die
 *  gewählte Dichte, beim ersten Zugriff. */
export const astryxThemes: Readonly<Record<Density, DefinedTheme>> = {
  get comfortable() { return themeOf("comfortable"); },
  get compact() { return themeOf("compact"); },
};
