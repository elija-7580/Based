// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine neue Zeile unter „Company contains Acme“ gehört zu Acme: sonst verschwände sie im Moment, in dem sie entsteht.
import type { Database, DatabaseView, FilterGroup, PropertySchema } from "@based/core";
import { expect, it } from "vitest";
import { newRowValues } from "./layouts/shared.js";

const relation = (id: string, limitOne: boolean) => ({ id, name: id, type: "relation", relation: { databaseID: "OTHER", limitOne } }) as unknown as PropertySchema;
const contains = (propertyID: string, ...ids: string[]) => ({ condition: { _0: { id: "c" + propertyID + ids[0], propertyID, op: "contains", value: { options: { _0: ids } } } } });
const values = (p: PropertySchema, ...items: ReturnType<typeof contains>[]) =>
  newRowValues({ id: "DB", properties: [p] } as unknown as Database, { id: "V", type: "table", filter: { combinator: "and", items } as FilterGroup } as unknown as DatabaseView, undefined, null);

it("übernimmt die gewählte Zeile als Wert der Relation", () => {
  expect(values(relation("r", false), contains("r", "ACME"))).toEqual({ r: { relation: { _0: ["ACME"] } } });
  expect(values(relation("r", false), contains("r", "ACME"), contains("r", "BOLT"))).toEqual({ r: { relation: { _0: ["ACME", "BOLT"] } } });
});

it("überschreibt eine Relation mit nur einem Eintrag nicht", () => {
  expect(values(relation("r", true), contains("r", "ACME"), contains("r", "BOLT"))).toEqual({ r: { relation: { _0: ["ACME"] } } });
});
