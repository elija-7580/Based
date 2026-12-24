// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { hasStillView } from "./ArtifactThumb.js";

describe("Standbild eines Ergebnisses", () => {
  it("gibt es nur, wenn ohne Skript etwas zu sehen ist", () => {
    expect(hasStillView("<h1>Garden budget for the spring season</h1>")).toBe(true);
    expect(hasStillView("<table><tr><td>1</td></tr></table>")).toBe(true);
    expect(hasStillView("<title>A long enough title for this page</title><div id=app></div><script>document.body.innerHTML = '<table></table>'</script>")).toBe(false);
    expect(hasStillView("<style>body { background: white; color: black }</style>")).toBe(false);
  });
});
