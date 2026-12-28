// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect,test } from "vitest";
import { notionLink } from "../src/mcp/notion-link.js";
import { LiveNotion, NotionConflict, notionDrafts, proposeNotion, clearNotion } from "../src/mcp/notion-live.js";
const id="11111111-2222-4333-8444-555555555555";
function setup(){
  const doc={id,title:"Invented",content:"This is gold",properties:{Season:"Spring"},schema:{Season:{type:"rich_text"}}};
  const calls:string[]=[];
  const flags={offline:false,denied:false,busy:false,timeout:false,connected:true};
  const api=new LiveNotion({
    status:"ready",
    tools:["fetch","search","update-page","create-pages","query-data-sources"].map(name=>({name:"notion-"+name,description:name,inputSchema:{},readOnly:!name.includes("-page")})),
    async call(name,args){
      calls.push(name);
      if(flags.offline)throw new Error("Offline");
      if(flags.denied)return {text:"403 forbidden",isError:true};
      if(flags.busy)return {text:'{"code":"rate_limited","retry_after":33}',isError:true};
      if(name==="notion-update-page"){
        const {properties}=args as {properties?:Record<string,string>};
        Object.assign(doc.properties,properties);
        if(flags.timeout)throw new Error("timed out");
      }
      if(name==="notion-create-pages" && flags.timeout)throw new Error("timed out");
      return {text:JSON.stringify(name==="notion-search"?{results:[doc]}:name==="notion-query-data-sources"?{rows:[{url:"https://notion.so/"+id,Season:"Autumn"}]}:doc),isError:false};
    }
  },()=>flags.connected);
  return {api,doc,calls,flags};
}
const change={kind:"property",key:"Season",value:"Summer"} as const;
test("links, rows and explicit review only",async()=>{
  const {api,calls}=setup();
  expect(notionLink("https://notion.so.evil.test/"+id)).toBeUndefined();
  expect((await api.search("https://www.notion.so/Test-"+id.replaceAll("-","")))[0]?.id).toBe(id);
  const page=await api.fetch(id);
  expect((await api.rows({...page,source:id,database:true})).rows[0]?.Season).toBe("Autumn");
  const no=api.review(page,change);
  await no.commit(false);
  await expect(no.commit(true)).rejects.toThrow("again");
  proposeNotion(api.conn,{page_id:id,...change});
  expect(notionDrafts(api.conn)).toHaveLength(1);
  clearNotion(api.conn);
  expect(notionDrafts(api.conn)).toHaveLength(0);
  expect(calls).not.toContain("notion-update-page");
});
test("unknown property types and select changes are not editable", async () => {
  const {api,doc}=setup();
  for (const type of ["select","status","relation","formula",""]) {
    doc.schema.Season.type = type;
    const page = await api.fetch(id);
    expect(() => api.review(page,change)).toThrow("existing");
  }
});

test("concurrent change and lost permission never write",async()=>{
  const {api,calls,flags,doc}=setup(), page=await api.fetch(id);
  doc.content="Another edit";
  await expect(api.review(page,change).commit(true)).rejects.toBeInstanceOf(NotionConflict);
  flags.denied=true;
  await expect(api.review(page,change).commit(true)).rejects.toThrow("No access");
  flags.denied=false;
  flags.offline=true;
  await expect(api.review(page,change).commit(true)).rejects.toThrow("Offline");
  flags.connected=false;
  await expect(api.review(page,change).commit(true)).rejects.toThrow("access has changed");
  expect(calls.every(c=>c==="notion-fetch")).toBe(true);
});
test("rate limit blocks all immediate retries",async()=>{
  const {api,calls,flags}=setup();
  flags.busy=true;
  await expect(api.fetch(id)).rejects.toThrow("busy");
  await expect(api.search("flower")).rejects.toThrow("after");
  expect(calls).toHaveLength(1);
});
test("a timeout after delivery checks the original and never writes twice",async()=>{
  const {api,calls,flags}=setup(),page=await api.fetch(id);
  flags.timeout=true;
  await expect(api.review(page,change).commit(true)).resolves.toContain("Confirmed");
  expect(calls.slice(-2)).toEqual(["notion-update-page","notion-fetch"]);
  const now=await api.fetch(id);
  const create={kind:"create",title:"A row",content:"Body"} as const;
  await expect(api.review(now,create).commit(true)).rejects.toThrow("uncertain");
  await expect(api.review(now,create).commit(true)).rejects.toThrow("pending");
  expect(calls.filter(c=>c==="notion-create-pages")).toHaveLength(1);
});

