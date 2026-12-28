// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was beim Einfügen gemeint ist (Prüfung 26.12.2026, C01-2). Excel, Word und Numbers legen neben den Text ein Bild davon;
// gemeint ist dann der Text. Eine kopierte Datei bringt als Text nur ihren Namen oder Pfad mit
// (mehrere: je Zeile einen), ein Bildschirmfoto gar keinen. Ein Satz, der den Namen nur nennt, ist Text (Astra, E1-006).
const namesFile = (line: string, files: readonly File[]) => files.some((f) => line === f.name || (/^(?:\/|~\/|file:\/\/|[A-Za-z]:\\|\\\\)/.test(line) && /[\\/]/.test(line.charAt(line.length - f.name.length - 1)) && line.endsWith(f.name)));

export function pastedFile(data: Pick<DataTransfer, "files" | "getData">): File | undefined {
  const file = data.files[0];
  if (!file) return undefined;
  const text = data.getData("text/plain").trim();
  return !text || !file.type.startsWith("image/") || text.split(/\r?\n/).every((line) => namesFile(line.trim(), [...data.files])) ? file : undefined;
}
