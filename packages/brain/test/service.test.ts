// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Dienste mit gewöhnlicher API: Beschreibung lesen, Werkzeuge bauen, Anfragen bilden (mcp/service.ts).
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { addConnection, addressOf, internalHost, updateConnection, validateConnection } from "../src/mcp/connections.js";
import { findActions, MANY_ACTIONS, readOpenApi, safePath, serviceReply, serviceTools, type ServiceRequest } from "../src/mcp/service.js";

const doc = {
  openapi: "3.1.0", info: { title: "Garden" }, servers: [{ url: "/api/v1" }],
  paths: {
    "/plants/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
      get: { operationId: "getPlant", summary: "One plant", parameters: [{ name: "Authorization", in: "header", schema: { type: "string" } }, { name: "fields", in: "query", schema: { type: "array", items: { type: "string" } } }] },
      patch: { operationId: "changePlant", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/Plant" } } } } },
    },
    "/photos": { post: { operationId: "upload", requestBody: { required: true, content: { "multipart/form-data": { schema: { type: "object" } } } } } },
  },
  components: { schemas: { Plant: { type: "object", required: ["name", "id"], properties: { id: { type: "integer", readOnly: true }, name: { type: "string" }, parent: { $ref: "#/components/schemas/Plant" } } } } },
};
const ask = async (actions: ReturnType<typeof readOpenApi>["actions"], name: string, args: object, readOnly = false) => {
  const sent: ServiceRequest[] = [];
  const r = await serviceReply({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { name: "x", actions, readOnly },
    async (q) => { sent.push(q); return { status: 200, type: "application/json", text: "{}" }; }) as { result: { isError?: boolean; content: { text: string }[] } };
  return { sent, text: r.result.content[0]!.text, isError: r.result.isError === true };
};

describe("OpenAPI-Beschreibung", () => {
  it("macht aus Pfaden Aktionen, löst Verweise auf und lässt Uploads und Anmelde-Kopfzeilen weg", () => {
    const d = readOpenApi(doc, "https://garden.example/openapi.json");
    expect(d).toMatchObject({ title: "Garden", base: "https://garden.example/api/v1", dropped: 0 });
    expect(d.actions.map((a) => a.name)).toEqual(["getPlant", "changePlant"]);
    expect(d.actions[0]!.params.map((p) => p.key)).toEqual(["fields", "id"]);
    const body = d.actions[1]!.body!.schema as { required: string[]; properties: Record<string, unknown> };
    expect(body.required).toEqual(["name"]);
    expect(Object.keys(body.properties)).toEqual(["name", "parent"]);
    expect(serviceTools({ name: "x", actions: d.actions }).map((t) => t.annotations.readOnlyHint)).toEqual([true, false]);
  });
  it("liest Swagger 2 mit host, basePath und body", () => {
    const d = readOpenApi({ swagger: "2.0", info: { title: "Old" }, host: "git.example", basePath: "/api", schemes: ["http", "https"], paths: { "/repos": { post: { parameters: [{ name: "body", in: "body", required: true, schema: { type: "object", properties: { name: { type: "string" } } } }] } } } }, "https://git.example/swagger.json");
    expect(d.base).toBe("https://git.example/api");
    expect(d.actions[0]).toMatchObject({ name: "post_repos", method: "POST", body: { type: "json", required: true } });
  });
});

describe("Werkzeuge eines Diensts", () => {
  const { actions } = readOpenApi(doc, "https://garden.example/openapi.json");
  it("setzt Pfad, Abfrage und Körper zusammen", async () => {
    expect((await ask(actions, "getPlant", { id: 7, fields: ["a", "b c"] })).sent).toEqual([{ method: "GET", path: "/plants/7?fields=a&fields=b+c", headers: {} }]);
    expect((await ask(actions, "changePlant", { id: "a/b", body: { name: "Rose" } })).sent[0]).toMatchObject({ method: "PATCH", path: "/plants/a%2Fb", body: '{"name":"Rose"}' });
    expect(await ask(actions, "changePlant", { id: 1 })).toMatchObject({ isError: true, text: "Missing: body.", sent: [] });
    expect(await ask(actions, "getPlant", { id: ".." })).toMatchObject({ isError: true, sent: [] });
    expect(await ask(actions, "getPlant", { id: "../../admin" })).toMatchObject({ isError: true, sent: [] });
  });
  it("„nur lesen“ kennt keine ändernden Aktionen", async () => {
    expect(serviceTools({ name: "x", actions, readOnly: true }).map((t) => t.name)).toEqual(["getPlant"]);
    expect(await ask(actions, "changePlant", { id: 1, body: {} }, true)).toMatchObject({ isError: true, sent: [] });
    expect(await ask([], "send", { method: "DELETE", path: "/x" }, true)).toMatchObject({ isError: true, sent: [] });
  });
  it("sucht bei vielen Aktionen erst, und eine ändernde geht nie über das lesende Werkzeug", async () => {
    const paths = Object.fromEntries(Array.from({ length: MANY_ACTIONS }, (_, i) => [`/thing${i}`, { get: { operationId: `listThing${i}` }, post: { operationId: `createThing${i}` } }]));
    const many = readOpenApi({ ...doc, paths: { ...paths, "/documents": { delete: { operationId: "deleteDocument", summary: "Delete a document" } } } }, "https://x.example/").actions;
    expect(serviceTools({ name: "x", actions: many }).map((t) => [t.name, t.annotations.readOnlyHint])).toEqual([["find_actions", true], ["read_action", true], ["change_action", false]]);
    expect(findActions(many, "delete documents")[0]!.name).toBe("deleteDocument");
    expect((await ask(many, "find_actions", { query: "delete documents" })).text).toContain('"use":"change_action"');
    expect(await ask(many, "read_action", { action: "deleteDocument" })).toMatchObject({ isError: true, sent: [] });
    expect((await ask(many, "change_action", { action: "deleteDocument" })).sent).toEqual([{ method: "DELETE", path: "/documents", headers: {} }]);
  });
  it("freie Pfade bleiben beim Dienst", async () => {
    expect((await ask([], "read", { path: "/states?x=1", query: { limit: 5 } })).sent).toEqual([{ method: "GET", path: "/states?x=1&limit=5" }]);
    for (const bad of ["//evil.example/x", "https://evil.example", "/a/../../b", "/a/%2e%2e/b", "/a/%252e%252e/b", "/a\\b", "x", "/a b"]) expect(() => safePath(bad), bad).toThrow();
  });
});

describe("Verbindung zu einem eigenen Dienst", () => {
  it("erlaubt http nur im eigenen Netz und nur für eigene Dienste", () => {
    const at = (url: string, service?: "api") => validateConnection({ name: "x", transport: "http", url, service });
    expect(at("http://192.168.1.5:8123")).toMatch(/https/);
    expect(at("http://192.168.1.5:8123", "api")).toBeUndefined();
    expect(at("http://example.com", "api")).toMatch(/your own network/);
    expect(["nas", "nas.local", "pi.tail1.ts.net", "10.1.2.3", "100.64.0.1", "fd00::1"].every(internalHost)).toBe(true);
    expect(["example.com", "8.8.8.8", "100.128.0.1", "172.32.0.1", "2001:4860::1"].some(internalHost)).toBe(false);
  });
  it("hält Art und Rechner im Record, ein Programm bekommt eine eigene Adresse", () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "t" });
    const c = addConnection(store, { name: "Files", transport: "stdio", command: "npx", args: ["-y", "x"], service: "program", computer: "MacBook" });
    expect(c.data).toMatchObject({ transport: "stdio", service: "program", computer: "MacBook" });
    expect(addressOf(c)).toBe(`program:${c.id}`);
    expect(updateConnection(store, c.id, { computer: null, command: "uvx" })!.data).not.toHaveProperty("computer");
  });
});
