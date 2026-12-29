// BSD-486: ausgeblendete Ansichten führen auf Home.
import { describe, expect, it } from "vitest";
import { hiddenRoute } from "./hiddenRoute.js";

const beta = (id: string) => !["meetings", "meeting", "graph", "coding", "calendar"].includes(id);
const all = () => true;

describe("hiddenRoute (BSD-486)", () => {
  it("Beta-Build: #meetings, #graph, #coding, #calendar sind ausgeblendet; Library, Seiten, Einstellungen nicht", () => {
    for (const name of ["meetings", "graph", "coding", "calendar"] as const) expect(hiddenRoute({ name }, false, beta)).toBe(true);
    expect(hiddenRoute({ name: "library" }, false, beta)).toBe(false);
    expect(hiddenRoute({ name: "page", id: "p" }, false, beta)).toBe(false);
    expect(hiddenRoute({ name: "settings" }, false, beta)).toBe(false);
    expect(hiddenRoute({ name: "home" }, false, beta)).toBe(false);
  });
  it("ohne AI: #chat, #team, Agenten und Projekte; mit AI sichtbar; #calendar und #tasks hängen nicht an AI", () => {
    expect(hiddenRoute({ name: "tasks" }, false, all)).toBe(false);
    for (const r of [{ name: "chat" }, { name: "team" }, { name: "agent", id: "a" }, { name: "project", id: "p" }] as const) {
      expect(hiddenRoute(r, false, all)).toBe(true);
      expect(hiddenRoute(r, true, all)).toBe(false);
    }
    expect(hiddenRoute({ name: "graph" }, false, all)).toBe(false);
    expect(hiddenRoute({ name: "calendar" }, false, all)).toBe(false);
    expect(hiddenRoute({ name: "calendar" }, true, beta)).toBe(true);
    // Eingang (11.12.): For you ist der normale Eingang, nur Vorschläge brauchen AI; auf beta beide ausgeblendet
    const noInbox = (id: string) => !["foryou", "notifications"].includes(id);
    expect(hiddenRoute({ name: "notifications" }, false, all)).toBe(false);
    expect(hiddenRoute({ name: "foryou" }, false, all)).toBe(false);
    expect(hiddenRoute({ name: "foryou", at: "today" }, false, all)).toBe(true);
    expect(hiddenRoute({ name: "foryou" }, true, all)).toBe(false);
    for (const name of ["foryou", "notifications"] as const) expect(hiddenRoute({ name }, true, noInbox)).toBe(true);
  });
});
