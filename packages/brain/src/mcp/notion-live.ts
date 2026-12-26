// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { notionIDInName, notionUUID, type JSONValue } from "@based/core";
import type { McpConnection } from "./client.js";

export const NOTION_ENDPOINT = "https://mcp.notion.com/mcp";
type Data = Record<string, unknown>;
const record = (v: unknown): Data => v && typeof v === "object" && !Array.isArray(v) ? v as Data : {};
const str = (v: unknown) => typeof v === "string" ? v : "";
function unpack(text: string): Data {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? { results: value } : record(value);
  } catch { return { text }; }
}
export function notionLink(raw: string) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password || u.port || !/(^|\.)notion\.(so|site|com)$/i.test(u.hostname)) return;
    return notionIDInName(u.pathname);
  } catch { return; }
}
const uuid = (v: unknown) => notionUUID(str(v)) ?? notionLink(str(v));
export interface NotionHit { id: string; title: string; icon: string; database: boolean }
export interface NotionPage extends NotionHit {
  properties: Data; content: string; source?: string; titleKey?: string; editable: string[];
  version: string; loaded: number; unsupported: string[];
}
export type NotionChange =
  | { kind: "text"; before: string; after: string }
  | { kind: "property"; key: string; value: string | number }
  | { kind: "create"; title: string; content: string };
export class NotionConflict extends Error {
  constructor(readonly current: NotionPage) { super("Changed in Notion. Nothing was written."); }
}
function hit(o: Data): NotionHit | undefined {
  const id = uuid(o.id) ?? uuid(o.url) ?? uuid(o.page_url);
  if (!id) return;
  return { id, title: str(o.title) || str(o.name) || str(record(o.properties).title) || "Untitled", icon: (str(record(o.icon).emoji) || str(o.icon)).slice(0,8), database: o.type === "database" || o.object === "database" };
}
const tag = (text: string, name: string) => new RegExp("<"+name+"(?:\\s[^>]*)?>([\\s\\S]*?)</"+name+">","i").exec(text)?.[1]?.trim();
export function parseNotionPage(data: Data, id: string): NotionPage {
  const text = str(data.text);
  const header = text.split(/<content(?:\s[^>]*)?>/i, 1)[0]!;
  const props = tag(header,"properties");
  const properties = props ? unpack(props) : record(data.properties);
  const content = tag(text,"content") ?? str(data.content);
  const source = uuid(data.data_source_id) ?? uuid(/collection:\/\/([a-f0-9-]{32,36})/i.exec(header)?.[1]);
  const schema = record(unpack(tag(header,"data-source-state") ?? "{}").schema ?? data.schema);
  const editable = Object.keys(schema).filter(k => ["title","rich_text","number"].includes(str(record(schema[k]).type)));
  if (!source && !Object.keys(schema).length && typeof properties.title === "string") editable.push("title");
  const titleKey = Object.keys(schema).find(k => record(schema[k]).type === "title") ?? str(data.title_property);
  const database = data.type === "database" || data.object === "database" || record(data.metadata).type === "database" || /<database[\s>]/.test(header);
  if (!text && !Object.hasOwn(data,"content") && !database && !data.properties) throw new Error("Notion did not return this page. Check its permissions.");
  const unsupported = new Set(Array.from(content.matchAll(/<([a-z][\w-]*)\b[^>]*>/gi), m=>m[1]!));
  if (text && !database && !props && !tag(text,"content")) unsupported.add("Page format");
  const meta = hit({ ...data, id, properties })!;
  const title = meta.title === "Untitled" ? str(properties.Name) || /<page[^>]*title="([^"]+)"/.exec(text)?.[1] || meta.title : meta.title;
  // Fetch adds a wall-clock preamble. Only the actual revision and user data participate.
  const version = JSON.stringify([data.last_edited_time ?? data.version, title,properties,content,source,schema,editable]);
  return { ...meta,title,database,properties,content,version,editable,loaded:Date.now(),unsupported:[...unsupported], ...(source && { source }), ...(titleKey && { titleKey }) };
}

