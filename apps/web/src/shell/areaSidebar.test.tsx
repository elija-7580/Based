// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { AreaColumn, AreaFamily, AreaSidebar } from "./areaSidebar.js";

const column = () => document.querySelector<HTMLElement>(".area-column")!;

test("die Spalte ist da oder weg, bevor der neue Bereich zum ersten Mal misst", () => {
  const seen: string[] = [];
  /** Wie Eingabefeld, Kalender und Library: ihr Layout-Effekt fragt eine Größe ab, der Browser rechnet also schon. */
  function Measures({ name }: { name: string }) {
    useLayoutEffect(() => { seen.push(`${name}: ${column().hidden ? "ohne" : "mit"}`); }, [name]);
    return null;
  }
  const shell = (area: string) => <>
    {area === "library" ? <AreaFamily label="Library"><p>People</p></AreaFamily> : null}
    <AreaColumn />
    <main><Measures key={area} name={area} />{area === "mail" || area === "drive" ? <AreaSidebar key={area} label={area}><p>{area} folders</p></AreaSidebar> : null}</main>
  </>;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    for (const area of ["home", "mail", "home", "library", "mail", "drive", "home"]) {
      flushSync(() => root.render(shell(area)));
      expect(column().hidden, area).toBe(area === "home");
    }
    expect(seen).toEqual(["home: ohne", "mail: mit", "home: ohne", "library: mit", "mail: mit", "drive: mit", "home: ohne"]);
    flushSync(() => root.render(shell("mail")));
    expect(column().textContent).toBe("mail folders");
  } finally { root.unmount(); host.remove(); }
});