const databaseID = "22222222-3333-4444-8555-666666666666";
const sourceID = "33333333-4444-4555-8666-777777777777";
const collection = "collection://" + sourceID;

function notebook(writable = true) {
  const calls: { name: string; args: unknown }[] = [];
  const schema = { Plant: { type: "title" }, Count: { type: "number" }, Color: { type: "select" } };
  const names = ["fetch", "get-users", "query-data-sources", ...(writable ? ["create-pages", "update-page"] : [])];
  const api = new LiveNotion({
    status: "ready",
    tools: names.map(name => ({
      name: "notion-" + name, description: name,
      inputSchema: { type: "object", properties: name === "query-data-sources" ? { data: { type: "object" } } : {} },
      readOnly: !name.endsWith("page") && !name.endsWith("pages"),
    })),
    async call(name, args) {
      calls.push({ name, args });
      const result = (data: unknown) => ({ text: JSON.stringify(data), isError: false });
      if (name === "notion-get-users") return result({ results: [{ name: "River" }], workspace: { name: "Herbarium" } });
      if (name === "notion-query-data-sources") return result({ results: [{ id, Plant: "Iris", Count: 3 }], next_cursor: "second" });
      if (name === "notion-create-pages" || name === "notion-update-page") return result({ success: true });
      const target = (args as { id: string }).id;
      const state = "<data-source-state>" + JSON.stringify({ schema }) + "</data-source-state>";
      if (target === collection) return result({ text: state });
      if (target === databaseID) return result({
        metadata: { type: "database" }, title: "Fieldwork",
        text: '<database><data-source url="' + collection + '">' + state + '</data-source></database>',
      });
      if (target === id) return result({
        metadata: { type: "page" }, title: "Iris", icon: { emoji: "🌷" },
        text: "Fetch " + calls.length + "\n<page>\n" +
          '<ancestor-path><parent-data-source url="' + collection + '" /></ancestor-path>\n' +
          '<properties>{"Plant":"Iris","Count":3,"Color":"Blue"}</properties>\n' +
          '<content>\n## Observations\nA **blue** flower\n<image source="photo"/>\n</content>\n</page>',
      });
      throw new Error("Unexpected fake MCP request.");
    },
  });
  return { api, calls, schema };
}

test("the text envelope preserves formatting, labels unsupported blocks and reads the parent schema only on open", async () => {
  const { api, calls } = notebook();
  const preview = await api.fetch(id, undefined, false);
  expect(preview).toMatchObject({ title: "Iris", icon: "🌷", database: false, unsupported: ["image"] });
  expect(preview.content).toContain("## Observations\nA **blue** flower");
  expect(calls).toEqual([{ name: "notion-fetch", args: { id } }]);
  const row = await api.fetch(id);
  expect(row.editable).toEqual(["Plant", "Count"]);
  expect(calls.at(-1)).toEqual({ name: "notion-fetch", args: { id: collection } });
  expect(() => api.review(row, { kind: "property", key: "Color", value: "Pink" })).toThrow();
  const review = api.review(row, { kind: "property", key: "Count", value: 4 });
  expect(calls).toHaveLength(3);
  await review.commit(true);
  expect(calls.slice(3)).toEqual([
    { name: "notion-fetch", args: { id } },
    { name: "notion-fetch", args: { id: collection } },
    { name: "notion-update-page", args: { page_id: id, command: "update_properties", properties: { Count: 4 } } },
  ]);
});

test("a changed parent schema stops a reviewed row edit even when the row itself stayed the same", async () => {
  const { api, calls, schema } = notebook();
  const review = api.review(await api.fetch(id), { kind: "property", key: "Count", value: 5 });
  schema.Count.type = "formula";
  await expect(review.commit(true)).rejects.toBeInstanceOf(NotionConflict);
  expect(calls.every(call => call.name === "notion-fetch")).toBe(true);
});