type Client = Pick<McpConnection,"tools" | "call" | "status">;
// A rejected request can be corrected and reviewed again. A timeout may already have written.
class NotionRefusal extends Error {}
const waiting = new WeakMap<Client,number>();
function pause(conn: Client, value: unknown) {
  const t = Number(value);
  const previous = waiting.get(conn) ?? 0;
  const delay = Number.isFinite(t) && t>0 ? Date.now()+t*1000 : Date.parse(str(value));
  // The HTTP transport may already have supplied Retry-After before the tool error arrives.
  const until = Math.max(previous, delay || (previous > Date.now() ? previous : Date.now()+60_000));
  waiting.set(conn,until);
  return new NotionRefusal("Notion is busy. Try again after " + new Date(until).toLocaleTimeString() + ".");
}
export function notionRetryAfter(conn: Client, value: string | null) { pause(conn,value); }
const pending = new WeakMap<Client, Set<string>>();
const locks = new WeakMap<Client, Set<string>>();
export type NotionProposal = { id:string; change:NotionChange; key:string };
const drafts = new WeakMap<object, NotionProposal[]>();
export function bindNotionQueue(source:object,queue:NotionProposal[]) { drafts.set(source,queue); }
export function inheritNotionQueue(target:object,source:object|undefined) {
  const shared=source && drafts.get(source);
  if(shared) drafts.set(target,shared);
}
export function notionDrafts(c: Client) { return drafts.get(c) ?? []; }
export function proposeNotion(c: Client, input: unknown) {
  const o = record(input), id = uuid(o.page_id);
  const change: NotionChange | undefined = o.kind === "text" ? { kind:"text",before:str(o.before),after:str(o.after) } :
    o.kind === "property" && (typeof o.value==="string" || (typeof o.value==="number" && Number.isFinite(o.value)))
      ? {kind:"property",key:str(o.key),value:o.value} :
    o.kind === "create" ? {kind:"create",title:str(o.title),content:str(o.content)} : undefined;
  if (!id || !change || JSON.stringify(change).length > 16000) return { text:"Choose a page and a single change.", isError:true };
  const queue = notionDrafts(c);
  if (queue.length >= 12) return { text:"Review the outstanding proposals in Connections first.", isError:true };
  queue.push({id,change,key:crypto.randomUUID()});
  drafts.set(c,queue);
  return { text:"Proposed only. The owner must open Notion in Connections to review it. No change has been made.", isError:false };
}
export function clearNotion(c: Client) { drafts.delete(c); waiting.delete(c); }

// Older agents send every value as a string. Interpret decimal text only for numeric fields.
function normalizeChange(page: NotionPage, change: NotionChange): NotionChange {
  if (change.kind !== "property" || typeof page.properties[change.key] !== "number" || typeof change.value !== "string") return change;
  const text = change.value.trim();
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) throw new Error("Enter a number.");
  return { ...change, value: Number(text) };
}

