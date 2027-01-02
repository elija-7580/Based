// BSD-280: Budget für das Start-Bundle. Nach `vite build` aufrufen: misst das Einstiegs-Skript (index-*.js) und das
// Einstiegs-CSS gzip-komprimiert und schlägt fehl, wenn sie größer werden als erlaubt. Grenzen mit Luft über dem Stand
// vom 11.11.2026 (JS 1 120 kB, CSS 87 kB gzip); wer sie anhebt, schreibt den Grund in den Commit.
// BSD-595 (19.11.2026): Chat, Agenten und Anbieter sind eigene Chunks – Start-JS 1 063 → 918 kB, Store-Worker
// 319 → 281 kB gzip (je KiB wie unten). Grenzen auf den neuen Stand + 5 %; der Store-Worker wird jetzt mitgemessen.
// Review 19.11.2026: Küstenlinien der Karte als eigener Chunk – Start-JS 918 → 893 kB; JS-Grenze 965 → 940 kB.
// 25.12.2026: Editor, Datenbank, Dialoge und Meeting-Host laden nach dem ersten Bild – Start-JS 1 194 → 529 kB;
// JS-Grenze 940 → 555 kB. Fest importierte Chunks des Startskripts zählen seitdem mit.
// 25.12.2026: Agenten, Chat, CRM, Kalender, Importe und Exporte sind eigene Chunks des Store-Workers (features.ts,
// transfer.ts), geladen nach der Antwort auf `init` – Worker 428 → 226 kB; Worker-Grenze 295 → 237 kB.
// 26.12.2026: Zusammenführen zweier Änderungen derselben Zeile (PR 440: mergeConcurrentBlock, apart.ts) braucht schon der
// erste Abgleich – Worker 240 kB; Worker-Grenze 237 → 243 kB.
// 27.12.2026: Die CI prüft die Grenzen jetzt bei jedem Lauf (vorher niemand: ein Import in assetBridge.ts hatte 73 kB ins
// Startskript geholt). Stand Start-JS 552 kB, CSS 94 kB. Damit ein kleiner Zuwachs nicht jeden offenen PR rot macht:
// JS-Grenze 555 → 570 kB, CSS 95 → 97 kB. Wer darüber kommt, sucht zuerst den festen Import.
// 28.12.2026: Zusammenführen von Listen, Zellen mit mehreren Einträgen, Terminserien und nach einer Sicherung des Servers
// (merge-lists.ts, sync/client.ts) braucht schon der erste Abgleich – Worker 238 → 244 kB; Worker-Grenze 243 → 249 kB.
// 28.12.2026: Der erste Abgleich fragt vor dem Senden nach Seiten, die am Server endgültig gelöscht sind
// (sync/gone-on-server.ts, 2 kB), und die Gliederung nennt eigene Apps, damit die Leiste beim Laden nicht springt
// (brain/app-builder/model.ts, 1 kB). Beides gehört vor `init` – Worker 240 → 243,1 kB; Worker-Grenze 243 → 246 kB.
// 28.12.2026: Angefangene Texte und Zellen kommen vor dem ersten Bild vom Gerät zurück (shell/draftsOnDevice.ts,
// cellDrafts.ts), und fehlender Speicher wird gleich gemeldet (StorageAlert.tsx, storageLoss.ts), zusammen 8 kB, die nicht
// später laden können – Start-JS 567 → 575 kB; JS-Grenze 570 → 577 kB. Der Worker trägt beide Teile oben: 252 kB, Grenze 254 kB.
// 02.01.2027: Der Suchindex (search.ts, words.ts) und zwei seltene Listen laden mit features.ts nach der Antwort auf `init`;
// der Index entstand schon vorher erst danach – Worker 253,3 → 241,1 kB. Die offenen PRs 925, 927, 928, 929, 931, 932, 933
// und 960 bringen zusammen 2,0 kB mit (243,1 kB); Worker-Grenze 254 → 246 kB.
// 02.01.2027: zod, Abfragen und Formeln kamen nur über kleine Helfer (jsonValue, isTrashed, Tagesindex, Aufgabenzustände)
// ins Startskript; die stehen jetzt in eigenen Dateien (core: start-parts.test.ts) – Start-JS 574 → 524,4 kB. Die Stile des
// Meeting-Blocks laden mit ihm – CSS 96,4 → 95,5 kB. Mit den offenen PRs 928, 956, 972 und 1005 sind es 527,4 und 95,8 kB;
// JS-Grenze 577 → 531 kB, CSS bleibt bei 97 kB.
// 02.01.2027: Ein Modul liegt ganz in der Startdatei, sobald sie eine Funktion daraus braucht. Abfragen mit Formeln, HTML-Leser,
// Ansichten und Aufgaben-Tracker benutzt aber erst features.ts; die kleinen Helfer daneben stehen jetzt für sich
// (query/rows.ts, interop/page-link.ts, store/database-*.ts) – Worker 241,3 → 219,3 kB. PR 1001 braucht die Abfragen fest, um
// abgelehnte Eingaben auch offline zu sichern: mit ihm und 928, 956, 972, 1005 sind es 238,9 kB; Worker-Grenze 246 → 242 kB.
// 02.01.2027: PR 1001 kommt inzwischen mit weniger aus: mit ihm, 928, 972, 1005 und 1006 sind es 224,1 kB – Worker-Grenze
// 242 → 228 kB, damit ein versehentlicher Import der Abfragen (rund 15 kB) auffällt.
// 02.01.2027: main steht nach PR 1006 und 1012 bei 530,7 kB Start-JS (am meisten trägt shell/penInk.ts bei, die Ablage der
// Stiftschrift), die frühen Treffer in Quick Find (PR 969) bringen 0,3 kB: 531,0 kB, drei Byte unter der Grenze. Ein fester
// Import zu viel war nicht dabei; JS-Grenze 531 → 532 kB.
// 02.01.2027: penInk.ts lädt mit dem Editor (pageParts.tsx) – Start-JS 531,0 → 529,4 kB; JS-Grenze 532 → 531 kB.
// 02.01.2027: Gleichzeitig getippte Texte zusammenführen und gespeicherte Eingaben merken (PR 1038: storedEdits.ts, aside.ts,
// core store/merge-concurrent.ts) braucht schon das erste Speichern – Worker 224,7 → 228,4 kB, ein fester Import der Abfragen
// ist nicht dabei; Worker-Grenze 228 → 230 kB.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { withEagerChunks } from "./eager-chunks.mjs";

