// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { pullLine } from "@based/brain";
import { chosenRepositories, githubItem } from "./githubSource.js";
import { parseLabels } from "../tasks/TaskGithub.js";
import type { GithubConnection, GithubStatus } from "../brain/github.js";

const extra = { actions: [] };
const connection = (x: Partial<GithubConnection> = {}): GithubConnection => ({ source: "connection", token: true, webhook: false, login: "octo", repositories: [{ repo: "studio/site", projectID: "p1", write: true, tasks: true }], ...x });
const status = (x: Partial<GithubStatus["repositories"][number]> = {}): GithubStatus => ({ enabled: true, repositories: [{ repo: "studio/site", count: 3, ...x }] });

describe("Verbindungen: GitHub", () => {
  it("zeigt nichts, solange weder ein Token am Server noch Umgebungsvariablen gesetzt sind", () => {
    expect(githubItem(connection({ source: "none", token: false, repositories: [] }), undefined, extra)).toBeUndefined();
  });

  it("nennt Konto, Repository, Zahl der Issues und wie oft geprüft wird", () => {
    expect(githubItem(connection(), status(), extra)).toMatchObject({ id: "github:issues", group: "tools", name: "GitHub", detail: "@octo · studio/site", state: "connected", stateText: "3 issues in Tasks · checks every 15 min" });
    expect(githubItem(connection({ webhook: true }), status({ count: 1 }), extra)!.stateText).toBe("1 issue in Tasks · webhook or check every 15 min");
    const two = connection({ repositories: [{ repo: "a/b", projectID: "p1", write: false, tasks: true }, { repo: "a/c", projectID: "p2", write: false, tasks: true }] });
    expect(githubItem(two, undefined, extra)!.detail).toBe("@octo · 2 repositories");
  });

  it("meldet ein abgelehntes Token und Fehler eines Repositories an der Zeile", () => {
    expect(githubItem(connection({ error: "GitHub rejected the token." }), status(), extra)).toMatchObject({ state: "reconnect", stateText: "GitHub rejected the token." });
    expect(githubItem(connection(), status({ error: "Repository not found." }), extra)).toMatchObject({ state: "reconnect", stateText: "Repository not found." });
    expect(githubItem(connection(), status({ detailError: "More updates are waiting." }), extra)!.state).toBe("connected");
    expect(githubItem(connection({ token: false }), undefined, extra)!.stateText).toBe("Enter an access token.");
  });

  it("unterscheidet die Einrichtung über Umgebungsvariablen und eine Verbindung ohne Repository", () => {
    expect(githubItem(connection({ source: "environment", login: undefined }), status(), extra)!.detail).toBe("Set up on the server · studio/site");
    expect(githubItem(connection({ repositories: [] }), undefined, extra)).toMatchObject({ state: "configured", detail: "@octo · No repository chosen yet", stateText: "Open to choose repositories" });
  });

  it("speichert nur Repositories mit Projekt und behält, ob sie Aufgaben anlegen", () => {
    const saved = chosenRepositories(
      { "b/two": { projectID: "p2", write: false }, "a/one": { projectID: "p1", write: true }, "c/none": { projectID: "", write: true }, "d/new": { projectID: "new", write: true } },
      [{ repo: "b/two", projectID: "p9", write: true, tasks: false }],
    );
    expect(saved).toEqual([{ repo: "a/one", projectID: "p1", write: true, tasks: true }, { repo: "b/two", projectID: "p2", write: false, tasks: false }]);
  });
});

describe("Aufgabe: GitHub", () => {
  it("liest Labels aus einer Kommaliste ohne Leeres und Doppeltes", () => {
    expect(parseLabels(" bug, ui ,, bug ,help wanted")).toEqual(["bug", "ui", "help wanted"]);
    expect(parseLabels("  ")).toEqual([]);
  });

  it("fasst Pull Request und CI in einer Zeile zusammen; nach Merge zählt die CI nicht mehr", () => {
    expect(pullLine({ number: 2, state: "open", checks: "failing" })).toBe("#2 open · checks failing");
    expect(pullLine({ number: 2, state: "draft", checks: "running" })).toBe("#2 draft · checks running");
    expect(pullLine({ number: 2, state: "merged", checks: "passing" })).toBe("#2 merged");
    expect(pullLine({ number: 7, state: "open" })).toBe("#7 open");
  });
});