/** All mutations originate from a single-use review. The MCP tool host only prepares proposals. */
export class LiveNotion {
  constructor(readonly conn: Client, private readonly current: () => boolean = () => true) {}
  has(name: string) { return this.conn.tools.some(t=>t.name === "notion-"+name || t.name === name); }
  private async invoke(name: string, args: JSONValue, signal?: AbortSignal): Promise<Data> {
    const check = () => {
      if (!this.current() || this.conn.status !== "ready" || signal?.aborted) throw new Error("Notion access has changed. Reconnect in Connections.");
    };
    check();
    const until = waiting.get(this.conn) ?? 0;
    if (until > Date.now()) throw new NotionRefusal("Try Notion again after " + new Date(until).toLocaleTimeString() + ".");
    const tool = this.conn.tools.find(t=>t.name==="notion-"+name || t.name===name);
    if (!tool) throw new NotionRefusal("This Notion connection does not offer " + name + ". Open in Notion.");
    const result = await this.conn.call(tool.name,args,signal);
    check();
    const data = unpack(result.text);
    const refused = data.success===false || data.ok===false;
    if (result.isError || refused || data.object==="error" || data.isError===true || data.error) {
      // Transport failures can include a duration that looks like an HTTP status.
      if (/timed?[\s_-]?out|deadline|network.error|connection.reset/i.test(result.text))
        throw new Error("Notion did not confirm the request. Check the connection.");
      if (/\b429\b|rate.limit/i.test(result.text)) throw pause(this.conn,data.retry_after ?? data.retryAfter ?? record(data.error).retry_after);
      if (/\b(?:401|403|404)\b|access.denied|no.access|permission|not.found|unauthorized|forbidden|restricted.resource/i.test(result.text)) throw new NotionRefusal("No access. Check sharing in Notion or sign in again.");
      if (refused || /\b(?:400|405|409|422)\b|validation|invalid.(?:request|input|property|value)|bad.request|refused|rejected|denied|not.allowed/i.test(result.text))
        throw new NotionRefusal("Notion refused this request. Check the change and try again.");
      throw new Error("Notion did not confirm the request. Check the connection.");
    }
    return data;
  }
  async identity() {
    const o = this.has("get-self") ? await this.invoke("get-self",{}) : await this.invoke("get-users",{user_id:"self"});
    const user = record(o.user ?? (Array.isArray(o.results) ? o.results[0] : o)), space = record(o.workspace ?? record(o.bot));
    return { account: str(user.name) || str(user.email), workspace: str(space.name) || str(o.workspace) || str(space.workspace_name) || str(o.workspace_name) };
  }
  async search(query: string, signal?: AbortSignal) {
    const direct = notionLink(query);
    if (direct) return [await this.fetch(direct,signal,false)];
    if (query.trim().length<2) return [];
    const data = await this.invoke("search",{query,query_type:"internal",page_size:8,max_highlight_length:0},signal);
    const list = data.results ?? data.pages;
    return Array.isArray(list) ? list.flatMap(raw=>{
      const o = record(raw), h = hit(o);
      return h && (!o.type || ["page","database"].includes(str(o.type))) ? [h] : [];
    }).slice(0,8) : [];
  }
  async fetch(id: string, signal?: AbortSignal, includeSchema = true) {
    const key = notionUUID(id);
    if (!key) throw new Error("Check the Notion address.");
    const data = await this.invoke("fetch",{id:key},signal);
    const page = parseNotionPage(data,key);
    if (!includeSchema || page.database || !page.source || page.editable.length || !Object.keys(page.properties).length) return page;
    // Only allow existing scalar fields. A new select option would change the schema.
    const parent = await this.invoke("fetch",{id:"collection://" + page.source},signal).catch(() => undefined);
    if (!parent || signal?.aborted) return page;
    const schema = unpack(tag(str(parent.text),"data-source-state") ?? "{}").schema ?? parent.schema;
    return schema ? parseNotionPage({...data,schema},key) : page;
  }
  async rows(page: NotionPage, cursor?: string, signal?: AbortSignal) {
    if (!page.source) throw new Error("Open in Notion to see this data source.");
    const query = {mode:"rows", data_source_url:"collection://"+page.source, limit:25, ...(cursor && { start_cursor:cursor })};
    const tool = this.conn.tools.find(t=>t.name.endsWith("query-data-sources"));
    const schema = record(record(tool?.inputSchema).properties);
    const data = await this.invoke("query-data-sources",schema.data ? {data:query} : query,signal);
    const list = data.results ?? data.rows;
    if (!Array.isArray(list)) throw new Error("This table format needs Notion.");
    return { rows:list.slice(0,25).map(r=>record(r)), next:str(data.next_cursor) };
  }
  review(page: NotionPage, draft: NotionChange) {
    const change = normalizeChange(page,draft);
    const id = page.id;
    let args: JSONValue, name = "update-page";
    if (change.kind==="text") {
      const {before,after} = change;
      if (page.database || !before || !after.trim() || before===after || page.content.split(before).length!==2 || /[<>]/.test(before+after)) throw new Error("Choose one unique passage of plain text and a non-empty replacement.");
      args = {page_id:id,command:"update_content",content_updates:[{old_str:before,new_str:after,replace_all_matches:false}],allow_deleting_content:false};
    } else if (change.kind==="property") {
      const { key,value } = change;
      const old = page.properties[key];
      if (!page.editable.includes(key) || /[<>]/.test(String(value)) || page.database || !Object.hasOwn(page.properties,key) || /^(url|id|constructor|__proto__|prototype|date:|formula:)/i.test(key) ||
        typeof old!==typeof value || old===value || !String(value).trim() || (typeof value==="number" && !Number.isFinite(value))) throw new Error("Choose an existing text or number property and a new value.");
      args = {page_id:id,command:"update_properties",properties:{[key]:value}};
    } else {
      name = "create-pages";
      if (/[<>]/.test(change.content+change.title) || !change.title.trim() || (page.database && (!page.source || !page.titleKey))) throw new Error("A title and an accessible parent are required.");
      args = {parent: page.database ? {data_source_id:page.source!} : {page_id:id},pages:[{properties:{[page.database ? page.titleKey! : "title"]:change.title}, content:change.content}]};
    }
    if (!this.has(name)) throw new Error("This connection cannot make that change.");
    let used = false;
    const lock = locks.get(this.conn) ?? new Set<string>();
    locks.set(this.conn,lock);
    const unknown = pending.get(this.conn) ?? new Set<string>();
    pending.set(this.conn,unknown);
    const commit = async (approve: boolean) => {
      if (used) throw new Error("Review this change again.");
      used = true;
      if (!approve) return "Cancelled";
      if (lock.has(id) || unknown.has(id)) throw new Error("A change is pending. Check the original in Notion before continuing.");
      lock.add(id);
      try {
        const latest = await this.fetch(id);
        if (latest.version !== page.version) throw new NotionConflict(latest);
        try {
          await this.invoke(name,args);
          return "Saved in Notion";
        } catch (error) {
          if (error instanceof NotionRefusal) throw error;
          unknown.add(id);
          const now = await this.fetch(id).catch(()=>undefined);
          if (now && ((change.kind==="property" && now.properties[change.key]===change.value) ||
            (change.kind==="text" && now.content===page.content.replace(change.before,()=>change.after)))) {
            unknown.delete(id);
            return "Confirmed in Notion after checking";
          }
          if(change.kind==="create" && this.has("search")) {
            const matches=await this.search(change.title).catch(()=>[]);
            if(matches.some(x=>x.title===change.title))throw new Error("A matching title exists. Check its parent and content in Notion. Based will not repeat the write.");
          }
          throw new Error("Delivery is uncertain. Check the original in Notion. Based will not repeat the write.");
        }
      } finally { lock.delete(id); }
    };
    return { id, title:page.title, change, commit };
  }
}