const BUDGET_KB = { js: 531, css: 97, worker: 230 };
/** Auf eine Stelle aufgerundet: Was über der Grenze liegt, steht auch so da (nicht „254 kB (budget 254 kB) OVER“). */
const shown = (kb) => (Math.ceil(kb * 10) / 10).toFixed(1);
const dir = new URL("../dist/assets/", import.meta.url).pathname;
const html = readFileSync(new URL("../dist/index.html", import.meta.url), "utf8");
const entry = (ext) => {
  const m = new RegExp(`assets/(index-[^"]+\\.${ext})`).exec(html);
  if (!m) throw new Error(`no entry .${ext} in dist/index.html`);
  return m[1];
};
// Was eine Startdatei fest importiert, lädt genauso vor dem ersten Bild: es zählt mit.
const eager = (files) => withEagerChunks(files, (f) => readFileSync(join(dir, f), "utf8"));
const size = (files) => files.reduce((sum, f) => sum + gzipSync(readFileSync(join(dir, f))).length, 0) / 1024;
let failed = false;
for (const ext of ["js", "css"]) {
  const file = entry(ext);
  const kb = size(ext === "js" ? eager([file]) : [file]);
  const ok = kb <= BUDGET_KB[ext];
  console.log(`${ok ? "ok  " : "OVER"} ${file}: ${shown(kb)} kB gzip (budget ${shown(BUDGET_KB[ext])} kB)`);
  if (!ok) failed = true;
}
{
  // Startdatei und der Teil, den sie sofort importiert (scripts/worker-entry.ts), heißen beide store.worker-*.
  const entries = readdirSync(dir).filter((f) => /^store\.worker-.*\.js$/.test(f));
  if (!entries.length) throw new Error("no store.worker-*.js in dist/assets");
  const files = eager(entries);
  const file = files.join(" + ");
  const kb = size(files);
  const ok = kb <= BUDGET_KB.worker;
  console.log(`${ok ? "ok  " : "OVER"} ${file}: ${shown(kb)} kB gzip (budget ${shown(BUDGET_KB.worker)} kB)`);
  if (!ok) failed = true;
}
const lazy = readdirSync(dir).filter((f) => f.endsWith(".js") && !f.startsWith("index-")).length;
console.log(`${lazy} lazily loaded chunks`);
process.exit(failed ? 1 : 0);
