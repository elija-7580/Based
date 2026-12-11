// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { dependencyPath } from "./links.js";

describe("Abhängigkeiten in der Zeitleiste", () => {
  it("führt von der Unterkante des Balkens direkt zum Anfang der wartenden Aufgabe", () => {
    expect(dependencyPath(200, 70, 300, 106, 24, 36)).toBe("M192 82V106H300");
  });
  it("geht nach oben, wenn die wartende Aufgabe darüber steht", () => {
    expect(dependencyPath(200, 106, 300, 70, 24, 36)).toBe("M192 94V70H300");
  });
  it("läuft zwischen den Zeilen zurück, wenn die wartende Aufgabe zu früh beginnt", () => {
    expect(dependencyPath(200, 70, 150, 106, 24, 36)).toBe("M192 82V88H140V106H150");
  });
});