test("row queries use the advertised data envelope and a reviewed create targets the source and its title column once", async () => {
  const { api, calls } = notebook();
  const db = await api.fetch(databaseID);
  expect(db).toMatchObject({ database: true, source: sourceID, titleKey: "Plant" });
  const first = await api.rows(db);
  expect(first).toEqual({ rows: [{ id, Plant: "Iris", Count: 3 }], next: "second" });
  await api.rows(db, first.next);
  const query = { mode: "rows", data_source_url: collection, limit: 25 };
  expect(calls.slice(1)).toEqual([
    { name: "notion-query-data-sources", args: { data: query } },
    { name: "notion-query-data-sources", args: { data: { ...query, start_cursor: "second" } } },
  ]);
  const review = api.review(db, { kind: "create", title: "Crocus", content: "First bloom" });
  const sent = review.commit(true);
  await expect(review.commit(true)).rejects.toThrow("again");
  await sent;
  expect(calls.slice(3)).toEqual([
    { name: "notion-fetch", args: { id: databaseID } },
    { name: "notion-create-pages", args: { parent: { data_source_id: sourceID }, pages: [
      { properties: { Plant: "Crocus" }, content: "First bloom" },
    ] } },
  ]);
});

test("subpage creation uses the reviewed page as parent, even for a database row", async () => {
  const { api, calls } = notebook();
  const row = await api.fetch(id);
  const proposal = { kind: "create", title: "Notes", content: "At dawn" } as const;
  await api.review(row, proposal).commit(false);
  expect(calls.some(call => call.name === "notion-create-pages")).toBe(false);
  await api.review(row, proposal).commit(true);
  expect(calls.at(-1)).toEqual({ name: "notion-create-pages", args: {
    parent: { page_id: id }, pages: [{ properties: { title: "Notes" }, content: "At dawn" }],
  } });
});

test("a read-only connection can identify itself without listing members and cannot prepare writes", async () => {
  const { api, calls } = notebook(false);
  expect(await api.identity()).toEqual({ account: "River", workspace: "Herbarium" });
  expect(calls).toEqual([{ name: "notion-get-users", args: { user_id: "self" } }]);
  const row = await api.fetch(id);
  expect(() => api.review(row, { kind: "text", before: "blue", after: "violet" })).toThrow("cannot make");
  expect(() => api.review(row, { kind: "create", title: "Another", content: "" })).toThrow("cannot make");
  for (const kind of ["delete", "move", "share", "update_schema"]) {
    expect(proposeNotion(api.conn, { kind, page_id: id }).isError).toBe(true);
  }
  expect(notionDrafts(api.conn)).toEqual([]);
  expect(calls.slice(1).every(call => call.name === "notion-fetch")).toBe(true);
});

test("an agent text proposal needs a fresh review and concurrent approvals send only one exact replacement", async () => {
  const { api, calls } = notebook();
  const page = await api.fetch(id);
  expect(() => api.review(page, { kind: "text", before: "blue", after: "" })).toThrow();
  expect(() => api.review(page, { kind: "text", before: "blue", after: "<image/>" })).toThrow();
  const proposal = { page_id: id, kind: "text", before: "blue", after: "violet" };
  expect(proposeNotion(api.conn, proposal).isError).toBe(false);
  const draft = notionDrafts(api.conn)[0]!;
  expect(draft.id).toBe(id);
  const first = api.review(page, draft.change);
  const second = api.review(page, draft.change);
  expect(calls.every(call => call.name === "notion-fetch")).toBe(true);
  const sending = first.commit(true);
  await expect(second.commit(true)).rejects.toThrow("pending");
  await sending;
  expect(calls.filter(call => call.name !== "notion-fetch")).toEqual([
    { name: "notion-update-page", args: {
      page_id: id, command: "update_content", allow_deleting_content: false,
      content_updates: [{ old_str: "blue", new_str: "violet", replace_all_matches: false }],
    } },
  ]);
});
