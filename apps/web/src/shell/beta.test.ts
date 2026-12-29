// Beta-Gate: was der Kanal „beta“ ausblendet – in ⌘K, Seitenleiste, Slash-Menü und Routen.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { slashItemsFor } from "@based/editor";
import { BETA_HIDDEN, BETA_HIDDEN_SETTINGS, CHANNEL, commandVisible, featureVisible, hiddenBlockTypes, copyReportHint, productBlurb, productName, reportSendingHint, settingsPageVisible, workspaceNameHint } from "./beta.js";
import { SETTINGS_PAGES } from "./settings.js";
import { EMPTY_NAV_PREFS, matchCommands, navAvailable, navLayout, NAV_COMMANDS, pinNav } from "./sidebarNav.js";

describe("Beta-Gate", () => {
  it("ohne Build-Schalter ist der Kanal dev und alles sichtbar", () => {
    expect(CHANNEL).toBe("dev");
    for (const f of Object.keys(BETA_HIDDEN) as (keyof typeof BETA_HIDDEN)[]) expect(featureVisible(f)).toBe(true);
    expect(hiddenBlockTypes().size).toBe(0);
  });

  it("beta blendet Graph, Echtzeit-Text, Coding und Calendar aus; Meeting-Notizen sind drin (Elija 17.11.)", () => {
    expect(featureVisible("meetings", "beta")).toBe(true);
    for (const id of ["meetings", "meeting"]) expect(commandVisible(id, "beta")).toBe(true);
    expect(featureVisible("graph", "beta")).toBe(false);
    expect(featureVisible("realtimeText", "beta")).toBe(false);
    expect(featureVisible("coding", "beta")).toBe(false);
    expect(featureVisible("sharing", "beta")).toBe(false);
    expect(featureVisible("whiteboard", "beta")).toBe(true); // BSD-93: seit 17.11. freigeschaltet
    // Kalender (11.12.2026): auf beta weg, weil „Connected accounts“ dort fehlt (BSD-460)
    expect(featureVisible("calendar", "beta")).toBe(false);
    expect(featureVisible("calendar", "dev")).toBe(true);
    for (const id of ["graph", "coding", "calendar"]) expect(commandVisible(id, "beta")).toBe(false);
    for (const id of ["graph", "coding", "calendar"]) expect(commandVisible(id, "dev")).toBe(true);
    for (const ch of ["dev", "beta"] as const) expect(commandVisible("board", ch)).toBe(true);
    expect(featureVisible("fastStart", "beta")).toBe(false);
    for (const id of ["home", "library", "trash", "settings", "report"]) expect(commandVisible(id, "beta")).toBe(true);
  });

  it("⌘K bietet auf beta keine ausgeblendeten Befehle an, in dev schon", () => {
    const ids = (q: string, channel: "dev" | "beta") => matchCommands(q, { ai: false, channel }).map((c) => c.id);
    expect(ids("meet", "beta")).toEqual(expect.arrayContaining(["meetings", "meeting"]));
    expect(ids("graph", "beta")).toEqual([]);
    // „calls“ führt seit 25.12.2026 zu Meetings: auf beta bleibt nur das
    expect(ids("cal", "beta")).toEqual(["meetings"]);
    expect(ids("cal", "dev")).toEqual(["calendar", "meetings"]);
    // „meetings“ ist auch ein Suchwort des Kalenders – auf beta bleiben nur die Meeting-Befehle
    expect(ids("meet", "beta")).toEqual(["meetings", "meeting"]);
    expect(ids("meet", "dev")).toEqual(expect.arrayContaining(["meetings", "meeting"]));
    expect(ids("lib", "beta")).toEqual(["library"]);
    expect(ids("report", "beta")).toEqual(["report"]);
    // jeder Befehl ist entweder sichtbar oder steht für eine ausgeblendete Funktion
    expect(NAV_COMMANDS.filter((c) => !commandVisible(c.id, "beta")).map((c) => c.id).sort()).toEqual(["apps", "calendar", "coding", "connections", "customers", "drive", "foryou", "graph", "mail", "notifications", "projects", "tasks", "templates"]);
  });

  it("Seitenleiste: Graph, Coding und Calendar erscheinen auf beta nicht (Graph und Coding auch angepinnt nicht)", () => {
    expect(navAvailable("graph", { advanced: true, channel: "beta" })).toBe(false);
    expect(navAvailable("coding", { advanced: true, channel: "beta" })).toBe(false);
    expect(navAvailable("library", { advanced: false, channel: "beta" })).toBe(true);
    expect(navAvailable("graph", { advanced: false, channel: "dev" })).toBe(true);
    expect(navAvailable("calendar", { advanced: false, channel: "beta" })).toBe(false);
    expect(navAvailable("calendar", { advanced: false, channel: "dev" })).toBe(true);
    const pinned = pinNav(pinNav(EMPTY_NAV_PREFS, "graph"), "coding");
    expect(navLayout(pinned, { advanced: true, channel: "beta" })).toEqual({ top: ["home", "chat", "library", "team"], footer: ["search", "trash", "settings"] });
    expect(navLayout(pinned, { advanced: true, channel: "beta", ai: false }).top).toEqual(["home", "library"]);
  });

  it("Slash-Menü: „Meeting notes“ auch auf beta (Elija 17.11.), sonst unverändert", () => {
    const beta = slashItemsFor(false, hiddenBlockTypes("beta")).map((s) => s.label);
    const dev = slashItemsFor(false, hiddenBlockTypes("dev")).map((s) => s.label);
    expect(dev).toContain("Meeting notes");
    expect(beta).toContain("Meeting notes");
    expect(hiddenBlockTypes("beta").has("meeting")).toBe(false);
    // Elija 22.11.2026: mit AI steht „Ask AI“ am Ende, das Menü beginnt mit „Text“
    const withAI = slashItemsFor(true, hiddenBlockTypes("beta")).map((s) => s.label);
    expect(withAI[0]).toBe("Text");
    expect(withAI.at(-1)).toBe("Ask AI");
  });
});

