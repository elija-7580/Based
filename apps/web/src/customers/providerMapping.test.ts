// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { dealHeaders, dealsFromCSV, mappedCSV } from "./csv.js";
import { suggestDealMapping } from "./providerMapping.js";

const columns = (line: string) => line.split(",");

it("only suggests fields the import knows", () => {
  const known: readonly string[] = dealHeaders;
  const all = suggestDealMapping(columns("Record ID,Deal name,Company domain,Deal stage,Amount,Deal owner,Currency"))!;
  expect(Object.keys(all.fields).filter((field) => !known.includes(field))).toEqual([]);
  expect(all.complete).toBe(true);
});

it("leaves the customer of a HubSpot export open instead of guessing its column", () => {
  const suggested = suggestDealMapping(columns("Record ID,Deal Name,Deal Stage,Amount,Deal owner,Associated Company"));
  expect(suggested).toEqual({ complete: false, fields: { "External ID": "0", Deal: "1", Stage: "2", Amount: "3", Owner: "4" } });
});

it("maps Attio’s deal template and leaves the missing ID open", () => {
  const suggested = suggestDealMapping(columns("\uFEFFDeal name,Deal owner,Deal stage,Deal value,Company name,Company domain"));
  expect(suggested).toEqual({ complete: false, fields: { Deal: "0", Owner: "1", Stage: "2", Amount: "3", Customer: "5" } });
});

it("keeps a repeated column open", () => {
  const suggested = suggestDealMapping(columns("Record ID,Record ID,Deal name,Deal stage,Company domain,Amount,Deal value"));
  expect(suggested).toEqual({ complete: false, fields: { Deal: "2", Stage: "3", Customer: "4" } });
});

it("does not recognise files without documented deal columns", () => {
  expect(suggestDealMapping(columns("Title,Organization,Value,Status"))).toBeUndefined();
  expect(suggestDealMapping(columns("Deal name,Amount"))).toBeUndefined();
  expect(suggestDealMapping([])).toBeUndefined();
});

it("turns a complete suggestion into deals without touching other columns", () => {
  const csv = "Record ID,Deal name,Company domain,Deal stage,Amount,Private note\n7,Renewal,acme.com,Demo,250,hidden";
  const { fields } = suggestDealMapping(columns(csv.split("\n")[0]!))!;
  const rows = dealsFromCSV(mappedCSV(csv, fields));
  expect(rows).toMatchObject([{ externalID: "7", title: "Renewal", customer: "acme.com", stage: "Demo", amount: "250" }]);
  expect(JSON.stringify(rows)).not.toContain("hidden");
});
