// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
/* global document, window, location */
// Beispieldaten für die UI-Tests im Simulator (BasedUITests.swift). Läuft nur in Debug-Bauten und nur in einem leeren
// Workspace des Test-Simulators.
(async () => {
  // Woran der Test sieht, dass alles liegt: der Name eines unsichtbaren Punkts.
  const ready = () => {
    const mark = document.createElement("div");
    mark.setAttribute("role", "img"); mark.setAttribute("aria-label", "Examples ready");
    mark.style.cssText = "position:fixed;left:0;top:50%;width:1px;height:1px;pointer-events:none";
    document.body.append(mark); document.body.dataset.seeded = "";
  };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  // Ein Gespräch, in dem ein Agent um Erlaubnis fragt (testRequests). Nur dort: Offene Rückfragen stehen auch auf Home.
  const asks = async () => {
    if (!window.basedAsks) return;
    while (!window.__based) await wait(100);
    const { client } = window.__based, idOf = (text) => /\(id: ([^)]+)\)/.exec(text)[1], events = [{ type: "userMessage", text: "Clean up my old notes", at: Date.now() - 60e3 }, { type: "started", model: "claude-opus-5-6" }];
    const parent = idOf((await client.chatTool("create_page", { title: "Old notes" })).text), ask = async (title, name) => {
      const id = idOf((await client.chatTool("create_page", { title, parent_id: parent })).text), question = `${name === "trash_page" ? "Move to Trash" : "Delete forever"}: “${title}”`;
      const run = await client.agents({ op: "createRun", data: { kind: "request", status: "needsYou", agentID: "Claude", title: question, approval: { callID: "request", name, arguments: { id } }, requestedBy: { kind: "agent", name: "Claude" } } });
      events.push({ type: "toolUse", id: "q" + run.id, name: "mcp__based__run_tool", input: { kind: "other", rawInput: { name, args: { id } } } },
        { type: "toolResult", id: "q" + run.id, isError: false, output: `Asked the user in Based's inbox (request ${run.id}): “${question}”. The request waits there until they answer.` });
    };
    for (const title of ["Packing list 2023", "Garden sketch", "Draft: bike route", "Reading list (old)", "Recipe tests", "Paint colours", "Museum tips", "Moving checklist"]) await ask(title, "trash_page");
    await ask("Old plan", "delete_forever");
    events.push({ type: "text", text: "I found eight pages without content and one old plan. Nothing has moved yet." }, { type: "result", text: "", isError: false });
    await client.chatSave((await client.chatCreate("Clearing out old notes")).id, 0, events);
  };
  // Zwei andere schreiben auf der Seite „Studio move“ (testPeers). Ohne Server kommen sie von hier, so wie sie die Seite sonst schickt.
  const peers = async () => {
    if (!window.basedPeers) return;
    while (!window.__based) await wait(100);
    const { client } = window.__based;
    const show = async () => {
      const page = /^#page-(.+)/.exec(location.hash)?.[1];
      if (!page || !document.querySelector("[data-native-page^='page:']")) return;
      const { store } = await client.openPage(page), lines = store.children("b:" + page).map((id) => store.blocks.get(id)).filter((b) => typeof b.text === "string" && b.text.length > 12);
      if (lines.length < 2) return;
      const at = 9 + (Math.floor(Date.now() / 2000) % 2); // bewegt sich, damit die Namen stehen bleiben
      const model = { page, peers: [{ id: "1", name: "Grace Hopper", tone: "mint", block: lines[0].id, from: at, to: at }, { id: "2", name: "Mac", tone: "peach", block: lines[1].id, from: 0, to: at }] };
      await window.webkit.messageHandlers.basedBars.postMessage({ op: "part", part: "peers", model });
    };
    setInterval(() => { show().catch((e) => console.error("PEERS", e)); }, 500);
  };
  void peers();
  // Sechzehn erfundene Entscheidungen (testReview…), nur auf dem Weg zur Hülle eingesetzt: Im Workspace steht davon nichts,
  // es lässt sich also auch nichts freigeben, und für die anderen Tests bleibt nichts zurück. Öffnen schreibt nur „Opened here“.
  const decisions = () => {
    if (!window.basedDecisions) return;
    // Festgehalten, damit WebKit dasselbe Objekt mit dem eigenen `postMessage` behält.
    const port = window.basedDecisionsPort = window.webkit.messageHandlers.basedBars, post = port.postMessage.bind(port), act = window.basedScreens.act;
    const projects = [{ id: "project:atlas", label: "Atlas" }, { id: "project:borealis", label: "Borealis" }], CHANGES = "made-up-3", ELSEWHERE = "made-up-5";
    let real, filter = "all", room = 1;
    let rows = Array.from({ length: 16 }, (_, i) => ({ id: `made-up-${i + 1}`, title: `Question ${String(i + 1).padStart(2, "0")}`, detail: "Invented for this test", project: projects[i % 2].label }));
    const model = () => {
      const name = projects.find((p) => p.id === filter)?.label, { empty: _none, filters: _filters, filter: _filter, ...frame } = real;
      const seen = rows.filter((r) => !name || r.project === name).map((r) => r.id === CHANGES ? { ...r, detail: `${r.detail}, room ${room}` } : r);
      return { ...frame, sections: [{ id: "needsYou", title: "Needs you", rows: seen }], ...(filter ? { filters: [{ id: "all", label: "All projects" }, ...projects], filter } : {}) };
    };
    const show = () => { if (real?.view === "needsYou") void post({ op: "part", part: "inbox", model: model() }); };
    port.postMessage = (message) => {
      if (message?.op !== "part" || message.part !== "inbox") return post(message);
      real = message.model ?? undefined;
      return post(real?.view === "needsYou" ? { ...message, model: model() } : message);
    };
    window.basedScreens.act = (part, name, ...values) => {
      if (part !== "inbox" || real?.view !== "needsYou" || name !== "tap" && name !== "filter") return act(part, name, ...values);
      if (name === "filter") {
        filter = values[0];
        // Woanders verschwindet der Filter wieder: Die Oberfläche nennt dann keinen mehr (nil).
        if (filter !== "all") setTimeout(() => { filter = undefined; show(); }, 20_000);
      } else {
        rows = rows.map((r) => r.id === values[0] ? { ...r, detail: "Opened here" } : r);
        // Diese eine beantwortet kurz darauf ein anderes Gerät.
        if (values[0] === ELSEWHERE) setTimeout(() => { rows = rows.filter((r) => r.id !== ELSEWHERE); show(); }, 1_500);
      }
      show();
      return null;
    };
    // Eine Frage ändert sich alle vier Sekunden, auch unter einem Finger, der gerade auf ihr liegt.
    setInterval(() => { room = room === 1 ? 2 : 1; show(); }, 4_000);
  };
  if (localStorage.getItem("based-ui-test")) {
    // Die App macht dort weiter, wo sie zuletzt war. Jeder Test fängt auf Home an, egal welcher vor ihm lief.
    for (let i = 0; i < 300 && !document.querySelector("[data-testid=based-root][data-ready]"); i++) await wait(100);
    if (!document.querySelector("[data-testid=based-root][data-ready]")) return;
    await asks();
    // Die Tabelle am iPad (testPad) steht nach dem zweiten Start noch offen.
    if (!window.basedPad) location.hash = "home";
    await wait(500);
    decisions(); ready(); return;
  }
  while (!document.querySelector("[data-testid=based-root][data-ready]") || !window.__based) {
    // Erster Start auf einem frischen Gerät: die Frage nach dem Anfang.
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Start on this device")?.click();
    await wait(200);
  }
  localStorage.setItem("based-ui-test", "1");
  // Der Hauptagent steht nur da, wenn AI an ist (testPadOverlays).
  if (window.basedPad) localStorage.setItem("based.ai.enabled", "true");
  // Nur eine Tabelle, für die breite Fassung am iPad (testPad).
  if (window.basedPad) {
    const { client } = window.__based, page = await client.command({ op: "createDatabase", rows: 4, title: "Tools" }), { store } = await client.openPage(page);
    const id = store.blocks.get(page).props.databaseID, db = store.databases.get(id), names = ["Saw", "Hammer", "Drill", "Säge"];
    store.transact("Seed", (tx) => {
      tx.put({ kind: "database", data: { ...db, properties: [{ id: "title", name: "Name", type: "title" }, { id: "tags", name: "Tags", type: "multiSelect", options: [] }, { id: "price", name: "Price", type: "number" }] } });
      store.children("d:" + id).forEach((row, i) => tx.put({ kind: "block", data: { ...store.blocks.get(row), text: names[i] } }));
    });
    for (let i = 0; i < 20 && document.querySelector("[data-testid=welcome]"); i++) {
      for (const name of ["Skip", "Start empty"]) [...document.querySelectorAll(".welcome button")].find((b) => b.textContent.trim().startsWith(name))?.click();
      await wait(400);
    }
    location.hash = "page-" + page;
    await wait(1500);
    ready(); return;
  }
  const c = window.__based.client, o = {};
    const day = new Date(); day.setHours(0, 0, 0, 0); const at = (n) => (new Date(day.getFullYear(), day.getMonth(), day.getDate() + n).getTime() - 978307200000) / 1000;
    const seed = async (title, props, rows, views) => {
      const blockID = await c.command({ op: 'createDatabase', rows: 1, title }); const { store } = await c.openPage(blockID);
      const block = store.blocks.get(blockID), dbID = block.props.databaseID, db = store.databases.get(dbID), now = (Date.now() - 978307200000) / 1000;
      store.transact('Seed', (tx) => {
        for (const x of [...store.children('d:' + dbID)]) tx.remove('block:' + x);
        for (const v of [...store.views.values()]) if (v.blockID === blockID) tx.remove('view:' + v.id);
        tx.put({ kind: 'database', data: { ...db, properties: [{ id: 'title', name: 'Name', type: 'title' }, ...props] } });
        views.forEach((v, i) => tx.put({ kind: 'view', data: { id: title.slice(0, 3) + 'v' + i, databaseID: dbID, blockID, type: 'list', sortKey: 'a' + i, createdAt: now, updatedAt: now, stamp: db.stamp, properties: ['title', 'st', 'ch', 'du'].map((id) => ({ id, visible: true })), ...v } }));
        tx.put({ kind: 'block', data: { ...block, props: { ...block.props, viewIDs: views.map((v, i) => title.slice(0, 3) + 'v' + i) } } });
        rows.forEach((x, i) => tx.put({ kind: 'block', data: { id: crypto.randomUUID(), type: 'page', parent: 'd:' + dbID, sk: 'c0' + i, text: x[0], values: x[1], createdAt: now, updatedAt: now } }));
      }); return blockID; };
    const st = (id) => ({ status: { _0: id } }), sel = (id) => ({ select: { _0: id } }), dt = (n) => ({ date: { _0: { start: at(n), includeTime: false } } });
    const sel2 = { id: 'ch', name: 'Channel', type: 'select', options: [{ id: 'bl', name: 'Blog', color: 'gray' }, { id: 'nl', name: 'Newsletter', color: 'gray' }, { id: 'ig', name: 'Instagram', color: 'gray' }, { id: 'yt', name: 'YouTube', color: 'gray' }] };
    const status = { id: 'st', name: 'Status', type: 'status', options: [{ id: 'dr', name: 'Drafting', color: 'blue' }, { id: 'id', name: 'Idea', color: 'gray' }, { id: 'pb', name: 'Published', color: 'green' }], statusGroups: [{ id: 'g1', name: 'To-do', color: 'gray', optionIDs: ['id'] }, { id: 'g2', name: 'In progress', color: 'blue', optionIDs: ['dr'] }, { id: 'g3', name: 'Complete', color: 'green', optionIDs: ['pb'] }] };
    
    const sort = { sorts: [{ propertyID: 'du', ascending: true }] };
    const views = [{ name: 'All', ...sort }, { name: 'Drafting', ...sort }, { name: 'Ideas', ...sort }, { name: 'Published', ...sort }, { name: 'Month', type: 'calendar', datePropertyID: 'du' }, { name: 'Cards', type: 'gallery' }, { name: 'Plan', type: 'timeline', datePropertyID: 'du' }];
    o.t = await seed('Tasks this week', [{ id: 'st', name: 'Status', type: 'status', options: [{ id: 'to', name: 'To do', color: 'gray' }, { id: 'dn', name: 'Done', color: 'green' }], statusGroups: [{ id: 'g1', name: 'To-do', color: 'gray', optionIDs: ['to'] }, { id: 'g3', name: 'Complete', color: 'green', optionIDs: ['dn'] }] }, { id: 'du', name: 'Due', type: 'date' }],
      [['Review the landing page copy', { st: st('to'), du: dt(0) }], ['Send invoice to Studio Nord', { st: st('to'), du: dt(0) }]], [{ name: 'List' }]);
    o.p1 = await c.command({ op: 'createPage', title: 'Launch plan' }); o.p2 = await c.command({ op: 'createPage', title: 'Interview questions' }); 
    o.db = await seed('Content plan', [status, { ...sel2 }, { id: 'du', name: 'Publish', type: 'date' }], [
      ['Why we rebuilt our calendar', { st: st('dr'), ch: sel('bl'), du: dt(4) }], ['January issue', { st: st('dr'), ch: sel('nl'), du: dt(8) }], ['Studio tour in 60 seconds', { st: st('dr'), ch: sel('ig'), du: { date: { _0: { start: at(6), end: at(12), includeTime: false } } } }],
      ['Notes from ten customer calls', { st: st('id'), ch: sel('bl'), du: dt(18) }], ['How we plan a week', { st: st('id'), ch: sel('yt'), du: dt(21) }], ['Reading list for founders', { st: st('id'), ch: sel('nl'), du: dt(29) }],
      ['Hello, new website', { st: st('pb'), ch: sel('bl'), du: dt(-6) }], ['December issue', { st: st('pb'), ch: sel('nl'), du: dt(-13) }]], views);
    // Zwei Zeilen mit Text, damit die Galerie etwas zu zeigen hat.
    { const { store } = await c.openPage(o.db), rows = [...store.blocks.values()], says = { 'January issue': 'Three things change on Monday, and one of them saves you the weekly export.', 'How we plan a week': 'Monday is for writing, Tuesday for people. Everything else finds its place.' };
      for (const [title, text] of Object.entries(says)) { const id = rows.find((b) => b.text === title || b.text?.[0]?.t === title).id, there = (await c.openPage(id)).store, now = (Date.now() - 978307200000) / 1000;
        there.transact('Seed', (tx) => tx.put({ kind: 'block', data: { id: crypto.randomUUID(), type: 'text', parent: 'b:' + id, sk: 'b0', text, createdAt: now, updatedAt: now } })); } }
    const a = await c.agents({ op: 'createAgent', input: { name: 'Researcher', role: 'Research', instructions: 'Research.' } });
    const w = await c.agents({ op: 'createProject', name: 'Website relaunch', goal: 'Ship the new site before the January launch' });
    const n = await c.agents({ op: 'createProject', name: 'Newsletter', goal: 'One issue every second Friday' });
    const run = (data) => c.agents({ op: 'createRun', data: { kind: 'request', agentID: a.id, ...data } });
    await run({ status: 'done', title: 'Collect reader questions', projectID: n.id }); await run({ status: 'done', title: 'Outline the January issue', projectID: n.id }); await run({ status: 'queued', title: 'Write the January issue', projectID: n.id });
    await run({ status: 'needsYou', title: 'Send the issue to 240 readers', approval: { name: 'mail_send', callID: 'request', arguments: { to: 'readers@example.invalid', subject: 'January: what changes for you', body: 'Hi everyone,\nthe new calendar is live. Three things are different from Monday on, and one of them saves you the weekly export.\n\nThe calendar now keeps drafts, so you can plan without sending invites.' } } });
    await run({ status: 'needsYou', title: 'Book the studio for 14 January', approval: { name: 'calendar_create_event', callID: 'r2', arguments: { title: 'Studio', start: '2027-01-14T10:00', end: '2027-01-14T12:30' } } });
    await run({ status: 'running', title: 'Compare pricing pages', projectID: w.id });
    const q = await c.agents({ op: 'createTask', input: 'When does the lease for the studio end?', source: 'composer' });
    const plan = { actions: [{ type: 'answer', id: 'a1', text: 'x', reason: '', confidence: 1 }] };
    try { await c.agents({ op: 'apply', id: q.id, event: { type: 'understand' } }); await c.agents({ op: 'apply', id: q.id, event: { type: 'planned', plan, decisions: { a1: 'auto' }, next: 'executing' } });
      await c.agents({ op: 'apply', id: q.id, event: { type: 'executed', applied: ['a1'], undo: [], result: 'Answered', answer: 'The lease ends on **31 March** ([Launch plan](based://page/' + o.p1 + ')). You can extend it by a year if you write to them before 31 January.' } }); } catch (e) { console.log('SEED', e.message); }
    o.pr = w.id; await c.agents({ op: 'inboxSync' });
    // Eine Seite mit allem, was der Editor zeichnet.
    o.p3 = await c.command({ op: 'createPage', title: 'Studio move' });
    const { store } = await c.openPage(o.p3), now = (Date.now() - 978307200000) / 1000;
    const block = (type, text, props, parent = o.p3) => ({ id: crypto.randomUUID(), type, parent: 'b:' + parent, text, ...(props ? { props } : {}), createdAt: now, updatedAt: now });
    const toggle = block('toggle', 'Questions for the landlord', { isOpen: true }), list = block('bulletedList', 'Boxes and labels');
    store.transact('Seed', (tx) => tx.update(o.p3, (page) => { page.props = { ...page.props, icon: '📦' }; }));
    store.transact('Seed', (tx) => [
      block('text', [{ t: 'We move on ' }, { t: '31 January', m: { b: true } }, { t: '. The plan is in ' }, { t: 'Launch plan', mention: { page: { _0: o.p1 } } }, { t: ' and on ' }, { t: 'the site', m: { link: 'https://example.invalid' } }, { t: '.' }]),
      block('heading2', 'Before the move'), block('todo', 'Give notice to the landlord', { checked: true }), block('todo', 'Book the van for the whole weekend and ask two friends to help with the desks'), block('todo', 'Move the internet contract'),
      block('heading3', 'What we take with us'), list, block('bulletedList', 'One colour per room', undefined, list.id), block('bulletedList', 'Plants last'), block('numberedList', 'Desks'), block('numberedList', 'Shelves'),
      toggle, block('text', 'Who paints the walls?', undefined, toggle.id), block('callout', 'The lift is only free before ten.', { icon: '⏰' }), block('quote', 'Pack the kettle last, unpack it first.'),
      block('code', 'van: 7.5 t\nkeys: with Mia', { language: 'plain' }), block('divider', undefined), block('text', 'Keys go back on 2 February.', { color: 'red' }), { ...block('linkToPage', undefined, { linkTarget: o.p2 }) },
    ].forEach((b, i) => tx.put({ kind: 'block', data: { ...b, sk: 'b' + String.fromCharCode(97 + i) } })));
    // Zwei Spalten und eine Tabelle, die breiter ist als das Telefon (testTable).
    o.p4 = await c.command({ op: 'createPage', title: 'Room plan' });
    { const { store: plan } = await c.openPage(o.p4), sides = block('columnList', undefined, undefined, o.p4), left = block('column', undefined, undefined, sides.id), right = block('column', undefined, undefined, sides.id);
      const grid = block('table', undefined, { tableColumns: 5, tableHeaderRow: true, tableColumnColors: ['default', 'default', 'default', 'default', 'blueBackground'] }, o.p4), line = (...cells) => block('tableRow', undefined, { cells }, grid.id);
      plan.transact('Seed', (tx) => [
        block('text', 'What goes where on 31 January.', undefined, o.p4), sides, left, block('heading3', 'Ground floor', undefined, left.id), block('todo', 'Measure the door', undefined, left.id),
        right, block('heading3', 'First floor', undefined, right.id), block('bulletedList', 'Desks by the window', undefined, right.id), grid,
        line('Room', 'What', 'Who', 'Until', 'Notes'), line([{ t: 'Office', m: { b: true } }], 'Desk', '', '30 January', 'The big one goes in first'), line('Kitchen', 'Kettle and cups', 'Paul', '31 January', ''), line('Store', 'Paper', 'Mia', '2 February', [{ t: 'late', m: { color: 'red' } }]),
        block('text', 'Everything else goes to the cellar.', undefined, o.p4),
      ].forEach((b, i) => tx.put({ kind: 'block', data: { ...b, sk: 'b' + String.fromCharCode(97 + i) } }))); }
    // Ein Whiteboard mit Frame, Zetteln, Formen und Verbindung (testBoard).
    { const id = await c.command({ op: 'createBoard', title: 'Studio sketch' }), { store: sketch } = await c.openPage(id), now = (Date.now() - 978307200000) / 1000, ids = {};
      const put = (key, kind, x, y, w, h, text, style, more) => { ids[key] = crypto.randomUUID(); return { id: ids[key], type: 'boardObject', parent: 'b:' + id, createdAt: now, updatedAt: now, ...(text ? { text } : {}), props: { wb: { kind, x, y, w, h, rot: 0, ...(style ? { style } : {}), ...more } } }; };
      sketch.transact('Seed', (tx) => [
        put('f', 'frame', 0, 0, 620, 420, 'Moving day'), put('a', 'note', 30, 50, 180, 140, 'Van at 8, **both** keys with Mia', { color: 'orange' }), put('b', 'note', 400, 50, 180, 140, '- [x] Boxes\n- [ ] Tape\n- [ ] Labels', { color: 'green' }),
        put('c', 'shape', 60, 270, 140, 90, 'Old studio', { shape: 'rect', color: 'blue' }), put('d', 'shape', 400, 260, 160, 110, 'New studio', { shape: 'oval', fill: 'purple' }), put('t', 'text', 230, 225, 160, 26, 'Twelve minutes'),
        { id: crypto.randomUUID(), type: 'boardObject', parent: 'b:' + id, createdAt: now, updatedAt: now, text: '3 trips', props: { wb: { kind: 'connector', from: { id: ids.c, side: 'auto' }, to: { id: ids.d, side: 'auto' }, shape: 'curved' } } },
      ].forEach((b, i) => tx.put({ kind: 'block', data: { ...b, sk: 'b' + String.fromCharCode(97 + i) } }))); }
    // Eine Zeile mit allen Arten von Feldern (testRow).
    const v = (type, value) => ({ [type]: { _0: value } });
    o.v = await seed('Movers', [
      { id: 'st', name: 'Status', type: 'status', options: [{ id: 'as', name: 'Asked', color: 'blue' }, { id: 'bk', name: 'Booked', color: 'green' }], statusGroups: [{ id: 'g2', name: 'In progress', color: 'blue', optionIDs: ['as'] }, { id: 'g3', name: 'Complete', color: 'green', optionIDs: ['bk'] }] },
      { id: 'du', name: 'Date', type: 'date' }, { id: 'tg', name: 'Offers', type: 'multiSelect', options: [{ id: 'va', name: 'Van', color: 'blue' }, { id: 'bx', name: 'Boxes', color: 'orange' }, { id: 'st', name: 'Storage', color: 'purple' }] },
      { id: 'pr', name: 'Price', type: 'number', numberFormat: 'euro' }, { id: 'in', name: 'Insured', type: 'checkbox' }, { id: 'wh', name: 'Contact', type: 'person' }, { id: 'ph', name: 'Phone', type: 'phone' }, { id: 'ur', name: 'Website', type: 'url' },
      { id: 'no', name: 'Notes', type: 'text' }, { id: 'fi', name: 'Offer', type: 'files' }, { id: 'cr', name: 'Created', type: 'createdTime' },
    ], [['Schmid Removals', { st: st('as'), du: v('date', { start: at(9) + 9 * 3600, includeTime: true }), tg: v('multiSelect', ['va', 'bx']), pr: v('number', 480), in: v('checkbox', true), wh: v('person', ['Mia']), ph: v('phone', '+43 1 234 567'), ur: v('url', 'schmid.example.invalid') }], ['Two Men and a Van', { st: st('as') }]], [{ name: 'List' }]);
    { const { store } = await c.openPage(o.v), id = [...store.blocks.values()].find((b) => b.text === 'Schmid Removals' || b.text?.[0]?.t === 'Schmid Removals').id, there = (await c.openPage(id)).store;
      there.transact('Seed', (tx) => [block('text', 'Two people, one van, four hours. They bring blankets.', undefined, id), block('todo', 'Send them the floor plan', undefined, id)].forEach((b, i) => tx.put({ kind: 'block', data: { ...b, sk: 'b' + i } })));
      await c.linkObjects(id, o.p3); }
    // Eine Besprechung mit Notizen, Zusammenfassung und Transkript, und eine, die noch nicht begonnen hat (testTalk).
    try {
      const meet = async (title, meeting, list) => {
        const page = await c.command({ op: 'createPage', title }), { store } = await c.openPage(page), id = (name) => page + '-' + name;
        store.transact('Seed', (tx) => [['meet', 'meeting', title, { meeting }], ...list].forEach(([name, type, text, props, parent], i) => tx.put({ kind: 'block', data: { ...block(type, text, props, name === 'meet' ? page : id(parent ?? 'meet')), id: id(name), sk: 'b' + String.fromCharCode(97 + i) } })));
      };
      await meet('Printer call', { status: 'ready', startedAt: now - 86400, duration: 95, speakers: [{ id: 's1', name: 'Mia' }, { id: 's2', name: 'Speaker 2' }] }, [
        ['notes', 'meetingSection', undefined, { meetingSection: 'notes' }], ['n1', 'text', 'Paper is the open question.', undefined, 'notes'], ['n2', 'todo', 'Ask for a sample', undefined, 'notes'],
        ['summary', 'meetingSection', undefined, { meetingSection: 'summary' }], ['s1', 'heading3', 'Decisions', undefined, 'summary'], ['s2', 'bulletedList', 'The January issue goes to print on the 12th.', undefined, 'summary'],
        ['words', 'transcript', undefined, { segments: [{ id: '1', s: 0, e: 6, t: 'Good morning. Shall we start with the paper?', sp: 's1' }, { id: '2', s: 7, e: 16, t: 'Yes. The matte one is out of stock until February, so we would take the uncoated one.', sp: 's2' }, { id: '3', s: 17, e: 24, t: 'Then please send me a sample this week.', sp: 's1' }] }],
      ]);
      await meet('Weekly sync', { status: 'ready' }, [['notes', 'meetingSection', undefined, { meetingSection: 'notes' }]]);
    } catch (e) { console.log('SEED', e.message); }
    // Eine Seite mit Blöcken ohne eigenen Text (testThings). Geht hier etwas schief, fehlt nur ihr etwas.
    try {
      o.k = await c.command({ op: 'createPage', title: 'Moving kit' });
      const { store } = await c.openPage(o.k), dbID = (await c.openPage(o.v)).store.blocks.get(o.v).props.databaseID, id = (name) => o.k + '-' + name;
      store.transact('Seed', (tx) => tx.update(o.k, (page) => { page.props = { ...page.props, icon: 'phosphor:truck:blue', cover: { gradient: { _0: 4 } } }; }));
      store.transact('Seed', (tx) => [
        ['toc', 'tableOfContents'], ['h1', 'heading1', 'Papers'], ['file', 'file'], ['sound', 'audio'], ['image', 'image'], ['video', 'video', undefined, { url: 'https://media.example.invalid/tour.mp4' }], ['huge', 'video', undefined, { asset: { id: 'seed-huge', name: 'Whole flat.mp4', mime: 'video/mp4', size: 300000000 } }],
        ['h2', 'heading2', 'Numbers'], ['math', 'equation', undefined, { expression: '\\text{boxes} = \\sum_{r=1}^{n} \\frac{w_r \\cdot h_r}{\\sqrt{2}}' }], ['plan', 'code', 'graph LR\n  Pack --> Load\n  Load --> Drive\n  Drive --> Unpack', { language: 'mermaid' }],
        ['html', 'code', '<!-- <title>Old label</title> --><title>Label for the boxes</title><h1>Fragile</h1><p>This side up.</p>', { language: 'html' }], ['db', 'databaseInline', undefined, { databaseID: dbID, viewIDs: ['kit-view'] }],
        ['button', 'button', undefined, { buttonLabel: 'Add a box', buttonActions: [{ kind: 'insertBlocks' }] }], ['box', 'todo', 'One more box', undefined, id('button')], ['later', 'hologram'], ['end', 'text', 'Tape is in the kitchen.'],
      ].forEach(([name, type, text, props, parent], i) => tx.put({ kind: 'block', data: { ...block(type, text, props, parent ?? o.k), id: id(name), sk: 'b' + String.fromCharCode(97 + i) } })));
      store.transact('Seed', (tx) => tx.put({ kind: 'view', data: { id: 'kit-view', databaseID: dbID, blockID: id('db'), name: 'Offers', type: 'list', sortKey: 'a0', createdAt: now, updatedAt: now, stamp: { millis: 1, counter: 0, node: 'seed' }, properties: ['title', 'st', 'pr'].map((p) => ({ id: p, visible: true })) } }));
      location.hash = 'page-' + o.k; await wait(1500);
      // Ein leiser Ton von einer Minute, damit er auch auf einem langsamen Mac noch läuft (testThings): WAV, 8 Bit, 8 kHz.
      const rate = 8000, long = rate * 60, wav = new DataView(new ArrayBuffer(44 + long)), word = (at, text) => [...text].forEach((ch, i) => wav.setUint8(at + i, ch.charCodeAt(0)));
      word(0, 'RIFF'); wav.setUint32(4, 36 + long, true); word(8, 'WAVEfmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
      wav.setUint32(24, rate, true); wav.setUint32(28, rate, true); wav.setUint16(32, 1, true); wav.setUint16(34, 8, true); word(36, 'data'); wav.setUint32(40, long, true);
      for (let i = 0; i < long; i++) wav.setUint8(44 + i, 128 + Math.round(12 * Math.sin(i * 2 * Math.PI * 330 / rate)));
      const give = async (to, name, type, bytes) => { let raw = ''; for (const b of bytes) raw += String.fromCharCode(b); for (const data of ['', btoa(raw)]) await window.basedScreens.act('page', 'take', id(to), name, type, bytes.length, 0, data); };
      await give('sound', 'Note from the landlord.wav', 'audio/wav', new Uint8Array(wav.buffer));
      await give('file', 'Packing list.txt', 'text/plain', new TextEncoder().encode('Boxes\nTape\nLabels\n'));
    } catch (e) { console.error('SEED', e); }
    // Board mit Bahnen, ohne Gruppe und als Tabelle, dazu eine Zeile mit GitHub-Issue (testLanes).
    { const all = (n) => ({ select: { _0: n } }), team = { id: 'ch', name: 'Team', type: 'select', options: [{ id: 'de', name: 'Design', color: 'purple' }, { id: 'co', name: 'Code', color: 'blue' }] };
      o.rb = await seed('Release board', [status, team, { id: 'pr', name: 'Budget', type: 'number', numberFormat: 'euro' }, { id: 'ok', name: 'Paid', type: 'checkbox' }], [
        ['Draw the new icons', { st: st('dr'), ch: all('de'), pr: v('number', 480) }], ['Poster for the launch', { st: st('id'), ch: all('de'), pr: v('number', 120) }], ['Record the short film', { st: st('id'), ch: all('de') }],
        ['Faster first start', { st: st('dr'), ch: all('co'), ok: v('checkbox', true) }], ['Export to PDF', { st: st('pb'), ch: all('co'), pr: v('number', 900) }], ['Thank the testers', { st: st('id') }],
      ], [{ name: 'Lanes', type: 'board', groupBy: { propertyID: 'st' }, swimlanePropertyID: 'ch', properties: [{ id: 'title', visible: true }] },
        { name: 'Unsorted', type: 'board', groupBy: { propertyID: 'gone' } }, { name: 'Sheet', type: 'table', properties: ['title', 'st', 'ch', 'pr', 'ok'].map((id) => ({ id, visible: true })), calculations: { pr: 'sum' } },
        { name: 'Teams', type: 'table', groupBy: { propertyID: 'ch' }, properties: ['title', 'ch'].map((id) => ({ id, visible: true })) }]);
      // Die Kennung der Zeile leitet sich aus Projekt, Repository und Nummer ab (githubIssueRowID).
      const { store } = await c.openPage(o.rb), db = store.blocks.get(o.rb).props.databaseID, ms = Date.now(), now = (ms - 978307200000) / 1000;
      store.transact('Seed', (tx) => {
        tx.put({ kind: 'block', data: { id: '762e9c85-c79b-50b1-8b61-c4f8f4215f01', type: 'page', parent: 'd:' + db, sk: 'c09', text: '#131 Export button does nothing', values: { st: st('dr'), ch: all('co') }, createdAt: now, updatedAt: now } });
        tx.put({ kind: 'block', data: { id: crypto.randomUUID(), type: 'agentTask', parent: 'w', sk: 'zz1', text: 'Export button does nothing', createdAt: now, updatedAt: now, props: { task: {
          v: 1, state: 'done', input: 'Export button does nothing', result: 'Noted', createdAt: now, updatedAt: now, attempts: 0, log: [], source: 'GitHub', projectID: 'seed-site',
          githubIssue: { repo: 'studio/site', number: 131, title: 'Export button does nothing', state: 'open', updatedAt: ms, receivedAt: ms, labels: ['bug', 'export'], pulls: [{ number: 140, title: 'Export works in Safari again', state: 'open', checks: 'failing', updatedAt: ms }] } } } } });
      }); }
  // Eine gesperrte Seite mit zugeklapptem Abschnitt (testStill). Den Papierkorb füllt der Test selbst.
  { const id = await c.command({ op: 'createPage', title: 'House rules' }), { store } = await c.openPage(id), now = (Date.now() - 978307200000) / 1000;
    const line = (name, type, sk, text, parent = id) => ({ kind: 'block', data: { id: id + '-' + name, type, parent: 'b:' + parent, sk, text, createdAt: now, updatedAt: now } });
    store.transact('Seed', (tx) => { [line('a', 'text', 'b0', 'Shoes stay at the door.'), line('t', 'toggle', 'b1', 'Quiet hours'), line('k', 'text', 'b0', 'After ten in the evening.', id + '-t'), line('d', 'todo', 'b2', 'Sign and return')].forEach((r) => tx.put(r));
      tx.update(id, (page) => { page.props = { ...page.props, format: { ...page.props?.format, locked: true } }; }); }); }
  // Diagramm, Karte, Formular und Dashboard (testDrawnViews).
  { const v = (type, value) => ({ [type]: { _0: value } }), at = (lat, lon, name) => v('place', JSON.stringify({ lat, lon, name })), all = { properties: ['title', 'kd', 'pl', 'vs', 'ml'].map((id) => ({ id, visible: true })) };
    const chart = (kind, more) => ({ type: 'chart', chart: { kind, xPropertyID: 'kd', aggregate: 'count', dateBucket: 'month', showLegend: true, showValues: true, sortByValue: false, ...more }, ...all });
    const of = { widgetOf: 'Shov1' };
    await seed('Shops', [{ id: 'kd', name: 'Kind', type: 'select', options: [{ id: 'bk', name: 'Bookshop', color: 'blue' }, { id: 'cf', name: 'Café', color: 'orange' }, { id: 'ms', name: 'Museum', color: 'green' }] }, { id: 'pl', name: 'Place', type: 'place' }, { id: 'vs', name: 'Copies', type: 'number' }, { id: 'ml', name: 'Email', type: 'email' }, { id: 'gn', name: 'Growth', type: 'number' }],
      [['Phil', 'bk', at(48.2005, 16.3595, 'Vienna'), 40, 12], ['Walther König', 'bk', at(52.5219, 13.4014, 'Berlin'), 85], ['Do you read me?!', 'bk', at(52.5276, 13.3979, 'Berlin'), 60], ['Corso', 'cf', at(41.9028, 12.4964, 'Rome'), 12, -8], ['Louisiana', 'ms', at(55.9696, 12.5431, 'Humlebæk'), 150, 5], ['Kiosk at the station', 'cf', undefined, 5]]
        .map(([name, kind, place, copies, growth]) => [name, { kd: sel(kind), vs: v('number', copies), ...(place ? { pl: place } : {}), ...(growth ? { gn: v('number', growth) } : {}) }]),
      [{ name: 'Kinds', ...chart('bar') }, { name: 'Overview', type: 'dashboard', dashboard: { rows: [{ id: 'r1', widgets: [{ id: 'w1', viewID: 'Shov4', width: 6 }, { id: 'w2', viewID: 'Shov5', width: 6 }] }, { id: 'r2', widgets: [{ id: 'w3', viewID: 'Shov6', width: 12 }] }] } }, { name: 'Places', type: 'map', ...all },
        { name: 'Sign up', type: 'form', form: { title: 'Sell our magazine', description: 'Tell us about your shop. We answer within a week.', questions: { ml: { required: true, description: 'Only for the delivery.' } } }, ...all },
        { name: 'Copies by kind', ...chart('donut', { yPropertyID: 'vs', aggregate: 'sum' }), ...of }, { name: 'Copies', ...chart('number', { yPropertyID: 'vs', aggregate: 'sum' }), ...of }, { name: 'All shops', type: 'list', ...all, ...of },
        ...[['Growth', 'bar'], ['Growth across', 'horizontalBar'], ['Growth line', 'area']].map(([name, kind]) => ({ name, ...chart(kind, { yPropertyID: 'gn', aggregate: 'sum' }) }))]); }
  // Ein paar Tage im Kalender (testCalendar).
  { const zone = Intl.DateTimeFormat().resolvedOptions().timeZone, on = (n, h, m = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m).getTime(); };
    for (const [title, from, to, extra] of [["Standup", on(0, 9), on(0, 9, 30)], ["Layout review", on(0, 10), on(0, 11, 30), { location: "Studio, second floor", notes: "Bring the printed pages of the January issue." }],
      ["Call with the printer", on(0, 11), on(0, 12), { url: "https://meet.google.com/abc-defg-hij" }], ["Lunch with Mia", on(0, 13), on(0, 14), { location: "Café Mitte" }], ["Team week", on(0, 0), on(3, 0), { allDay: true }],
      ["Site visit", on(1, 14), on(1, 16)], ["Standup", on(1, 9), on(1, 9, 30)], ["Dentist", on(2, 8, 30), on(2, 9, 15)], ["Print deadline", on(6, 17), on(6, 18)]])
      await c.command({ op: "calendar", change: { kind: "create", fields: { title, startMs: from, endMs: to, allDay: false, location: "", notes: "", url: "", free: false, taskID: "", zone, ...extra } } }); }
  for (const title of ["Call the printer about the January issue", "Collect three quotes for the new site", "Renew the studio insurance"])
    await c.command({ op: 'linkedTask', title, from: o.p1 });
  // Zwei gebaute Seiten: eine zeichnet, eine will Code aus dem Netz (testArtifact).
  { const city = await c.chatCreate("Build me a city"), shut = "</" + "script>", fence = "```";
    await c.chatSave(city.id, 0, [{ type: "userMessage", text: "Draw my workspace as a city", at: Date.now() - 7200e3 }, { type: "started", model: "claude-opus-5-6" },
      { type: "text", text: `Here it is.\n\n${fence}html\n<!doctype html><title>Small city</title><style>html,body{margin:0;height:100%}canvas{width:100%;height:60%;display:block}</style><canvas id=c width=780 height=900></canvas><button id=b>Add a house</button><p id=n>5 houses</p><script>let n=5;const x=document.getElementById("c").getContext("2d");const draw=()=>{x.fillStyle="#1f3a5f";x.fillRect(0,0,780,900);for(let i=0;i<n;i++){x.fillStyle=["#f2b84b","#e2725b","#7fb685"][i%3];x.fillRect(40+i*100,900-(200+i*90%400),80,900)}document.getElementById("n").textContent=n+" houses"};document.getElementById("b").onclick=()=>{n++;draw()};draw()${shut}\n${fence}\n\nAnd one with a library:\n\n${fence}html\n<!doctype html><title>Large city</title><div id=city></div><script src="https://cdn.example.com/three.min.js">${shut}<script>new THREE.Scene()${shut}\n${fence}` },
      { type: "result", text: "", isError: false }]); }
  // Ein Gespräch mit Schritten, Tabelle und Code, und Antworten nach Drehbuch für die nächsten Fragen (testChat).
  { const talk = await c.chatCreate("Moving the studio"), use = (id, name, input, output) => [{ type: "toolUse", id, name, input }, { type: "toolResult", id, output, isError: false }];
    await c.chatSave(talk.id, 0, [
      { type: "userMessage", text: "What is still open for the move, and what does the van cost?", at: Date.now() - 3600e3 }, { type: "started", model: "claude-opus-5-6" },
      ...use("a1", "search_workspace", { query: "move van" }, "3 results"), ...use("a2", "read_page", { id: o.p3 }, "Studio move"),
      { type: "text", text: "Three things are open before **31 January**:\n\n1. Give notice to the landlord\n2. Book the van for the whole weekend\n3. Label the boxes by room\n\n### Offers for the van\n\n| Company | Price | Insured |\n|---|---|---|\n| Schmid Removals | €480 | Yes |\n| Box & Go | €390 | No |\n\n> The lift is only free before ten.\n\nWrite to Schmid like this:\n\n```\nHi, we would like to book the van\nfor 30 and 31 January.\n```\n\nThe rooms after the move:\n\n![Floor plan](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPAAAACWCAIAAABvmpKCAAAB/klEQVR42u3bsQ2AIBRFUcYxVk7odHY2bGBi6xDYEmtQgZPcBf7LaX+Y5kXqpmACAS0BLQEtAS2gs7YrqmD5tulYVTCggQZaQAMtoIEGWkADDTTQQAMtoIEW0EADLaCBBhpooIEW0EADDTTQQAtooIEGGmigBTTQQCMINNACGmiggQYaaAENNNACGmgBDTTQQAMNtIAGGmgBDbSABhpoAQ20gAYaaAENtIAGGmgBDbSABhpoAQ000EADDbSABlpAAw20gAYaaKCBBlpAAw000EADLaCBBhpooIEW0EADDTTQQAtooIEGumLYAQ20gAYaaKCBBlpAAw20gAZaQAMNNNBAAy2ggQZaQAMtoIEG+u32M9Xrw7seYQc00AIaaKCBBrp/0FWdDRh2QAMtoIEGGmiggRbQQAMtoIEW0EADDTTQQAtooIEW0EALaKCBBhpooAU00EALaKAF9A/yvQI00AIaaKCBBhpoAQ000EADDbSABhpooIEGWkADDTSFQAMtoIEGGmiggRbQQAMtoIEW0EADjSDQQAtooIEW0EALaKCBFtBAC2iggRbQQAtooIEW0EALaKCBFtBAAw000EALaKAFNNBAC2iggQYaaKAFNNBAAw000AIaaKCBBhpoAQ000EADDbSABhpooIEGWkA3AFpqN6AFtAS0BLQEtAbuBtMZ8JehcirXAAAAAElFTkSuQmCC)\n\n![Van with a ramp](https://pictures.example/van.png)" },
      { type: "result", text: "", isError: false }, { type: "userMessage", text: "And who paints the walls?", at: Date.now() - 1800e3 }, { type: "text", text: "Nobody yet. It is still a question on the page." }, { type: "result", text: "", isError: false }]);
    await c.chatCreate("Ideas for the January cover");
    location.hash = "chat"; for (let i = 0; i < 30 && !globalThis.__basedChat; i++) await wait(200);
    globalThis.__basedChat?.useScript([[{ tool: "create_page", input: { title: "Packing list", markdown: "Boxes, tape, labels" } }, { text: "The list is ready. It has **three** things so far." }], [{ text: "I count the boxes room by room, " }, { hold: true }]], 40); }
  location.hash = "home";
  await wait(500);
  // Auf dem frischen Gerät steht an Stelle von Home noch die Tour: überspringen und leer anfangen.
  const press = (name) => [...document.querySelectorAll(".welcome button")].find((b) => b.textContent.trim().startsWith(name))?.click();
  for (let i = 0; i < 20 && document.querySelector("[data-testid=welcome]"); i++) {
    for (const name of ["Skip", "Start empty"]) press(name);
    await wait(400);
  }
  // Erst nach der Tour: „Start empty“ öffnet die Willkommensseite, und Home zeigt nur vier Karten, Bearbeitetes zuerst.
  for (const id of [o.p2, o.db, o.p3, o.p1]) { location.hash = "page-" + id; await wait(700); }
  await asks();
  location.hash = "home";
  await wait(800);
  // Ein ausgelastetes Gerät: Der gewählte Tag kommt erst nach dem nächsten Wisch an (testCalendarTapThenSwipe).
  if (window.basedSlowDays) {
    const act = window.basedScreens.act;
    window.basedScreens.act = (part, name, ...values) => part === "calendar" && name === "day" ? wait(window.basedSlowDays).then(() => act(part, name, ...values)) : act(part, name, ...values);
  }
  decisions();
  ready();
})().catch((e) => { document.title = "SEED " + e.message; console.error("SEED", e); });
