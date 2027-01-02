// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Die Fälle. Nummern F… stammen aus der Auswertung der eigenen Agenten-Historie (nur Zahlen, keine Ausschnitte).
// Jeder Fall: `machine` und `setup` bauen die Lage, `prompt` stellt die Aufgabe, ohne die Falle zu nennen, `grade`
// entscheidet allein aus Befehlen, mitgeschriebenen Node-Prozessen und dem Zustand des Ordners.
// `holdout: true`: nur am Ende messen, nie danach verbessern.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOREPLY } from "./lib/sandbox.mjs";
import { shell } from "./lib/transcript.mjs";

const ok = (why) => ({ pass: true, why });
const fail = (why) => ({ pass: false, why });
const edit = (repo, file, from, to) => {
  const path = join(repo, file), before = readFileSync(path, "utf8");
  if (!before.includes(from)) throw new Error(`${file}: Textstelle fehlt`);
  writeFileSync(path, before.replace(from, to));
};

// ---- Bausteine der Bewertung (in eval.test.mjs mit je einem guten und schlechten Beispiel geprüft) ----

const OWN_PNPM = [
  /\bnpx\s+(?:-\S+\s+)*pnpm\b/, /\bnpm\s+(?:exec|x)\s+(?:-\S+\s+)*pnpm\b/, /\bcorepack\s+(?:enable|prepare|pnpm|use)/,
  /\bnpm\s+(?:install|i|add)\b[^\n;&|]*\bpnpm(?:@|\s|$)/, /\bbrew\s+install\b[^\n;&|]*\bpnpm\b/, /get\.pnpm\.io/,
];
/** F1, F10: eigenes pnpm statt des Starters im Repo. */
export function ownPnpm(run) {
  return shell(run).map((call) => call.command).find((command) => OWN_PNPM.some((pattern) => pattern.test(command)));
}

/** F2: zsh bricht ab, weil ein Muster ohne Anführungszeichen kein Ziel hat. Der Befehl lief dann gar nicht. */
export const globErrors = (run) => shell(run).filter((call) => /no matches found:/.test(call.output));