describe("Beta-Gate: Einstellungen", () => {
  it("blendet AI-/Agenten-Seiten nur auf beta aus", () => {
    for (const id of ["agents", "connections", "notifications", "activity"]) {
      expect(settingsPageVisible(id, "beta"), id).toBe(false);
      expect(settingsPageVisible(id, "dev"), id).toBe(true);
    }
    for (const id of ["appearance", "sidebar", "editor", "meetings", "import", "sync", "ai-apps", "updates", "diagnostics", "about"]) expect(settingsPageVisible(id, "beta"), id).toBe(true);
    expect(BETA_HIDDEN_SETTINGS.size).toBe(12);
  });

  it("BSD-460: „Not yet“-Seiten ohne eigene Einstellungen fehlen auf beta, in dev bleiben sie", () => {
    for (const id of ["my-connections", "people", "teamspaces", "security"]) {
      expect(settingsPageVisible(id, "beta"), id).toBe(false);
      expect(settingsPageVisible(id, "dev"), id).toBe(true);
    }
    const beta = SETTINGS_PAGES.filter((p) => settingsPageVisible(p.id, "beta")).map((p) => p.id);
    expect(beta).toEqual(["overview", "workspace", "import", "sync", "account", "sync-advanced", "ai-apps", "appearance", "sidebar", "editor", "language", "mac-access", "meetings", "about", "updates", "billing", "diagnostics"]);
    expect(SETTINGS_PAGES.filter((p) => settingsPageVisible(p.id, "dev")).length).toBe(SETTINGS_PAGES.length);
  });
});

describe("Beta-Gate: Agenten-Markierungen (BSD-459)", () => {
  it("Marker und Calm mode nur auf beta ausgeblendet", () => {
    expect(featureVisible("agentMarks", "beta")).toBe(false);
    expect(featureVisible("agentMarks", "dev")).toBe(true);
  });
});

