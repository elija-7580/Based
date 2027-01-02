# Based sync protocol (v2)

The protocol every Based client speaks with a `based-server`: the macOS/iOS app today, a web, Windows or
Linux client tomorrow. It is plain JSON over HTTPS, so any language can implement it.

## Data model

A workspace is a set of **records**. Each has a kind, an id and a JSON payload:

| kind        | what it is                                                                      |
|-------------|---------------------------------------------------------------------------------|
| `workspace` | one per workspace: name, icon, teamspaces, settings                             |
| `block`     | every page, database row, paragraph, heading, list item, image …                |
| `database`  | the schema of a database (properties, options, formulas)                         |
| `view`      | a database view (table, board, calendar …) with filters, sorts and grouping      |

On the wire a record is `{"kind": "block", "data": { … }}`. A record key is `{"kind": "block", "id": "…"}`.

Fields every payload has:

- `id`: UUID string.
- `stamp`: `{"millis": 1793974300424, "counter": 201, "node": "3c8ed7c0"}`, a hybrid logical clock (HLC)
  stamp. It orders versions of the same record. Compare `millis`, then `counter`, then `node`.
- Blocks also have `parent` (`"w"` for top-level pages, `"b:<blockID>"`, `"d:<databaseID>"` for rows) and
  `sk`, a fractional-index sort key. Children of a parent are ordered by `(sk, id)`. Inserting between
  two siblings means picking a key between theirs; nothing else gets renumbered.

**Merge rule:** last writer wins per record, by `stamp`. A client applies an incoming record only when its
stamp is greater than the local copy's. Clients must advance their own clock past every stamp they see, so
their next local edit wins.

**Deletions are stamped tombstones** (ADR 0002, since format v3 / BSD-24): a deletion on the wire is
`{"kind": "block", "id": "…", "stamp": {…}}`, where `stamp` is the HLC stamp of the delete. The same rule
applies in both directions:

- A deletion removes a copy only if that copy's `stamp` is **older** than the deletion's. A newer edit or
  restore wins; the receiver keeps its copy (the server sends it back in `newer`).
- A record whose key has a **newer** tombstone stays deleted (no resurrection of a block edited offline on a
  page that was deleted later).
- **The latest deletion counts** (24 Dec 2026): a deletion of something already gone still raises the stored stamp when
  it is newer, and the server also records deletions of keys it never had. With the older stamp kept, an edit made
  between two deletions brought the record back on the server while the device that deleted last refused it for good.
- `stamp` is optional, so older clients keep working: the server stamps an unstamped pushed deletion with its
  own clock on receipt. A deletion that arrives at a client without a stamp (older server, or a visibility
  removal for a share guest) is applied unconditionally, as before.
- Restoring a page from the Trash re-stamps everything inside it (blocks, rows, databases, views), so a restore
  wins over an older "Delete forever" on another device with all its content, not as an empty page.
- **Orphans** (BSD-104): a block edited after its page was deleted forever wins against the tombstone, its page
  doesn't come back. After each pull the client checks the arriving blocks and the children of arriving
  deletions; a block whose parent block/database is missing goes to the Trash instead of staying invisible
  (`WorkspaceStore.rescueOrphans`): pages and rows move to the top level and into the Trash, other blocks move
  into one page "Recovered blocks" (ID `recovered-blocks`) that sits in the Trash. Not undoable, logged as a
  local change (other devices get the same state). Nothing is deleted.
- **Pages moved into each other** (24 Dec 2026): two devices move X into Y and Y into X while apart. After a round the
  client looks for such a loop among what arrived (once per session in the whole workspace) and moves one page of it,
  the same on every device, back to the top level; a loop of plain blocks goes to "Recovered blocks".
- **Two devices edited the same block** (26 Dec 2026): the server still keeps only the later version.
  The TypeScript client keeps what the block looked like before its own edit (`meta sync.base.<id>`, see
  `docs/data-format.md`). With such edits waiting it pulls before it pushes and merges both changes against that version
  (`mergeConcurrentBlock`): text keeps what both sides wrote, table values and block properties merge one by one, anything
  that can hold only one value takes the later one (cells with several entries and events: next point). The result is a new local edit. The same happens when a push reply or
  a pull brings a version the other device wrote before it could have seen this one. A change that reaches the server
  between that pull and the push is caught by `seen` (see `POST /sync/v2/push`). An older client keeps last writer
  wins on its side; if it pushes a stale edit that is older than the server's version, that edit is still lost.
  A block edited before its last version was confirmed keeps that version as "not confirmed". Nobody knows whether it
  reached the server, so it is a merge base only for a version whose `had` names it. Otherwise the later stamp wins as a
  whole. While a block has only such versions, the push leaves it out of `seen`: naming the server's version would claim
  that this device's version contains it. If the very first push has at most 200 records, the version it sends replaces
  those and counts without `had`, as before.
