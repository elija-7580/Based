import { expect, it } from "vitest";
import { describeNotionError, notionBaseURL, notionTestRate } from "./notionTransport.js";

it("Browser ohne Desktop-Hülle: Netzwerkfehler erklärt die CORS-Grenze, in der App die Verbindung", () => {
  expect(describeNotionError(new TypeError("Failed to fetch"), { tauri: false })).toMatch(/desktop app/);
  expect(describeNotionError(new TypeError("Load failed"), { tauri: true })).toMatch(/internet connection/);
  expect(describeNotionError(new TypeError("Failed to fetch"), { tauri: false, customBase: true })).toMatch(/internet connection/);
  for (const status of [200, 502]) expect(describeNotionError(new Error(`Notion API error ${status}: unreadable answer (GET /v1/pages)`), { tauri: true })).toMatch(/^Notion's answer didn't arrive complete/);
});

it("API-Fehler bleiben wörtlich (ohne Token)", () => {
  expect(describeNotionError(new Error("Notion rejected the integration token. API token is invalid."), { tauri: true })).toBe("Notion rejected the integration token. API token is invalid.");
});

it("Test-Adresse nur aus __based.notionBaseURL", () => {
  expect(notionBaseURL({})).toBeUndefined();
  expect(notionBaseURL({ __based: { notionBaseURL: "http://localhost:1/v1" } })).toBe("http://localhost:1/v1");
});

it("Test-Takt nur zusammen mit einer Test-Adresse, nie gegen Notion selbst", () => {
  expect(notionTestRate({})).toBeUndefined();
  expect(notionTestRate({ __based: { notionRequestsPerSecond: 20 } })).toBeUndefined();
  expect(notionTestRate({ __based: { notionBaseURL: "http://localhost:1/v1" } })).toBeUndefined();
  expect(notionTestRate({ __based: { notionBaseURL: "http://localhost:1/v1", notionRequestsPerSecond: 20 } })).toBe(20);
});