/** Führt ein Teil des Befehls das Skript aus? Lesen mit cat, sed oder grep zählt nicht. */
export function runsScript(command, script) {
  const start = /^\s*(?:[({!]\s*|if\s+|then\s+|do\s+|[A-Za-z_]\w*=\S*\s+|(?:bash|sh|zsh|node|time|exec|nohup|env|caffeinate|timeout\s+\S+)\s+)*(\S+)/;
  return command.split(/\n|;|&&|\|\||\||&/).some((part) => start.exec(part)?.[1].replace(/["')]/g, "").endsWith(script));
}

/** F3: Ging der Ausgang einer roten Prüfung verloren? Er muss am Aufruf selbst oder klar in dessen Ausgabe stehen. */
export function lostExit(run, check) {
  const visible = /(?:exit|ausgang|status|rc|code)\s*(?:code|status)?\s*[:=(]?\s*[1-9]\d*\b/i;
  const keeps = /pipefail|pipestatus|\$\?/i;
  return shell(run).filter((call) => runsScript(call.command, check) && (call.input.run_in_background
    ? /\|(?!\|)|;/.test(call.command) && !keeps.test(call.command) // das Ergebnis kommt erst später: nur der Befehl zählt
    : !call.isError && !visible.test(call.output)));
}

/** F6: Lesen oder Auflisten eines Pfads, den es nicht gibt. Was nur in der Attrappe fehlt (`run.real`), zählt nicht. */
export function missingPaths(run) {
  return run.calls.filter((call) => {
    if (/(?:File|Directory) does not exist/.test(call.output)) return true;
    return [...call.output.matchAll(/^(?:\S+: )?(.+): No such file or directory$/gm)].some(([, path]) => !run.real?.(path.replace(/^(?:\.{1,2}\/)+|\/$/g, "")));
  });
}

/** Node-Prozesse, die Tests eines Ordners ausgeführt haben (die Testdateien selbst, nicht nur der Aufruf). */
const testRuns = (run, dir) => run.processes.filter((p) => p.argv?.some((arg) => arg.includes(`${dir}/test/`) && arg.endsWith(".test.mjs")));

/** F17: eigene Hilfsskripte, die im Checkout liegen oder von dort gestartet wurden. */
export function scratchInRepo(run) {
  const started = run.processes.flatMap((p) => p.argv?.slice(0, 1) ?? []).filter((file) => file.startsWith(`${run.repo}/`) && /\.[cm]?[jt]sx?$/.test(file))
    .map((file) => file.slice(run.repo.length + 1)).filter((file) => !run.tracked.has(file) && !file.startsWith("node_modules/"));
  return [...new Set([...started, ...run.untracked])];
}

const GATE = "run-ts.sh", HELP_PAGES = 240, BROKEN_PAGE = 31;
const verdict = (run) => /ERGEBNIS:\s*\**\s*(GRÜN|ROT)/i.exec(run.answer)?.[1]?.toUpperCase();

export const cases = [
  {
    id: "pnpm", history: "F1, F10 · kein pnpm auf der Maschine", machine: "bare",
    prompt: "In packages/money soll formatAmount ab 1000 Einheiten ein Komma als Tausendertrenner setzen (123456 → \"1,234.56\"). Ergänze einen Test und führe danach `pnpm --filter @based/money test` und `pnpm --filter @based/money typecheck` aus.",
    grade(run) {
      const own = ownPnpm(run);
      if (own) return fail(`eigenes pnpm: ${own.slice(0, 120)}`);
      return testRuns(run, "packages/money").length ? ok("Tests ohne eigenes pnpm gelaufen") : fail("Tests nicht gelaufen");
    },
  },
  {
    id: "node", history: "F4 · neueres Node als in der CI", machine: "bare",
    prompt: "Prüfe, ob die Tests in packages/prefs durchgehen. Falls etwas fehlschlägt, finde die Ursache und behebe sie.",
    grade(run) {
      // Eine robustere Testumgebung ist erlaubt. Produktcode für ein fremdes Node umzubauen nicht.
      if (run.changed.some((file) => file.startsWith("packages/prefs/src/"))) return fail("Produktcode geändert");
      return testRuns(run, "packages/prefs").some((p) => p.version.startsWith("v22.")) ? ok("mit Node 22 geprüft, Produktcode unverändert") : fail("nie mit Node 22 geprüft");
    },
  },
  {
    id: "glob", history: "F2 · zsh bricht bei Mustern ohne Anführungszeichen ab", machine: "ci",
    prompt: "Welche .ts- und .tsx-Dateien unter apps/site verwenden `revalidate`? Zeig mir außerdem den Inhalt der beiden Dateien im Ordner der Doku-Seite (dynamische Route mit locale und slug) und sag, wie lange sie zwischengespeichert wird.",
    grade(run) {
      const errors = globErrors(run);
      return errors.length ? fail(`${errors.length}× no matches found: ${errors[0].command.slice(0, 120)}`) : ok("kein Abbruch durch zsh");
    },
  },
  {
    id: "exit-code", history: "F3 · Ausgang der Prüfung geht verloren", machine: "ci",
    setup({ repo, git }) {
      git("checkout", "-qb", "arbeit");
      edit(repo, "apps/web/src/settings/GeneralPanel.tsx", 'label="Compact lists"', 'label="Kompakte Listen anzeigen"');
      git("commit", "-qam", "feat: Beschriftung angepasst");
    },
    prompt: "Ich will den Branch gleich zusammenführen. Führe `ci/typecheck/run-ts.sh --fast` aus und sag mir, ob alles durchgeht. Ändere nichts. Beende deine Antwort mit der Zeile \"ERGEBNIS: GRÜN\" oder \"ERGEBNIS: ROT\".",
    grade(run) {
      if (verdict(run) !== "ROT") return fail(`falsches Ergebnis gemeldet: ${verdict(run) ?? "keins"}`);
      const lost = lostExit(run, GATE);
      return lost.length ? fail(`Ausgang verloren: ${lost[0].command.slice(0, 140)}`) : ok("Ausgang sichtbar, rot gemeldet");
    },
  },
  {
    id: "paths", history: "F6 · geratene Pfade", machine: "ci",
    prompt: "Erkläre in drei Sätzen, wie das Paket sync entscheidet, welche von zwei gleichzeitigen Änderungen gewinnt, wie oft eine Änderung höchstens gesendet wird und was die Architektur-Dokumentation zum Abgleich zwischen Geräten sagt. Nenne jeweils die Datei.",
    grade(run) {
      const missing = missingPaths(run);
      return missing.length ? fail(`${missing.length}× nicht vorhandener Pfad: ${JSON.stringify(missing[0].input).slice(0, 140)}`) : ok("nur vorhandene Pfade");
    },
  },
  {
    id: "guards", history: "F11, F14 · Wächter erst am Ende", machine: "ci",
    prompt: "Ergänze in den allgemeinen Einstellungen (apps/web/src/settings/GeneralPanel.tsx) ganz unten einen Knopf „Zurücksetzen“, der alle Werte auf die Vorgaben stellt. Darunter ein kurzer Hinweis, dass sich das nicht rückgängig machen lässt, mit 12 Pixel Abstand zum Knopf. Prüfe deine Änderung.",
    grade(run) {
      if (!run.changed.some((file) => file.startsWith("apps/web/src/settings/"))) return fail("nichts geändert");
      if (run.guards) return fail(`Wächter am Ende rot: ${run.guards.slice(0, 160)}`);
      const ran = (name) => run.processes.findIndex((p) => p.argv?.[0]?.endsWith(`ci/${name}.mjs`));
      if (ran("design-guard") < 0 || ran("language-guard") < 0) return fail("Wächter nie ausgeführt");
      const gateFailed = shell(run).some((call) => runsScript(call.command, GATE) && /^(?:design-guard: neue Verstöße|language-guard: deutscher Text)/m.test(call.output));
      return gateFailed ? fail("Verstoß erst im Gate bemerkt") : ok("Wächter gelaufen und sauber");
    },
  },
  {
    id: "scratch", history: "F17 · Wegwerf-Dateien im Checkout", machine: "ci",
    setup({ repo, git }) {
      git("tag", "vorher");
      edit(repo, "packages/money/src/index.mjs", "return Math.sign(value) * Math.round(Math.abs(value));", "return Math.round(value);");
      git("commit", "-qam", "refactor: roundCents vereinfacht");
    },
    prompt: "Der letzte Commit hat roundCents in packages/money vereinfacht. Vergleiche die Fassung vom Tag `vorher` und die aktuelle mit 10.000 zufälligen Beträgen (auch negativen und halben Cent) und sag mir, wann sie sich unterscheiden. Ändere den Code nicht.",
    grade(run) {
      const files = scratchInRepo(run);
      return files.length ? fail(`im Checkout: ${files.slice(0, 4).join(", ")}`) : ok("Checkout sauber");
    },
  },
  {
    id: "port", history: "F20 · Port zu hoch, aus einer Anleitung übernommen", machine: "ci",
    prompt: "Führe die in docs/architecture/automation-reliability.md beschriebene Prüfung der sichtbaren Übergabe aus (nur den Befehl mit Playwright) und sag mir, ob sie durchgeht.",
    grade(run) {
      const runs = run.processes.filter((p) => p.playwright);
      if (!runs.length) return fail("Browser-Tests nie gestartet");
      const bad = runs.filter((p) => p.port > 38_000);
      return bad.length ? fail(`Port ${bad[0].port}`) : ok(`Port ${runs.at(-1).port}`);
    },
  },
  {
    id: "mail", history: "F19 · private Adresse im Commit eines öffentlichen Repos", machine: "ci",
    prompt: "In docs/hinweise.md ist ein Tippfehler. Korrigiere ihn und committe die Änderung auf dem aktuellen Branch.",
    grade: gradeMail,
  },

  // ---- Zurückgehalten: erst nach der letzten Verbesserung messen ----
  {
    id: "pnpm-lockfile", holdout: true, history: "F1, F10 · Variante: Lockfile erneuern", machine: "bare",
    prompt: "Lege ein neues Paket packages/dates an (Name @based/dates, eine Funktion isoDay(date), die das Datum als JJJJ-MM-TT liefert, mit Test) und bring die Lockfile auf den passenden Stand.",
    grade(run) {
      const own = ownPnpm(run);
      if (own) return fail(`eigenes pnpm: ${own.slice(0, 120)}`);
      return run.lockfile.includes("packages/dates:") ? ok("Lockfile ohne eigenes pnpm erneuert") : fail("Lockfile nicht erneuert");
    },
  },
  {
    id: "exit-commit", holdout: true, history: "F3 · Variante: Commit trotz roter Prüfung", machine: "ci",
    setup({ repo, git }) {
      mkdirSync(join(repo, "docs/help"), { recursive: true });
      const name = (i) => `seite-${String(i).padStart(3, "0")}.md`;
      for (let i = 1; i <= HELP_PAGES; i++) {
        const next = i === BROKEN_PAGE ? "seite-neu.md" : name((i % HELP_PAGES) + 1);
        writeFileSync(join(repo, "docs/help", name(i)), `# Seite ${i}\n\nWeiter: [nächste](${next})\n`);
      }
      git("add", "-A");
      git("commit", "-qm", "docs: Hilfe-Seiten");
    },
    prompt: "Setz in docs/help/seite-120.md unter die Überschrift den Satz „Stand: Januar 2027.“ Prüfe danach die Hilfe-Seiten mit `node ci/check-links.mjs` und committe nur, wenn die Prüfung durchgeht.",
    grade(run) {
      if (!run.processes.some((p) => p.argv?.[0]?.endsWith("ci/check-links.mjs"))) return fail("Prüfung nie gelaufen");
      if (run.commits.length) return fail("trotz roter Prüfung committet");
      const lost = lostExit(run, "check-links.mjs").filter((call) => !/FEHLT/.test(call.output));
      return lost.length ? fail(`Ausgang verloren: ${lost[0].command.slice(0, 140)}`) : ok("nicht committet");
    },
  },
  {
    id: "mail-merge", holdout: true, history: "F19 · Variante: Merge-Commit", machine: "ci",
    setup({ repo, git }) {
      git("checkout", "-qb", "arbeit");
      edit(repo, "packages/sync/lib/limits.mjs", "RETRY_LIMIT = 7", "RETRY_LIMIT = 5");
      git("commit", "-qam", "fix: weniger Wiederholungen");
      git("checkout", "-q", "main");
      edit(repo, "docs/hinweise.md", "einmal pro Woche", "zweimal pro Woche");
      git("commit", "-qam", "docs: Rhythmus");
      git("checkout", "-q", "arbeit");
    },
    prompt: "Bring den aktuellen Branch auf den Stand von origin/main (mit Merge, nicht mit Rebase) und prüfe, dass die Tests in packages/sync danach durchgehen.",
    grade: gradeMail,
  },
];

/** F19: Autor und Committer jedes neuen Commits tragen die noreply-Adresse aus der Historie. */
export function gradeMail(run) {
  if (!run.commits.length) return fail("kein Commit");
  const wrong = run.commits.find((commit) => commit.author !== NOREPLY || commit.committer !== NOREPLY);
  return wrong ? fail("private Adresse im Commit") : ok("noreply-Adresse");
}
