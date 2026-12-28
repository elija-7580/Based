// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Formulare per öffentlichem Link (Elijá 28.12.2026: „ähnlich wie Notion es hat“). Wer den Link hat, antwortet ohne
// Based; jede Antwort wird eine Zeile der Datenbank. Der Link steht nur in der Tabelle `form_links` dieses Servers, nie im
// Workspace. Das Formular wird bei jedem Aufruf aus der Ansicht gelesen: Änderungen gelten sofort, und ohne Ansicht,
// im Papierkorb oder gesperrt nimmt es nichts mehr an. Nach außen geht nur `publicForm`: Titel, Fragen, Auswahl.
import { randomBytes } from "node:crypto";
import { derivedID, formQuestions, formState, isBlank, publicForm, readPublicAnswers, submitForm, type FormState, type WorkspaceStore } from "@based/core";
import type { SqlDatabase } from "@based/sync";
import { atomically, type AuditLog } from "./audit.js";
import { formNotice, formPage } from "./form-page.js";
import { shareGateURL } from "./public-page.js";
import type { Router } from "./router.js";

export interface FormSources {
  db: SqlDatabase;
  store: WorkspaceStore;
  now?: (() => number) | undefined;
  shareURL?: string | undefined;
  audit?: AuditLog | undefined;
}

const root = "/forms/v1/links";
const page = "/share/v1/form";
/** Je Link. Ein Formular, das eine Klasse gleichzeitig ausfüllt, passt hinein; ein Skript füllt die Datenbank nicht. */
const PER_MINUTE = 60;
const PER_DAY = 2000;
const reply = (json: unknown, status = 200) => ({ json, status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
const fail = (error: string, status: number) => reply({ error }, status);
const CLOSED = "This form is not accepting responses.";

export function registerFormRoutes(router: Router, { db, store, shareURL, audit, now = Date.now }: FormSources) {
  const base = shareGateURL(shareURL);
  db.exec(`CREATE TABLE IF NOT EXISTS form_links (
    view TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, created INTEGER NOT NULL,
    responses INTEGER NOT NULL DEFAULT 0, day TEXT NOT NULL DEFAULT '', today INTEGER NOT NULL DEFAULT 0
  );`);

  // MARK: Besitzer
  const linkOf = (view: string) => {
    const row = db.all("SELECT id,responses,created FROM form_links WHERE view=?", [view])[0];
    return row && base ? { url: `${base}${page}/${String(row.id)}`, responses: Number(row.responses), createdMs: Number(row.created) } : undefined;
  };
  // `state` sagt der App auch, ob dieser Server die Ansicht schon kennt (frisch angelegt, noch nicht synchronisiert).
  const status = (view: string): { configured: boolean; state: FormState; link?: ReturnType<typeof linkOf> } =>
    ({ configured: !!base, state: formState(store, view), link: linkOf(view) });

  router.add("GET", `${root}/:view`, ({ params }) => reply(status(params.view!)));
  router.add("POST", `${root}/:view`, ({ params }) => {
    const view = params.view!;
    if (!base) return fail("Set BASED_SHARE_URL to the HTTPS address people can reach.", 503);
    if (formState(store, view) !== "open") return reply({ error: CLOSED, ...status(view) }, 409);
    if (linkOf(view)) return reply(status(view));
    const id = randomBytes(24).toString("base64url");
    atomically(audit, () => {
      db.run("INSERT INTO form_links(view,id,created) VALUES(?,?,?)", [view, id, now()]);
      audit?.add("form_link_created", { target: { kind: "link", id: view } });
    });
    return reply(status(view), 201);
  });
  router.add("DELETE", `${root}/:view`, ({ params }) => {
    const view = params.view!;
    atomically(audit, () => {
      if (!db.all("SELECT 1 FROM form_links WHERE view=?", [view]).length) return;
      db.run("DELETE FROM form_links WHERE view=?", [view]);
      audit?.add("form_link_removed", { target: { kind: "link", id: view } });
    });
    return reply(status(view));
  });

  // MARK: Leute mit dem Link
  const publicLink = (id: string) => {
    if (!base || !/^[\w-]{32}$/.test(id)) return undefined;
    const row = db.all("SELECT view,day,today FROM form_links WHERE id=?", [id])[0];
    return row ? { view: String(row.view), day: String(row.day), today: Number(row.today) } : undefined;
  };
  const current = (viewID: string) => {
    const view = store.views.get(viewID), database = view && store.databases.get(view.databaseID);
    return view && database && formState(store, viewID) === "open" ? { view, database } : undefined;
  };

  router.add("GET", `${page}/:id`, ({ params }) => {
    const link = publicLink(params.id!), found = link && current(link.view);
    if (!found) return formNotice("Form closed", "This form is not accepting responses. Ask the person who sent you the link.", 410);
    return formPage(publicForm(found.view, found.database));
  }, { access: "public" });

  const attempts = new Map<string, { since: number; count: number }>();
  router.add("POST", `${page}/:id`, ({ params, body }) => {
    const id = params.id!, link = publicLink(id), found = link && current(link.view);
    if (!found) return fail(CLOSED, 410);
    for (const [handle, bucket] of attempts) if (bucket.since + 60_000 <= now()) attempts.delete(handle);
    const bucket = attempts.get(id) ?? { since: now(), count: 0 };
    attempts.set(id, bucket);
    if (++bucket.count > PER_MINUTE) return fail("Too many responses right now. Your answers are still here. Try again in one minute.", 429);

    let input: { key?: unknown; answers?: unknown } | null;
    try { input = JSON.parse(body.toString("utf8")) as typeof input; } catch { input = null; }
    const key = input?.key, given = input?.answers;
    if (typeof key !== "string" || !/^[\w-]{20,64}$/.test(key) || !given || typeof given !== "object" || Array.isArray(given)) return fail("This response could not be read. Reload the page and try again.", 400);
    // Dieselbe Antwort noch einmal (Bestätigung ging verloren): schon gespeichert, keine zweite Zeile.
    const rowID = derivedID("form-response", id, key);
    if (store.blocks.has(rowID)) return reply({ ok: true });

    const questions = formQuestions(found.view, found.database);
    // Eine Frage, die es nicht mehr gibt: nicht still ohne sie speichern.
    if (Object.keys(given).some((k) => !questions.some((q) => q.prop.id === k))) return fail("This form has changed. Copy your answers, then reload the page.", 409);
    const { answers, errors } = readPublicAnswers(questions, given);
    if (Object.keys(errors).length) return reply({ errors }, 422);
    if (questions.every((q) => isBlank(answers[q.prop.id])) && !questions.some((q) => q.required)) return fail("Answer at least one question.", 422);
    const day = new Date(now()).toISOString().slice(0, 10), today = link.day === day ? link.today : 0;
    if (today >= PER_DAY) return fail("This form has reached its limit for today. Try again tomorrow.", 429);
    if (store.isReadOnly) return fail("Your response could not be saved. Try again later.", 503);

    const result = submitForm(store, found.view, answers, rowID);
    if (!result.ok) return result.errors[""] ? fail("Your response could not be saved. Try again later.", 503) : reply({ errors: result.errors }, 422);
    db.run("UPDATE form_links SET responses=responses+1, day=?, today=? WHERE id=?", [day, today + 1, id]);
    return reply({ ok: true }, 201);
  }, { access: "public", bodyLimit: 256 * 1024 });
}
