// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { ActivePane, AreaColumn, AreaFamily, AreaName, AreaPlace, AreaSidebar, areaSlot, useAreaHead } from "./areaSidebar.js";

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

test("der offene Ort gilt nur aus der aktiven Hälfte und geht mit seinem Bereich", () => {
  const heads: (string | undefined)[] = [];
  function Head() { heads.push(useAreaHead()); return null; }
  const shell = (area: string, place?: string, other?: string) => <>
    {area ? <AreaName name={area} /> : null}
    <AreaColumn />
    {place ? <AreaPlace name={place} /> : null}
    <ActivePane.Provider value={false}>{other ? <AreaPlace name={other} /> : null}</ActivePane.Provider>
    <Head />
  </>;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(shell("Mail", "Inbox", "Task list")));
    expect([areaSlot.name(), areaSlot.place(), heads.at(-1)]).toEqual(["Mail", "Inbox", "Mail"]);
    flushSync(() => root.render(shell("Mail", "Archive")));
    expect(areaSlot.place()).toBe("Archive");
    // Wechselt die aktive Hälfte, gilt deren Ort; zurück gilt wieder der erste
    const halves = (left: boolean) => <>
      <AreaName name={left ? "Mail" : "Tasks"} /><AreaColumn />
      <ActivePane.Provider value={left}><AreaPlace name="Archive" /></ActivePane.Provider>
      <ActivePane.Provider value={!left}><AreaPlace name="Task list" /></ActivePane.Provider>
    </>;
    for (const [left, place] of [[true, "Archive"], [false, "Task list"], [true, "Archive"]] as const) {
      flushSync(() => root.render(halves(left)));
      expect(areaSlot.place()).toBe(place);
    }
    flushSync(() => root.render(shell("Home")));
    expect([areaSlot.name(), areaSlot.place()]).toEqual(["Home", ""]);
    flushSync(() => root.render(shell("")));
    expect(heads.at(-1)).toBeUndefined();
  } finally { root.unmount(); host.remove(); }
});
