// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { QueryEngine, cellText } from "@based/core";
import { startApp } from "./helpers.js";

const app = await startApp({ allowedOrigin: process.argv[2], scheduleEvery: false });
process.once("SIGTERM", () => { void app.close().finally(() => process.exit()); });
process.on("message", ({ ds, id }: { ds: string; id: string }) => {
  const store = app.sync.store;
  const db = store.databases.get(ds);
  const row = store.blocks.get(id);
  const total = db?.properties.find(p => p.name === "Total");
  const value = db && row && total ? cellText(store, new QueryEngine(store).value(row, total, db)) : "";
  process.send?.({ value });
});
process.send?.({ url: app.url });
