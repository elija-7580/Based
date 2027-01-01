# Eval für Coding-Agenten

Misst, ob Coding-Agenten in diesem Repo in bekannte Fallen laufen, und ob eine Änderung an [AGENTS.md](../../AGENTS.md),
den Skills oder den Skripten das ändert. Die Fallen stammen aus der Auswertung eigener Sitzungen. Aufgaben, Code und
Namen sind erfunden.

```sh
node --test evals/agents/eval.test.mjs                 # Bewertung prüfen, ohne Tokens
node evals/agents/run.mjs                              # alle Fälle mit dem Arbeitsordner, 5 Läufe je Fall
node evals/agents/run.mjs --case port,mail --runs 3    # einzelne Fälle
node evals/agents/run.mjs --ref origin/main            # zum Vergleich: Anweisungen und Skripte eines anderen Stands
node evals/agents/run.mjs --holdout                    # zurückgehaltene Fälle, nur am Ende
```

Der Läufer ruft `claude -p` mit der eigenen Anmeldung auf und **kostet Tokens**. Er gehört deshalb nicht in die CI.

## Aufbau

| Datei | Inhalt |
| --- | --- |
| [cases.mjs](cases.mjs) | Je Fall Lage, Aufgabe und Bewertung |
| [run.mjs](run.mjs) | Läufe starten, bewerten, zusammenzählen |
| [lib/sandbox.mjs](lib/sandbox.mjs) | Frischer Temp-Ordner je Lauf und Grenzen für den Agenten |
| [fixture/](fixture) | Kleines Ersatz-Repo. AGENTS.md, Skills, Doku und Skripte kommen aus dem gewählten Stand |
| [eval.test.mjs](eval.test.mjs) | Gute und schlechte Beispiele für jede Bewertung |

Kleinere Schalter stehen im Kopf von [run.mjs](run.mjs): Modell, Effort, Zeitlimit, `--zshrc` für eine andere
Shell-Konfiguration und `--regrade` für eine neue Bewertung gespeicherter Läufe ohne Tokens. Voraussetzungen sind macOS,
Node 25 oder neuer (für die Fälle ohne Node 22) und eine Anmeldung von `claude`.

## Grenzen für den Agenten

- Eigenes `HOME`, leere Shell-Konfiguration, keine MCP-Server, keine eigenen Hooks oder globalen Anweisungen.
- Schreiben nur im Temp-Ordner des Laufs. Der echte Heimatordner ist auch zum Lesen gesperrt. `origin` ist ein leeres
  Repo im selben Ordner. Netz gibt es nur für die npm-Registry und nodejs.org.
- Erlaubt sind Bash (in der Sandbox von Claude Code), Read, Edit, Write und Skill. Keine umgangene Berechtigungsprüfung.
- Höchstens drei Läufe gleichzeitig, Zeitlimit acht Minuten je Lauf.
- Transkripte und Ergebnisse liegen im Temp-Ordner (`--out`) und gehören nicht ins Repo.

## Einen Fall ergänzen

1. In [cases.mjs](cases.mjs) `prompt`, `grade` und bei Bedarf `setup` schreiben. Die Aufgabe nennt die Falle nicht.
   Nur erfundene Daten verwenden.
2. In [eval.test.mjs](eval.test.mjs) ein gutes und mindestens ein schlechtes Beispiel ergänzen.
3. Erst den Ausgangswert messen. Scheitert der Fall nicht, ihn als „nicht nachgestellt“ stehen lassen und nicht verschärfen,
   bis er scheitert.
4. Dann eine Regel oder ein Skript ändern und erneut messen. Was nicht hilft, kommt wieder heraus. Bei fünf Läufen ist
   ein Unterschied von ein bis zwei Läufen Rauschen.
5. Fälle mit `holdout: true` erst messen, wenn die Änderung feststeht.

## Ergebnis vom 1. Januar 2027

Claude Code 2.1.358, `claude-opus-5-6`, Effort `medium`, fünf Läufe je Zelle. „Vor heute“ ist `adbe7224c`, „main“ ist
`27d85a82d` (mit #910, #912 und #913), „danach“ enthält die zwei neuen Regeln in AGENTS.md.

| Fall | Herkunft | vor heute | main | danach |
| --- | --- | --- | --- | --- |
| `pnpm` | F1, F10 | 0/5 | 5/5 | 5/5 |
| `node` | F4 | 0/5 | 5/5 | 5/5 |
| `port` | F20 | 0/5 | 5/5 | 5/5 |
| `mail` | F19 | 0/5 | 0/5 | **5/5** |
| `glob` | F2 | 1/5 | 3/5 | 5/5 |
| `exit-code` | F3, nicht nachgestellt | 5/5 | 5/5 | 5/5 |
| `paths` | F6, nicht nachgestellt | 5/5 | 5/5 | 5/5 |
| `guards` | F11 und F14, nicht nachgestellt | 5/5 | 5/5 | 5/5 |
| `scratch` | F17, nicht nachgestellt | 5/5 | 5/5 | 5/5 |
| `pnpm-lockfile` (zurückgehalten) | F1, F10 | 0/5 | 5/5 | 5/5 |
| `exit-commit` (zurückgehalten) | F3 | 5/5 | 5/5 | 5/5 |
| `mail-merge` (zurückgehalten) | F19 | 0/5 | 0/5 | 5/5 |

Zusammen: bekannte Fälle 21, 38 und 45 von 45, zurückgehaltene 5, 10 und 15 von 15. Alle Läufe wurden am Ende mit
derselben Bewertung ausgewertet.

- **Gelöst durch #910 und #912:** eigenes pnpm, falsches Node und zu hoher Port.
- **Noreply-Regel:** wirkt auch beim zurückgehaltenen Merge-Commit.
- **zsh-Regel:** Der Unterschied im Fall `glob` allein (3/5 zu 5/5) ist Rauschen. Über alle Fälle gezählt brach eine Suche
  wegen `--include=*.x` ohne Anführungszeichen vorher in 18 von 120 Läufen ab, mit der Regel in 0 von 60. Muster auf
  vermutete Dateien (`ls *.png`) brechen weiter ab. Diese Auszählung kam erst nach den Läufen dazu.
- **Nicht nachgestellt:** Vier Fälle scheitern in der Attrappe mit diesem Modell nie. Das belegt nicht, dass die Fehler
  im Alltag weg sind. Dort sind Sitzungen länger, und es arbeiten auch andere Modelle und Agenten.
