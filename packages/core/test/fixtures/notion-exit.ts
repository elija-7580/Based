// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { JSONValue } from "../../src/index.js";
import { IDS, smallWorld, uid, type WDatabase } from "./hybrid-world.js";

/** HTML and API for the same workspace. No credentials, live addresses or downloaded files. */
export function exitWorld(large = true) {
  const w = smallWorld();
  const tasks = w.databases.get(IDS.TASKS)!;
  const people = w.databases.get(IDS.PEOPLE)!;
  const add = (db: WDatabase, name: string, id: string, type: string, config: JSONValue, value: JSONValue) => {
    db.properties[name] = { id, name, type, [type]: config };
    const row = w.pages.get(db.rows[0]!)!;
    (row.values ??= {})[name] = { id, type, [type]: value };
  };
  const relation = (target: string, inverse: string) => ({ type: "dual_property", data_source_id: target, dual_property: { synced_property_id: inverse } });
  add(tasks, "Owner", "ow", "relation", relation(IDS.PEOPLE_DS, "bk"), [{ id: IDS.ADA }]);
  add(people, "Tasks", "bk", "relation", relation(IDS.TASKS_DS, "ow"), [{ id: IDS.T1 }]);
  w.pages.get(IDS.BOB)!.values = { Tasks: { id: "bk", type: "relation", relation: [{ id: IDS.T2 }] } };
  add(people, "Rate", "rt", "number", { format: "number" }, 17);
  add(tasks, "Total", "tot", "rollup", { relation_property_id: "ow", rollup_property_id: "rt", function: "sum" }, { type: "number", number: 17 });
  add(tasks, "Next", "nx", "relation", { type: "single_property", data_source_id: IDS.TASKS_DS, single_property: {} }, [{ id: IDS.T2 }]);
  add(tasks, "Hours", "hr", "number", { format: "number" }, 6);
  add(tasks, "Double", "dbl", "formula", { expression: 'prop("Hours") * 2' }, { type: "number", number: 12 });
  add(tasks, "Initials", "ini", "formula", { expression: '{{notion:block_property:missing:x:y}}' }, { type: "string", string: "Ada" });
  add(tasks, "Details", "txt", "rich_text", {}, [{ type: "text", plain_text: "Köln, Mai", text: { content: "Köln, Mai" } }]);
  const option = { id: uid(31, 1), name: "Ready", color: "green" };
  add(tasks, "Phase", "ph", "select", { options: [option] }, option);
  add(tasks, "Tags", "tg", "multi_select", { options: [option] }, [option]);
  add(tasks, "State", "st", "status", { options: [option], groups: [{ id: uid(31, 2), name: "Complete", option_ids: [option.id] }] }, option);
  add(tasks, "Interval", "dt", "date", {}, { start: "2026-11-03T08:30:00+01:00", end: "2026-11-04T10:00:00+01:00", time_zone: null });
  const person = { object: "user", id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Elija" };
  add(tasks, "Editor", "ed", "people", {}, [person]);
  const file = { type: "external", external: { url: "https://example.org/document.pdf" }, name: "document.pdf" };
  add(tasks, "Brief", "br", "files", {}, [file]);
  add(tasks, "Web", "wb", "url", {}, "https://example.org/");
  add(tasks, "Mail", "ma", "email", {}, "contact@example.org");
  add(tasks, "Tel", "tel", "phone_number", {}, "+49 221 0000");
  add(tasks, "Created", "ct", "created_time", {}, w.pages.get(IDS.T1)!.created);
  add(tasks, "Changed", "et", "last_edited_time", {}, w.pages.get(IDS.T1)!.edited);
  add(tasks, "Creator", "cb", "created_by", {}, person);
  add(tasks, "Changer", "eb", "last_edited_by", {}, person);
  add(tasks, "Key", "uk", "unique_id", { prefix: "JOB" }, { prefix: "JOB", number: 91 });
  add(tasks, "Submit", "btn", "button", {}, {});
  const home = w.pages.get(IDS.HOME)!;
  home.icon = { type: "emoji", emoji: "📚" };
  home.cover = { type: "external", external: { url: "https://example.org/cover.jpg" } };
  home.extraHTML = '<figure class="callout"><div>Deadline</div></figure>' +
    '<div class="column-list"><div class="column"><p>Links</p></div><div class="column"><p>Rechts</p></div></div>' +
    '<iframe src="https://example.org/embed"></iframe><div class="synced-block" id="' + uid(81, 1) + '"><p>Shared excerpt</p></div>' +
    '<div class="synced-block" data-synced-from="' + uid(81, 1) + '"><p>Shared excerpt</p></div>' +
    '<div class="comment" data-author="Ada"><p>Discussion note</p></div><div class="template" data-template-id="start"><p>New project</p></div>';
  w.pages.get(IDS.NOTES)!.body.push({ t: "db", id: IDS.TASKS });
  if (large) for (let area = 0; area < 60; area++) {
    const root = w.page(uid(50, area), "Department " + area);
    for (let k = 1; k < 50; k++) {
      const id = area * 100 + k;
      const child = w.page(uid(51, id), "Minutes " + id, { parent: root.id, body: [
        { t: "p", id: uid(52, id), text: "Customer review " + id + " — nächste Schritte" },
      ] });
      root.body.push({ t: "sub", id: child.id });
    }
    if (area >= 23) continue;
    const db = w.database(uid(53, area), uid(54, area), "Projects " + area, { parent: root.id, inline: area % 2 === 0 });
    root.body.push({ t: "db", id: db.id });
    db.properties.Price = { id: "pr", name: "Price", type: "number", number: { format: "euro" } };
    for (let k = 1; k <= 12; k++) w.row(db, uid(55, 100 * area + k), "Project " + area + "." + k, {
      values: { Price: { id: "pr", type: "number", number: k * 12.5 } },
    });
  }
  return w;
}