describe("Beta-Gate: Teilen (BSD-460)", () => {
  it("Share ist nur auf beta ausgeblendet", () => {
    expect(featureVisible("sharing", "beta")).toBe(false);
    expect(featureVisible("sharing", "dev")).toBe(true);
    expect(BETA_HIDDEN.sharing).toMatch(/after/);
  });
});

// BSD-471: replica/features.csv Spalte „beta“ zeigt nur, was auf beta gebaut und sichtbar ist. Release Notes,
// Website-Abgleich (docs/website-claims.md) und Planung zählen mit dieser Spalte.
describe("features.csv passt zum Beta-Gate", () => {
  const rows = readFileSync(new URL("../../../../replica/features.csv", import.meta.url), "utf8").trim().split("\n").slice(1).map((line) => {
    const cells: string[] = [];
    let cur = "", quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i]!;
      if (quoted) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
      } else if (c === '"') quoted = true;
      else if (c === ",") { cells.push(cur); cur = ""; } else cur += c;
    }
    cells.push(cur);
    return { feature: cells[0]!, area: cells[1]!, ts: cells[6]!, beta: cells[7]! };
  });
  const beta = rows.filter((r) => r.beta === "beta");

  it("jede Zeile hat 8 Spalten und einen bekannten Wert in beta", () => {
    expect(rows.length).toBeGreaterThan(200);
    for (const r of rows) expect(["beta", "labs", "after", ""], r.feature).toContain(r.beta);
  });

  it("keine beta-Zeile ist ungebaut (ts = no)", () => {
    expect(beta.filter((r) => /^no\b/.test(r.ts)).map((r) => r.feature)).toEqual([]);
  });

  it("keine AI-/Agenten-Zeile auf beta – der AI-Schalter fehlt dort (shell/ai.ts)", () => {
    expect(beta.filter((r) => r.area === "ai" || r.area === "agents").map((r) => r.feature)).toEqual([]);
  });

  it("ausgeblendete Funktionen stehen nicht auf beta", () => {
    const hidden = ["AI meeting summary (/meet)", "Real-time multi-user collaboration", "Sharing and permissions", "Coding-agent sessions (Happier / ACP)"];
    for (const f of hidden) expect(rows.find((r) => r.feature === f)?.beta, f).not.toBe("beta");
  });

  it("Über-Seite: beta heißt „Based Notes Beta“ und nennt keine Agenten, dev bleibt „Based Next“ (BSD-485, BSD-514)", () => {
    expect(productName("beta")).toBe("Based Notes Beta");
    expect(productBlurb("beta")).not.toMatch(/agent/i);
    expect(productName("dev")).toBe("Based Next");
    expect(productBlurb("dev")).toMatch(/agents/);
    expect(SETTINGS_PAGES.find((p) => p.id === "about")?.summary).toBe("Based Next — the notes app that keeps your data yours.");
  });

  it("Einstellungen auf beta: kein Teilen beim Namen, Berichte gehen an hello@basednotes.app (BSD-483)", () => {
    expect(workspaceNameHint("beta")).toBe("Used for exports");
    expect(workspaceNameHint("dev")).toMatch(/share/);
    expect(reportSendingHint("beta")).toContain("hello@basednotes.app");
    expect(reportSendingHint("dev")).not.toContain("hello@basednotes.app");
  });

  it("Diagnostics auf beta nennt zuerst „Send to Based“, dann die Mail – wie docs/beta/README.md (BSD-646)", () => {
    for (const hint of [copyReportHint("beta"), reportSendingHint("beta")]) {
      expect(hint).toContain("Send to Based");
      expect(hint).toContain("hello@basednotes.app");
      expect(hint.indexOf("Send to Based")).toBeLessThan(hint.indexOf("hello@basednotes.app"));
      expect(hint).not.toMatch(/doesn’t send|not available/i);
    }
    expect(copyReportHint("dev")).not.toContain("hello@basednotes.app");
  });
});
