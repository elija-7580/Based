// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { startApp } from "./helpers.js";

const app = await startApp({ allowedOrigin: process.argv[2], scheduleEvery: false });
process.once("SIGTERM", () => { void app.close().finally(() => process.exit()); });
const pageID = app.pages.create({ title: "Comments" });
const grant = (role: "comment" | "view") => app.share.createLink("access", pageID, role, { kind: "owner" }).secret!;
process.send?.({ url: app.url, pageID, comment: grant("comment"), view: grant("view") });