- **Deleted here, edited there, brought back** (2 Jan 2027): a deletion still wins over an edit it didn't know about, and
  the server then has neither. The client that deleted keeps that edit for 24 hours (`meta sync.deleted.<id>`, see
  `docs/data-format.md`). For this it pulls before it pushes a deletion, as it does for a waiting edit, but not when the
  record may never have reached the server: a device that connects for the first time would otherwise load the whole
  workspace before it shows a page. When the record comes back, by undo here or from another device, the edit is
  merged into it like any other edit of two devices. The merged version gets a stamp just above the restored one, not
  a fresh one, so a later deletion by another device still counts. Nothing is sent before the record is back. It works
  for blocks, rows, databases and, with property records, columns; in the older format columns live in the database
  record. Older clients keep nothing and restore what they had.
- **Cells with several entries, and events** (27 Dec 2026): both are part of that merge; nothing on the wire changes and
  the server takes no part. A client from before keeps taking the later cell or event as a whole.
  - Tags, people, files and linked rows merge by entry: additions of both sides stay, an entry is gone if one side removed
    it. Files are told apart by asset ID, else link, else name. A relation with "Limit to 1 page" takes the later one.
  - The two sides of a two-way relation lie in different rows and merge separately. After the pull the client compares
    them for the rows it merged (`agreeRelations`): if only one side names the other, the missing link is added, unless
    that row may name only one and already names another; then the link is dropped. The other row may arrive with a later
    push, so the client keeps comparing for a day (`sync.v2.relationsWaiting`), and stops after ten corrections of one row
    in half a day. If the line breaks between the two halves of an unlinking, the link can come back.
  - An event (`props.calendarEvent`) merges field by field. Start, end, all-day and time zone are one value, the repeat
    rule another; if the merged start no longer fits the merged rule, both come from the later side. Changed and skipped
    days (`exceptions`) merge by date, and the same day changed on both sides again field by field. The merged event gets a
    revision of its own, the same on every device, so an open editor can't undo the other change.
  - A series deleted on one device while a day of it was edited on the other follows the rule for every record that is
    deleted for good: the later of the two counts.
- **Two devices edited the same column, database or workspace record** (27 Dec 2026): the client merges these the same way
  (`mergeConcurrentRecord`), against the version from before its own edit. Nothing on the wire changes and the server
  takes no part.
  - Options, columns of a database, teamspaces and favourites merge by id. Additions of both sides stay, also two options
    with the same name. An entry is removed only if one side removed it and the other left it as it was; if the other
    edited it, the later record decides. Other fields merge one by one; where both changed the same one, the later wins.
  - The order is that of the side that reordered, else of the later record; entries of the other side keep their neighbour.
  - `seen` covers blocks only, so the client tells from the content whether the other version already knew its own: it
    contains an entry that only the own version brought, or the own change as a whole. Otherwise a version stamped
    more than 15 seconds after the own push counts as knowing it. When in doubt it does not: better a removed option
    comes back than one is lost. When the other device insists on a version that was already answered, that version
    stands, unless the own device removed something: then the other one gives in. So two devices never keep answering
    each other.
  - Without a common version the later record wins as a whole, as before: the first connection of a workspace that
    was already in use, and edits from before the update. Guests have no workspace record, and a record the server
    refused is replaced by the server's copy, not merged. Views are not merged.
- **One refused record does not stop the rest** (24 Dec 2026): on `400 bad push: record N is invalid` the client sends
  the batch again without it and keeps the key in `sync.v2.pushDeferred`; it goes out once it is valid.

Unknown fields must be preserved (decode and re-encode them untouched). That lets newer clients add fields
without breaking older ones. Since BSD-25 the Swift clients do this:

- Block (top level and `props`), Database, each property schema, DatabaseView and Workspace keep keys they
  don't know in `extra` and write them back unchanged (`BasedCore/Model/ForwardCompatibility.swift`).
- An unknown block `type`, property `type` or view `type` decodes as `.unknown`; the original string is kept
  and written back. The app shows such a block as a grey read-only line ("needs a newer version of Based"),
  it can't be turned into another type; unknown views render as a table.
- Received record lists (`records` of a pull page, `newer` of a push reply) are decoded record by record: one
  that still can't be read (broken JSON, unknown record kind) is skipped and logged, the rest is applied.
  Pushes are decoded strictly, so a server never silently drops what a client sent.
- Not covered yet: unknown cases of nested enums (property values, filter operators, …) still fail the
  record; such rows are kept raw and never deleted (BSD-16).

## Endpoints

All requests send `Authorization: Bearer <token>`.

