// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Eine Datei, die Stück für Stück aus der Hülle kommt. Die erste Frage kommt ohne Inhalt: Passt sie überhaupt? */
export class FilePieces {
  private now: { id: string; name: string; type: string; size: number; parts: Uint8Array<ArrayBuffer>[]; at: number } | undefined;
  constructor(private readonly most: number, private readonly tooLarge: (name: string) => string) {}

  drop(): void { this.now = undefined; }

  /** Die ganze Datei mit dem letzten Stück; davor nichts, oder was dagegen spricht. */
  take(id: string, name: string, type: string, size: number, at: number, data: string): File | { say?: string } {
    if (!data && at === 0) {
      this.now = undefined;
      if (size <= 0) return { say: `“${name}” is empty.` };
      if (size > this.most) return { say: this.tooLarge(name) };
      this.now = { id, name, type, size, parts: [], at: 0 };
      return {};
    }
    const { now } = this;
    if (!now || now.id !== id || now.at !== at) return { say: `“${name}” couldn’t be added. Try again.` };
    const part = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    now.parts.push(part);
    now.at += part.length;
    if (now.at < now.size) return {};
    this.now = undefined;
    return new File(now.parts, now.name, { type: now.type });
  }
}

/** Bytes für die Hülle, die sie als Datei öffnet. */
export function base64(blob: Blob): Promise<string> {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => fail(reader.error ?? new Error("The file could not be read."));
    reader.readAsDataURL(blob);
  });
}
