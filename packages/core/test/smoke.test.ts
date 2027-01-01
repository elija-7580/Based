import { expect, it } from "vitest";

it("Tests laufen in UTC (fixtures/*.utc.json)", () => {
  expect(new Date(0).getTimezoneOffset()).toBe(0);
  expect(new Date(Date.UTC(2024, 6, 1)).getTimezoneOffset()).toBe(0);
});
