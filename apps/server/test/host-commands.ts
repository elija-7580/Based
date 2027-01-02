// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// `AgentHosts.dispose()` beendet die Abfrage, nicht das Kommando, das gerade läuft. Wer danach dessen Ordner löscht,
// wartet hier auf das Ende der Prozesse. Dafür läuft `host-command.js` im Test über `trackCommands` (vi.mock).
type HostCommand = typeof import("../src/host-command.js");

const open = new Set<Promise<unknown>>();

function tracked<A extends unknown[], R>(run: (...args: A) => Promise<R>) {
  return (...args: A): Promise<R> => {
    const call = run(...args);
    open.add(call);
    const done = () => { open.delete(call); };
    call.then(done, done);
    return call;
  };
}

export async function trackCommands(original: () => Promise<unknown>): Promise<HostCommand> {
  const real = await original() as HostCommand;
  return { ...real, findCommand: tracked(real.findCommand), runCommand: tracked(real.runCommand) };
}

/** Bis kein Kommando mehr läuft. Auf eines kann in derselben Abfrage noch das nächste folgen: danach erneut nachsehen. */
export async function commandsDone(): Promise<void> {
  while (open.size > 0) {
    await Promise.allSettled(open);
    await new Promise((resolve) => setImmediate(resolve));
  }
}