### Protocol 3: database columns as records (BSD-30, ADR 0014)

A server whose workspace was converted speaks protocol 3 (`"protocol": 3` in `info` and `/health`). The record
set gains the kind `property` (id `<databaseID>/<propertyID>`, fields `databaseID`, `sk`, `schema`, `stamp`), and a
`database` record then carries `properties: []`. Endpoints, cursors and merge rules are the same as in v2.

Clients send their protocol in the header `X-Based-Protocol` (missing = 2) on every sync request. If it does not
match the server's, nothing is exchanged:

| client | server | reply                                                     |
|--------|--------|-----------------------------------------------------------|
| 2      | 3      | `426`, the client must be updated or converted            |
| 3      | 2      | `409`, the server must be converted first                 |

Convert the server first (`based-server --property-records`), then each device.

**Later protocols (BSD-583).** `info` is sent with the same header. A later server (e.g. protocol 4 with end-to-end
envelopes) that can still serve the client answers `info` with the client's protocol; one that cannot reports its own,
higher number. A client that sees a `protocol` above the highest it speaks (TypeScript client: 3) stops before the
push, like on a `426`: nothing is sent or pulled, cursors stay, local changes wait, and the status says
"Sync paused: update Based to keep syncing …".

### `GET /sync/v2/info`

```json
{ "protocol": 2, "seq": 18234, "oldestSeq": 9120 }
```

