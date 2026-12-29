// BSD-412: Der Design-Wächter entfernt Kommentare mit dem TypeScript-Parser – ein „/*“ in Strings, Regex oder
// JSX-Attributen öffnet keinen Kommentar mehr. Läuft in ci/typecheck/run-ts.sh (node --test).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handMadePopups, popupSurfaces, screenWriters, stripTSComments } from "./design-guard.mjs";

const count = (src, file = "x.tsx") => (stripTSComments(src, file).match(/<button\b/g) ?? []).length;

test("„/*“ in einem Attribut, String oder Regex verschluckt keine Buttons", () => {
  const src = `export const A = () => (<>
    <input type="file" accept="image/*" />
    <button type="button">One</button>
    {/** kein <button> hier */}
    <button type="button">Two</button>
  </>);
  const glob = "src/**/*.ts"; const re = /a\\/*b/;
  // <button> im Zeilenkommentar
  export const B = () => <button type="button">Three</button>; /* <button> */`;
  assert.equal(count(src), 3);
});

test("Apostroph im JSX-Text stört nicht; .ts-Dateien ohne JSX", () => {
  assert.equal(count(`export const C = () => <p>Don't <button type="button">x</button></p>;`), 1);
  assert.equal(count(`const s = "<button"; // <button\\n`, "x.ts"), 1);
});

test("size=\"sm\" wird nach dem Entfernen der Kommentare gezählt (docs/design/elements.md)", () => {
  const src = stripTSComments(`// size="sm" im Kommentar
  export const D = () => <><BasedButton size="sm" label="a" /><BasedButton size={"sm"} label="b" /><BasedButton size="md" label="c" /></>;`);
  assert.equal((src.match(/\bsize\s*=\s*(?:"sm"|\{\s*"sm"\s*\})/g) ?? []).length, 2);
});

test("von Hand gebaute Menüs und Fenster werden erkannt, Bausteine nicht", () => {
  const src = `export const E = ({ m }) => <>
    <div className="popover" role="dialog" aria-label="Permission"><button role="option" onClick={() => m("menu")}>x</button></div>
    <ul onKeyDown={(e) => e.key > "a"} role={m ? "menu" : undefined} />
    <Popover role="menu" label="Views" />
    <BasedPicker label="Permission" /><p role={m ? "alert" : "status"} />
  </>;`;
  assert.equal(handMadePopups(src), 2);
});

test("eigene Menüflächen im CSS werden erkannt, die Glas-Fassung zählt nicht extra", () => {
  assert.equal(popupSurfaces(`.a { box-shadow: var(--shadow-menu); }
    @media (min-width: 1px) { .b { color: red; box-shadow: var(--shadow-menu), 0 0 0 1px var(--line); } }
    /* .c { box-shadow: var(--shadow-menu); } */ .d { box-shadow: var(--shadow-panel); }
    [data-material="glass"] .a { box-shadow: var(--shadow-menu), var(--chrome-edge); }`), 2);
});

test("kein Test schreibt in die Ablage docs/design/screens", () => {
  assert.deepEqual(screenWriters(), []);
  const root = mkdtempSync(join(tmpdir(), "guard-"));
  mkdirSync(join(root, "apps/web/e2e"), { recursive: true });
  writeFileSync(join(root, "apps/web/e2e/a.spec.ts"), "await page.screenshot({ path: `../../docs/design/screens/a.png` });");
  writeFileSync(join(root, "apps/web/e2e/b.spec.ts"), "await page.screenshot({ path: `test-results/screens/b.png` });");
  assert.deepEqual(screenWriters(root), ["apps/web/e2e/a.spec.ts"]);
  rmSync(root, { recursive: true });
});