`seq` is the server's latest change number. `oldestSeq` (BSD-104, 0 or missing = nothing compacted): tombstones
up to this number may have been removed. A client whose `pulled` is above 0 but below `oldestSeq` pulls everything
again (`after=0`) after pushing its own changes (except those in something deleted meanwhile, see below), and then deletes the records the server no longer has (except
ones changed locally during that sync and rows it can't decode). Clients treat a failing `info` as `oldestSeq = 0`, unless they already know a `boot` of this server (see below).

`boot` (optional, TS server, 22 Dec 2026) names the current start of the server. Every start adds a row
(`id`, `start_seq`) to the table `server_boots`. A client remembers the last point it saw, `{boot, seq}` in
`meta sync.v2.history`, and sends it back as `info?boot=<id>&at=<seq>`. The reply has `"restored": true` when that
point is not part of this file's history: the start is unknown, or the next start began below `at`. That is how a
restored backup is noticed even after the server has written past the client's cursor. When `info` named a `boot`, the
client adds `boot=1` to `push` and `pull`; only then do those replies carry `boot`, so the client can tell whether
they come from the start it just checked. Clients that don't send it get the same replies as before.

`sync` (ADR 0017 A2, optional): what the server can do beyond the base protocol –
`{"maxPage": 5000, "pageBytes": true, "gzip": true, "runs": true}`. A client uses a capability only when it is listed here; a
server without the field (older TypeScript servers, the Swift server) gets exactly the base requests
(`limit=500`, no `bytes`, uncompressed bodies). Clients treat a failing `info` as "no capabilities".

- `whole` (28 Dec 2026): this access sees the whole workspace, so what a full pull lacks is gone on the server. Guests
  and members with single shares don't get it (see "Deleted while a device was away").
- `pageBytes`: `pull` accepts `bytes=<n>`. `maxPage`: the largest `limit` the server honours.
- `runs`: the server knows the "Runs" database, so its routines ignore those rows. Without it the app writes no run rows
  (an older server would treat each row as a new database row and fire "a row is created" routines); it adds them
  once the server is updated.
- `gzip`: request bodies may be sent with `Content-Encoding: gzip` (the route's size limit applies to the unpacked
  body; broken gzip → `400`, any other encoding → `415`). Independently of this field the TypeScript server
  compresses JSON replies of 1 KB and more when the request says `Accept-Encoding: gzip`.

### `POST /sync/v2/push`

Body:

```json
{ "records": [ {"kind": "block", "data": {…}} ], "deletions": [ {"kind": "block", "id": "…", "stamp": {…}} ] }
```

Reply:

```json
{ "newer": [ {"kind": "block", "data": {…}} ], "seq": 18240, "deleted": [ {"kind": "block", "id": "…", "stamp": {…}} ] }
```

`newer` lists records where the server already had a newer version than the pushed one (also when a pushed
deletion lost against a newer edit). `deleted` (optional, may be missing from older servers) lists pushed
records the server keeps deleted because its tombstone is newer. The client applies both. Push in batches of about 500 records. When
`info.sync` lists `pageBytes` and `gzip`, the TypeScript client sends up to 2,000 records or about 1 MiB of JSON per push,
compressed; after a `413` (a proxy with a smaller limit) it goes back to 500 for the session. If 500 are still too much,
it halves the batch until it passes; a single change that is too large on its own stays on the device, is offered again
later and shows up in the status. If a copy in `newer` can't be read by this version, the pushed change is not counted as
accepted and is offered again.

`restamped` (optional, TS server, BSD-427) lists pushed records (`{kind, id}`) whose stamp was more than an hour in
the future; the server stored them with its own receive stamp (BSD-279) and sends that copy in `newer`. The client
takes those copies even though its own stamp is larger (same content, server stamp) – otherwise it would keep the
future stamp and ignore later edits of other devices to that record. Clients that don't know the field ignore it.
The server remembers the receive stamp it gave (own table `server_restamped`): if the same change arrives again because
the reply got lost, it gets the same stamp and doesn't override what others wrote in between.
Since 28 Dec 2026 this includes deletions: `restamped` names the key and `deleted` carries the server's stamp. The
client writes that stamp into its own tombstone (only if it is still the deletion it sent), otherwise it would refuse
every later edit of that record until its future stamp has passed. If the deletion lost, `newer` has the server's
version and the client takes it. Older clients ignore both.

`seen` (optional, 26 Dec 2026) is a third field of the body: for a block changed on this device, the stamps of the
server versions it knows. The reply then may carry `unseen`:

```json
{ "records": […], "deletions": […], "seen": { "<blockID>": [ {"millis": 1793974300424, "counter": 201, "node": "3c8ed7c0"} ] } }
{ "newer": [ {"kind": "block", "data": {…}} ], "seq": 18240, "deleted": [], "unseen": [ {"kind": "block", "id": "…"} ] }
```

- **Server:** if a pushed block would replace a version with different content whose stamp is not in its list, the server
  does not apply it. It returns its own version in `newer` and lists the key in `unseen`; the rest of the push is applied.
  An empty list means "knows none". A block without an entry, or with an unreadable one, follows last writer wins.
- **Real-time text:** while the device that stamped the block is connected to the open real-time document containing it,
  a push with a different text is held even if the stamp is known, or the block has no entry. Accepted, that text would
  be replaced from the document at once and the device would take it for delivered. Such an entry in `unseen` carries
  `"live": true`. It needs a `seen` in the body (possibly empty) and for guests of a shared page it
  speaks only about their own device: whether someone else has the page open stays with them.
- **Client:** it merges the returned version into its own (see "Two devices edited the same block") and pushes the block
  again with a new stamp, also when there was nothing to merge. After five returns in a row it sends the block without
  `seen`, so the later stamp decides and nothing gets stuck. Returns with `live` don't count: they end by themselves.
- **Which servers:** `GET /sync/v2/info` says `sync.seen: true`. The client sends `seen` only then, and remembers it in
  `meta sync.v2.server-seen` for rounds in which `info` fails.
- **What a version contains:** push and pull replies may carry `had` and `blind`, each `{ "<blockID>": [stamp, …] }` for
  blocks in that reply. `had` lists versions contained in the returned one (including those the push named in `seen`), `blind` versions that a push without `seen`
  replaced. The client merges against its last own version listed in `had`. Without one (the server restarted, or the
  text came through the real-time document) it takes the last confirmed version, a later one whose reply got lost, or for
  real-time text one from the 15 seconds before (the server confirms typing before it is on disk), whichever text is
  closest to the server's; clocks don't matter. Only a version in `blind`, or an older server, falls
  back to comparing times. The server keeps both in memory only: 24 stamps per block, 10,000 blocks; pushes of more than
  200 records count only for blocks it already tracks.
  After a deletion, a version contains only what its push named in `seen`; the others the server knew count as `blind`.
  Whoever brought the block back may never have seen the last version before the deletion (2 Jan 2027).
- **Older versions:** all these fields are additive. An older server ignores `seen`, an older client never sends it and so
  never gets `unseen`. In both cases the later stamp wins as before, and a change made between pull and push can be lost.

### `GET /sync/v2/pull?after=<seq>&limit=<n>`

Reply:

```json
{ "records": […], "deletions": [ {"kind": "block", "id": "…", "stamp": {…}} ], "next": 18240, "more": false }
```

A page can hold fewer records than `limit` while `more` is `true`: it also ends at about 8 MiB of JSON (or `bytes`, if smaller).

This returns every record changed after server change number `after`, oldest first. Each record appears
at most once, in its current version. Pass `next` as `after` for the next page, and repeat while `more`
is `true`. Start with `after=0` for a full download.

Two optional fields say that the page is not the whole truth about its range. Both are absent on a normal page, so
older clients see the reply they know:

- `"unreadable": [ {"kind": "block", "id": "…"} ]`: rows in this range that the server has but cannot read itself
  (its file was written by a newer version). They are missing from `records`. A client must treat them as present:
  a full pull must not delete its copy of them.
- `"incomplete": true`: sent to share guests instead of `unreadable`. Whether a guest may see an unreadable row
  cannot be checked without its content, so the guest learns no key, only that something is missing. A client must
  not conclude from such a page that anything is gone.

With `boot=1` a reply also carries `oldestSeq`. If it rises during a pull and passes the requested cursor, the server may
have removed deletions this device has not read yet: the TypeScript client then owes itself a full pull, stored together
with the cursor.

`bytes=<n>` (only if `info.sync.pageBytes`): the page also ends once its records add up to about `n` bytes of JSON
(server cap 8 MiB). At least one entry is always returned, so a single large record never blocks the cursor. The
TypeScript client asks for `limit=5000&bytes=2097152`: few requests for many small records, and still a bounded
transaction per page for large ones.

A `pull` or `first` answers `507` if it would contain a block whose live text the server has confirmed but could not write
as a record (disk full). With the older record, a device would take its own text for deleted elsewhere. The device keeps
its cursor and asks again. After a server restart the client also no longer counts live text confirmed before it as common
ground, unless the window never named an earlier version.

### `GET /sync/v2/first?page=<block id>`

Off by default since 28 Dec 2026 (`firstPull` in the server options): the server neither lists nor answers it, and every
client uses the plain pull.

Only if `info.sync.first`, only for the owner's own devices. Records a new device needs first, ahead of the pull:
`{"records": […], "seq": n}`, plus `had`/`blind`/`boot` as in `pull`. `seq` is the server's sequence at that moment. No cursor, no
deletions. `info` lists `first` only for callers that may use it.

- Without `page`: the outline, i.e. workspace, databases with their properties and views, and every page except database
  rows, each after the blocks it sits in. No page text. A database row that has a page inside it does come along, because
  that page sits in it.
- With `page`: that page with its blocks and everything it sits in; for a database its first 1,000 rows. Pages inside it
  come as their own record only. An unknown id gives an empty list.
- The records add up to at most 4 MiB of UTF-8 JSON. A record that no longer fits is left out with everything after it;
  whatever is missing comes with the pull.

The TypeScript client asks when more than 10,000 log entries are missing: outline and open page in parallel, later any
page the user opens during that pull. These are the same records the pull delivers again, so last writer wins makes the
second copy a no-op. If the request fails, the pull runs as before. Rules that keep it safe:

- Records are applied only once a cursor above 0 is stored (a one-entry pull goes first; otherwise the device could never
  notice `oldestSeq`), and records the running pull has already reported as deleted are dropped.
- A locally edited block, workspace, database or property with a merge base is left to the pull. The reply may be older than a deletion the pull has yet to deliver;
  merging would give the result a new stamp, which beats that deletion and brings the block back everywhere.
- `seq` is stored as seen history before the records are applied. The cursor is far behind at that point, and a server
  restored from an older backup would otherwise go unnoticed.
- Pages deleted forever on this device while their content was still on its way are remembered. Content that arrives later
  and dates from before the catch-up is deleted too instead of being recovered as orphaned blocks. Anything written by
  others since then is still recovered.
- Duplicating a page waits for the running round, so the copy has the content. If the round fails (offline), the copy
  holds what this device has.

A round normally looks at what is new, pushes, then pulls. That look keeps no cursor, so with this much missing and an own
change waiting, the client pulls first (it merges the same way and saves its cursor after every page) and pushes in a
second pass of the same round. After switching to another or a restored server the own state still goes first. A first
download that breaks off goes on at its cursor even if that lies below `oldestSeq`, as long as `oldestSeq` is still the
one it began with (`meta sync.v2.pullStart`): what the server had dropped by then, this device never received.

### `GET /sync/v2/wait?after=<seq>&timeout=<seconds>`

```json
{ "seq": 18241 }
```

Long poll. It answers as soon as the server has a change after `after`, or after `timeout` seconds (at most
55). Clients loop on it and run a sync round when `seq > pulled`, so changes from other devices arrive within
about a second without constant polling.

## Assets (files and images, BSD-78)

Bytes of images and attachments don't travel in records. A record only carries an `AssetRef`
(`{"id", "name", "size"?, "mime"?}`, e.g. in `props.asset` of an image block); the bytes are a **blob addressed by
its SHA-256**. For files added in Based Next, `AssetRef.id` is that hash (64 lowercase hex characters), so the same
file is stored and uploaded once, whatever its name. No new record field, no change to push/pull.

`GET /sync/v2/info` additionally returns `"assets": {"maxBytes": 104857600, "chunkBytes": 8388608}` on servers that
store files. A server without that field (the Swift `based-server`) doesn't; clients then keep uploads queued.

| request | reply |
|---|---|
| `GET /sync/v2/asset/<sha256>/status` | `{"complete": false, "received": 2097152}` or `{"complete": true, "received": n, "size": n}` |
| `PUT /sync/v2/asset/<sha256>?offset=<n>&total=<size>` (body: raw bytes of one chunk, at most `chunkBytes`) | `202 {"complete": false, "received": n}`; with the last chunk `200 {"complete": true, …}` |
| `GET /sync/v2/asset/<sha256>` (optional `Range: bytes=a-b`) | `200`/`206` `application/octet-stream`; `404` until the upload is complete |
| `HEAD /sync/v2/asset/<sha256>` | `200` with `Content-Length`, or `404` |

- **Upload, resumable:** ask `status`, continue at `received`, send chunks in order. `offset` must equal what the
  server has (`409 {"received": n}` otherwise: continue there); `offset=0` starts over. Without query parameters a
  `PUT` is a whole small file. An existing blob answers `complete` at once (idempotent, deduplication across devices).
  Guests are the exception: they send a file they can't read yet in full (`docs/sharing.md`, "Files").
- **Verification:** with the last chunk the server hashes the file; if it isn't `<sha256>`: `422`, partial upload
  dropped. Clients verify downloads the same way.
- **Limits and errors:** `total` above `maxBytes` (default 100 MiB, `--max-asset-mb`) → `413 {"error": "asset too
  large", "limit": n}`; a chunk above `chunkBytes` → `413`; malformed id → `400`; no or wrong token → `401` (same
  auth middleware as every route, ADR 0006).
- **Client:** new files go into the device's blob store and a persistent upload queue (`meta assets.uploads`). Each
  sync round uploads queued files before pushing records; offline or failing uploads are retried with backoff
  (2 s … 5 min), a file above the limit is marked failed and not retried. Other devices download a blob only when a
  block showing it is opened (ranged requests of 1 MiB, an interrupted download continues); until then the block is a
  placeholder. `404`/incomplete means the device that added the file hasn't uploaded it yet: retry later.
- **Cleanup:** hourly (with the tombstone GC) the server marks blobs no record references and deletes one only after
  it has been unreferenced for 90 days in a row, the tombstone retention; unfinished uploads without progress go
  after 7 days. Clients don't delete local blobs yet.
- **Swift app:** its `AssetRef.id` is a UUID and its files travel only through CloudKit; such files are not on the
  server and show as "only stored on the device it was added on" in Based Next. Files from Based Next reach the
  Swift app as records whose bytes it can't fetch until it implements these routes.
- Logs carry counts and sizes only: no names, no hashes (route paths are logged as `/sync/v2/asset/:hash`).

## Client algorithm

The client keeps a **local change log**: every local write gets an increasing local sequence number, plus a
flag for whether it was made on this device or received from sync. It also stores two numbers:

- `pushed`: local sequence up to which local changes are uploaded.
- `pulled`: server sequence up to which changes are downloaded.

Each sync round:

1. **Push:** read log entries after `pushed` in pages and upload the local ones (deleted entries as
   `deletions`). Apply `newer` from the reply. Set `pushed` to the last entry of the page.
2. **Pull:** call `pull?after=pulled` until `more` is false. Apply records (last writer wins) and deletions,
   logging them as *not local* so they are never pushed back. Set `pulled = next` after every page.

Before the very first push of a device that started locally, the app removes its own "Welcome to Based" page if
the server already holds a page and nobody has touched the local one (`apps/web/src/worker/welcomePage.ts`).
Otherwise every device would add another copy. Any edit, tick, subpage, favorite or mention keeps it, and so does a
failed check.

Besides the rounds, the client runs `wait` in a loop and syncs when it reports a change. It also pushes
about 1.5 s after a local edit pauses, so it doesn't wait for the next timer tick (20 s).

Both numbers live in the local database, not in memory. A crash or quit between two rounds therefore loses
nothing: the next round pushes everything after `pushed` again.

### What the TypeScript client guards against

These are rules of the client, not of the protocol (`packages/sync/src/client.ts`, tests in
`packages/sync/test/integrity.test.ts` and `robustness.test.ts`). The extra `meta` keys are additive: older builds
ignore them.

- **A pull page is checked before it is applied.** `records` and `deletions` must be explicit lists, `more` must be a boolean, and `next`
  a non-negative integer that never goes backwards and, while `more` is `true`, always advances. Anything else ends
  the round with an error; nothing of that page is applied and `pulled` stays.
- **Full pull.** A record the device can't read, or one the server reports in `unreadable`, still counts as "the
  server has it": the local copy is kept. If not even the key of an entry is readable, or the page says
  `incomplete`, nothing is deleted. In all cases `pulled` moves on (otherwise every round would be a full pull) but
  `meta sync.v2.fullPullOwed = 1` is set, and each session repeats the full pull once until one arrives completely
  readable. After a full pull `pulled` is never below `oldestSeq` (the server's newest change may have been a
  tombstone that is gone by now).
- **Deleted while a device was away.** The server forgets deletions after 90 days. When `pulled` is below `oldestSeq`
  and own changes wait, the client first reads the keys the server still has (`pull?after=0`, nothing is applied), if
  `info.sync.whole` is set. A waiting change is held back when it is, or lies inside, something the server once had
  and no longer has. "Once had" means: its log entry came from the server or was already pushed, or its base state
  was confirmed. The topmost such page, database or text is one question; everything in it stays on the device, is
  not pushed and is not removed by the full pull (`meta sync.v2.goneOnServer`, tests in
  `apps/server/test/long-away.test.ts`). The app asks after the full pull is complete: keep (everything in it is
  stamped anew and pushed) or delete here. If another device brings a page back in the meantime, the question goes
  away and last writer wins as usual. New pages and edits elsewhere are pushed as always. Limits: a changed view or
  column that was deleted while its database still exists counts as new, and so do blocks from a single change of more
  than 2,000 records; without `whole` or with an incomplete reply the old behavior stays (push, then full pull).
- **Normal pull: what could not be read is fetched again.** If a page has an entry the device can't read, or
  `unreadable`/`incomplete` from the server, the cursor still moves on, but the range `{after, next}` of that page
  is kept in `meta sync.v2.pullSkipped` (merged, at most 200 ranges). The first round of every session (so: after an
  update) and then at most once an hour, the kept ranges are read again and applied like any page (last writer
  wins, so nothing newer on the device is overwritten). A range that arrives completely readable is dropped. A
  complete full pull clears the list.
- **Push.** A log entry whose record can't be read (a row written by a newer version) is not pushed and does not
  hold up the rest; its key is kept in `meta sync.v2.pushDeferred` and pushed in a later round once the record is
  readable. If a batch would exceed 10,000 deferred keys, the round fails before advancing its push cursor.
  An entry drops out when it was deleted, replaced by a newer version from the server or changed again. A deletion
  the server refuses as invalid is kept in the same list and sent again later.
  `rejected` and `restamped` force the server's copy only against the version that was sent, not against an edit or
  a deletion made while the request was running, and never for a record that was not in the push.
  A reply without a `newer` list confirms nothing: the round ends with an error and the batch goes out again.
- **Deletion stamps.** A deletion without a stamp (before format v3) applies unconditionally. One whose stamp is there
  but can't be read is not applied; it counts as unreadable. An own deletion with a damaged stamp is sent with the
  lowest stamp, so it loses against whatever the server still has.
- **One server start per round.** Once a device has seen a `boot`, a failing `info` ends the round (the cursors would
  otherwise move past the last checked point of the server's history). A push or pull reply with another `boot` than
  this round's `info` is not applied; the round starts over.
- **An unpushed row the device can't read is not replaced by an older server version.** For keys in
  `sync.v2.pushDeferred` the stamp is read from the raw row. An arriving record or deletion with an older stamp is
  held back (the local row wins once it is readable and pushed). If the local stamp can't be read, or the deletion
  has none, the row is kept as well and the page range goes to `sync.v2.pullSkipped`. A newer server version wins
  as between two devices.
- **A file belongs to one server, and changing it needs consent.** `meta sync.v2.server` holds the address
  `pushed` and `pulled` were counted against. If the configured address differs, the round stops before any request
  (`SyncServerChangeError`, reason `address`); if the address is the same but `info.seq` (and `oldestSeq`) are
  below `pulled`, or `info` says `restored` (server restored from a backup or set up again), it stops after `info` and before push, pull or
  file upload (reason `behind`). Nothing is sent, nothing is pulled, cursors stay; going back to the old server
  continues as if nothing happened. Only after `approveServerChange` (kept in `meta sync.v2.serverConsent`, valid
  for exactly that address, used up by the next round, dropped if it was not needed) do the cursors start at 0:
  everything on this device is pushed, including records and files it once received from the server or other devices
  (`meta sync.v2.pushAll` holds the last own change number this applies to; `sync.v2.pushAllLate` keeps it for entries
  still waiting in `pushDeferred`; `sync.v2.filesOwed` stays until the files are queued for the new server), everything is pulled, merged by last
  writer wins. Explicit deletions still apply; a received deletion without a stamp is not sent. No consent is
  asked on the first connection, for a file without the key (written before this rule; it adopts the address and
  keeps its cursors), or when nothing was ever exchanged with the previous address (`pushed` and `pulled` both 0,
  e.g. a mistyped address). A confirmed observation of a server rollback is stored in
  `sync.v2.restorePending` until a valid sequence proves the server caught up or the reset is approved and applied.
  An unavailable info endpoint does not release a pending rollback decision.
  Until everything has been pushed again, no new `sync.base.*` entry is made: the server may not have that version yet.
- **After the same server was restored** (`behind`, not `address`) the kept versions (`sync.base.*`) stay, marked `before`.
  What the restored server holds is not automatically based on them, so for blocks one counts only when `had` names it
  (devices send theirs in `seen`; the server adds those stamps to `had`), or once the server has confirmed a new one.
  For columns, databases and the workspace record, entries the server's version lacks count as never known there, not as
  removed. An entry one device removed can therefore come back. If neither can be told, the later version wins whole.
  While marked versions go out, a push holds at most 200 records, because the server does not track larger ones.
- **Stopping.** After `stop()` (also: switching the server) a reply that is still on its way is dropped before it
  reaches the clock, the store, the cursors or the status.

### Why not use the HLC stamp as the cursor (v1)?

v1 pulled "everything with a stamp greater than the last stamp I saw". A device that was offline writes with
stamps from its past. When it later uploads, other clients have already moved their cursor past those
stamps and never download the changes. v2's cursor is the **server's** own change number, which always
grows in arrival order.

## Server

`based-server` (`legacy/Swift/BasedBrain/Sources/based-server`) stores the workspace in SQLite, the same as the
app. It has a `changes(seq, kind, id, deleted, local, deleted_stamp)` table with one row per record: its latest
change. `pull` reads that table by `seq`. A row with `deleted = 1` is the record's tombstone; `deleted_stamp`
(JSON stamp, NULL for deletions logged before format v3) is what pushes are compared against, so the change
log doubles as the tombstone table (client and server use the same code). **Tombstone GC** (BSD-104): at start
and then hourly the server removes deletion rows whose stamp is older than 90 days
(`SyncServer.compactTombstones`; records are never touched, unstamped pre-v3 rows stay) and raises
`meta sync.oldestSeq` to the highest removed `seq`; a device offline for longer does a full pull (see
`/sync/v2/info`). Share guests (`ShareService` pulls) don't check `oldestSeq` yet; clients don't compact their own
logs. The TypeScript server does this in two steps: a run raises `oldestSeq`, and only the next run (an hour later)
removes those rows, so a device that read `info` just before still gets every deletion while it pulls. While peer sync
is set up, deletions its log doesn't have yet stay. The Swift server still has the v1 endpoints (`/sync/push`, `/sync/pull`); the TypeScript server answers them with 426 and asks to update Based. The TypeScript server (`apps/server`, `docs/server.md`) implements the same endpoints and rules.

## Channels

Based has two sync channels, and they don't forward to each other:

- **Based server (sync v2, this document)** — the main channel (ADR 0001). Pushes every change from the
  local change log with `local=1`.
- **iCloud / CloudKit** — experimental, off by default (Settings → Sync & server → iCloud (experimental)).
  Changes that arrive through CloudKit are logged with `local=0`, so they are never pushed to a server;
  changes pulled from a server don't reach CloudKit either.

A device that uses only one channel therefore never sees edits made through the other: use one channel on
all devices. The app decides which channels run with `SyncChannelPolicy.active(serverConfigured:
cloudKitSetting:buildHasContainer:usedCloudKitBefore:)` in BasedBrain: iCloud runs only when the switch is
on and the build has a container; a workspace that already synced through iCloud and has no server keeps
iCloud once after updating. With both on, Settings and the log show a warning. The sidebar shows the active
channel ("Server", "iCloud", "Server + iCloud", "Local only").

## Implementations

| client                 | status                                                                   |
|------------------------|--------------------------------------------------------------------------|
| macOS / iOS (Swift)    | `ServerSync` in BasedBrain; v2 with automatic fallback to v1               |
| Linux (Swift)          | BasedCore + BasedBrain build and test on Linux; `based-server` runs there |
| TypeScript (`packages/sync`) | v2 only (BSD-152): `SqlitePersistence` (same file format and migrations as the Swift app), `SyncClient`; drivers `@based/sync/node` (node:sqlite) and `@based/sync/wasm` (SQLite-WASM + OPFS in a worker). Tested against an in-process server. Orphan rescue (BSD-104) not ported yet |
| TypeScript server (`apps/server`) | v2 (v1 switched off, 426) on the same file format; assets (BSD-78); long poll event-driven; tested with `SyncClient` and the unchanged Swift `ServerSync` (`ci/server/swift-client-compat.sh`). See `docs/server.md` |
| Web / Windows / Linux UI | planned. See `docs/platforms.md`                                         |
